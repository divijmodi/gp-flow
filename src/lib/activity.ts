// Activity log: what GP Flow did for you, newest first, with Undo where it can be undone.
// Kept in this browser (last 200 entries). Contains titles only, never secret values.
export type Undo =
  | { kind: 'inbox-restore'; item: any }
  | { kind: 'google-task'; list: string; id: string }
  | { kind: 'google-event'; calendar: string; id: string };
export type Activity = { id: string; at: string; action: string; detail: string; undo?: Undo; undone?: boolean };

const KEY = 'gpflow.activity';
const listeners = new Set<() => void>();
export const onActivity = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const all = (): Activity[] => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const save = (a: Activity[]) => { localStorage.setItem(KEY, JSON.stringify(a.slice(0, 200))); listeners.forEach((f) => f()); };

export function log(action: string, detail: string, undo?: Undo) {
  save([{ id: crypto.randomUUID(), at: new Date().toISOString(), action, detail: detail.slice(0, 300), undo }, ...all()]);
}
export function markUndone(id: string) { save(all().map((a) => (a.id === id ? { ...a, undone: true } : a))); }
export function clear() { save([]); }
