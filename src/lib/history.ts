// Run history (this browser): the last 30 runs with each node's input and output. Values from the vault
// are already replaced by [secret:name] before they get here. Long texts are shortened.
import type { NodeResult } from './run';

export type RunRecord = {
  id: string; at: string; ms: number; flowId: string; flowName: string; status: 'ok' | 'error' | 'stopped'; from?: string;
  nodes: Record<string, NodeResult & { label?: string }>;
};
const KEY = 'gpflow.runHistory';
const MAX_RUNS = 30, MAX_TEXT = 4000;
const cut = (s?: string) => (s && s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) + '…' : s);

export const all = (): RunRecord[] => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
export function add(r: RunRecord) {
  const nodes = Object.fromEntries(Object.entries(r.nodes).map(([id, n]) => [id, { ...n, input: cut(n.input), output: cut(n.output), trace: n.trace?.slice(0, 20) }]));
  let list = [{ ...r, nodes }, ...all()].slice(0, MAX_RUNS);
  // Stay well inside the browser's storage limit.
  while (JSON.stringify(list).length > 1_500_000 && list.length > 1) list = list.slice(0, -1);
  localStorage.setItem(KEY, JSON.stringify(list));
}
export const clear = () => localStorage.removeItem(KEY);
