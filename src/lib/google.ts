// Google Identity Services (token model) + Drive REST, drive.file scope only.
// The access token lives in memory only: never stored, logged or sent anywhere but Google APIs.

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FOLDER_NAME = 'GP Flow';
/** Older names of the app folder. Files there are still listed and opened. */
const LEGACY_FOLDERS = ['GP Flow'];
export const CLIENT_ID: string = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
export const hasClientId = () => !!CLIENT_ID && !CLIENT_ID.startsWith('YOUR_');

declare global {
  interface Window { google?: any }
}

let token: string | null = null;
let expiresAt = 0;
let tokenClient: any = null;

function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Could not load Google sign-in'));
    document.head.appendChild(s);
  });
}

export async function signIn(): Promise<void> {
  if (!hasClientId()) throw new Error('No Google Client ID set (see README).');
  await loadGis();
  await new Promise<void>((resolve, reject) => {
    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPE,
      callback: (resp: any) => {
        if (resp.error) return reject(new Error(resp.error));
        token = resp.access_token;
        expiresAt = Date.now() + (Number(resp.expires_in) - 60) * 1000;
        resolve();
      },
      error_callback: (e: any) => reject(new Error(e?.type || 'Sign-in cancelled')),
    });
    tokenClient.requestAccessToken({ prompt: '' });
  });
}

export function signOut() {
  if (token && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(token, () => {});
  token = null;
  expiresAt = 0;
}

export const isSignedIn = () => !!token && Date.now() < expiresAt;

/** fetch() to a Google API with the signed-in (drive.file) token. */
export const googleFetch = (url: string, init: RequestInit = {}) => api(url, init);
export const appFolderId = () => ensureFolder();

async function api(url: string, init: RequestInit = {}) {
  if (!isSignedIn()) throw new Error('Not signed in');
  const res = await fetch(url, {
    ...init,
    headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Drive error ${res.status}`);
  return res;
}

const q = (s: string) => encodeURIComponent(s);

let folderId: string | null = null;
async function ensureFolder(): Promise<string> {
  if (folderId) return folderId;
  const query = `name='${FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const r = await (await api(`https://www.googleapis.com/drive/v3/files?q=${q(query)}&fields=files(id)`)).json();
  if (r.files?.length) return (folderId = r.files[0].id as string);
  const c = await (
    await api('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }),
    })
  ).json();
  return (folderId = c.id as string);
}

let legacyIds: string[] | null = null;
async function legacyFolders(): Promise<string[]> {
  if (legacyIds) return legacyIds;
  const names = LEGACY_FOLDERS.map((n) => `name='${n}'`).join(' or ');
  const query = `(${names}) and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const r = await (await api(`https://www.googleapis.com/drive/v3/files?q=${q(query)}&fields=files(id)`)).json();
  return (legacyIds = (r.files || []).map((f: any) => f.id as string));
}
/** Drive query part matching files in the app folder or any older one. */
async function inAppFolders(): Promise<string> {
  const ids = [await ensureFolder(), ...(await legacyFolders())];
  return '(' + ids.map((id) => `'${id}' in parents`).join(' or ') + ')';
}

export type DriveFile = { id: string; name: string; modifiedTime: string };

export async function listWorkflows(): Promise<DriveFile[]> {
  const query = `${await inAppFolders()} and trashed=false and mimeType='application/json'`;
  const r = await (
    await api(
      `https://www.googleapis.com/drive/v3/files?q=${q(query)}&orderBy=modifiedTime desc&fields=files(id,name,modifiedTime)`,
    )
  ).json();
  return (r.files || []).filter((f: DriveFile) => !['vault.rioflow.json', 'inbox.rioflow.json'].includes(f.name) && !f.name.startsWith('kb-') && !f.name.startsWith('versions-'));
}

export async function saveWorkflow(name: string, data: unknown, fileId?: string): Promise<string> {
  const parent = await ensureFolder();
  const meta = fileId ? { name } : { name, parents: [parent], mimeType: 'application/json' };
  const boundary = 'af' + Math.random().toString(36).slice(2);
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(data, null, 2)}\r\n--${boundary}--`;
  const url = fileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=multipart&fields=id`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id';
  const r = await (
    await api(url, {
      method: fileId ? 'PATCH' : 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    })
  ).json();
  noteDriveSave();
  return r.id as string;
}

export async function loadWorkflow(fileId: string): Promise<any> {
  return (await api(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`)).json();
}

// ---- Encrypted vault file in Drive (ciphertext only; the password never leaves the browser) ----
export const VAULT_FILE = 'vault.rioflow.json';

const findVaultId = () => findFile(VAULT_FILE);
export async function saveVaultToDrive(file: unknown): Promise<void> {
  await saveWorkflow(VAULT_FILE, file, (await findVaultId()) ?? undefined);
}
export async function loadVaultFromDrive(): Promise<any | null> {
  const id = await findVaultId();
  return id ? loadWorkflow(id) : null;
}

// ---- Inbox sync ----
export const INBOX_FILE = 'inbox.rioflow.json';
async function findFile(name: string): Promise<string | null> {
  const query = `${await inAppFolders()} and trashed=false and name='${name}'`;
  const r = await (await api(`https://www.googleapis.com/drive/v3/files?q=${q(query)}&orderBy=modifiedTime desc&fields=files(id)`)).json();
  return r.files?.[0]?.id ?? null;
}
export async function loadInboxFromDrive(): Promise<any[] | null> {
  const id = await findFile(INBOX_FILE);
  return id ? ((await loadWorkflow(id))?.items ?? []) : null;
}
export async function saveInboxToDrive(items: unknown[]): Promise<void> {
  await saveWorkflow(INBOX_FILE, { format: 'gpflow-inbox/v1', items }, (await findFile(INBOX_FILE)) ?? undefined);
}

// ---- Workflow version history (one file per flow: versions-<flow id>.json) ----
export async function loadVersionsFromDrive(flowId: string): Promise<any[] | null> {
  const id = await findFile(`versions-${flowId}.json`);
  return id ? ((await loadWorkflow(id))?.versions ?? []) : null;
}
export async function saveVersionsToDrive(flowId: string, versions: unknown[]): Promise<void> {
  const name = `versions-${flowId}.json`;
  await saveWorkflow(name, { format: 'gpflow-versions/v1', flowId, versions }, (await findFile(name)) ?? undefined);
}

// ---- Backup check ----
const LAST_SAVE = 'gpflow.lastDriveSave';
export const noteDriveSave = () => localStorage.setItem(LAST_SAVE, new Date().toISOString());
export const lastDriveSaveLocal = () => localStorage.getItem(LAST_SAVE);
/** Newest change to anything in the GP Flow Drive folder(s), or null if nothing is there. */
export async function lastDriveSave(): Promise<string | null> {
  const query = `${await inAppFolders()} and trashed=false`;
  const r = await (await api(`https://www.googleapis.com/drive/v3/files?q=${q(query)}&orderBy=modifiedTime desc&pageSize=1&fields=files(modifiedTime)`)).json();
  return r.files?.[0]?.modifiedTime ?? null;
}
