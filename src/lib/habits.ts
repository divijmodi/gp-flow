// Habit tracker: daily check-ins and streaks (kept in this browser). Telegram: /habit <name>, /habits.
export type Habit = { id: string; name: string; days: string[]; created: string }; // days: YYYY-MM-DD
const KEY = 'gpflow.habits';
const listeners = new Set<() => void>();
export const onHabits = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const all = (): Habit[] => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const save = (h: Habit[]) => { localStorage.setItem(KEY, JSON.stringify(h)); listeners.forEach((f) => f()); };
export const day = (d = new Date()) => d.toLocaleDateString('en-CA');
const back = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return day(d); };

export function add(name: string): Habit {
  const h: Habit = { id: crypto.randomUUID(), name: name.trim().slice(0, 60), days: [], created: new Date().toISOString() };
  save([...all(), h]); return h;
}
export const remove = (id: string) => save(all().filter((h) => h.id !== id));
export const find = (name: string) => { const q = name.trim().toLowerCase(); return all().find((h) => h.name.toLowerCase() === q) || all().find((h) => h.name.toLowerCase().includes(q)); };
/** Check in for a day (default today). Returns false if already checked in. */
export function checkIn(id: string, d = day()): boolean {
  const list = all(); const h = list.find((x) => x.id === id); if (!h || h.days.includes(d)) return false;
  h.days = [...h.days, d].sort(); save(list); return true;
}
export function undoCheckIn(id: string, d = day()) { const list = all(); const h = list.find((x) => x.id === id); if (h) { h.days = h.days.filter((x) => x !== d); save(list); } }
/** Days in a row up to today (or yesterday, if today isn't checked yet). */
export function streak(h: Habit): number {
  const set = new Set(h.days); let n = 0; let i = set.has(day()) ? 0 : 1;
  while (set.has(back(i))) { n++; i++; }
  return n;
}
export const lastDays = (h: Habit, n = 14) => Array.from({ length: n }, (_, i) => { const d = back(n - 1 - i); return { d, on: h.days.includes(d) }; });
export const doneThisWeek = (h: Habit) => lastDays(h, 7).filter((x) => x.on).length;
