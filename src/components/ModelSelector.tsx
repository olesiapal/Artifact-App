'use client';

import { MODELS } from '@/types';
import type { ModelId } from '@/types';

interface Props {
  value: ModelId;
  onChange: (id: ModelId) => void;
  disabled?: boolean;
}

const PROVIDER_LABELS = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google' };
const PROVIDER_COLORS = {
  anthropic: 'text-orange-400',
  openai: 'text-green-400',
  google: 'text-blue-400',
};

export default function ModelSelector({ value, onChange, disabled }: Props) {
  const grouped = MODELS.reduce(
    (acc, m) => {
      if (!acc[m.provider]) acc[m.provider] = [];
      acc[m.provider].push(m);
      return acc;
    },
    {} as Record<string, typeof MODELS>
  );

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      {(['anthropic', 'openai', 'google'] as const).map((provider) => (
        <div key={provider} className="space-y-1.5">
          <p className={`text-xs font-semibold uppercase tracking-wider ${PROVIDER_COLORS[provider]}`}>
            {PROVIDER_LABELS[provider]}
          </p>
          {(grouped[provider] ?? []).map((model) => (
            <button
              key={model.id}
              onClick={() => !disabled && onChange(model.id)}
              disabled={disabled}
              className={`w-full text-left px-3 py-2 rounded-lg border transition-all text-sm ${
                value === model.id
                  ? 'border-emerald-500 bg-emerald-500/10 text-emerald-100'
                  : 'border-white/10 bg-white/5 text-gray-300 hover:border-white/25 hover:bg-white/10'
              } disabled:opacity-40 disabled:cursor-not-allowed`}
            >
              <span className="font-medium block leading-tight">{model.label}</span>
              <span className="text-xs text-gray-500">{model.description}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
