// Local Ollama client. Talks only to the owner's own machine (default 127.0.0.1:11500).
const KEY = 'rioflow.ollamaUrl';
export const DEFAULT_OLLAMA = 'http://127.0.0.1:11500';
export const getOllamaUrl = () => (localStorage.getItem(KEY) || DEFAULT_OLLAMA).replace(/\/+$/, '');
export const setOllamaUrl = (u: string) => localStorage.setItem(KEY, u.trim());

/** Models to suggest when the list cannot be loaded (the ones on the drive). */
export const SUGGESTED_MODELS = ['qwen2.5:1.5b', 'qwen2.5:3b', 'llama3.1:8b'];
const LAST_MODEL = 'rioflow.lastModel';
export const getLastModel = () => localStorage.getItem(LAST_MODEL) || '';
export const setLastModel = (m: string) => { if (m.trim()) localStorage.setItem(LAST_MODEL, m.trim()); };

/** Plain-language help when the browser cannot reach the local engine at all. */
export function unreachableMessage() {
  const local = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
  return [
    `Can't reach the local AI at ${getOllamaUrl()}.`,
    '• Is the drive plugged in and the AI engine started (Start-Engine.bat or Start Rio.bat)?',
    ...(local ? [] : [
      '• Chrome/Edge: allow "Local network access" for this site: click the icon left of the address bar → Site settings → Local network access → Allow, then reload.',
      '• Turn off ad blockers or Brave Shields for this site.',
      '• Or use the local version (npm run dev → http://127.0.0.1:5173).',
    ]),
  ].join('\n');
}
const CPU_KEY = 'rioflow.forceCpu';
/** Force CPU (num_gpu=0): for laptops whose GPU driver crashes Ollama. */
export const getForceCpu = () => localStorage.getItem(CPU_KEY) === '1';
export const setForceCpu = (on: boolean) => localStorage.setItem(CPU_KEY, on ? '1' : '0');
const GPU_CRASH = /CUDA|0xc0000409|llama-server process|ROCm|vulkan/i;
let onCpuFallback: (() => void) | null = null;
export const onAutoCpuFallback = (fn: () => void) => { onCpuFallback = fn; };

/** POST /api/chat; if the GPU backend crashes, switch to CPU once and retry. */
async function post(body: any, signal?: AbortSignal): Promise<Response> {
  const send = () => {
    const b = getForceCpu() ? { ...body, options: { ...(body.options || {}), num_gpu: 0 } } : body;
    return fetch(`${getOllamaUrl()}/api/chat`, { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  };
  const r = await send();
  if (r.status >= 500 && !getForceCpu()) {
    const t = await r.clone().text();
    if (GPU_CRASH.test(t)) { setForceCpu(true); onCpuFallback?.(); return send(); }
  }
  return r;
}

export async function listModels(): Promise<string[]> {
  let r: Response;
  try { r = await fetch(`${getOllamaUrl()}/api/tags`); } catch { throw new Error(unreachableMessage()); }
  if (r.status === 403) throw new Error(`The local AI refused this site (403): add ${location.origin} to OLLAMA_ORIGINS (the drive's launcher does this).`);
  if (!r.ok) throw new Error(`Local AI error ${r.status}`);
  const j = await r.json();
  return (j.models || []).map((m: any) => m.name as string).filter((n: string) => !/embed/i.test(n));
}

export type ChatMsg = { role: 'system' | 'user' | 'assistant'; content: string };

export async function chat(model: string, messages: ChatMsg[], signal?: AbortSignal): Promise<string> {
  let r: Response;
  try {
    r = await post({ model, messages, stream: false }, signal);
  } catch (e: any) {
    if (e?.name === 'AbortError') throw e;
    throw new Error(unreachableMessage());
  }
  if (r.status === 403) throw new Error('Ollama refused this page: add its origin to OLLAMA_ORIGINS');
  if (!r.ok) throw new Error(`Ollama ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  return j.message?.content ?? '';
}

export type ToolCall = { function: { name: string; arguments: Record<string, any> | string } };
export type ToolSpec = { type: 'function'; function: { name: string; description: string; parameters: any } };
export type AgentMsg = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; tool_calls?: ToolCall[]; tool_name?: string };

/** One chat turn with tools offered. Returns the assistant message (may contain tool_calls). */
export async function chatTurn(model: string, messages: AgentMsg[], tools: ToolSpec[], signal?: AbortSignal): Promise<AgentMsg> {
  let r: Response;
  try {
    r = await post({ model, messages, tools, stream: false }, signal);
  } catch (e: any) {
    if (e?.name === 'AbortError') throw e;
    throw new Error(unreachableMessage());
  }
  if (r.status === 403) throw new Error('Ollama refused this page: add its origin to OLLAMA_ORIGINS');
  const text = await r.text();
  if (!r.ok) {
    if (/does not support tools/i.test(text)) throw new Error(`Model "${model}" cannot use tools. Pick e.g. qwen2.5 or llama3.1.`);
    throw new Error(`Ollama ${r.status}: ${text.slice(0, 200)}`);
  }
  const m = JSON.parse(text).message || {};
  return { role: 'assistant', content: m.content || '', tool_calls: m.tool_calls };
}

/** Chat that must answer with JSON matching `schema` (Ollama structured outputs). */
export async function chatJson<T = any>(model: string, messages: ChatMsg[], schema: object, signal?: AbortSignal): Promise<T> {
  let r: Response;
  try {
    r = await post({ model, messages, format: schema, stream: false, options: { temperature: 0 } }, signal);
  } catch (e: any) {
    if (e?.name === 'AbortError') throw e;
    throw new Error(unreachableMessage());
  }
  if (!r.ok) throw new Error(`Ollama ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  return JSON.parse(j.message?.content || '{}');
}
