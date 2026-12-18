// "AI brain": where model calls go. Local (Ollama on this computer), Smart hybrid (general prompts to the
// cloud for speed, anything personal stays local) or Cloud (everything that isn't personal goes to the cloud).
// Personal data never goes to the cloud in any mode: the caller says whether a request is personal, and
// 🔒 Private mode forces everything local. The only cloud is NVIDIA's API (integrate.api.nvidia.com), with
// the owner's key from the vault (or borrowed from the GP drive vault on the runner). The key is never logged.
import * as vault from './vault';
import { chat, chatTurn, type AgentMsg, type ChatMsg, type ToolSpec } from './ollama';

export type Brain = 'local' | 'hybrid' | 'cloud';
export type Via = 'cloud' | 'local';
export const CLOUD_HOST = 'https://integrate.api.nvidia.com';
const CLOUD_URL = `${CLOUD_HOST}/v1/chat/completions`;
export const DEFAULT_CLOUD_MODEL = 'meta/llama-3.1-8b-instruct';
export const KEY_NAME = 'nvidia_api_key';
const CLOUD_TIMEOUT = 15_000;

export const hasKey = () => !!vault.getSecret(KEY_NAME);
export const getBrain = (): Brain => (localStorage.getItem('gpflow.aiBrain') as Brain) || (hasKey() ? 'hybrid' : 'local');
export const setBrain = (b: Brain) => localStorage.setItem('gpflow.aiBrain', b);
export const getCloudModel = () => localStorage.getItem('gpflow.cloudModel') || DEFAULT_CLOUD_MODEL;
export const setCloudModel = (m: string) => (m.trim() ? localStorage.setItem('gpflow.cloudModel', m.trim()) : localStorage.removeItem('gpflow.cloudModel'));
export const isPrivateMode = () => localStorage.getItem('gpflow.privateMode') === '1';
export const setPrivateMode = (on: boolean) => localStorage.setItem('gpflow.privateMode', on ? '1' : '0');

/** Where a request goes, and why. */
export function route(personal: boolean): { via: Via; why: string } {
  const b = getBrain();
  if (b === 'local') return { via: 'local', why: 'AI brain is set to Local' };
  if (isPrivateMode()) return { via: 'local', why: 'Private mode is on' };
  if (personal) return { via: 'local', why: 'it contains personal data' };
  if (!hasKey()) return { via: 'local', why: `no "${KEY_NAME}" in the vault (or the vault is locked)` };
  return { via: 'cloud', why: b === 'cloud' ? 'AI brain is set to Cloud' : 'a general request (Smart hybrid)' };
}

/** The cloud call itself (kept separate so tests can replace it and check it is never called with personal data). */
export const cloud = {
  async complete(body: any, signal?: AbortSignal): Promise<any> {
    const key = vault.getSecret(KEY_NAME);
    if (!key) throw new Error('No NVIDIA key in the vault');
    const t = AbortSignal.timeout(CLOUD_TIMEOUT);
    const s = signal ? (AbortSignal as any).any?.([signal, t]) ?? t : t;
    let r: Response;
    try { r = await fetch(CLOUD_URL, { method: 'POST', signal: s, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) }); }
    catch (e: any) { if (signal?.aborted) throw e; throw new Error(e?.name === 'TimeoutError' || t.aborted ? 'the cloud took longer than 15 s' : 'the cloud could not be reached'); }
    if (r.status === 401 || r.status === 403) throw new Error('the NVIDIA key was refused (check it in the vault)');
    if (r.status === 429) throw new Error('the free NVIDIA quota or rate limit was reached');
    if (!r.ok) throw new Error(`the cloud answered ${r.status}`);
    return r.json();
  },
};

const toOpenAI = (msgs: AgentMsg[]) => msgs.map((m) => {
  if (m.role === 'tool') return { role: 'tool', content: m.content, tool_call_id: (m as any).tool_call_id || m.tool_name || 'call' };
  if (m.role === 'assistant' && m.tool_calls?.length) return { role: 'assistant', content: m.content || '', tool_calls: m.tool_calls.map((c: any, i) => ({
    id: c.id || `call_${i}`, type: 'function', function: { name: c.function.name, arguments: typeof c.function.arguments === 'string' ? c.function.arguments : JSON.stringify(c.function.arguments || {}) } })) };
  return { role: m.role, content: m.content };
});

export type Routed<T> = { value: T; via: Via; note?: string; model: string };

/** A plain chat, routed. `personal` = the prompt holds personal data (it then never leaves this computer). */
export async function routedChat(localModel: string, messages: ChatMsg[], personal: boolean, signal?: AbortSignal): Promise<Routed<string>> {
  const r = route(personal);
  if (r.via === 'cloud') {
    try {
      const j = await cloud.complete({ model: getCloudModel(), messages, temperature: 0.4, max_tokens: 1024, stream: false }, signal);
      return { value: j.choices?.[0]?.message?.content?.trim() ?? '', via: 'cloud', model: getCloudModel() };
    } catch (e: any) {
      if (signal?.aborted) throw e;
      return { value: await chat(localModel, messages, signal), via: 'local', model: localModel, note: `Answered locally because ${e?.message || e}.` };
    }
  }
  return { value: await chat(localModel, messages, signal), via: 'local', model: localModel };
}

/** One agent turn with tools, routed the same way. */
export async function routedTurn(localModel: string, messages: AgentMsg[], tools: ToolSpec[], personal: boolean, signal?: AbortSignal): Promise<Routed<AgentMsg>> {
  const r = route(personal);
  if (r.via === 'cloud') {
    try {
      const j = await cloud.complete({ model: getCloudModel(), messages: toOpenAI(messages), tools: tools.length ? tools : undefined, temperature: 0.2, max_tokens: 1024, stream: false }, signal);
      const m = j.choices?.[0]?.message || {};
      const calls = (m.tool_calls || []).map((c: any) => ({ id: c.id, function: { name: c.function?.name, arguments: c.function?.arguments } }));
      return { value: { role: 'assistant', content: m.content || '', tool_calls: calls.length ? calls : undefined }, via: 'cloud', model: getCloudModel() };
    } catch (e: any) {
      if (signal?.aborted) throw e;
      return { value: await chatTurn(localModel, messages, tools, signal), via: 'local', model: localModel, note: `Answered locally because ${e?.message || e}.` };
    }
  }
  return { value: await chatTurn(localModel, messages, tools, signal), via: 'local', model: localModel };
}

export const badge = (via?: Via) => (via === 'cloud' ? '☁️ cloud' : via === 'local' ? '💻 local' : '');
