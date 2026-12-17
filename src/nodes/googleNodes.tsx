// Phase 5: Google Tasks, Calendar and Gmail nodes. Wired in by the main session (see INTEGRATION.md).
// Anything that reaches other people (sending a draft, an event with attendees) asks for approval first.
import { Handle, Position, type NodeProps } from '@xyflow/react';
import type { AFNode } from './types';
import type { NodeResult, RunCtx } from '../lib/run';
import * as tasks from '../lib/google/tasks';
import * as cal from '../lib/google/calendar';
import * as gmail from '../lib/google/gmail';

const G = '#1a73e8';
export const GOOGLE_NODE_KINDS = {
  gTaskList: { title: 'List tasks', group: 'Google', color: G, inputs: true, defaults: { list: '@default', showCompleted: 'no', max: '20' } },
  gTaskCreate: { title: 'Create task', group: 'Google', color: G, inputs: true, defaults: { list: '@default', title: '{{input}}', notes: '', due: '' } },
  gEventList: { title: 'List events', group: 'Google', color: G, inputs: true, defaults: { calendar: 'primary', days: '7', query: '', max: '20' } },
  gEventCreate: { title: 'Create event', group: 'Google', color: G, inputs: true, defaults: { calendar: 'primary', summary: '{{input}}', start: '', end: '', location: '', description: '', attendees: '' } },
  gMailSearch: { title: 'Search email', group: 'Google', color: G, inputs: true, defaults: { query: 'is:unread newer_than:1d', max: '10' } },
  gMailRead: { title: 'Read email', group: 'Google', color: G, inputs: true, defaults: { id: '{{input}}' } },
  gDraftCreate: { title: 'Create draft', group: 'Google', color: G, inputs: true, defaults: { to: '', cc: '', subject: '', body: '{{input}}', threadId: '' } },
  gDraftSend: { title: 'Send draft', group: 'Google', color: '#c62828', inputs: true, defaults: { draftId: '{{input}}' } },
} as const;
export type GoogleNodeKind = keyof typeof GOOGLE_NODE_KINDS;
export const isGoogleNode = (t?: string): t is GoogleNodeKind => !!t && t in GOOGLE_NODE_KINDS;

function makeView(kind: GoogleNodeKind) {
  const spec = GOOGLE_NODE_KINDS[kind];
  return function GoogleNodeView({ data, selected }: NodeProps<AFNode>) {
    return (
      <div className={'af-node' + (selected ? ' selected' : '') + (data.run ? ' run-' + data.run : '')} style={{ borderTopColor: spec.color }}>
        {data.run && <span className={'af-run-dot ' + data.run} title={data.run} />}
        <Handle type="target" position={Position.Left} />
        <div className="af-node-group" style={{ color: spec.color }}>{spec.group}</div>
        <div className="af-node-label">{data.label}</div>
        <Handle type="source" position={Position.Right} />
      </div>
    );
  };
}
export const googleNodeTypes = Object.fromEntries((Object.keys(GOOGLE_NODE_KINDS) as GoogleNodeKind[]).map((k) => [k, makeView(k)]));

const int = (s: string | undefined, d: number, max = 100) => Math.min(max, Math.max(1, parseInt(s || '', 10) || d));
const json = (v: unknown) => JSON.stringify(v, null, 2);
const emails = (s: string) => s.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);

