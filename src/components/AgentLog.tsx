'use client';

import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Check,
  CheckCircle2,
  Loader2,
  Map,
  PenLine,
  Search,
  Wrench,
  X,
} from 'lucide-react';
import type { AgentStep, CriticOutput, QAOutput } from '@/types';

const AGENT_COLORS = {
  planner: 'text-purple-400 border-purple-500/40',
  writer: 'text-blue-400 border-blue-500/40',
  critic: 'text-amber-400 border-amber-500/40',
  fixer: 'text-green-400 border-green-500/40',
  qa: 'text-rose-400 border-rose-500/40',
};

const AGENT_ICONS = {
  planner: Map,
  writer: PenLine,
  critic: Search,
  fixer: Wrench,
  qa: CheckCircle2,
};

interface Props {
  steps: AgentStep[];
}

export default function AgentLog({ steps }: Props) {
  const [openSteps, setOpenSteps] = useState<Record<string, boolean>>({});

  if (steps.length === 0) return null;

  return (
    <div className="space-y-1.5">
      {steps.map((step) => {
        const color = AGENT_COLORS[step.agent] ?? 'text-gray-400 border-gray-500/40';
        const Icon = AGENT_ICONS[step.agent] ?? CheckCircle2;
        const hasDetails = Boolean(step.output);
        const isOpen = Boolean(openSteps[step.id]);

        return (
          <div key={step.id} className="rounded-lg border border-white/8 bg-white/3 overflow-hidden">
            <button
              type="button"
              onClick={() => hasDetails && setOpenSteps((prev) => ({ ...prev, [step.id]: !prev[step.id] }))}
              disabled={!hasDetails}
              className={`w-full flex items-center gap-3 px-3 py-2 text-left ${
                step.status === 'running' ? 'bg-white/5' : ''
              } ${hasDetails ? 'hover:bg-white/5 cursor-pointer' : 'cursor-default'}`}
              title={hasDetails ? 'Show details' : undefined}
            >
              {hasDetails ? (
                isOpen ? (
                  <ChevronDown size={14} className="shrink-0 text-gray-500" />
                ) : (
                  <ChevronRight size={14} className="shrink-0 text-gray-500" />
                )
              ) : (
                <span className="w-3.5 shrink-0" />
              )}
              <Icon size={15} className={`shrink-0 ${color.split(' ')[0]}`} />
              <span className={`text-xs font-medium shrink-0 ${color.split(' ')[0]} w-14`}>
                {step.agent.toUpperCase()}
              </span>
              <span className="text-xs text-gray-300 flex-1 truncate">{step.label}</span>
              {step.status === 'running' && (
                <Loader2 size={14} className="shrink-0 text-emerald-400 animate-spin" />
              )}
              {step.status === 'done' && <Check size={14} className="text-green-400 shrink-0" />}
              {step.status === 'error' && <X size={14} className="text-red-400 shrink-0" />}
            </button>
            {hasDetails && isOpen && <StepDetails step={step} />}
          </div>
        );
      })}
    </div>
  );
}

function StepDetails({ step }: { step: AgentStep }) {
  if (step.agent === 'critic') {
    const output = parseJson<CriticOutput>(step.output);
    if (!output) return <RawOutput output={step.output} />;

    return (
      <div className="border-t border-white/8 px-4 py-3 bg-black/20 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-semibold text-amber-300">Critic pass {step.iteration ?? '-'}</p>
          <p className="text-xs text-gray-500">Score {output.overallScore}/10</p>
        </div>
        <p className="text-xs text-gray-400 leading-relaxed">{output.summary}</p>
        {output.issues.length > 0 ? (
          <div className="space-y-2">
            {output.issues.map((issue, index) => (
              <div key={`${issue.section}-${index}`} className="rounded-lg border border-white/10 bg-white/5 p-3">
                <div className="flex items-center gap-2 mb-1">
                  <span className={`text-[10px] uppercase font-semibold ${severityColor(issue.severity)}`}>
                    {issue.severity}
                  </span>
                  {issue.status && (
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] uppercase font-semibold ${statusColor(issue.status)}`}
                    >
                      {issue.status.replace('_', ' ')}
                    </span>
                  )}
                  <span className="text-xs text-gray-500 truncate">{issue.section || 'Overall document'}</span>
                </div>
                <p className="text-xs text-gray-300 leading-relaxed">{issue.issue}</p>
                {issue.previousIssue && (
                  <p className="mt-2 text-[11px] text-gray-500 leading-relaxed">
                    Previous: {issue.previousIssue}
                  </p>
                )}
                {issue.resolutionNote && (
                  <p className="mt-1 text-[11px] text-gray-400 leading-relaxed">
                    Note: {issue.resolutionNote}
                  </p>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-gray-500">No issues reported.</p>
        )}
      </div>
    );
  }

  if (step.agent === 'qa') {
    const output = parseJson<QAOutput>(step.output);
    if (!output) return <RawOutput output={step.output} />;

    return (
      <div className="border-t border-white/8 px-4 py-3 bg-black/20">
        <div className="flex items-center justify-between gap-3 mb-2">
          <p className="text-xs font-semibold text-rose-300">Final QA</p>
          <p className="text-xs text-gray-500">{output.verdict} · {output.score}/10</p>
        </div>
        <p className="text-xs text-gray-300 leading-relaxed">{output.feedback}</p>
      </div>
    );
  }

  return <RawOutput output={step.output} />;
}

function RawOutput({ output }: { output?: string }) {
  return (
    <pre className="border-t border-white/8 px-4 py-3 bg-black/30 text-xs text-gray-400 overflow-x-auto whitespace-pre-wrap">
      {output}
    </pre>
  );
}

function parseJson<T>(value?: string): T | null {
  if (!value) return null;
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

function severityColor(severity: string) {
  if (severity === 'high') return 'text-red-300';
  if (severity === 'medium') return 'text-amber-300';
  return 'text-gray-400';
}

function statusColor(status: string) {
  if (status === 'resolved') return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300';
  if (status === 'partially_resolved') return 'border-sky-500/40 bg-sky-500/10 text-sky-300';
  if (status === 'unresolved') return 'border-red-500/40 bg-red-500/10 text-red-300';
  return 'border-white/15 bg-white/8 text-gray-300';
}
