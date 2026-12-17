// Embeddings from the owner's local Ollama (nomic-embed-text). Uses the URL and Force-CPU settings from ../ollama.
import { getForceCpu, getOllamaUrl, unreachableMessage } from '../ollama';

export const EMBED_MODEL = 'nomic-embed-text';
// nomic-embed-text was trained with task prefixes; using them improves retrieval.
const DOC = 'search_document: ', QUERY = 'search_query: ';

async function embedRaw(inputs: string[], model: string, signal?: AbortSignal): Promise<number[][]> {
  const body = { model, input: inputs, truncate: true, ...(getForceCpu() ? { options: { num_gpu: 0 } } : {}) };
  let r: Response;
  try {
    r = await fetch(`${getOllamaUrl()}/api/embed`, { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch (e: any) {
    if (e?.name === 'AbortError') throw e;
    throw new Error(unreachableMessage());
  }
  const t = await r.text();
  if (r.status === 404 && /not found/i.test(t)) throw new Error(`The embedding model "${model}" is not installed. Run: ollama pull ${model}`);
  if (!r.ok) throw new Error(`Ollama ${r.status}: ${t.slice(0, 200)}`);
  const j = JSON.parse(t);
  if (!Array.isArray(j.embeddings) || j.embeddings.length !== inputs.length) throw new Error('Ollama returned no embeddings');
  return j.embeddings;
}

/** Embed document chunks in small batches (CPU friendly). `onProgress(done, total)`. */
export async function embedDocuments(texts: string[], opts: { model?: string; signal?: AbortSignal; batch?: number; onProgress?: (done: number, total: number) => void } = {}): Promise<number[][]> {
  const model = opts.model || EMBED_MODEL, batch = opts.batch ?? 8;
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += batch) {
    out.push(...(await embedRaw(texts.slice(i, i + batch).map((t) => DOC + t), model, opts.signal)));
    opts.onProgress?.(out.length, texts.length);
  }
  return out;
}

export async function embedQuery(q: string, opts: { model?: string; signal?: AbortSignal } = {}): Promise<number[]> {
  return (await embedRaw([QUERY + q], opts.model || EMBED_MODEL, opts.signal))[0];
}
