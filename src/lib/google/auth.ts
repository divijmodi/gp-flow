// Incremental Google scopes for Tasks, Calendar and Gmail (phase 5).
// Uses the same OAuth client as ../google.ts (Drive), but asks for each extra scope only the first
// time a node needs it. Tokens live in memory only: never stored, logged or sent anywhere but Google APIs.
import { CLIENT_ID, hasClientId } from '../google';

export const SCOPES = {
  tasks: 'https://www.googleapis.com/auth/tasks',
  calendarEvents: 'https://www.googleapis.com/auth/calendar.events',
  gmailRead: 'https://www.googleapis.com/auth/gmail.readonly',
  gmailCompose: 'https://www.googleapis.com/auth/gmail.compose',
} as const;
export type GoogleScope = (typeof SCOPES)[keyof typeof SCOPES];

type Tok = { value: string; expiresAt: number };
const tokens = new Map<string, Tok>();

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

/** Returns an access token that includes `scope`, showing Google's consent popup the first time. */
export async function getToken(scope: GoogleScope): Promise<string> {
  const t = tokens.get(scope);
  if (t && Date.now() < t.expiresAt) return t.value;
  if (typeof document === 'undefined') throw new Error('Google nodes run in the GP Flow app (they use your Google sign-in there), not on the background runner. Run this flow in the app, or use Export to Apps Script.');
  if (!hasClientId()) throw new Error('No Google Client ID set (see README).');
  await loadGis();
  return new Promise<string>((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope,
      include_granted_scopes: true,
      callback: (resp: any) => {
        if (resp.error) return reject(new Error(resp.error));
        if (!window.google.accounts.oauth2.hasGrantedAllScopes(resp, scope)) {
          return reject(new Error('Permission was not granted for ' + scope.split('/').pop()));
        }
        const tok = { value: resp.access_token as string, expiresAt: Date.now() + (Number(resp.expires_in) - 60) * 1000 };
        // An incremental token carries every scope granted so far: reuse it for each of them.
        for (const s of String(resp.scope || scope).split(' ')) tokens.set(s, tok);
        resolve(tok.value);
      },
      error_callback: (e: any) => reject(new Error(e?.type || 'Sign-in cancelled')),
    });
    client.requestAccessToken({ prompt: '' });
  });
}

/** Forget the extra-scope tokens (in memory only). */
export function forgetGoogleTokens() { tokens.clear(); }

/** fetch() against a Google REST API with the right scope. Errors never include the token. */
export async function gapi<T = any>(scope: GoogleScope, url: string, init: RequestInit & { signal?: AbortSignal } = {}): Promise<T> {
  const token = await getToken(scope);
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init.body && typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
      Authorization: `Bearer ${token}`,
    },
  });
  if (res.status === 401) tokens.delete(scope);
  if (!res.ok) {
    let msg = '';
    try { msg = (await res.json())?.error?.message || ''; } catch { /* ignore */ }
    throw new Error(`Google API error ${res.status}${msg ? ': ' + msg : ''}`);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export const qs = (o: Record<string, string | number | boolean | undefined>) =>
  Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&');
