// Version history for workflows: the last 20 saved versions of each flow, kept in this browser and,
// when signed in, in Drive (GP Flow/versions-<flow id>.json). A version is saved on "Save to Drive",
// "Send to runner", "Save version", and before a version is restored.
export type FlowDoc = { name: string; nodes: any[]; edges: any[] };
export type Version = { id: string; at: string; note: string; doc: FlowDoc };
const MAX = 20;
const key = (flowId: string) => `gpflow.versions.${flowId}`;

export const list = (flowId: string): Version[] => { try { return JSON.parse(localStorage.getItem(key(flowId)) || '[]'); } catch { return []; } };
const store = (flowId: string, v: Version[]) => localStorage.setItem(key(flowId), JSON.stringify(v.slice(0, MAX)));

const clean = (doc: FlowDoc): FlowDoc => ({
  name: doc.name,
  nodes: doc.nodes.map(({ id, type, position, data }: any) => ({ id, type, position, data: { label: data?.label, config: data?.config } })),
  edges: doc.edges.map(({ id, source, target, sourceHandle }: any) => ({ id, source, target, ...(sourceHandle ? { sourceHandle } : {}) })),
});
const same = (a: FlowDoc, b: FlowDoc) => JSON.stringify({ ...a, nodes: a.nodes.map((n) => ({ ...n, position: undefined })) }) === JSON.stringify({ ...b, nodes: b.nodes.map((n) => ({ ...n, position: undefined })) });

/** Save a version (skipped if nothing but node positions changed since the last one). Returns true if saved. */
export function save(flowId: string, doc: FlowDoc, note: string): boolean {
  const d = clean(doc); const v = list(flowId);
  if (v[0] && same(v[0].doc, d)) return false;
  store(flowId, [{ id: crypto.randomUUID(), at: new Date().toISOString(), note, doc: d }, ...v]);
  return true;
}
/** Merge versions from Drive (by id), newest first. */
export function merge(flowId: string, remote: Version[]) {
  const map = new Map(list(flowId).map((v) => [v.id, v]));
  for (const r of remote || []) if (r?.id && !map.has(r.id)) map.set(r.id, r);
  store(flowId, [...map.values()].sort((a, b) => b.at.localeCompare(a.at)));
}

export type Diff = { added: string[]; removed: string[]; changed: string[]; renamed?: string; links: string };
/** What changed from `older` to `newer`, by node (label, type and settings) and by connections. */
export function diff(older: FlowDoc, newer: FlowDoc): Diff {
  const a = new Map(older.nodes.map((n) => [n.id, n])), b = new Map(newer.nodes.map((n) => [n.id, n]));
  const lab = (n: any) => `${n.data?.label || n.id} (${n.type})`;
  const added = [...b.values()].filter((n) => !a.has(n.id)).map(lab);
  const removed = [...a.values()].filter((n) => !b.has(n.id)).map(lab);
  const changed = [...b.values()].filter((n) => a.has(n.id)).filter((n) => {
    const o = a.get(n.id); return o.type !== n.type || o.data?.label !== n.data?.label || JSON.stringify(o.data?.config) !== JSON.stringify(n.data?.config);
  }).map((n) => {
    const o = a.get(n.id); const keys = new Set([...Object.keys(o.data?.config || {}), ...Object.keys(n.data?.config || {})]);
    const fields = [...keys].filter((k) => (o.data?.config || {})[k] !== (n.data?.config || {})[k]);
    return `${lab(n)}${o.data?.label !== n.data?.label ? ` (was "${o.data?.label}")` : ''}${fields.length ? `: ${fields.join(', ')}` : ''}`;
  });
  const ek = (e: any) => `${e.source}>${e.target}:${e.sourceHandle || ''}`;
  const ea = new Set(older.edges.map(ek)), eb = new Set(newer.edges.map(ek));
  const plus = [...eb].filter((x) => !ea.has(x)).length, minus = [...ea].filter((x) => !eb.has(x)).length;
  return { added, removed, changed, renamed: older.name !== newer.name ? `"${older.name}" → "${newer.name}"` : undefined,
    links: plus || minus ? `${plus} connection(s) added, ${minus} removed` : 'connections unchanged' };
}
