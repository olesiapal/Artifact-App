'use client';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Components } from 'react-markdown';

interface Props {
  content: string;
}

const components: Components = {
  h1: ({ children }) => (
    <h1 className="text-2xl font-bold text-white mt-8 mb-4 pb-2 border-b border-emerald-500/40">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="text-xl font-semibold text-emerald-100 mt-7 mb-3">{children}</h2>
  ),
  h3: ({ children }) => (
    <h3 className="text-base font-semibold text-cyan-300 mt-5 mb-2">{children}</h3>
  ),
  h4: ({ children }) => (
    <h4 className="text-sm font-semibold text-gray-200 mt-4 mb-1">{children}</h4>
  ),
  p: ({ children }) => (
    <p className="text-gray-300 leading-relaxed mb-4 text-sm">{children}</p>
  ),
  strong: ({ children }) => (
    <strong className="text-white font-semibold">{children}</strong>
  ),
  em: ({ children }) => (
    <em className="text-gray-200 italic">{children}</em>
  ),
  ul: ({ children }) => (
    <ul className="list-disc list-inside space-y-1 mb-4 text-gray-300 text-sm pl-2">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="list-decimal list-inside space-y-1 mb-4 text-gray-300 text-sm pl-2">{children}</ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="border-l-4 border-emerald-500 pl-4 italic text-gray-400 my-4 text-sm">
      {children}
    </blockquote>
  ),
  pre: ({ children }) => (
    <pre className="bg-black/40 rounded-lg p-4 overflow-x-auto my-4 border border-white/10 text-green-300 text-xs font-mono">
      {children}
    </pre>
  ),
  code: ({ children }) => (
    <code className="bg-white/10 text-cyan-300 px-1.5 py-0.5 rounded text-xs font-mono">{children}</code>
  ),
  table: ({ children }) => (
    <div className="overflow-x-auto my-6">
      <table className="w-full text-sm border-collapse">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-emerald-950/80">{children}</thead>,
  th: ({ children }) => (
    <th className="px-4 py-2.5 text-left text-xs font-semibold text-emerald-200 uppercase tracking-wide border border-white/10">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="px-4 py-2 text-gray-300 border border-white/8 text-sm">{children}</td>
  ),
  tr: ({ children }) => (
    <tr className="even:bg-white/3">{children}</tr>
  ),
  hr: () => <hr className="border-white/10 my-6" />,
};

export default function MarkdownViewer({ content }: Props) {
  return (
    <div className="prose-invert max-w-none">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  );
}
