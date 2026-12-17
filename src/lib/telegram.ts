// Telegram Bot API client for the browser (Phase 6).
//
// CORS finding (checked 2026-12-18 against api.telegram.org with Origin: https://divijmodi.github.io):
//   - GET and POST responses carry `Access-Control-Allow-Origin: *`, so the browser may read them.
//   - A CORS preflight (OPTIONS) returns 501 Not Implemented, so any request that needs a preflight
//     (e.g. POST with Content-Type: application/json) FAILS in the browser.
//   => Every call here is a "simple" request: POST with an application/x-www-form-urlencoded body
//      (URLSearchParams), no custom headers. Long polling from the browser works this way.
//
// The bot token is read ONLY from the encrypted vault (default secret name `telegram_bot_token`),
// is never logged, and is redacted from every error message this module throws.
import * as vault from './vault';

export const DEFAULT_TOKEN_SECRET = 'telegram_bot_token';
const API = 'https://api.telegram.org';

export type TgChat = { id: number; type: string; title?: string; username?: string; first_name?: string };
export type TgUser = { id: number; is_bot: boolean; first_name: string; username?: string };
export type TgMessage = {
  message_id: number; date: number; chat: TgChat; from?: TgUser;
  text?: string; caption?: string; voice?: { file_id: string; duration: number };
};
export type TgUpdate = { update_id: number; message?: TgMessage; edited_message?: TgMessage };

/** Accepts a secret name or the `{{secret.name}}` form. Returns the bare name. */
export function secretName(ref?: string) {
  const m = (ref || '').match(/^\s*(?:\{\{\s*secret\.([\w.-]+)\s*\}\}|([\w.-]+))\s*$/);
  return m ? (m[1] || m[2]) : DEFAULT_TOKEN_SECRET;
}

function tokenFor(ref?: string): string {
  const name = secretName(ref);
  const t = vault.getSecret(name);
  if (t === undefined) throw new Error(vault.isUnlocked() ? `No secret named "${name}" in the vault` : 'Unlock the vault to use Telegram');
  if (!/^\d+:[\w-]{20,}$/.test(t)) throw new Error(`Secret "${name}" does not look like a Telegram bot token`);
  return t;
}

/** Download a voice note (or any file) the owner sent, as a Blob. The token never leaves this function. */
export async function downloadFile(fileId: string, tokenRef?: string, signal?: AbortSignal): Promise<Blob> {
  const f = await call<{ file_path?: string; file_size?: number }>('getFile', { file_id: fileId }, tokenRef, signal);
  if (!f.file_path) throw new Error('Telegram did not return the file');
  if ((f.file_size || 0) > 20e6) throw new Error('Voice note is too large');
  const token = tokenFor(tokenRef);
  try {
    const r = await fetch(`${API}/file/bot${token}/${f.file_path}`, { signal });
    if (!r.ok) throw new Error(`Telegram file download failed: ${r.status}`);
    return await r.blob();
  } catch (e: any) {
    if (e?.name === 'AbortError') throw e;
    throw new Error(redactToken(e?.message || String(e), token));
  }
}

/** Throws a clear error if the bot token is missing or the vault is locked (checked before asking for approval). */
export function checkToken(tokenRef?: string) { tokenFor(tokenRef); }

/** Remove the token (and anything token-shaped) from text. */
export function redactToken(text: string, token?: string) {
  let s = vault.redact(text);
  if (token) s = s.split(token).join('[secret:telegram]');
  return s.replace(/bot\d+:[\w-]{20,}/g, 'bot[secret:telegram]').replace(/\b\d{6,}:[\w-]{30,}\b/g, '[secret:telegram]');
}

async function call<T>(method: string, params: Record<string, string | number | boolean | undefined>, tokenRef?: string, signal?: AbortSignal): Promise<T> {
  const token = tokenFor(tokenRef);
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) body.set(k, String(v));
  try {
    // Form-encoded body keeps this a CORS "simple request" (no preflight, which Telegram rejects).
    const res = await fetch(`${API}/bot${token}/${method}`, { method: 'POST', body, signal });
    const j = await res.json().catch(() => null) as { ok: boolean; result?: T; description?: string } | null;
    if (!j?.ok) throw new Error(`Telegram ${method} failed: ${j?.description || res.status + ' ' + res.statusText}`);
    return j.result as T;
  } catch (e: any) {
    if (e?.name === 'AbortError') throw e;
    throw new Error(redactToken(e?.message || String(e), token));
  }
}

