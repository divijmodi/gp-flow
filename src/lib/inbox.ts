// Inbox: every capture (typed here; later Telegram, the GP voice app, email) is sorted by the local AI.
// Stored in this browser; optional sync to Drive (GP Flow/inbox.rioflow.json).
import { chatJson } from './ollama';

export const KINDS = ['task', 'idea', 'note', 'event', 'reply'] as const;
export type Kind = typeof KINDS[number];
export const KIND_LABEL: Record<Kind, string> = { task: 'Task', idea: 'Idea', note: 'Note', event: 'Event', reply: 'Reply needed' };
export type Source = 'typed' | 'telegram' | 'voice' | 'email';
export type Status = 'new' | 'sorting' | 'sorted' | 'done' | 'archived';

export type InboxItem = {
  id: string;
  text: string;
  source: Source;
  created: string;
  updated: string;
  status: Status;
  kind?: Kind;
  title?: string;
  due?: string;      // YYYY-MM-DD
  time?: string;     // HH:MM
  people?: string[];
  sortedBy?: 'ai' | 'rules' | 'you';
  reviewed?: boolean;
  error?: string;
  deleted?: boolean; // tombstone so a delete also syncs
  filed?: { to: string; id: string; list?: string; link?: string; at: string };
  fileError?: string;
  tags?: string[];      // Ideas board
  expanded?: string;    // "Expand idea" plan
};

const LS = 'rioflow.inbox';
const listeners = new Set<() => void>();
export const onInboxChange = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

let items: InboxItem[] = load();
function load(): InboxItem[] {
  try {
    // A sort interrupted by closing or reloading the page goes back to "new" so it runs again.
    return (JSON.parse(localStorage.getItem(LS) || '[]') as InboxItem[]).map((i) => (i.status === 'sorting' ? { ...i, status: 'new' } : i));
  } catch { return []; }
}
function save() { localStorage.setItem(LS, JSON.stringify(items)); listeners.forEach((f) => f()); }

export const all = () => items.filter((i) => !i.deleted);
/** Re-read from storage (the runner refreshes its copy before each run). */
export function reload() { items = load(); }
export const raw = () => items;

export function add(text: string, source: Source = 'typed'): InboxItem {
  const now = new Date().toISOString();
  const it: InboxItem = { id: crypto.randomUUID(), text: text.trim(), source, created: now, updated: now, status: 'new' };
  items = [it, ...items]; save();
  return it;
}
export function update(id: string, patch: Partial<InboxItem>) {
  items = items.map((i) => (i.id === id ? { ...i, ...patch, updated: new Date().toISOString() } : i)); save();
}
/** Delete (a tombstone that syncs). Returns the item as it was, so the activity log can undo it. */
export function remove(id: string): InboxItem | undefined {
  const before = items.find((i) => i.id === id);
  update(id, { deleted: true, text: '', title: '', people: [] });
  return before;
}
export function restore(item: InboxItem) {
  items = [...items.filter((i) => i.id !== item.id), { ...item, deleted: false, updated: new Date().toISOString() }]
    .sort((a, b) => b.created.localeCompare(a.created));
  save();
}

/** Merge another copy (e.g. from Drive): newest `updated` wins per item. */
export function merge(other: InboxItem[]) {
  const map = new Map(items.map((i) => [i.id, i]));
  for (const o of other) { const m = map.get(o.id); if (!m || o.updated > m.updated) map.set(o.id, o); }
  items = [...map.values()].sort((a, b) => b.created.localeCompare(a.created)); save();
}

// ---------- sorting ----------
const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD local

const SCHEMA = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: [...KINDS] },
    title: { type: 'string' },
    due: { type: ['string', 'null'] },
    time: { type: ['string', 'null'] },
    people: { type: 'array', items: { type: 'string' } },
  },
  required: ['kind', 'title', 'due', 'time', 'people'],
};

/** The next 14 days spelled out, so a small model looks dates up instead of doing date maths. */
function calendar() {
  const out: string[] = [];
  for (let k = 0; k < 14; k++) {
    const d = new Date(); d.setDate(d.getDate() + k);
    const label = k === 0 ? ' (today)' : k === 1 ? ' (tomorrow)' : '';
    out.push(`${d.toLocaleDateString('en-US', { weekday: 'long' })} ${d.toLocaleDateString('en-CA')}${label}`);
  }
  return out.join('\n');
}

const SYSTEM = (d: string) => `You sort one captured note for a personal assistant. Today is ${d} (${new Date().toLocaleDateString('en-US', { weekday: 'long' })}).
Calendar of the next two weeks (use it for dates like "tomorrow", "Friday", "next Monday"; "next <weekday>" means the first one after today):
${calendar()}
Choose kind:
- task: something the owner must do (buy, call, finish, submit, fix, pay).
- event: something at a date/time (meeting, appointment, birthday, flight, class).
- reply: a message or email the owner must answer or get back to someone about.
- idea: a new idea, plan, project or "what if".
- note: information to remember (facts, links, quotes, passwords hints are NOT stored).
title: short (max 8 words), in the note's language, starting with a verb for tasks.
due: date as YYYY-MM-DD if a day is mentioned or implied ("tomorrow", "next Monday"), else null.
time: HH:MM 24h if a time is mentioned, else null.
people: names of people mentioned (may be empty).
Answer with JSON only.`;

