// Smart reminders: at a time, or "when I'm at <place>": when that variable set is chosen, or GP Flow opens
// with it active. They can also be tied to one laptop (this browser's name). Checked by the open app.
import * as envs from './envs';

export type Reminder = {
  id: string; text: string;
  trigger: 'time' | 'arrive';
  at?: string;        // HH:MM for 'time'
  date?: string;      // YYYY-MM-DD; empty = every day
  env?: string;       // variable set id: only while it is active ('time'), or the place to arrive at ('arrive')
  device?: string;    // laptop name; empty = any
  lastFired?: string; // YYYY-MM-DD (time) or ISO (arrive)
  done?: boolean;
};
const KEY = 'gpflow.reminders', DEVICE = 'gpflow.deviceName';
const listeners = new Set<() => void>();
export const onReminders = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const all = (): Reminder[] => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const save = (r: Reminder[]) => { localStorage.setItem(KEY, JSON.stringify(r)); listeners.forEach((f) => f()); };
export const add = (r: Omit<Reminder, 'id'>) => save([...all(), { ...r, id: crypto.randomUUID() }]);
export const remove = (id: string) => save(all().filter((r) => r.id !== id));
export const update = (id: string, p: Partial<Reminder>) => save(all().map((r) => (r.id === id ? { ...r, ...p } : r)));
export const deviceName = () => localStorage.getItem(DEVICE) || '';
export const setDeviceName = (n: string) => (n.trim() ? localStorage.setItem(DEVICE, n.trim().slice(0, 40)) : localStorage.removeItem(DEVICE));

const today = () => new Date().toLocaleDateString('en-CA');
const hhmm = () => new Date().toTimeString().slice(0, 5);
const here = (r: Reminder) => !r.device || r.device.toLowerCase() === deviceName().toLowerCase();

/** Reminders due now (time-based). Each fires once per day (or once, if it has a date). */
export function dueNow(): Reminder[] {
  const d = today(), t = hhmm(), env = envs.activeId();
  return all().filter((r) => !r.done && r.trigger === 'time' && here(r) && r.at && r.at <= t && r.lastFired !== d &&
    (!r.date || r.date === d) && (!r.env || r.env === env));
}
/** Reminders for arriving at the active place (variable set), once per arrival. */
export function arriving(envId: string): Reminder[] {
  return all().filter((r) => !r.done && r.trigger === 'arrive' && r.env === envId && here(r));
}
export function fired(r: Reminder) {
  update(r.id, r.trigger === 'time' ? { lastFired: today(), ...(r.date ? { done: true } : {}) } : { lastFired: new Date().toISOString(), done: true });
}
export const describe = (r: Reminder) => {
  const place = r.env ? envs.list().find((e) => e.id === r.env)?.name || r.env : '';
  const where = r.device ? ` on "${r.device}"` : '';
  return r.trigger === 'arrive' ? `When I'm at ${place}${where}` : `${r.date ? r.date + ' ' : 'Every day '}at ${r.at}${place ? ` (while at ${place})` : ''}${where}`;
};
