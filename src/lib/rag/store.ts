// Vector store in the browser's IndexedDB: knowledge bases, documents and embedded chunks.
// Data stays on this device; Drive export (./index.ts) is opt-in.
import { topK } from './vector';

export type KnowledgeBase = { id: string; name: string; model: string; created: number; updated: number };
export type DocRecord = { id: string; kb: string; name: string; added: number; chars: number; chunks: number };
export type ChunkRecord = { id: string; kb: string; doc: string; source: string; index: number; heading?: string; text: string; vector: number[] };
export type SearchHit = ChunkRecord & { score: number };

const DB = 'gpflow-rag', VERSION = 1;
let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('kbs', { keyPath: 'id' });
      db.createObjectStore('docs', { keyPath: 'id' }).createIndex('kb', 'kb');
      const c = db.createObjectStore('chunks', { keyPath: 'id' });
      c.createIndex('kb', 'kb'); c.createIndex('doc', 'doc');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => { dbp = null; rej(r.error); };
  });
  return dbp;
}

const req = <T>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = (t: IDBTransaction) => new Promise<void>((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

export async function listKbs(): Promise<KnowledgeBase[]> {
  const db = await open();
  return (await req(db.transaction('kbs').objectStore('kbs').getAll())).sort((a, b) => a.name.localeCompare(b.name));
}
export async function getKb(idOrName: string): Promise<KnowledgeBase | undefined> {
  const all = await listKbs();
  return all.find((k) => k.id === idOrName) || all.find((k) => k.name.toLowerCase() === idOrName.trim().toLowerCase());
}
export async function createKb(name: string, model: string): Promise<KnowledgeBase> {
  if (!name.trim()) throw new Error('Give the knowledge base a name');
  const existing = await getKb(name);
  if (existing) return existing;
  const kb: KnowledgeBase = { id: uid(), name: name.trim(), model, created: Date.now(), updated: Date.now() };
  const db = await open(); const t = db.transaction('kbs', 'readwrite');
  t.objectStore('kbs').put(kb); await done(t);
  return kb;
}
export async function listDocs(kb: string): Promise<DocRecord[]> {
  const db = await open();
  return (await req(db.transaction('docs').objectStore('docs').index('kb').getAll(kb))).sort((a, b) => b.added - a.added);
}
export async function getChunks(kb: string): Promise<ChunkRecord[]> {
  const db = await open();
  return req(db.transaction('chunks').objectStore('chunks').index('kb').getAll(kb));
}

/** Save one document and its embedded chunks in a single transaction. */
export async function putDocument(kb: KnowledgeBase, name: string, chars: number, chunks: Omit<ChunkRecord, 'id' | 'kb' | 'doc' | 'source'>[], docId = uid(), added = Date.now()): Promise<DocRecord> {
  const doc: DocRecord = { id: docId, kb: kb.id, name, added, chars, chunks: chunks.length };
  const db = await open(); const t = db.transaction(['kbs', 'docs', 'chunks'], 'readwrite');
  t.objectStore('docs').put(doc);
  chunks.forEach((c) => t.objectStore('chunks').put({ ...c, id: `${docId}:${c.index}`, kb: kb.id, doc: docId, source: name }));
  t.objectStore('kbs').put({ ...kb, updated: Date.now() });
  await done(t);
  return doc;
}

async function deleteWhere(t: IDBTransaction, store: 'docs' | 'chunks', index: string, key: string) {
  const keys = await req(t.objectStore(store).index(index).getAllKeys(key));
  keys.forEach((k) => t.objectStore(store).delete(k));
}
export async function deleteDocument(docId: string): Promise<void> {
  const db = await open(); const t = db.transaction(['docs', 'chunks'], 'readwrite');
  t.objectStore('docs').delete(docId);
  await deleteWhere(t, 'chunks', 'doc', docId);
  await done(t);
}
export async function deleteKb(kbId: string): Promise<void> {
  const db = await open(); const t = db.transaction(['kbs', 'docs', 'chunks'], 'readwrite');
  t.objectStore('kbs').delete(kbId);
  await deleteWhere(t, 'docs', 'kb', kbId);
  await deleteWhere(t, 'chunks', 'kb', kbId);
  await done(t);
}

/** Cosine search over every chunk in a knowledge base (brute force; fine for personal-sized collections). */
export async function searchKb(kb: string, queryVector: number[], k = 4, minScore = 0.3): Promise<SearchHit[]> {
  return topK(queryVector, await getChunks(kb), k, minScore);
}
