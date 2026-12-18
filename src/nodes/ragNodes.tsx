// Document Q&A nodes (local RAG). Registered in types.tsx, run.ts and tools.ts.
import { useRef, useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import type { AFNode } from './types';
import type { NodeResult } from '../lib/run';
import type { ToolSpec } from '../lib/ollama';
import type { ToolCtx } from '../lib/tools';
import * as rag from '../lib/rag';

export const RAG_KINDS = {
  ragAdd: {
    title: 'Add document to knowledge base', group: 'AI', color: '#00695c', inputs: true,
    // text: what to add (default the incoming text). fileName: set by the file picker, or a name you choose.
    defaults: { kb: 'My notes', name: '', text: '{{input}}', chunkSize: '1000' },
  },
  ragAsk: {
    title: 'Ask knowledge base', group: 'AI', color: '#00695c', inputs: true,
    defaults: { kb: 'My notes', model: '', question: '{{input}}', topK: '4' },
  },
} as const;

export type RagKind = keyof typeof RAG_KINDS;
export const isRagKind = (t?: string): t is RagKind => !!t && t in RAG_KINDS;

function makeView(kind: RagKind) {
  const spec = RAG_KINDS[kind];
  return function RagNodeView({ data, selected }: NodeProps<AFNode>) {
    return (
      <div className={'af-node' + (selected ? ' selected' : '') + (data.run ? ' run-' + data.run : '')} style={{ borderTopColor: spec.color }}>
        {data.run && <span className={'af-run-dot ' + data.run} title={data.run} />}
        <Handle type="target" position={Position.Left} />
        <div className="af-node-group" style={{ color: spec.color }}>{spec.group} · Knowledge</div>
        <div className="af-node-label">{data.label}</div>
        <Handle type="source" position={Position.Right} />
      </div>
    );
  };
}
export const ragNodeTypes = { ragAdd: makeView('ragAdd'), ragAsk: makeView('ragAsk') };

export const RAG_HINTS: Record<RagKind, string> = {
  ragAdd: 'Splits the text into chunks, embeds them with nomic-embed-text on your local AI and stores them on this device. Use "Pick a file" to load a .txt or .md file into the node (PDF not yet).',
  ragAsk: 'Finds the best-matching chunks and answers with the chosen model, citing sources like [1]. Output ends with the source list.',
};
export const RAG_LABELS: Record<string, string> = { kb: 'Knowledge base', name: 'Document name', text: 'Text to add', chunkSize: 'Chunk size (characters)', question: 'Question', topK: 'Chunks to use (top-k)' };

/** File picker for the ragAdd config panel: reads the file in the browser and puts its text into the node. */
export function RagFilePicker({ onPick }: { onPick: (patch: Record<string, string>) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState('');
  return (
    <div>
      <input ref={ref} type="file" accept=".txt,.md,.markdown,.csv,.json,.html,.htm,.log,text/*,.pdf,application/pdf,image/png,image/jpeg,image/webp,image/bmp,image/gif" hidden
        onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
          try { setErr(''); onPick({ name: f.name, text: await rag.readFileText(f) }); } catch (x: any) { setErr(x?.message || String(x)); }
        }} />
      <button type="button" onClick={() => ref.current?.click()}>Pick a file…</button>
      {err && <div className="af-status">{err}</div>}
    </div>
  );
}

const int = (s: string | undefined, d: number, lo: number, hi: number) => Math.min(Math.max(parseInt(s || '', 10) || d, lo), hi);

/** Run one RAG node. `T` is run.ts's template for this node. Returns undefined if not a RAG node. */
export async function runRagNode(type: string | undefined, cfg: Record<string, string>, T: (s: string) => string, ctx: { signal: AbortSignal; notify: (m: string) => void }): Promise<Partial<NodeResult> | undefined> {
  if ((type === 'ragAdd' || type === 'ragAsk') && typeof indexedDB === 'undefined')
    throw new Error('Knowledge bases are kept in your browser: run this flow in the GP Flow app, not on the background runner.');
  switch (type) {
    case 'ragAdd': {
      const text = T(cfg.text || '{{input}}');
      if (!text.trim()) throw new Error('Nothing to add: connect a node with text, or pick a file');
      const name = T(cfg.name || '') || `Note ${new Date().toLocaleString()}`;
      const { doc, kb } = await rag.addDocument(T(cfg.kb || 'My notes'), name, text, { size: int(cfg.chunkSize, 1000, 200, 4000), signal: ctx.signal });
      return { output: `Added "${doc.name}" to "${kb.name}" (${doc.chunks} chunks).` };
    }
    case 'ragAsk': {
      const q = T(cfg.question || '{{input}}');
      if (!q.trim()) throw new Error('No question');
      const { answer } = await rag.ask(T(cfg.kb || 'My notes'), q, cfg.model, { k: int(cfg.topK, 4, 1, 12), signal: ctx.signal });
      return { output: answer };
    }
  }
  return undefined;
}

// ---- Agent tool: search_knowledge(query) ----
// Which knowledge base: the flow variable "knowledge_base" (set with a Set node) or "My notes".
export const SEARCH_KNOWLEDGE_TOOL: { spec: ToolSpec; run: (args: Record<string, any>, ctx: ToolCtx) => Promise<string> } = {
  spec: {
    type: 'function',
    function: {
      name: 'search_knowledge',
      description: "Search the owner's personal knowledge base (their saved documents and notes). Returns numbered passages with their source; cite them like [1].",
      parameters: { type: 'object', properties: {
        query: { type: 'string', description: 'What to look for, in plain words' },
        knowledge_base: { type: 'string', description: 'Optional knowledge base name' },
      }, required: ['query'] },
    },
  },
  run: async (a, ctx) => {
    const kb = String(a.knowledge_base || ctx.vars.knowledge_base || 'My notes');
    const hits = await rag.search(kb, String(a.query ?? ''), 4, ctx.signal);
    return hits.length ? rag.formatHits(hits, 800) : `Nothing relevant found in "${kb}".`;
  },
};
