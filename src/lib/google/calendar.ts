// Google Calendar REST client (scope: calendar.events).
import { gapi, qs, SCOPES } from './auth';

const BASE = 'https://www.googleapis.com/calendar/v3';
export type EventTime = { dateTime?: string; date?: string; timeZone?: string };
export type CalEvent = {
  id: string; summary?: string; description?: string; location?: string; htmlLink?: string;
  start: EventTime; end: EventTime; attendees?: { email: string; responseStatus?: string }[];
};

export async function listEvents(opts: { calendarId?: string; timeMin?: string; timeMax?: string; q?: string; max?: number; signal?: AbortSignal } = {}): Promise<CalEvent[]> {
  const q = qs({
    singleEvents: true, orderBy: 'startTime', maxResults: opts.max ?? 25,
    timeMin: opts.timeMin ?? new Date().toISOString(), timeMax: opts.timeMax, q: opts.q,
  });
  const r = await gapi<{ items?: CalEvent[] }>(SCOPES.calendarEvents, `${BASE}/calendars/${encodeURIComponent(opts.calendarId || 'primary')}/events?${q}`, { signal: opts.signal });
  return r.items ?? [];
}

export type NewEvent = { summary: string; description?: string; location?: string; start: string; end?: string; attendees?: string[]; timeZone?: string };

/** start/end: YYYY-MM-DD for all-day, else any date-time Date() parses. End defaults to +1 h (or +1 day). */
export function toEventBody(e: NewEvent) {
  const tz = e.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const allDay = /^\d{4}-\d{2}-\d{2}$/.test(e.start.trim());
  let start: EventTime, end: EventTime;
  if (allDay) {
    const s = e.start.trim();
    const next = new Date(s + 'T00:00:00Z'); next.setUTCDate(next.getUTCDate() + 1);
    start = { date: s }; end = { date: e.end?.trim() || next.toISOString().slice(0, 10) };
  } else {
    const s = new Date(e.start); if (isNaN(+s)) throw new Error(`Bad start time "${e.start}"`);
    const en = e.end ? new Date(e.end) : new Date(+s + 3600_000); if (isNaN(+en)) throw new Error(`Bad end time "${e.end}"`);
    start = { dateTime: s.toISOString(), timeZone: tz }; end = { dateTime: en.toISOString(), timeZone: tz };
  }
  return {
    summary: e.summary, description: e.description || undefined, location: e.location || undefined, start, end,
    attendees: e.attendees?.length ? e.attendees.map((email) => ({ email })) : undefined,
  };
}

/** sendUpdates='all' emails invitations to attendees: callers must get the owner's approval first. */
export async function createEvent(e: NewEvent, opts: { calendarId?: string; sendUpdates?: 'all' | 'none'; signal?: AbortSignal } = {}): Promise<CalEvent> {
  const q = qs({ sendUpdates: opts.sendUpdates ?? 'none' });
  return gapi<CalEvent>(SCOPES.calendarEvents, `${BASE}/calendars/${encodeURIComponent(opts.calendarId || 'primary')}/events?${q}`, {
    method: 'POST', signal: opts.signal, body: JSON.stringify(toEventBody(e)),
  });
}
