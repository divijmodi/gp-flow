// People notes: contacts with free notes (kept in this browser). The agent can look someone up with
// the recall_person tool, which also finds Inbox items that mention them.
import * as inbox from './inbox';

export type Person = { id: string; name: string; notes: string; tags: string[]; updated: string };
const KEY = 'gpflow.people';
const listeners = new Set<() => void>();
export const onPeople = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const all = (): Person[] => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const save = (p: Person[]) => { localStorage.setItem(KEY, JSON.stringify(p)); listeners.forEach((f) => f()); };

export function upsert(p: Partial<Person> & { name: string }): Person {
  const list = all(); const now = new Date().toISOString();
  const found = p.id ? list.find((x) => x.id === p.id) : list.find((x) => x.name.toLowerCase() === p.name.trim().toLowerCase());
  const next: Person = { id: found?.id || crypto.randomUUID(), name: p.name.trim(), notes: p.notes ?? found?.notes ?? '', tags: p.tags ?? found?.tags ?? [], updated: now };
  save(found ? list.map((x) => (x.id === found.id ? next : x)) : [...list, next].sort((a, b) => a.name.localeCompare(b.name)));
  return next;
}
export const remove = (id: string) => save(all().filter((x) => x.id !== id));

/** Everything known about a person: their note plus Inbox items that mention them. */
export function recall(name: string): string {
  const q = name.trim().toLowerCase(); if (!q) return 'Say whose notes to look up.';
  const first = q.split(/\s+/)[0];
  const hits = all().filter((p) => p.name.toLowerCase().includes(q) || q.includes(p.name.toLowerCase()) || p.name.toLowerCase().split(/\s+/)[0] === first);
  const mentions = inbox.all().filter((i) => (i.people || []).some((x) => x.toLowerCase().includes(first)) || `${i.title} ${i.text}`.toLowerCase().includes(q)).slice(0, 8);
  if (!hits.length && !mentions.length) return `No notes about "${name}".`;
  const out = hits.map((p) => `${p.name}${p.tags.length ? ` [${p.tags.join(', ')}]` : ''}: ${p.notes || '(no notes)'}`);
  if (mentions.length) out.push('Mentioned in the Inbox: ' + mentions.map((i) => `${i.title || i.text}${i.due ? ` (${i.due})` : ''}`).join('; '));
  return out.join('\n');
}
