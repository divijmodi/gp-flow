// Local Ollama client. Talks only to the owner's own machine (default 127.0.0.1:11500).
const KEY = 'rioflow.ollamaUrl';
export const DEFAULT_OLLAMA = 'http://127.0.0.1:11500';
export const getOllamaUrl = () => (localStorage.getItem(KEY) || DEFAULT_OLLAMA).replace(/\/+$/, '');
export const setOllamaUrl = (u: string) => localStorage.setItem(KEY, u.trim());

export async function listModels(): Promise<string[]> {
  const r = await fetch(`${getOllamaUrl()}/api/tags`);
  if (!r.ok) throw new Error(`Ollama ${r.status}: check it runs and OLLAMA_ORIGINS allows this page`);
  const j = await r.json();
  return (j.models || []).map((m: any) => m.name as string).filter((n: string) => !/embed/i.test(n));
}

export type ChatMsg = { role: 'system' | 'user' | 'assistant'; content: string };

export async function chat(model: string, messages: ChatMsg[], signal?: AbortSignal): Promise<string> {
  let r: Response;
  try {
    r = await fetch(`${getOllamaUrl()}/api/chat`, {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages, stream: false }),
    });
  } catch (e: any) {
    if (e?.name === 'AbortError') throw e;
    throw new Error(`Cannot reach Ollama at ${getOllamaUrl()} (is it running? is OLLAMA_ORIGINS set?)`);
  }
  if (r.status === 403) throw new Error('Ollama refused this page: add its origin to OLLAMA_ORIGINS');
  if (!r.ok) throw new Error(`Ollama ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  return j.message?.content ?? '';
}
