// Talks to the GP Flow background runner on this computer (127.0.0.1:8800).
// The pairing token is a local-only credential: it only works against the runner on this machine.
const URL_KEY = 'gpflow.runnerUrl';
const TOKEN_KEY = 'gpflow.runnerToken';
export const DEFAULT_RUNNER = 'http://127.0.0.1:8800';
export const getRunnerUrl = () => (localStorage.getItem(URL_KEY) || DEFAULT_RUNNER).replace(/\/+$/, '');
export const setRunnerUrl = (u: string) => localStorage.setItem(URL_KEY, u.trim());
export const isPaired = () => !!localStorage.getItem(TOKEN_KEY);
export const unpair = () => localStorage.removeItem(TOKEN_KEY);

export type RunnerApproval = { id: string; title: string; detail: string; danger: boolean; flow: string; created: string };
export type RunnerFlow = { id: string; name: string; updated: string; nodes: number; triggers: { id: string; type: string; config?: Record<string, string> }[] };
export type RunRecord = { at: string; why: string; flow: string; status: string; ms?: number; output?: string; errors?: string[] };

export function unreachable() {
  return `Can't reach the runner at ${getRunnerUrl()}. Start it with Start-GPFlow-Runner.bat on the drive.` +
    (/^(127\.0\.0\.1|localhost)$/.test(location.hostname) ? '' : ' On the online site, also allow "Local network access" for this site (icon left of the address bar).');
}

// When the runner can't be reached, background checks wait a minute before trying again (less work and
// fewer failed requests on a slow laptop). Anything the owner clicks still tries straight away.
let lastDown = 0;
export const recentlyDown = () => Date.now() - lastDown < 60_000;

async function call<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const tok = localStorage.getItem(TOKEN_KEY);
  if (auth && tok) headers.Authorization = `Bearer ${tok}`;
  let r: Response;
  try { r = await fetch(getRunnerUrl() + path, { ...init, headers }); } catch { lastDown = Date.now(); throw new Error(unreachable()); }
  lastDown = 0;
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && auth) { unpair(); throw new Error('The runner no longer knows this browser. Pair again with the code shown in the runner window.'); }
  if (!r.ok) throw new Error(j.error || `Runner error ${r.status}`);
  return j as T;
}

export const health = () => call<{ ok: boolean; version: string; paired: boolean }>('/health', {}, false);
export async function pair(code: string) {
  const r = await call<{ token: string }>('/pair', { method: 'POST', body: JSON.stringify({ code: code.trim(), label: `GP Flow on ${location.host}` }) }, false);
  localStorage.setItem(TOKEN_KEY, r.token);
}
export const newPairingCode = () => call('/pairing-code', { method: 'POST' }, false).catch(() => undefined);
export const saveFlow = (id: string, doc: unknown) => call(`/flows/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(doc) });
export const deleteFlow = (id: string) => call(`/flows/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const listFlows = () => call<RunnerFlow[]>('/flows');
export const runFlow = (id: string, input = '') => call<{ status: string; output: string; errors: string[]; ms: number }>(`/flows/${encodeURIComponent(id)}/run`, { method: 'POST', body: JSON.stringify({ input }) });
export const syncInbox = (items: unknown[]) => call<{ count: number }>('/inbox', { method: 'PUT', body: JSON.stringify({ items }) });
export const getInbox = () => call<any[]>('/inbox');
export const saveSettings = (s: { ollamaUrl?: string; forceCpu?: boolean; model?: string; tgOwnerChat?: string; tgOnRunner?: boolean; aiBrain?: string; cloudModel?: string; privateMode?: boolean }) => call('/settings', { method: 'PUT', body: JSON.stringify(s) });
export const approvals = () => call<RunnerApproval[]>('/approvals');
export const decide = (id: string, allow: boolean) => call(`/approvals/${id}`, { method: 'POST', body: JSON.stringify({ allow }) });
/** Send audio to the runner, which transcribes it offline with Whisper from the drive. */
export async function transcribe(audio: Blob, lang = 'auto'): Promise<{ text: string; language: string; seconds: number }> {
  const tok = localStorage.getItem(TOKEN_KEY);
  if (!tok) throw new Error('Pair the background runner first (⚙ Runner) to transcribe voice notes.');
  let r: Response;
  try { r = await fetch(`${getRunnerUrl()}/transcribe?lang=${encodeURIComponent(lang)}`, { method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/octet-stream' }, body: audio }); }
  catch { throw new Error(unreachable()); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Runner error ${r.status}`);
  return j;
}
export type McpServerInfo = { id: string; name: string; about?: string; error?: string; tools: { name: string; description?: string; readOnly?: boolean; inputSchema?: any }[] };
export const mcpServers = () => call<McpServerInfo[]>('/mcp-servers');
export const mcpCall = (id: string, tool: string, args: unknown) => call<{ text: string; isError: boolean }>(`/mcp-servers/${encodeURIComponent(id)}/call`, { method: 'POST', body: JSON.stringify({ tool, args }) });
export type RunnerStatus = { paused: boolean; running: string[]; approvals: number; flows: number; driveVault?: string; telegram?: string; cloudKey?: boolean };
export const status = () => call<RunnerStatus>('/status');
export const panic = () => call('/panic', { method: 'POST' });
export const resume = () => call('/resume', { method: 'POST' });
export async function python(code: string, input: string, vars: Record<string, string>, opts: { timeout?: string; allowNetwork?: boolean }) {
  const r = await call<{ output?: string; vars?: Record<string, string>; error?: string }>('/python', { method: 'POST', body: JSON.stringify({ code, input, vars, ...opts }) });
  if (r.error) throw new Error(r.error);
  return { output: r.output ?? '', vars: r.vars || {} };
}
export type CatalogEntry = { id: string; name: string; about: string; kind: 'npm' | 'pip'; package: string; size: string; builtin: boolean; installed: boolean; enabled: boolean; installing: boolean };
export const mcpCatalog = () => call<CatalogEntry[]>('/mcp-catalog');
export const mcpInstall = (id: string) => call(`/mcp-catalog/${encodeURIComponent(id)}/install`, { method: 'POST' });
export const mcpEnable = (id: string, on: boolean) => call(`/mcp-catalog/${encodeURIComponent(id)}/enable`, { method: 'POST', body: JSON.stringify({ on }) });
/** Cloud AI through the runner's proxy (NVIDIA doesn't accept calls from web pages). The key, if the
 *  browser vault has it, travels in a header over localhost only; otherwise the runner borrows it from GP. */
export async function cloudComplete(body: unknown, key: string | undefined, signal?: AbortSignal): Promise<any> {
  const tok = localStorage.getItem(TOKEN_KEY);
  if (!tok) throw new Error(CLOUD_NEEDS_RUNNER);
  let r: Response;
  try {
    r = await fetch(`${getRunnerUrl()}/ai/cloud`, { method: 'POST', signal, body: JSON.stringify(body),
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json', ...(key ? { 'X-Cloud-Key': key } : {}) } });
  } catch (e: any) { if (e?.name === 'AbortError' && signal?.aborted) throw e; lastDown = Date.now(); throw new Error(CLOUD_NEEDS_RUNNER); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `the cloud answered ${r.status}`);
  return j;
}
export const cloudModels = () => call<string[]>('/ai/cloud-models');
export const CLOUD_NEEDS_RUNNER = 'Cloud AI needs the GP Flow runner running and paired';
export const runs = () => call<RunRecord[]>('/runs');
