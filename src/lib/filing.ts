// Files sorted Inbox items into the owner's Google account:
//   Task → Google Tasks · Event → Google Calendar (no guests, so no invitations are sent)
//   Idea → a "GP Flow Ideas" sheet · Note → a "GP Flow Notes" doc (both in the GP Flow Drive folder)
//   Reply needed → stays in the Inbox.
import * as tasks from './google/tasks';
import * as cal from './google/calendar';
import { googleFetch, appFolderId } from './google';
import * as activity from './activity';
import * as inbox from './inbox';
import type { InboxItem } from './inbox';
import { gapi, SCOPES } from './google/auth';

export const canFile = (i: InboxItem) =>
  !i.deleted && !i.filed && i.status === 'sorted' && (i.kind === 'task' || i.kind === 'idea' || i.kind === 'note' || (i.kind === 'event' && !!i.due));
export const fileTarget = (i: InboxItem) =>
  i.kind === 'task' ? 'Google Tasks' : i.kind === 'event' ? 'Google Calendar' : i.kind === 'idea' ? 'Ideas sheet' : i.kind === 'note' ? 'Notes doc' : '';

const docIds: Record<string, string> = JSON.parse(localStorage.getItem('gpflow.filingDocs') || '{}');
async function ensureDoc(name: string, mime: string): Promise<string> {
  if (docIds[name]) return docIds[name];
  const folder = await appFolderId();
  const q = encodeURIComponent(`'${folder}' in parents and trashed=false and name='${name}' and mimeType='${mime}'`);
  const found = await (await googleFetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)`)).json();
  let id: string = found.files?.[0]?.id;
  if (!id) {
    const c = await (await googleFetch('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: mime, parents: [folder] }),
    })).json();
    id = c.id;
    if (mime.endsWith('spreadsheet')) {
      await googleFetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values/A1:append?valueInputOption=RAW`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: [['Date', 'Idea', 'Details', 'Source']] }),
      });
    }
  }
  docIds[name] = id; localStorage.setItem('gpflow.filingDocs', JSON.stringify(docIds));
  return id;
}

export async function fileItem(i: InboxItem): Promise<void> {
  const title = (i.title || i.text).trim();
  const when = new Date(i.created).toLocaleDateString('en-CA');
  let filed: InboxItem['filed'];
  try {
    switch (i.kind) {
      case 'task': {
        const t = await tasks.createTask('@default', { title, notes: i.text !== title ? i.text : undefined, due: i.due });
        filed = { to: 'Google Tasks', id: t.id, list: '@default', at: new Date().toISOString() };
        activity.log('Filed to Google Tasks', title, { kind: 'google-task', list: '@default', id: t.id });
        break;
      }
      case 'event': {
        if (!i.due) throw new Error('Add a date first');
        const e = await cal.createEvent({ summary: title, description: i.text, start: i.time ? `${i.due}T${i.time}` : i.due }, { sendUpdates: 'none' });
        filed = { to: 'Google Calendar', id: e.id, list: 'primary', link: e.htmlLink, at: new Date().toISOString() };
        activity.log('Added to Google Calendar', `${title} (${i.due}${i.time ? ' ' + i.time : ''})`, { kind: 'google-event', calendar: 'primary', id: e.id });
        break;
      }
      case 'idea': {
        const id = await ensureDoc('GP Flow Ideas', 'application/vnd.google-apps.spreadsheet');
        await googleFetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values/A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ values: [[when, title, i.text, i.source]] }),
        });
        filed = { to: 'Ideas sheet', id, link: `https://docs.google.com/spreadsheets/d/${id}`, at: new Date().toISOString() };
        activity.log('Added to the Ideas sheet', title);
        break;
      }
      case 'note': {
        const id = await ensureDoc('GP Flow Notes', 'application/vnd.google-apps.document');
        await googleFetch(`https://docs.googleapis.com/v1/documents/${id}:batchUpdate`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ requests: [{ insertText: { endOfSegmentLocation: {}, text: `\n${when} · ${title}\n${i.text !== title ? i.text + '\n' : ''}` } }] }),
        });
        filed = { to: 'Notes doc', id, link: `https://docs.google.com/document/d/${id}`, at: new Date().toISOString() };
        activity.log('Added to the Notes doc', title);
        break;
      }
      default:
        throw new Error('Replies stay in the Inbox');
    }
    inbox.update(i.id, { filed, fileError: undefined });
  } catch (e: any) {
    inbox.update(i.id, { fileError: e?.message || String(e) });
    throw e;
  }
}

/** Undo something from the activity log. Deleting asks for approval first (done by the caller). */
export async function undo(u: activity.Undo) {
  if (u.kind === 'inbox-restore') return inbox.restore(u.item);
  if (u.kind === 'google-task')
    return gapi(SCOPES.tasks, `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(u.list)}/tasks/${encodeURIComponent(u.id)}`, { method: 'DELETE' });
  if (u.kind === 'google-event')
    return gapi(SCOPES.calendarEvents, `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(u.calendar)}/events/${encodeURIComponent(u.id)}?sendUpdates=none`, { method: 'DELETE' });
}
