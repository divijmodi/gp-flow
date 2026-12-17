// Gmail REST client. Reading uses gmail.readonly; drafts use gmail.compose (asked for only when needed).
import { gapi, qs, SCOPES } from './auth';

const BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';
export type MsgSummary = { id: string; threadId: string; from: string; to: string; subject: string; date: string; snippet: string };
export type Msg = MsgSummary & { body: string; labelIds: string[] };
export type Draft = { id: string; message: { id: string; threadId: string } };

function b64urlDecode(s: string): string {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}
function b64urlEncode(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = ''; bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const header = (p: any, name: string) => (p?.headers || []).find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value || '';

function extractBody(part: any): string {
  if (!part) return '';
  if (part.mimeType === 'text/plain' && part.body?.data) return b64urlDecode(part.body.data);
  for (const p of part.parts || []) { const t = extractBody(p); if (t) return t; }
  if (part.mimeType === 'text/html' && part.body?.data) {
    const doc = new DOMParser().parseFromString(b64urlDecode(part.body.data), 'text/html');
    return (doc.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
  }
  return '';
}

const summarize = (m: any): MsgSummary => ({
  id: m.id, threadId: m.threadId, snippet: m.snippet || '',
  from: header(m.payload, 'From'), to: header(m.payload, 'To'), subject: header(m.payload, 'Subject'), date: header(m.payload, 'Date'),
});

/** q uses Gmail search syntax, e.g. "is:unread newer_than:2d". */
export async function searchMessages(q: string, max = 10, signal?: AbortSignal): Promise<MsgSummary[]> {
  const r = await gapi<{ messages?: { id: string }[] }>(SCOPES.gmailRead, `${BASE}/messages?${qs({ q, maxResults: max })}`, { signal });
  const meta = 'format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date';
  return Promise.all((r.messages ?? []).map(async (m) => summarize(await gapi(SCOPES.gmailRead, `${BASE}/messages/${m.id}?${meta}`, { signal }))));
}

export async function readMessage(id: string, signal?: AbortSignal): Promise<Msg> {
  const m = await gapi<any>(SCOPES.gmailRead, `${BASE}/messages/${encodeURIComponent(id)}?format=full`, { signal });
  return { ...summarize(m), body: extractBody(m.payload), labelIds: m.labelIds || [] };
}

const noCrlf = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();
/** RFC 2047 encode a header value if it is not plain ASCII. */
const encHeader = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(s)))}?=`);

export type NewDraft = { to: string; subject: string; body: string; cc?: string; threadId?: string; inReplyTo?: string };

export function buildRaw(d: NewDraft): string {
  const lines = [
    `To: ${noCrlf(d.to)}`,
    ...(d.cc ? [`Cc: ${noCrlf(d.cc)}`] : []),
    `Subject: ${encHeader(noCrlf(d.subject))}`,
    ...(d.inReplyTo ? [`In-Reply-To: ${noCrlf(d.inReplyTo)}`, `References: ${noCrlf(d.inReplyTo)}`] : []),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    d.body,
  ];
  return b64urlEncode(lines.join('\r\n'));
}

export async function createDraft(d: NewDraft, signal?: AbortSignal): Promise<Draft> {
  return gapi<Draft>(SCOPES.gmailCompose, `${BASE}/drafts`, {
    method: 'POST', signal, body: JSON.stringify({ message: { raw: buildRaw(d), threadId: d.threadId || undefined } }),
  });
}

export async function getDraft(id: string, signal?: AbortSignal): Promise<Msg & { draftId: string }> {
  const r = await gapi<any>(SCOPES.gmailCompose, `${BASE}/drafts/${encodeURIComponent(id)}?format=full`, { signal });
  return { draftId: r.id, ...summarize(r.message), body: extractBody(r.message.payload), labelIds: r.message.labelIds || [] };
}

/** Sends an existing draft. Callers MUST get the owner's approval first. */
export async function sendDraft(id: string, signal?: AbortSignal): Promise<{ id: string; threadId: string }> {
  return gapi(SCOPES.gmailCompose, `${BASE}/drafts/send`, { method: 'POST', signal, body: JSON.stringify({ id }) });
}
