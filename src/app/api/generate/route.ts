import { NextRequest } from 'next/server';
import {
  runPlanner,
  runWriter,
  runCritic,
  runFixer,
  runQA,
  splitDocumentIntoSections,
} from '@/lib/agents';
import { MODELS } from '@/types';
import type { ModelId, GenerateRequest, CriticOutput, OutputTarget } from '@/types';

export const runtime = 'nodejs';
export const maxDuration = 900;

const encoder = new TextEncoder();

class GenerationCancelledError extends Error {
  constructor() {
    super('Generation was cancelled because the browser disconnected.');
    this.name = 'GenerationCancelledError';
  }
}

function send(
  controller: ReadableStreamDefaultController,
  event: object,
  state: { closed: boolean }
) {
  if (state.closed) return false;

  try {
    controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
    return true;
  } catch {
    state.closed = true;
    return false;
  }
}

function assertConnected(signal: AbortSignal, state: { closed: boolean }) {
  if (signal.aborted || state.closed) {
    throw new GenerationCancelledError();
  }
}

function toPublicError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);

  if (/incorrect api key/i.test(message)) {
    return 'API key was rejected by the provider. Update .env.local and restart the dev server.';
  }

  return message
    .replace(/sk-ant-[A-Za-z0-9_\-*]+/g, '[redacted Anthropic API key]')
    .replace(/sk-[A-Za-z0-9_*.-]+/g, '[redacted OpenAI API key]')
    .replace(/AIza[A-Za-z0-9_\-*]+/g, '[redacted Google API key]');
}

const FINAL_DELIVERABLE_GUARDRAILS = `Final deliverable rules:
- Write as a polished final professional deliverable, not as a draft, template, mockup, sample, placeholder, or example.
- Do not mention AI, LLMs, automation, prompt engineering, generated content, or that the artifact was created with or assisted by AI.
- Do not include meta-commentary about how the artifact was produced.
- Do not apologize, caveat the work as preliminary, or tell the reader to replace placeholder content unless the user explicitly asks for a template.`;

function withOutputTargetInstructions(prompt: string, outputTarget: OutputTarget): string {
  if (outputTarget === 'docx') {
    return `${prompt}

Explicit output target: DOCX / Word document.
Optimize the artifact for conversion into a professional .docx file: clear heading hierarchy, executive-ready prose, Word-friendly tables where useful, concise section titles, and no workbook-only assumptions unless the user's prompt explicitly asks for them.

${FINAL_DELIVERABLE_GUARDRAILS}`;
  }

  if (outputTarget === 'excel') {
    return `${prompt}

Explicit output target: EXCEL workbook.
Optimize the artifact for conversion into a professional .xlsx workbook: workbook/sheet architecture, complete Markdown tables, matching fenced CSV source-data blocks after every table, Excel formulas, validation rules, QA checks, and dashboard/pivot/model assumptions where relevant.

${FINAL_DELIVERABLE_GUARDRAILS}`;
  }

  return `${prompt}

${FINAL_DELIVERABLE_GUARDRAILS}`;
}

