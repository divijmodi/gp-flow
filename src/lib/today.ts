// "What's on today": one summary used by the Today overview node, the runner's MCP get_today, and briefings.
import type { InboxItem } from './inbox';

export type TodayItem = { title: string; kind?: string; due?: string; time?: string; people?: string[]; source?: string };
export type Today = {
  date: string;
  events_today: TodayItem[]; tasks_due_today: TodayItem[]; overdue: TodayItem[]; replies_waiting: TodayItem[];
  captured_today: number; to_check: number;
  google?: { tasks?: TodayItem[]; events?: TodayItem[]; note?: string };
};

export function summarize(all: InboxItem[], now = new Date()): Today {
  const d = now.toLocaleDateString('en-CA');
  const items = all.filter((i) => !i.deleted);
  const open = items.filter((i) => i.status !== 'done' && i.status !== 'archived');
  const pick = (i: InboxItem): TodayItem => ({ title: i.title || i.text, kind: i.kind, due: i.due, time: i.time, people: i.people });
  return {
    date: d,
    events_today: open.filter((i) => i.kind === 'event' && i.due === d).map(pick).sort((a, b) => (a.time || '').localeCompare(b.time || '')),
    tasks_due_today: open.filter((i) => i.kind === 'task' && i.due === d).map(pick),
    overdue: open.filter((i) => i.due && i.due < d && i.kind !== 'event').map(pick),
    replies_waiting: open.filter((i) => i.kind === 'reply').map(pick),
    captured_today: items.filter((i) => new Date(i.created).toLocaleDateString('en-CA') === d).length,
    to_check: items.filter((i) => i.status === 'sorted' && !i.reviewed).length,
  };
}

export function toText(t: Today, extra: string[] = []): string {
  const day = new Date(t.date + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const lines = [`Today is ${day}.`];
  const list = (label: string, arr: TodayItem[], f: (x: TodayItem) => string) => { if (arr.length) lines.push(`${label}: ${arr.map(f).join('; ')}.`); };
  const events = [...t.events_today, ...(t.google?.events || [])].sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  list('Events', events, (e) => `${e.time ? e.time + ' ' : ''}${e.title}`);
  list('Tasks due today', [...t.tasks_due_today, ...(t.google?.tasks || [])], (x) => x.title);
  list('Overdue', t.overdue, (x) => `${x.title} (was due ${x.due})`);
  list('Replies waiting', t.replies_waiting, (x) => x.title + (x.people?.length ? ` (${x.people.join(', ')})` : ''));
  if (!events.length && !t.tasks_due_today.length && !t.google?.tasks?.length) lines.push('Nothing is scheduled for today.');
  lines.push(`${t.captured_today} captured today, ${t.to_check} still to check in the Inbox.`);
  if (t.google?.note) lines.push(t.google.note);
  return [...lines, ...extra].join('\n');
}
