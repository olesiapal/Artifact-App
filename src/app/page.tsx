'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Activity,
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Clock3,
  FileText,
  Loader2,
  Pause,
  Play,
  Plus,
  Square,
  Trash2,
} from 'lucide-react';
import ModelSelector from '@/components/ModelSelector';
import AgentLog from '@/components/AgentLog';
import MarkdownActions from '@/components/MarkdownActions';
import type { ModelId, AgentStep, PlannerOutput, QAOutput, GenerateSSEEvent, OutputTarget } from '@/types';

const MarkdownViewer = dynamic(() => import('@/components/MarkdownViewer'), { ssr: false });

const JOB_STORAGE_KEY = 'artifact-generator-jobs-v1';

type QueueJobStatus = 'queued' | 'running' | 'done' | 'error' | 'stopped';

interface QueueJob {
  id: string;
  prompt: string;
  model: ModelId;
  maxIterations: number;
  outputTarget: OutputTarget;
  status: QueueJobStatus;
  createdAt: number;
  updatedAt: number;
  steps: AgentStep[];
  docContent: string;
  plan: PlannerOutput | null;
  qa: QAOutput | null;
  error: string;
  savedFile?: string;
}

export default function Home() {
  const [model, setModel] = useState<ModelId>('claude-sonnet-4-6');
  const [prompt, setPrompt] = useState('');
  const [maxIterations, setMaxIterations] = useState(2);
  const [outputTarget, setOutputTarget] = useState<OutputTarget>(null);
  const [jobs, setJobs] = useState<QueueJob[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'log' | 'preview'>('log');
  const [queuePaused, setQueuePaused] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const processingRef = useRef(false);
  const runningJobIdRef = useRef<string | null>(null);
  const stepCounterRef = useRef(0);
  const loadedRef = useRef(false);

  useEffect(() => {
    queueMicrotask(() => {
      try {
        const raw = window.localStorage.getItem(JOB_STORAGE_KEY);
        if (!raw) return;
        const restored = JSON.parse(raw) as QueueJob[];
        const normalized = restored.map((job) => ({
          ...job,
          outputTarget: job.outputTarget ?? null,
          status: job.status === 'running' ? 'stopped' : job.status,
          error: job.status === 'running' ? 'Generation was interrupted when the app was closed or restarted.' : job.error,
        }));
        setJobs(normalized);
        setSelectedJobId(normalized[0]?.id ?? null);
      } catch {
        // Ignore broken local history.
      } finally {
        loadedRef.current = true;
      }
    });
  }, []);

  useEffect(() => {
    if (!loadedRef.current) return;
    window.localStorage.setItem(JOB_STORAGE_KEY, JSON.stringify(jobs.slice(0, 30)));
  }, [jobs]);

  const selectedJob = useMemo(
    () => jobs.find((job) => job.id === selectedJobId) ?? jobs[0] ?? null,
    [jobs, selectedJobId]
  );
  const runningJob = useMemo(() => jobs.find((job) => job.status === 'running') ?? null, [jobs]);
  const queuedCount = jobs.filter((job) => job.status === 'queued').length;
  const isGenerating = Boolean(runningJob);

  const updateJob = useCallback((jobId: string, updater: Partial<QueueJob> | ((job: QueueJob) => QueueJob)) => {
    setJobs((prev) =>
      prev.map((job) => {
        if (job.id !== jobId) return job;
        if (typeof updater === 'function') return updater(job);
        return { ...job, ...updater, updatedAt: Date.now() };
      })
    );
  }, []);

  const genStepId = useCallback((jobId: string) => {
    stepCounterRef.current += 1;
    return `${jobId}-step-${stepCounterRef.current}`;
  }, []);

  const addStep = useCallback(
    (jobId: string, step: Partial<AgentStep>) => {
      const id = genStepId(jobId);
      updateJob(jobId, (job) => ({
        ...job,
        updatedAt: Date.now(),
        steps: [
          ...job.steps,
          { id, agent: 'planner', label: '', status: 'running', ...step } as AgentStep,
        ],
      }));
    },
    [genStepId, updateJob]
  );

  const updateLastStep = useCallback(
    (jobId: string, agentName: AgentStep['agent'], patch: Partial<AgentStep>) => {
      updateJob(jobId, (job) => {
        const idx = [...job.steps]
          .reverse()
          .findIndex((step) => step.agent === agentName && step.status === 'running');
        if (idx === -1) return job;
        const realIdx = job.steps.length - 1 - idx;
        const steps = [...job.steps];
        steps[realIdx] = { ...steps[realIdx], ...patch };
        return { ...job, updatedAt: Date.now(), steps };
      });
    },
    [updateJob]
  );

  const handleSSEEvent = useCallback(
    (jobId: string, event: GenerateSSEEvent) => {
      if (event.type === 'ping') return;
      if (event.type === 'step_start' && event.step) {
        addStep(jobId, { ...event.step, status: 'running' });
      }
      if (event.type === 'step_done' && event.step) {
        updateLastStep(jobId, event.step.agent as AgentStep['agent'], { ...event.step, status: 'done' });
        updateJob(jobId, (job) => ({
          ...job,
          updatedAt: Date.now(),
          plan: event.plan ?? job.plan,
          docContent: event.document ?? job.docContent,
          qa: event.qa ?? job.qa,
        }));
      }
      if (event.type === 'step_error' && event.step) {
        updateLastStep(jobId, event.step.agent as AgentStep['agent'], { status: 'error', error: event.error });
      }
      if (event.type === 'content_chunk' && event.document) {
        updateJob(jobId, { docContent: event.document });
      }
      if (event.type === 'done') {
        updateJob(jobId, {
          status: 'done',
          docContent: event.document ?? '',
          plan: event.plan ?? null,
          qa: event.qa ?? null,
          error: '',
        });
        setActiveTab('preview');
      }
      if (event.type === 'error') {
        updateJob(jobId, { status: 'error', error: event.error ?? 'Unknown error' });
        setQueuePaused(true);
      }
    },
    [addStep, updateJob, updateLastStep]
  );

  const saveGeneratedDocument = useCallback(
    async (jobId: string, document: string, plan: PlannerOutput | null) => {
      if (!document || !plan) return;
      try {
        const res = await fetch(new URL('/api/save', window.location.origin), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ markdown: document, title: plan.title }),
        });
        const data = (await res.json()) as { filename?: string; error?: string };
        if (!res.ok || !data.filename) throw new Error(data.error ?? 'Auto-save failed');
        updateJob(jobId, { savedFile: data.filename });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Auto-save failed';
        updateJob(jobId, (job) => ({
          ...job,
          updatedAt: Date.now(),
          error: job.error || `Generated, but auto-save failed: ${message}`,
        }));
      }
    },
    [updateJob]
  );

  const processJob = useCallback(
    async (job: QueueJob) => {
      if (processingRef.current) return;
      processingRef.current = true;
      runningJobIdRef.current = job.id;
      stepCounterRef.current = 0;

      const controller = new AbortController();
      abortRef.current = controller;
      let finalDocument = '';
      let finalPlan: PlannerOutput | null = null;

      updateJob(job.id, {
        status: 'running',
        steps: [],
        docContent: '',
        plan: null,
        qa: null,
        error: '',
        savedFile: undefined,
      });
      setSelectedJobId(job.id);
      setActiveTab('log');

      try {
        const res = await fetch('/api/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: job.model,
            prompt: job.prompt,
            maxCriticIterations: job.maxIterations,
            outputTarget: job.outputTarget,
          }),
          signal: controller.signal,
        });

        if (!res.ok || !res.body) throw new Error('Request failed');

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let terminalEventReceived = false;
        let completed = false;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            const raw = line.slice(6).trim();
            if (!raw) continue;

            let event: GenerateSSEEvent;
            try {
              event = JSON.parse(raw);
            } catch {
              continue;
            }

            if (event.document) finalDocument = event.document;
            if (event.plan) finalPlan = event.plan;
            if (event.type === 'done' || event.type === 'error') terminalEventReceived = true;
            if (event.type === 'done') completed = true;
            handleSSEEvent(job.id, event);
          }
        }

        if (!terminalEventReceived && !controller.signal.aborted) {
          throw new Error('Generation stream ended before completion. Click Continue after the server or API issue is fixed.');
        }

        if (completed && finalDocument && finalPlan && !controller.signal.aborted) {
          await saveGeneratedDocument(job.id, finalDocument, finalPlan);
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          updateJob(job.id, {
            status: 'stopped',
            error: 'Generation was stopped. Click Continue to run this idea again.',
          });
          setQueuePaused(true);
          return;
        }
        const msg = err instanceof Error ? err.message : String(err);
        updateJob(job.id, { status: 'error', error: msg });
        setQueuePaused(true);
      } finally {
        abortRef.current = null;
        runningJobIdRef.current = null;
        processingRef.current = false;
      }
    },
    [handleSSEEvent, saveGeneratedDocument, updateJob]
  );

  useEffect(() => {
    if (processingRef.current || queuePaused) return;
    const nextJob = jobs.find((job) => job.status === 'queued');
    if (nextJob) {
      processingRef.current = true;
      queueMicrotask(() => {
        processingRef.current = false;
        void processJob(nextJob);
      });
    }
  }, [jobs, processJob, queuePaused]);

  function enqueueCurrentPrompt() {
    const now = Date.now();
    const job: QueueJob = {
      id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
      prompt,
      model,
      maxIterations,
      outputTarget,
      status: 'queued',
      createdAt: now,
      updatedAt: now,
      steps: [],
      docContent: '',
      plan: null,
      qa: null,
      error: '',
    };

    setJobs((prev) => [job, ...prev]);
    setSelectedJobId(job.id);
    setQueuePaused(false);
    setPrompt('');
  }

  function stopCurrentJob() {
    abortRef.current?.abort();
  }

  function continueJob(jobId: string) {
    updateJob(jobId, {
      status: 'queued',
      error: '',
      steps: [],
      docContent: '',
      plan: null,
      qa: null,
      savedFile: undefined,
    });
    setSelectedJobId(jobId);
    setQueuePaused(false);
  }

  function resumeQueue() {
    setQueuePaused(false);
  }

  function clearFinishedJobs() {
    setJobs((prev) => prev.filter((job) => job.status === 'queued' || job.status === 'running'));
    setSelectedJobId((current) => {
      const remaining = jobs.filter((job) => job.status === 'queued' || job.status === 'running');
      return remaining.some((job) => job.id === current) ? current : remaining[0]?.id ?? null;
    });
  }

  const selectedTitle = selectedJob ? getJobTitle(selectedJob) : '';
  const selectedSteps = selectedJob?.steps ?? [];
  const selectedDoc = selectedJob?.docContent ?? '';
  const canShowActions = selectedJob?.status === 'done' && selectedJob.plan && selectedJob.docContent;

  return (
    <div className="min-h-screen bg-zinc-950 text-white">
      <header className="border-b border-white/8 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-emerald-600 flex items-center justify-center text-sm font-bold select-none">
            <FileText size={16} />
          </div>
          <div>
            <h1 className="text-sm font-semibold text-white">Artifact Generator</h1>
            <p className="text-xs text-gray-500">Queued multi-agent document creation</p>
          </div>
        </div>
        <div className="flex items-center gap-4 text-xs">
          {queuedCount > 0 && (
            <div className="flex items-center gap-2 text-gray-400">
              <Clock3 size={14} />
              {queuedCount} queued
            </div>
          )}
          {isGenerating && (
            <div className="flex items-center gap-2 text-emerald-400">
              <Loader2 size={14} className="animate-spin" />
              Generating…
            </div>
          )}
          {queuePaused && !isGenerating && (
            <div className="flex items-center gap-2 text-amber-300">
              <Pause size={14} />
              Queue paused
            </div>
          )}
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 py-6 grid grid-cols-1 xl:grid-cols-[400px_1fr] gap-6">
        <div className="space-y-5">
          <section className="rounded-lg border border-white/10 bg-white/3 p-4 space-y-3">
            <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider">Model</h2>
            <ModelSelector value={model} onChange={setModel} disabled={false} />
          </section>

          <section className="rounded-lg border border-white/10 bg-white/3 p-4 space-y-3">
            <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
              Topic & Instructions
            </h2>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={`Describe the artifact, topic, audience, format, and constraints.\n\nAdd several ideas to the queue; they will run one by one.`}
              rows={7}
              className="w-full bg-black/30 border border-white/10 rounded-lg px-3 py-2.5 text-sm text-gray-200 placeholder:text-gray-600 resize-none focus:outline-none focus:border-emerald-500/60 transition-colors"
            />
            <div className="flex items-center gap-3">
              <label className="text-xs text-gray-500 shrink-0">Critic passes:</label>
              <input
                type="range"
                min={0}
                max={3}
                value={maxIterations}
                onChange={(e) => setMaxIterations(Number(e.target.value))}
                className="flex-1 accent-emerald-500"
              />
              <span className="text-xs text-emerald-300 w-4">{maxIterations}</span>
            </div>
            <p className="text-xs text-gray-600">
              {maxIterations === 0 ? 'Critic/fixer loop is disabled; final QA still runs.' : 'More passes = higher quality, longer runtime'}
            </p>
            <div className="border-t border-white/8 pt-3">
              <p className="mb-2 text-xs font-semibold text-gray-500 uppercase tracking-wider">Output target</p>
              <div className="grid grid-cols-2 gap-2">
                <TargetCheckbox
                  label="DOCX"
                  checked={outputTarget === 'docx'}
                  onChange={() => setOutputTarget(outputTarget === 'docx' ? null : 'docx')}
                />
                <TargetCheckbox
                  label="EXCEL"
                  checked={outputTarget === 'excel'}
                  onChange={() => setOutputTarget(outputTarget === 'excel' ? null : 'excel')}
                />
              </div>
            </div>
          </section>

          <div className="grid grid-cols-1 gap-2">
            <button
              onClick={enqueueCurrentPrompt}
              className="w-full py-3.5 rounded-lg font-semibold text-sm transition-all flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-500/50 shadow-lg shadow-emerald-950/30"
            >
              <Plus size={16} />
              Add to Queue
            </button>

            {isGenerating && (
              <button
                onClick={stopCurrentJob}
                className="w-full py-2.5 rounded-lg font-semibold text-sm transition-all flex items-center justify-center gap-2 bg-red-600/80 hover:bg-red-600 text-white border border-red-500/40"
              >
                <Square size={15} fill="currentColor" />
                Stop Current
              </button>
            )}

            {queuePaused && queuedCount > 0 && !isGenerating && (
              <button
                onClick={resumeQueue}
                className="w-full py-2.5 rounded-lg font-semibold text-sm transition-all flex items-center justify-center gap-2 border border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/15"
              >
                <Play size={15} />
                Continue Queue
              </button>
            )}
          </div>

          <section className="rounded-lg border border-white/10 bg-white/3 overflow-hidden">
            <div className="px-4 py-3 border-b border-white/8 flex items-center justify-between gap-3">
              <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider">History & Queue</h2>
              {jobs.some((job) => job.status === 'done' || job.status === 'error' || job.status === 'stopped') && (
                <button
                  onClick={clearFinishedJobs}
                  className="text-gray-500 hover:text-red-300 transition-colors"
                  title="Clear finished history"
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>

            <div className="max-h-[430px] overflow-y-auto">
              {jobs.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-gray-600">
                  No queued or generated artifacts yet.
                </div>
              ) : (
                jobs.map((job) => (
                  <button
                    key={job.id}
                    type="button"
                    onClick={() => setSelectedJobId(job.id)}
                    className={`w-full px-4 py-3 border-b border-white/8 text-left hover:bg-white/5 transition-colors ${
                      selectedJob?.id === job.id ? 'bg-white/5' : ''
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <StatusIcon status={job.status} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-gray-200 truncate">{getJobTitle(job)}</p>
                          <span className={`text-[10px] uppercase font-semibold ${statusTextColor(job.status)}`}>
                            {job.status}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-gray-500 line-clamp-2">
                          {job.prompt || 'No prompt provided'}
                        </p>
                        <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-gray-600">
                          <span>
                            {job.model} · {job.maxIterations === 0 ? 'critic off' : `${job.maxIterations} pass${job.maxIterations === 1 ? '' : 'es'}`}
                            {job.outputTarget ? ` · ${job.outputTarget.toUpperCase()}` : ''}
                          </span>
                          <span>{formatTime(job.updatedAt)}</span>
                        </div>
                        {job.savedFile && (
                          <p className="mt-1 text-[10px] text-emerald-400 truncate">Saved: {job.savedFile}</p>
                        )}
                        {(job.status === 'error' || job.status === 'stopped') && (
                          <div className="mt-2 flex items-center justify-between gap-2">
                            <p className="text-[10px] text-red-300 truncate">{job.error}</p>
                            <span
                              onClick={(event) => {
                                event.stopPropagation();
                                continueJob(job.id);
                              }}
                              className="shrink-0 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/20"
                            >
                              Continue
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </section>

          {canShowActions && selectedJob.plan && (
            <MarkdownActions
              plan={selectedJob.plan}
              document={selectedJob.docContent}
              qa={selectedJob.qa}
              onSaved={(filename) => updateJob(selectedJob.id, { savedFile: filename })}
            />
          )}
        </div>

        <div className="rounded-lg border border-white/10 bg-white/3 overflow-hidden flex flex-col min-h-[600px]">
          <div className="flex border-b border-white/8">
            {(['log', 'preview'] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`px-5 py-3 text-xs font-semibold uppercase tracking-wider transition-colors flex items-center gap-2 ${
                  activeTab === tab
                    ? 'text-emerald-300 border-b-2 border-emerald-500'
                    : 'text-gray-500 hover:text-gray-300'
                }`}
              >
                {tab === 'log' ? <Activity size={14} /> : <BookOpen size={14} />}
                {tab === 'log' ? 'Agent Log' : 'Document Preview'}
              </button>
            ))}
            {selectedJob && (
              <div className="ml-auto px-4 py-3 flex items-center min-w-0">
                <span className="text-xs text-gray-600 truncate max-w-xs">{selectedTitle}</span>
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-5">
            {activeTab === 'log' ? (
              <div className="space-y-3">
                {!selectedJob && (
                  <EmptyState text="Add an idea to the queue to start generating." />
                )}
                {selectedJob && selectedSteps.length === 0 && selectedJob.status !== 'running' && (
                  <EmptyState text="This queued idea has not started yet." />
                )}
                {selectedJob && selectedSteps.length === 0 && selectedJob.status === 'running' && (
                  <EmptyState text="Starting planner..." loading />
                )}
                <AgentLog steps={selectedSteps} />
                {selectedJob?.error && (
                  <div className="mt-4 p-4 rounded-lg border border-red-500/30 bg-red-500/10 text-red-300 text-sm">
                    <p className="font-semibold mb-1">Error</p>
                    <p className="text-xs font-mono whitespace-pre-wrap">{selectedJob.error}</p>
                  </div>
                )}
              </div>
            ) : (
              <div>
                {!selectedDoc ? (
                  <EmptyState text="Document preview will appear here as this job generates." />
                ) : (
                  <MarkdownViewer content={selectedDoc} />
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function TargetCheckbox({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label
      className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
        checked
          ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-200'
          : 'border-white/10 bg-black/20 text-gray-400 hover:border-white/20 hover:text-gray-300'
      }`}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="h-3.5 w-3.5 accent-emerald-500"
      />
      {label}
    </label>
  );
}

function EmptyState({ text, loading = false }: { text: string; loading?: boolean }) {
  return (
    <div className="flex flex-col items-center justify-center h-64 text-center">
      <div className="w-12 h-12 rounded-lg border border-white/10 bg-white/5 flex items-center justify-center mb-4 text-gray-500">
        {loading ? <Loader2 size={22} className="animate-spin" /> : <FileText size={22} />}
      </div>
      <p className="text-gray-500 text-sm">{text}</p>
    </div>
  );
}

function StatusIcon({ status }: { status: QueueJobStatus }) {
  if (status === 'running') return <Loader2 size={15} className="mt-0.5 text-emerald-400 animate-spin shrink-0" />;
  if (status === 'done') return <CheckCircle2 size={15} className="mt-0.5 text-green-400 shrink-0" />;
  if (status === 'error') return <AlertCircle size={15} className="mt-0.5 text-red-400 shrink-0" />;
  if (status === 'stopped') return <Square size={14} className="mt-0.5 text-amber-300 shrink-0" />;
  return <Clock3 size={15} className="mt-0.5 text-gray-500 shrink-0" />;
}

function statusTextColor(status: QueueJobStatus) {
  if (status === 'running') return 'text-emerald-300';
  if (status === 'done') return 'text-green-300';
  if (status === 'error') return 'text-red-300';
  if (status === 'stopped') return 'text-amber-300';
  return 'text-gray-500';
}

function getJobTitle(job: QueueJob) {
  if (job.plan?.title) return job.plan.title;
  const firstLine = job.prompt.split('\n').find((line) => line.trim())?.trim();
  return firstLine ? firstLine.slice(0, 90) : 'Untitled artifact';
}

function formatTime(value: number) {
  return new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    month: 'short',
    day: 'numeric',
  }).format(new Date(value));
}
