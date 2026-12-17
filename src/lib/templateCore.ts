// Workflow templates: validation and instantiation (no file loading here, so it also runs in Node for checks).
// A template file (templates/*.json) is { format: 'gpflow-template/v1', id, name, icon, category, description,
// setup: string[], flow: { nodes, edges } } where nodes and edges use the gpflow/v1 shapes.
import type { Edge } from '@xyflow/react';
import { NODE_KINDS, type AFNode } from '../nodes/types';
import { toCron } from './schedule';

export const TEMPLATE_FORMAT = 'gpflow-template/v1';
export const FLOW_FORMAT = 'gpflow/v1';

export type Template = {
  format: typeof TEMPLATE_FORMAT;
  id: string;
  name: string;
  icon: string;
  category: string;
  description: string;
  setup: string[];
  flow: { nodes: AFNode[]; edges: Edge[] };
};

const TRIGGERS = new Set(['manualTrigger', 'schedule', 'telegramTrigger']);
// Values that look like a real credential pasted into a template. Templates must use {{secret.name}} instead.
const SECRET_LIKE = [/\d{6,}:[\w-]{30,}/, /AIza[\w-]{30,}/, /ya29\.[\w-]{20,}/, /sk-[\w]{20,}/, /gh[pous]_[\w]{30,}/, /GOCSPX-[\w-]{10,}/];

/** Every problem found in a template, as plain sentences. Empty means it is valid. */
export function validateTemplate(t: any): string[] {
  const errs: string[] = [];
  const where = typeof t?.id === 'string' ? t.id : '(no id)';
  const e = (m: string) => errs.push(`${where}: ${m}`);
  if (!t || typeof t !== 'object') return ['Template is not an object'];
  if (t.format !== TEMPLATE_FORMAT) e(`format must be "${TEMPLATE_FORMAT}"`);
  if (typeof t.id !== 'string' || !/^[a-z0-9-]{1,64}$/.test(t.id)) e('id must be lowercase letters, digits and dashes');
  for (const k of ['name', 'icon', 'category', 'description'] as const) if (typeof t[k] !== 'string' || !t[k].trim()) e(`${k} is missing`);
  if (!Array.isArray(t.setup) || t.setup.some((s: unknown) => typeof s !== 'string')) e('setup must be a list of strings');
  const nodes = t.flow?.nodes, edges = t.flow?.edges;
  if (!Array.isArray(nodes) || !nodes.length) { e('flow.nodes must be a non-empty list'); return errs; }
  if (!Array.isArray(edges)) { e('flow.edges must be a list'); return errs; }
  const ids = new Set<string>();
  for (const n of nodes) {
    if (typeof n?.id !== 'string' || !n.id) { e('a node has no id'); continue; }
    if (ids.has(n.id)) e(`duplicate node id "${n.id}"`);
    ids.add(n.id);
    if (!(n.type in NODE_KINDS)) e(`node "${n.id}" has unknown type "${n.type}"`);
    if (typeof n.position?.x !== 'number' || typeof n.position?.y !== 'number') e(`node "${n.id}" has no position`);
    if (typeof n.data?.label !== 'string') e(`node "${n.id}" has no label`);
    const cfg = n.data?.config || {};
    for (const [k, v] of Object.entries(cfg)) {
      if (typeof v !== 'string') { e(`node "${n.id}" config.${k} must be a string`); continue; }
      if (SECRET_LIKE.some((r) => r.test(v))) e(`node "${n.id}" config.${k} looks like a real credential; use {{secret.name}}`);
      const sec = /\{\{\s*secret\./.test(v);
      if (sec && !(n.type === 'httpRequest' || ((n.type === 'telegramTrigger' || n.type === 'telegramSend') && k === 'token'))) e(`node "${n.id}" uses a secret outside an allowed field`);
    }
    if (n.type in NODE_KINDS) {
      const known = Object.keys((NODE_KINDS as any)[n.type].defaults);
      for (const k of Object.keys(cfg)) if (!known.includes(k)) e(`node "${n.id}" has unknown setting "${k}"`);
    }
    if (n.type === 'schedule') { try { toCron(cfg.when || ''); } catch (x: any) { e(`node "${n.id}" schedule: ${x.message}`); } }
  }
  if (!nodes.some((n: any) => TRIGGERS.has(n.type))) e('needs a trigger node');
  const eids = new Set<string>();
  for (const ed of edges) {
    if (typeof ed?.id !== 'string' || eids.has(ed.id)) e(`edge id "${ed?.id}" missing or duplicate`);
    eids.add(ed?.id);
    if (!ids.has(ed?.source) || !ids.has(ed?.target)) { e(`edge "${ed?.id}" points to a missing node`); continue; }
    const src = nodes.find((n: any) => n.id === ed.source);
    const tgt = nodes.find((n: any) => n.id === ed.target);
    if (TRIGGERS.has(tgt.type)) e(`edge "${ed.id}" goes into a trigger`);
    if (ed.sourceHandle != null && !(src.type === 'ifElse' && (ed.sourceHandle === 'true' || ed.sourceHandle === 'false'))) e(`edge "${ed.id}" has a bad sourceHandle`);
  }
  return errs;
}

export function isTemplate(t: unknown): t is Template { return validateTemplate(t).length === 0; }

const newId = () => (globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36));

/** A fresh gpflow/v1 document from a template: new node and edge ids, positions shifted by `offset`.
 *  Pass it to the editor's open() (App.tsx) like an imported file. */
export function instantiate(t: Template, offset = { x: 0, y: 0 }) {
  const map = new Map<string, string>();
  const short = newId().slice(0, 8);
  t.flow.nodes.forEach((n) => map.set(n.id, `${n.type}-${short}-${map.size + 1}`));
  const nodes: AFNode[] = t.flow.nodes.map((n) => ({
    id: map.get(n.id)!,
    type: n.type,
    position: { x: n.position.x + offset.x, y: n.position.y + offset.y },
    data: { label: n.data.label, config: { ...((NODE_KINDS as any)[n.type!]?.defaults || {}), ...(n.data.config || {}) } },
  }));
  const edges: Edge[] = t.flow.edges.map((ed, i) => ({
    id: `e-${short}-${i + 1}`, source: map.get(ed.source)!, target: map.get(ed.target)!,
    ...(ed.sourceHandle ? { sourceHandle: ed.sourceHandle } : {}),
  }));
  return { format: FLOW_FORMAT, id: newId(), name: t.name, nodes, edges };
}

/** Node kinds a template uses, with their palette titles, for previews. */
export function nodeSummary(t: Template) {
  return t.flow.nodes.map((n) => ({ id: n.id, type: n.type!, label: n.data.label, title: (NODE_KINDS as any)[n.type!]?.title || n.type, color: (NODE_KINDS as any)[n.type!]?.color || '#888' }));
}
