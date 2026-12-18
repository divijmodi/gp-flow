// Cloud AI proxy for the GP Flow app. NVIDIA's API doesn't accept calls from web pages (no CORS), so the app
// sends cloud requests to the paired runner, which forwards them to exactly one address:
//   https://integrate.api.nvidia.com/v1/chat/completions
// Nothing in the request can change that address. The key comes with each request from the app's unlocked
// vault (header X-Cloud-Key, over localhost only) or is borrowed from the GP drive vault; it is never stored.
// Request and response bodies are never logged. The app has already decided the request holds no personal data.
export const CLOUD_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
const ALLOWED_FIELDS = new Set(['model', 'messages', 'tools', 'tool_choice', 'temperature', 'top_p', 'max_tokens', 'stream', 'stop', 'seed']);

/** True only for the one allowed address (used for the check and by the tests). */
export function isAllowedCloudUrl(url) {
  try { const u = new URL(url); return u.protocol === 'https:' && u.host === 'integrate.api.nvidia.com' && u.pathname === '/v1/chat/completions' && !u.search && !u.username; }
  catch { return false; }
}

// Owner's rule: never OpenAI, Google (Gemini, Gemma) or Anthropic models, even through NVIDIA's catalogue.
export const BLOCKED_MODEL = /^(openai|google|anthropic)\/|gpt|gemini|gemma|claude/i;

/** The forwarded request: only known chat-completions fields, always to CLOUD_URL. */
export function buildForward(body, key, url = CLOUD_URL) {
  if (!isAllowedCloudUrl(url)) throw new Error('Refused: the cloud proxy only talks to integrate.api.nvidia.com');
  if (!key || typeof key !== 'string' || key.length > 500) throw new Error('No NVIDIA key');
  if (!body || typeof body !== 'object' || !Array.isArray(body.messages) || typeof body.model !== 'string') throw new Error('Not a chat request');
  if (BLOCKED_MODEL.test(body.model)) throw new Error('Refused: OpenAI, Google and Anthropic models are not used in GP Flow');
  const clean = Object.fromEntries(Object.entries(body).filter(([k]) => ALLOWED_FIELDS.has(k)));
  clean.stream = false;
  return { url, init: { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(clean) } };
}

export function install(h) {
  h.extraRoutes.push(async (req, res, url) => {
    if (url.pathname !== '/ai/cloud') return false;
    if (req.method !== 'POST') { res.writeHead(405).end(); return true; }
    if (h.isPaused()) throw h.httpErr(423, 'GP Flow is paused');
    const body = await h.readBody(req);
    const key = (req.headers['x-cloud-key'] && String(req.headers['x-cloud-key'])) || globalThis.__gpExternalSecrets?.get('nvidia_api_key');
    if (!key) throw h.httpErr(400, 'No NVIDIA key: unlock the vault in the app (or GP)');
    let fwd; try { fwd = buildForward(body, key); } catch (e) { throw h.httpErr(400, e.message); }
    let r;
    try { r = await fetch(fwd.url, { ...fwd.init, signal: AbortSignal.timeout(15_000) }); }
    catch (e) { throw h.httpErr(504, e?.name === 'TimeoutError' ? 'the cloud took longer than 15 s' : 'the cloud could not be reached'); }
    const text = await r.text();
    res.writeHead(r.status, { 'Content-Type': 'application/json' });
    res.end(r.ok ? text : JSON.stringify({ error: r.status === 401 || r.status === 403 ? 'the NVIDIA key was refused' : r.status === 429 ? 'the free NVIDIA quota or rate limit was reached'
      : r.status === 410 || r.status === 404 ? `NVIDIA no longer offers "${String(body.model).slice(0, 80)}" (pick another cloud model in AI settings)` : `the cloud answered ${r.status}` }));
    return true;
  });
  // The public list of NVIDIA chat models (no key needed), for the model picker in AI settings.
  h.extraRoutes.push(async (req, res, url) => {
    if (url.pathname !== '/ai/cloud-models' || req.method !== 'GET') return false;
    let ids = [];
    try { const j = await (await fetch('https://integrate.api.nvidia.com/v1/models', { signal: AbortSignal.timeout(10_000) })).json(); ids = (j.data || []).map((m) => String(m.id)); }
    catch { throw h.httpErr(504, 'Could not get the model list from NVIDIA'); }
    h.send(res, 200, ids.filter((i) => !/embed|retriever|guard|safety|translate|pii|starcoder|reward|parse|ocr/i.test(i) && !BLOCKED_MODEL.test(i)).sort());
    return true;
  });
  h.cloudKeyAvailable = () => !!globalThis.__gpExternalSecrets?.get('nvidia_api_key');
}
