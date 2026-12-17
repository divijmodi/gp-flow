// Google Tasks REST client (scope: tasks).
import { gapi, qs, SCOPES } from './auth';

const BASE = 'https://tasks.googleapis.com/tasks/v1';
export type TaskList = { id: string; title: string; updated?: string };
export type Task = { id: string; title: string; notes?: string; due?: string; status: 'needsAction' | 'completed'; completed?: string; updated?: string; webViewLink?: string };

export async function listTaskLists(signal?: AbortSignal): Promise<TaskList[]> {
  const r = await gapi<{ items?: TaskList[] }>(SCOPES.tasks, `${BASE}/users/@me/lists?maxResults=100`, { signal });
  return r.items ?? [];
}

/** Resolve '' / '@default' / a list title / a list id to a list id. */
export async function resolveTaskList(nameOrId: string, signal?: AbortSignal): Promise<string> {
  const v = (nameOrId || '').trim();
  if (!v || v === '@default') return '@default';
  const lists = await listTaskLists(signal);
  const hit = lists.find((l) => l.id === v) || lists.find((l) => l.title.toLowerCase() === v.toLowerCase());
  if (!hit) throw new Error(`No task list named "${v}"`);
  return hit.id;
}

export async function listTasks(listId = '@default', opts: { showCompleted?: boolean; max?: number; signal?: AbortSignal } = {}): Promise<Task[]> {
  const q = qs({ maxResults: opts.max ?? 50, showCompleted: opts.showCompleted ?? false, showHidden: opts.showCompleted ?? false });
  const r = await gapi<{ items?: Task[] }>(SCOPES.tasks, `${BASE}/lists/${encodeURIComponent(listId)}/tasks?${q}`, { signal: opts.signal });
  return r.items ?? [];
}

/** `due` may be YYYY-MM-DD or a full RFC 3339 time (Google keeps only the date). */
export async function createTask(listId: string, t: { title: string; notes?: string; due?: string }, signal?: AbortSignal): Promise<Task> {
  const due = t.due ? (/^\d{4}-\d{2}-\d{2}$/.test(t.due) ? `${t.due}T00:00:00.000Z` : new Date(t.due).toISOString()) : undefined;
  return gapi<Task>(SCOPES.tasks, `${BASE}/lists/${encodeURIComponent(listId || '@default')}/tasks`, {
    method: 'POST', signal, body: JSON.stringify({ title: t.title, notes: t.notes || undefined, due }),
  });
}