export async function POST(req: NextRequest) {
  const body: GenerateRequest = await req.json();
  const { model, prompt } = body;
  const outputTarget = body.outputTarget ?? null;
  const generationPrompt = withOutputTargetInstructions(prompt, outputTarget);
  const maxCriticIterations = Math.max(0, Math.min(3, body.maxCriticIterations ?? 2));
  const signal = req.signal;

  const stream = new ReadableStream({
    async start(controller) {
      const streamState = { closed: false };
      const heartbeat = setInterval(() => {
        send(controller, { type: 'ping', at: Date.now() }, streamState);
      }, 15_000);

      try {
        if (!MODELS.some((candidate) => candidate.id === model)) {
          throw new Error(`Unknown model: ${model}`);
        }
        assertConnected(signal, streamState);

        // ─── Planner ─────────────────────────────────────────────────────────
        send(controller, {
          type: 'step_start',
          step: { agent: 'planner', label: 'Planning document structure…', status: 'running' },
        }, streamState);

        const plan = await runPlanner(model as ModelId, generationPrompt);
        assertConnected(signal, streamState);

        send(controller, {
          type: 'step_done',
          step: { agent: 'planner', label: `Plan ready — ${plan.sections.length} sections`, status: 'done' },
          plan,
        }, streamState);

        // ─── Writer ──────────────────────────────────────────────────────────
        const sectionContents: string[] = [];
        let fullDocument = `# ${plan.title}\n\n> Artifact kind: ${plan.kind} | Scale: ${plan.scale}${plan.tableMode ? ' | Table mode: enabled' : ''}${outputTarget ? ` | Output target: ${outputTarget.toUpperCase()}` : ''}\n\n`;

        for (let si = 0; si < plan.sections.length; si++) {
          const section = plan.sections[si];
          const previousText = sectionContents.join('\n\n');

          send(controller, {
            type: 'step_start',
            step: {
              agent: 'writer',
              label: `Writing section ${si + 1}/${plan.sections.length}: "${section.title}"`,
              status: 'running',
              sectionIndex: si,
              sectionTitle: section.title,
            },
          }, streamState);

          const content = await runWriter(model as ModelId, plan, section, previousText);
          assertConnected(signal, streamState);
          sectionContents.push(content);
          fullDocument += content + '\n\n';

          send(controller, {
            type: 'step_done',
            step: {
              agent: 'writer',
              label: `Section ${si + 1}/${plan.sections.length} done: "${section.title}"`,
              status: 'done',
              sectionIndex: si,
              sectionTitle: section.title,
              output: content,
            },
            document: fullDocument,
          }, streamState);
        }

        // ─── Critic → Fixer loop ─────────────────────────────────────────────
        const criticHistory: CriticOutput[] = [];

        if (maxCriticIterations === 0) {
          send(controller, {
            type: 'step_start',
            step: { agent: 'critic', label: 'Critic disabled — skipping revision loop', status: 'running' },
          }, streamState);
          send(controller, {
            type: 'step_done',
            step: { agent: 'critic', label: 'Critic disabled — skipped', status: 'done' },
          }, streamState);
        }

        for (let iteration = 1; iteration <= maxCriticIterations; iteration++) {
          // Critic
          send(controller, {
            type: 'step_start',
            step: {
              agent: 'critic',
              label: `Critic reviewing document (pass ${iteration}/${maxCriticIterations})…`,
              status: 'running',
              iteration,
            },
          }, streamState);

          const previousCriticism = criticHistory.at(-1);
          const criticism = await runCritic(
            model as ModelId,
            plan,
            fullDocument,
            iteration,
            previousCriticism
          );
          assertConnected(signal, streamState);
          criticHistory.push(criticism);
          const activeIssueCount = criticism.issues.filter((issue) => issue.status !== 'resolved').length;

          send(controller, {
            type: 'step_done',
            step: {
              agent: 'critic',
              label: `Critic done — score ${criticism.overallScore}/10, ${activeIssueCount} active / ${criticism.issues.length} findings`,
              status: 'done',
              iteration,
              output: JSON.stringify(criticism),
            },
          }, streamState);

          // Stop early if quality is already high
          if (criticism.overallScore >= 8 && criticism.issues.length === 0) {
            send(controller, {
              type: 'step_start',
              step: { agent: 'fixer', label: 'No issues found — skipping fixer', status: 'running' },
            }, streamState);
            send(controller, {
              type: 'step_done',
              step: { agent: 'fixer', label: 'No issues found — skipping fixer', status: 'done' },
            }, streamState);
            break;
          }

          // Fixer — go through each section
          const sections = splitDocumentIntoSections(fullDocument, plan);
          const revisedSections: Record<string, string> = {};

          for (const [si, section] of plan.sections.entries()) {
            const sectionContent = sections[section.title] ?? sectionContents[si] ?? '';

            send(controller, {
              type: 'step_start',
              step: {
                agent: 'fixer',
                label: `Fixing section ${si + 1}/${plan.sections.length}: "${section.title}"`,
                status: 'running',
                iteration,
                sectionIndex: si,
                sectionTitle: section.title,
              },
            }, streamState);

            const fixed = await runFixer(
              model as ModelId,
              plan,
              section,
              sectionContent,
              criticism.issues
            );
            assertConnected(signal, streamState);
            revisedSections[section.title] = fixed;

            send(controller, {
              type: 'step_done',
              step: {
                agent: 'fixer',
                label: `Fixed section ${si + 1}/${plan.sections.length}: "${section.title}"`,
                status: 'done',
                iteration,
                sectionIndex: si,
                sectionTitle: section.title,
              },
            }, streamState);
          }

          // Rebuild document from fixed sections
          fullDocument = `# ${plan.title}\n\n> Artifact kind: ${plan.kind} | Scale: ${plan.scale}${plan.tableMode ? ' | Table mode: enabled' : ''}${outputTarget ? ` | Output target: ${outputTarget.toUpperCase()}` : ''}\n\n`;
          for (const section of plan.sections) {
            fullDocument += (revisedSections[section.title] ?? sections[section.title] ?? '') + '\n\n';
          }

          send(controller, { type: 'content_chunk', document: fullDocument }, streamState);
        }

        // ─── QA ───────────────────────────────────────────────────────────────
        send(controller, {
          type: 'step_start',
          step: { agent: 'qa', label: 'Final quality check…', status: 'running' },
        }, streamState);

        const qa = await runQA(model as ModelId, plan, fullDocument, criticHistory);
        assertConnected(signal, streamState);

        send(controller, {
          type: 'step_done',
          step: {
            agent: 'qa',
            label: `QA done — ${qa.verdict === 'approved' ? 'Approved' : 'Needs revision'} (${qa.score}/10)`,
            status: 'done',
            output: JSON.stringify(qa),
          },
          qa,
          document: fullDocument,
        }, streamState);

        // ─── Done ─────────────────────────────────────────────────────────────
        send(controller, { type: 'done', document: fullDocument, plan, qa }, streamState);
      } catch (err) {
        if (!(err instanceof GenerationCancelledError)) {
          send(controller, { type: 'error', error: toPublicError(err) }, streamState);
        }
      } finally {
        clearInterval(heartbeat);
        if (!streamState.closed) {
          try {
            controller.close();
          } catch {
            // The browser may have already closed the stream.
          }
          streamState.closed = true;
        }
      }
    },
    cancel() {
      // The request signal is checked between model calls; this hook prevents
      // additional writes if the browser tab closes while generation is running.
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  });
}
