import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { readFileSync } from 'fs';
import { join } from 'path';
import type { ModelId, ModelInfo, ModelProvider } from '@/types';
import { MODELS } from '@/types';

const DEFAULT_MAX_OUTPUT_TOKENS = 30_000;

function getModelInfo(modelId: ModelId): ModelInfo {
  const info = MODELS.find((m) => m.id === modelId);
  if (!info) throw new Error(`Unknown model: ${modelId}`);
  return info;
}

function getProvider(modelId: ModelId): ModelProvider {
  return getModelInfo(modelId).provider;
}

function getApiModel(modelId: ModelId): string {
  return getModelInfo(modelId).apiModel;
}

function supportsOpenAITemperature(modelId: ModelId, apiModel: string): boolean {
  return modelId !== 'gpt-5.5' && !/^gpt-5(?:[.-]|$)/.test(apiModel);
}

function requireApiKey(provider: ModelProvider, envName: string): string {
  const key = readLocalEnv()[envName] || process.env[envName];
  if (!key) {
    throw new Error(`${envName} is not set for ${provider} models. Add it to .env.local and restart the dev server.`);
  }
  return key;
}

function readLocalEnv(): Record<string, string> {
  try {
    const content = readFileSync(join(process.cwd(), '.env.local'), 'utf8');
    return Object.fromEntries(
      content
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#'))
        .map((line) => {
          const separator = line.indexOf('=');
          if (separator === -1) return ['', ''];
          const key = line.slice(0, separator).trim();
          const value = line.slice(separator + 1).trim().replace(/^['"]|['"]$/g, '');
          return [key, value];
        })
        .filter(([key]) => key)
    );
  } catch {
    return {};
  }
}

export interface LLMMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export async function callLLM(
  modelId: ModelId,
  messages: LLMMessage[],
  options: { maxTokens?: number; temperature?: number } = {}
): Promise<string> {
  const provider = getProvider(modelId);
  const apiModel = getApiModel(modelId);
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
  const temperature = options.temperature ?? 0.7;

  if (provider === 'anthropic') {
    const client = new Anthropic({ apiKey: requireApiKey(provider, 'ANTHROPIC_API_KEY') });
    const systemMsg = messages.find((m) => m.role === 'system')?.content;
    const userMessages = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));

    const response = await client.messages.create({
      model: apiModel,
      max_tokens: maxTokens,
      system: systemMsg,
      messages: userMessages,
    });
    return response.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .filter(Boolean)
      .join('\n');
  }

  if (provider === 'openai') {
    const client = new OpenAI({ apiKey: requireApiKey(provider, 'OPENAI_API_KEY') });
    const response = await client.responses.create({
      model: apiModel,
      input: messages.map((m) => ({ role: m.role, content: m.content })),
      max_output_tokens: maxTokens,
      ...(supportsOpenAITemperature(modelId, apiModel) ? { temperature } : {}),
    });
    return response.output_text ?? '';
  }

  if (provider === 'google') {
    const genAI = new GoogleGenerativeAI(requireApiKey(provider, 'GOOGLE_API_KEY'));
    const systemMsg = messages.find((m) => m.role === 'system')?.content;
    const model = genAI.getGenerativeModel({
      model: apiModel,
      systemInstruction: systemMsg,
    });
    const chatMessages = messages.filter((m) => m.role !== 'system');

    const history = chatMessages.slice(0, -1).map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

    const lastMessage = chatMessages[chatMessages.length - 1];

    const chat = model.startChat({
      history,
      generationConfig: { maxOutputTokens: maxTokens, temperature },
    });

    const result = await chat.sendMessage(lastMessage?.content ?? '');
    return result.response.text();
  }

  throw new Error(`Unsupported provider: ${provider}`);
}