export const getMe = (tokenRef?: string, signal?: AbortSignal) => call<TgUser>('getMe', {}, tokenRef, signal);

export function getUpdates(offset: number | undefined, timeoutSec = 25, tokenRef?: string, signal?: AbortSignal) {
  return call<TgUpdate[]>('getUpdates', { offset, timeout: timeoutSec, allowed_updates: JSON.stringify(['message']) }, tokenRef, signal);
}

export function sendMessage(chatId: number | string, text: string, tokenRef?: string, signal?: AbortSignal) {
  // Telegram limit is 4096 characters per message.
  return call<TgMessage>('sendMessage', { chat_id: chatId, text: text.slice(0, 4096), disable_web_page_preview: true }, tokenRef, signal);
}

/** Parse an allow-list like "12345, -100987". Empty means nobody is allowed. */
export const parseAllowList = (s?: string) => new Set((s || '').split(/[\s,;]+/).filter((x) => /^-?\d+$/.test(x)));

const OFFSET_KEY = 'rioflow.telegram.offset';

/**
 * Long-poll for messages until the signal aborts. Only messages from allowed chat IDs reach onMessage;
 * others are acknowledged (so they are not redelivered) and reported via onIgnored without their text.
 * The update offset is kept in localStorage so a reload does not replay old messages.
 */
export async function poll(opts: {
  allow: Set<string>; signal: AbortSignal; tokenRef?: string;
  onMessage: (m: TgMessage) => void | Promise<void>;
  onIgnored?: (chatId: number) => void;
  onError?: (msg: string) => void;
}) {
  let offset = Number(localStorage.getItem(OFFSET_KEY)) || undefined;
  let backoff = 1000;
  while (!opts.signal.aborted) {
    try {
      const ups = await getUpdates(offset, 25, opts.tokenRef, opts.signal);
      backoff = 1000;
      for (const u of ups) {
        offset = u.update_id + 1;
        localStorage.setItem(OFFSET_KEY, String(offset));
        const m = u.message;
        if (!m) continue;
        if (opts.allow.has(String(m.chat.id))) await opts.onMessage(m);
        else opts.onIgnored?.(m.chat.id);
      }
    } catch (e: any) {
      if (e?.name === 'AbortError' || opts.signal.aborted) return;
      opts.onError?.(e?.message || String(e));
      await new Promise((r) => setTimeout(r, backoff));
      backoff = Math.min(backoff * 2, 60000);
    }
  }
}

/** Wait for the next allowed message once (used by the trigger node in a manual run). */
export function nextMessage(allow: Set<string>, signal: AbortSignal, tokenRef?: string): Promise<TgMessage> {
  return new Promise((resolve, reject) => {
    const inner = new AbortController();
    const stop = () => inner.abort();
    signal.addEventListener('abort', stop, { once: true });
    poll({
      allow, tokenRef, signal: inner.signal,
      onMessage: (m) => { inner.abort(); signal.removeEventListener('abort', stop); resolve(m); },
      onError: (msg) => { inner.abort(); reject(new Error(msg)); },
    }).then(() => { if (signal.aborted) reject(new DOMException('Stopped', 'AbortError')); });
  });
}

/** Chats the owner has approved for sending in this browser (first-send approval). */
const APPROVED_KEY = 'rioflow.telegram.approvedChats';
export const isChatApproved = (id: string) => (JSON.parse(localStorage.getItem(APPROVED_KEY) || '[]') as string[]).includes(id);
export function rememberChatApproved(id: string) {
  const s = new Set(JSON.parse(localStorage.getItem(APPROVED_KEY) || '[]') as string[]);
  s.add(id); localStorage.setItem(APPROVED_KEY, JSON.stringify([...s]));
}
