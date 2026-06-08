'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, Loader2, Save } from 'lucide-react';
import type { PlannerOutput, QAOutput } from '@/types';

interface Props {
  plan: PlannerOutput;
  document: string;
  qa: QAOutput | null;
  onSaved?: (filename: string) => void;
}

export default function MarkdownActions({ plan, document, qa, onSaved }: Props) {
  const [loading, setLoading] = useState<'save' | 'copy' | null>(null);
  const [savedFile, setSavedFile] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stats = useMemo(() => getMarkdownStats(document), [document]);

  async function handleSave() {
    setLoading('save');
    setError(null);
    try {
      const res = await fetch(new URL('/api/save', window.location.origin), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markdown: document, title: plan.title }),
      });
      const data = await readJsonResponse<{ filename?: string; error?: string }>(res);
      if (!res.ok) throw new Error(data.error ?? `Save failed with HTTP ${res.status}`);
      if (data.error) throw new Error(data.error);
      if (!data.filename) throw new Error('Save response did not include a filename.');
      setSavedFile(data.filename);
      onSaved?.(data.filename);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setLoading(null);
    }
  }

  async function handleCopy() {
    setLoading('copy');
    setError(null);
    try {
      await navigator.clipboard.writeText(document);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Copy failed');
    } finally {
      setLoading(null);
    }
  }

  return (
    <div className="rounded-lg border border-white/10 bg-white/5 p-5 space-y-4">
      {qa && (
        <div
          className={`flex items-center gap-3 p-3 rounded-lg border ${
            qa.verdict === 'approved'
              ? 'border-green-500/30 bg-green-500/10'
              : 'border-amber-500/30 bg-amber-500/10'
          }`}
        >
          {qa.verdict === 'approved' ? (
            <CheckCircle2 size={20} className="text-green-300 shrink-0" />
          ) : (
            <AlertTriangle size={20} className="text-amber-300 shrink-0" />
          )}
          <div>
            <p className={`text-sm font-semibold ${qa.verdict === 'approved' ? 'text-green-300' : 'text-amber-300'}`}>
              QA Score: {qa.score}/10 — {qa.verdict === 'approved' ? 'Approved' : 'Needs Revision'}
            </p>
            <p className="text-xs text-gray-400 mt-0.5">{qa.feedback}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-3 gap-2 text-xs">
        <Stat label="Kind" value={plan.kind.replace('_', ' ')} />
        <Stat label="Words" value={stats.words.toLocaleString()} />
        <Stat label="Tables" value={String(stats.tables)} />
      </div>

      {plan.tableMode && (
        <div className="rounded-lg border border-cyan-500/20 bg-cyan-500/10 p-3 text-xs text-cyan-100">
          Table mode is on: the Markdown should contain visible tables plus CSV/JSON source-data blocks.
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 border-t border-white/8 pt-3">
        <button
          onClick={handleSave}
          disabled={loading !== null}
          className="flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 hover:border-green-500/40 text-sm text-gray-300 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {loading === 'save' ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
          <span>{loading === 'save' ? 'Saving...' : savedFile ? 'Saved' : 'Save MD'}</span>
        </button>

        <button
          onClick={handleCopy}
          disabled={loading !== null}
          className="flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 hover:border-emerald-500/40 text-sm text-gray-300 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {loading === 'copy' ? <Loader2 size={15} className="animate-spin" /> : <Copy size={15} />}
          <span>{copied ? 'Copied' : 'Copy MD'}</span>
        </button>
      </div>

      {savedFile && <p className="text-xs text-gray-500 truncate">Saved: {savedFile}</p>}
      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  );
}

async function readJsonResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    return { error: text || res.statusText || 'Invalid save response' } as T;
  }
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-white/10 bg-black/20 px-3 py-2">
      <p className="text-gray-500 uppercase tracking-wide">{label}</p>
      <p className="mt-1 font-semibold text-gray-200 capitalize truncate">{value}</p>
    </div>
  );
}

function getMarkdownStats(markdown: string) {
  const words = markdown.trim() ? markdown.trim().split(/\s+/).length : 0;
  const tables = markdown.split('\n').reduce(
    (count, line, index, lines) => {
      const isTableRow = /^\|.+\|$/.test(line.trim());
      const previousIsTableRow = index > 0 && /^\|.+\|$/.test(lines[index - 1].trim());
      return isTableRow && !previousIsTableRow ? count + 1 : count;
    },
    0
  );

  return { words, tables };
}