/** Run a Google node. `T` is the runner's template function (fills {{input}} and {{vars.x}}; no secrets). */
export async function runGoogleNode(kind: GoogleNodeKind, cfg: Record<string, string>, T: (s: string) => string, ctx: RunCtx): Promise<Partial<NodeResult>> {
  const signal = ctx.signal;
  switch (kind) {
    case 'gTaskList': {
      const list = await tasks.resolveTaskList(T(cfg.list), signal);
      const items = await tasks.listTasks(list, { showCompleted: /^(y|yes|true)$/i.test(cfg.showCompleted || ''), max: int(cfg.max, 20), signal });
      return { output: json(items.map(({ id, title, notes, due, status }) => ({ id, title, notes, due, status }))) };
    }
    case 'gTaskCreate': {
      const title = T(cfg.title).trim(); if (!title) throw new Error('Task title is empty');
      const t = await tasks.createTask(await tasks.resolveTaskList(T(cfg.list), signal), { title, notes: T(cfg.notes), due: T(cfg.due).trim() || undefined }, signal);
      return { output: json({ id: t.id, title: t.title, due: t.due }) };
    }
    case 'gEventList': {
      const now = new Date();
      const items = await cal.listEvents({
        calendarId: T(cfg.calendar) || 'primary', timeMin: now.toISOString(),
        timeMax: new Date(+now + int(cfg.days, 7, 365) * 86400_000).toISOString(), q: T(cfg.query) || undefined, max: int(cfg.max, 20, 250), signal,
      });
      return { output: json(items.map((e) => ({ id: e.id, summary: e.summary, start: e.start.dateTime || e.start.date, end: e.end.dateTime || e.end.date, location: e.location }))) };
    }
    case 'gEventCreate': {
      const ev: cal.NewEvent = {
        summary: T(cfg.summary).trim(), start: T(cfg.start).trim(), end: T(cfg.end).trim() || undefined,
        location: T(cfg.location), description: T(cfg.description), attendees: emails(T(cfg.attendees || '')),
      };
      if (!ev.summary) throw new Error('Event title is empty');
      if (!ev.start) throw new Error('Event start is empty (YYYY-MM-DD or a date and time)');
      const invites = !!ev.attendees?.length;
      if (invites) {
        const b = cal.toEventBody(ev);
        const ok = await ctx.approve({
          title: `Create "${ev.summary}" and email invitations to ${ev.attendees!.length} people?`,
          detail: `When: ${b.start.dateTime || b.start.date} → ${b.end.dateTime || b.end.date}\nAttendees: ${ev.attendees!.join(', ')}` +
            (ev.location ? `\nWhere: ${ev.location}` : '') + (ev.description ? `\n\n${ev.description.slice(0, 500)}` : ''),
          danger: true,
        });
        if (!ok) throw new Error('Not approved');
      }
      const e = await cal.createEvent(ev, { calendarId: T(cfg.calendar) || 'primary', sendUpdates: invites ? 'all' : 'none', signal });
      return { output: json({ id: e.id, summary: e.summary, start: e.start, link: e.htmlLink }) };
    }
    case 'gMailSearch': {
      return { output: json(await gmail.searchMessages(T(cfg.query), int(cfg.max, 10, 50), signal)) };
    }
    case 'gMailRead': {
      const id = T(cfg.id).trim(); if (!id) throw new Error('No message id');
      const m = await gmail.readMessage(id, signal);
      return { output: json({ id: m.id, threadId: m.threadId, from: m.from, to: m.to, subject: m.subject, date: m.date, body: m.body }) };
    }
    case 'gDraftCreate': {
      const d: gmail.NewDraft = { to: T(cfg.to).trim(), cc: T(cfg.cc).trim() || undefined, subject: T(cfg.subject), body: T(cfg.body), threadId: T(cfg.threadId).trim() || undefined };
      if (!d.to) throw new Error('Draft needs a "to" address');
      // A draft stays in the owner's Drafts folder and is not sent, so no approval is needed here.
      const r = await gmail.createDraft(d, signal);
      return { output: r.id };
    }
    case 'gDraftSend': {
      const id = T(cfg.draftId).trim(); if (!id) throw new Error('No draft id');
      const d = await gmail.getDraft(id, signal);
      const ok = await ctx.approve({
        title: `Send this email to ${d.to || '(no recipient)'}?`,
        detail: `To: ${d.to}\nSubject: ${d.subject}\n\n${d.body.slice(0, 1500)}`,
        danger: true,
      });
      if (!ok) throw new Error('Not approved');
      const r = await gmail.sendDraft(id, signal);
      return { output: json({ sent: true, messageId: r.id, threadId: r.threadId }) };
    }
  }
}
