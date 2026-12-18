// Document Q&A (local RAG): chunk → embed (local Ollama) → IndexedDB → cosine search → answer with citations.
import { chat } from '../ollama';
import { loadWorkflow, saveWorkflow, listWorkflows } from '../google';
import { chunkDocument, docKind, type ChunkOpts } from './chunk';
import { embedDocuments, embedQuery, EMBED_MODEL } from './embed';
import * as store from './store';

export * from './chunk';
export * from './vector';
export { embedDocuments, embedQuery, EMBED_MODEL } from './embed';
export * from './store';

export type AddResult = { kb: store.KnowledgeBase; doc: store.DocRecord };

/** Chunk, embed and store a document. Creates the knowledge base if needed. */
export async function addDocument(kbName: string, name: string, text: string, opts: ChunkOpts & { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {}): Promise<AddResult> {
  const kb = await store.createKb(kbName, EMBED_MODEL);
  const chunks = chunkDocument(text, name, opts);
  if (!chunks.length) throw new Error(`"${name}" has no text to add`);
  const vectors = await embedDocuments(chunks.map((c) => (c.heading ? `${c.heading}\n${c.text}` : c.text)), { model: kb.model, signal: opts.signal, onProgress: opts.onProgress });
  const doc = await store.putDocument(kb, name, text.length, chunks.map((c, i) => ({ ...c, vector: vectors[i] })));
  return { kb, doc };
}

/** Read a File picked by the owner as text: text files directly, PDFs via pdf.js, images via offline OCR. */
export async function readFileText(file: File): Promise<string> {
  const k = docKind(file.name, file.type);
  if (k === 'pdf') return (await import('./extract')).pdfText(file);
  if (/^image\/(png|jpe?g|webp|bmp|gif)$/i.test(file.type) || /\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name)) return (await import('./extract')).imageText(file);
  if (k === 'unsupported') throw new Error(`${file.name}: only text, PDF and image files (.txt, .md, .csv, .json, .html, .pdf, .png, .jpg…) can be added`);
  const t = await file.text();
  return /\.html?$/i.test(file.name) ? t.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ') : t;
}

async function requireKb(kbName: string) {
  const kb = await store.getKb(kbName);
  if (!kb) throw new Error(`No knowledge base named "${kbName}". Add a document to it first.`);
  return kb;
}

export async function search(kbName: string, query: string, k = 4, signal?: AbortSignal, minScore = 0.3): Promise<store.SearchHit[]> {
  const kb = await requireKb(kbName);
  return store.searchKb(kb.id, await embedQuery(query, { model: kb.model, signal }), k, minScore);
}

/** Numbered context block; citation [n] maps to hits[n-1]. */
export function formatHits(hits: store.SearchHit[], maxChars = 1200): string {
  return hits.map((h, i) => `[${i + 1}] ${h.source}${h.heading ? ' › ' + h.heading : ''} (chunk ${h.index + 1}, score ${h.score.toFixed(2)})\n${h.text.slice(0, maxChars)}`).join('\n\n');
}
export const sourcesList = (hits: store.SearchHit[]) => hits.map((h, i) => `[${i + 1}] ${h.source}${h.heading ? ' › ' + h.heading : ''}, chunk ${h.index + 1}`).join('\n');

export async function ask(kbName: string, question: string, model: string, opts: { k?: number; signal?: AbortSignal; system?: string } = {}): Promise<{ answer: string; hits: store.SearchHit[] }> {
  if (!model) throw new Error('Pick a model');
  const hits = await search(kbName, question, opts.k ?? 4, opts.signal);
  if (!hits.length) return { answer: `I couldn't find anything about that in "${kbName}".`, hits };
  const system = opts.system || 'Answer only from the numbered sources below. Cite them like [1] or [2] after the facts they support. If the sources do not contain the answer, say you do not know.';
  const answer = await chat(model, [
    { role: 'system', content: `${system}\n\nSources:\n${formatHits(hits)}` },
    { role: 'user', content: question },
  ], opts.signal);
  return { answer: `${answer.trim()}\n\nSources:\n${sourcesList(hits)}`, hits };
}

// ---- Optional Drive export/import (owner signs in; file goes to the GP Flow Drive folder) ----
export const KB_FILE_PREFIX = 'kb-';
export const KB_FORMAT = 'gpflow-kb/v1';
const kbFileName = (name: string) => `${KB_FILE_PREFIX}${name.replace(/[^\w .-]+/g, '_')}.json`;

export async function exportKbToDrive(kbName: string): Promise<string> {
  const kb = await requireKb(kbName);
  const [docs, chunks] = await Promise.all([store.listDocs(kb.id), store.getChunks(kb.id)]);
  const name = kbFileName(kb.name);
  const existing = (await listWorkflows()).find((f) => f.name === name);
  return saveWorkflow(name, { format: KB_FORMAT, kb, docs, chunks: chunks.map(({ kb: _k, ...c }) => c) }, existing?.id);
}
export async function listKbFilesOnDrive() {
  return (await listWorkflows()).filter((f) => f.name.startsWith(KB_FILE_PREFIX));
}
/** Import replaces a local knowledge base with the same name. */
export async function importKbFromDrive(fileId: string): Promise<store.KnowledgeBase> {
  const data = await loadWorkflow(fileId);
  if (data?.format !== KB_FORMAT) throw new Error('That Drive file is not a GP Flow knowledge base');
  const old = await store.getKb(data.kb.name);
  if (old) await store.deleteKb(old.id);
  const kb = await store.createKb(data.kb.name, data.kb.model || EMBED_MODEL);
  for (const d of data.docs as store.DocRecord[]) {
    const cs = (data.chunks as store.ChunkRecord[]).filter((c) => c.doc === d.id).map(({ index, heading, text, vector }) => ({ index, heading, text, vector }));
    await store.putDocument(kb, d.name, d.chars, cs, d.id, d.added);
  }
  return kb;
}