export async function classifyAI(text: string, model: string, signal?: AbortSignal) {
  const r = await chatJson<{ kind: Kind; title: string; due: string | null; time: string | null; people: string[] }>(
    model, [{ role: 'system', content: SYSTEM(today()) }, { role: 'user', content: text }], SCHEMA, signal);
  if (!KINDS.includes(r.kind)) throw new Error('AI gave an unknown kind');
  // Dates written in words are worked out in code; the model's own date is used only otherwise,
  // and never if it is in the past.
  const exact = parseDate(text);
  if (exact) r.due = exact;
  else if (r.due && r.due < today()) r.due = null;
  return {
    kind: r.kind,
    title: (r.title || text).slice(0, 120),
    due: r.due && /^\d{4}-\d{2}-\d{2}$/.test(r.due) ? r.due : undefined,
    time: r.time && /^\d{1,2}:\d{2}$/.test(r.time) ? r.time.padStart(5, '0') : undefined,
    people: Array.isArray(r.people) ? r.people.filter((p) => typeof p === 'string').slice(0, 10) : [],
  };
}

/** Simple keyword rules, used when the local AI is not reachable. */
export function classifyRules(text: string) {
  const t = text.toLowerCase();
  const kind: Kind =
    /\b(reply|respond|answer|get back to|email back|message back|call back)\b/.test(t) ? 'reply'
    : /\b(meeting|appointment|birthday|flight|at \d{1,2}(:\d{2})?\s?(am|pm)?|on (mon|tue|wed|thu|fri|sat|sun))/.test(t) ? 'event'
    : /\b(idea|what if|maybe we|could build|app for|project)\b/.test(t) ? 'idea'
    : /\b(buy|call|pay|finish|submit|fix|send|book|remind|todo|to do|need to|must|should)\b/.test(t) ? 'task'
    : 'note';
  const due = parseDate(t);
  const tm = t.match(/\b(\d{1,2})(?::(\d{2}))?\s?(am|pm)\b/);
  const time = tm ? `${String((+tm[1] % 12) + (tm[3] === 'pm' ? 12 : 0)).padStart(2, '0')}:${tm[2] || '00'}` : undefined;
  return { kind, title: text.split(/[.\n]/)[0].slice(0, 80), due, time, people: [] as string[] };
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const iso = (d: Date) => d.toLocaleDateString('en-CA');
const plus = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };

/** Dates written in words, worked out exactly (small models get these wrong). */
export function parseDate(text: string): string | undefined {
  const t = text.toLowerCase();
  let m: RegExpMatchArray | null;
  if ((m = t.match(/\b(\d{4})-(\d{2})-(\d{2})\b/))) return `${m[1]}-${m[2]}-${m[3]}`;
  if (/\bday after tomorrow\b/.test(t)) return iso(plus(2));
  if (/\b(today|tonight|this evening)\b/.test(t)) return iso(plus(0));
  if (/\btomorrow\b/.test(t)) return iso(plus(1));
  if ((m = t.match(/\bin (\d{1,2}) days?\b/))) return iso(plus(+m[1]));
  if (/\bnext week\b/.test(t)) return iso(plus(7));
  if ((m = t.match(/\b(?:(next|this|on|coming)\s+)?(sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?\b/))) {
    const want = WEEKDAYS.findIndex((w) => w.startsWith(m![2].slice(0, 3)));
    let n = (want - new Date().getDay() + 7) % 7;
    if (n === 0) n = 7; // "Monday" said on a Monday means the next one
    return iso(plus(n));
  }
  const monthDay = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/)
    || t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?\b/);
  if (monthDay) {
    const [day, mon] = /\d/.test(monthDay[1]) ? [+monthDay[1], monthDay[2]] : [+monthDay[2], monthDay[1]];
    if (day < 1 || day > 31) return undefined;
    const now = new Date();
    const d = new Date(now.getFullYear(), MONTHS.indexOf(mon), day);
    if (iso(d) < iso(now)) d.setFullYear(d.getFullYear() + 1);
    return iso(d);
  }
  return undefined;
}

// One sort at a time: a CPU-only laptop would slow to a crawl running several at once.
let queue: Promise<void> = Promise.resolve();
const queued = new Set<string>();
export function sort(id: string, model: string | null): Promise<void> {
  if (queued.has(id)) return queue;
  queued.add(id);
  update(id, { status: 'sorting', error: undefined });
  queue = queue.then(() => sortNow(id, model)).finally(() => { queued.delete(id); });
  return queue;
}
/** Sort every item still waiting (e.g. added while the AI was off, or interrupted by a reload). */
export function sortWaiting(model: string | null) {
  items.filter((i) => !i.deleted && i.status === 'new').forEach((i) => sort(i.id, model));
}

async function sortNow(id: string, model: string | null) {
  const it = items.find((i) => i.id === id); if (!it) return;
  try {
    if (!model) throw new Error('No local AI model');
    const r = await classifyAI(it.text, model);
    update(id, { ...r, status: 'sorted', sortedBy: 'ai', reviewed: false });
  } catch (e: any) {
    update(id, { ...classifyRules(it.text), status: 'sorted', sortedBy: 'rules', reviewed: false, error: `AI unavailable, sorted by simple rules: ${e?.message || e}` });
  }
}

export const isOverdue = (i: InboxItem) => !!i.due && i.due < today() && i.status !== 'done' && i.status !== 'archived';
export const isToday = (i: InboxItem) => i.due === today();
export const capturedToday = (i: InboxItem) => new Date(i.created).toLocaleDateString('en-CA') === today();
