// Privacy test for the AI brain: personal data must never reach the cloud function, in any mode.
// Run: npm run test:privacy   (builds the runner engine first; no network, no real key: everything is mocked)
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(process.env.TEMP && /^[A-Z]:/i.test(process.env.TEMP) ? process.env.TEMP : tmpdir(), 'gpflow-privacy-'));
writeFileSync(join(dir, 'settings.json'), JSON.stringify({ 'gpflow.aiBrain': 'hybrid', 'rioflow.inbox': JSON.stringify([{ id: 'x', text: 'Pay Ravi 5000 for the PERSONAL-MARKER-42 repair', source: 'typed',
  created: '2026-12-18T05:00:00Z', updated: '2026-12-18T05:00:00Z', status: 'sorted', kind: 'task', title: 'Pay Ravi PERSONAL-MARKER-42', due: new Date().toLocaleDateString('en-CA') }]) }));
process.env.GPFLOW_DATA = dir;
const E = await import('../runner/dist/engine.mjs');
E.reloadInbox();
globalThis.__gpExternalSecrets = new Map([['nvidia_api_key', 'nvapi-FAKE-test-only']]);
const cloudCalls = []; let cloudMode = 'ok';
const originalComplete = E.cloudApi.complete;
E.cloudApi.complete = async (body) => {
  cloudCalls.push(JSON.stringify(body));
  if (cloudMode === 'fail') throw new Error('the cloud took longer than 15 s');
  const last = body.messages[body.messages.length - 1];
  if (cloudMode === 'tool' && last.role === 'user') return { choices: [{ message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'recall_person', arguments: '{"name":"Ravi"}' } }] } }] };
  return { choices: [{ message: { content: 'CLOUD ANSWER' } }] };
};
let localCalls = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).includes('127.0.0.1:11500/api/chat')) { localCalls++; return new Response(JSON.stringify({ message: { role: 'assistant', content: 'LOCAL ANSWER' } }), { status: 200 }); }
  return realFetch(url, init);
};
const N = (id, type, config) => ({ id, type, position: { x: 0, y: 0 }, data: { label: id, config } });
const ctx = { signal: new AbortController().signal, onNode() {}, approve: async () => false, notify() {} };
const chatN = (prompt = '{{input}}', extra = {}) => N('c', 'chat', { model: 'qwen2.5:1.5b', prompt, ...extra });
let failures = 0;
async function run(name, nodes, edges, check, opts, expectVia = 'local') {
  const before = cloudCalls.length, beforeLocal = localCalls;
  const res = await E.runFlow(nodes, edges, ctx, '', undefined, opts);
  const r = res.get(check); const sent = cloudCalls.slice(before);
  const leaked = sent.some((b) => b.includes('PERSONAL-MARKER-42'));
  console.log(`${name.padEnd(44)} via=${r?.via ?? '-'} cloudCalls=${sent.length} localCalls=${localCalls - beforeLocal} leaked=${leaked}${r?.aiNote ? ' note="' + r.aiNote + '"' : ''}${r?.status !== 'ok' ? ' ERR ' + r?.error : ''}`);
  if (r?.via !== expectVia || leaked) failures++;
  return { r, sent, leaked };
}
const e = (s, t, h) => ({ id: s + t, source: s, target: t, sourceHandle: h });
await run('1 general prompt (hybrid)', [N('t', 'manualTrigger', { input: 'What is the capital of France?' }), chatN()], [e('t', 'c')], 'c', undefined, 'cloud');
await run('2 Inbox data (Today overview) -> chat', [N('t', 'manualTrigger', {}), N('d', 'today', { weather: 'no' }), chatN()], [e('t', 'd'), e('d', 'c')], 'c');
await run('3 node marked private -> chat', [N('t', 'manualTrigger', { input: 'my salary is 1 lakh', private: 'yes' }), chatN()], [e('t', 'c')], 'c');
await run('4 personal var used in prompt', [N('t', 'manualTrigger', {}), N('d', 'today', { weather: 'no' }), N('s', 'set', { key: 'x', value: '{{input}}' }), N('g', 'manualTrigger', { input: 'hi' }), chatN('Summarise {{vars.x}}')],
  [e('t', 'd'), e('d', 's'), e('s', 'c')], 'c');
await run('5 loop over private items -> chat in body', [N('t', 'manualTrigger', {}), N('d', 'today', { weather: 'no' }), N('l', 'loop', { items: '["a","b"]' }), chatN('{{vars.item}}')], [e('t', 'd'), e('d', 'l'), e('l', 'c', 'each')], 'c');
cloudMode = 'tool';
const ag = await run('6 agent: cloud calls a personal tool', [N('t', 'manualTrigger', { input: 'When do I pay Ravi?' }), N('a', 'agent', { model: 'qwen2.5:1.5b', prompt: '{{input}}', tools: 'recall_person', maxSteps: '3' })], [e('t', 'a')], 'a');
console.log('   agent trace:', (ag.r.trace || []).map((x) => x.text.slice(0, 70)).join(' | '));
cloudMode = 'fail';
await run('7 cloud fails -> local fallback', [N('t', 'manualTrigger', { input: 'Tell me a joke' }), chatN()], [e('t', 'c')], 'c');
cloudMode = 'ok';
localStorage.setItem('gpflow.privateMode', '1');
await run('8 Private mode on, general prompt', [N('t', 'manualTrigger', { input: 'What is 2+2?' }), chatN()], [e('t', 'c')], 'c');
localStorage.setItem('gpflow.privateMode', '0'); localStorage.setItem('gpflow.aiBrain', 'local');
await run('9 brain = Local, general prompt', [N('t', 'manualTrigger', { input: 'What is 2+2?' }), chatN()], [e('t', 'c')], 'c');
localStorage.setItem('gpflow.aiBrain', 'cloud'); globalThis.__gpExternalSecrets.clear();
await run('10 Cloud brain but no key', [N('t', 'manualTrigger', { input: 'What is 2+2?' }), chatN()], [e('t', 'c')], 'c');
// ---- The app's path: in the browser, cloud calls go through the paired runner's proxy ----
console.log('\n-- app path (through the runner proxy) --');
globalThis.document = {}; // look like the browser
localStorage.setItem('gpflow.aiBrain', 'hybrid'); globalThis.__gpExternalSecrets.set('nvidia_api_key', 'nvapi-FAKE-test-only');
E.cloudApi.complete = originalComplete; // the real browser branch, which posts to the runner
const proxyCalls = [];
const fetchBefore = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).includes('127.0.0.1:8800/ai/cloud')) {
    proxyCalls.push(String(init.body)); cloudCalls.push(String(init.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: 'CLOUD VIA RUNNER' } }] }), { status: 200 });
  }
  return fetchBefore(url, init);
};
localStorage.setItem('gpflow.runnerToken', 'paired-test-token-1234567890');
await run('11 app, paired: general prompt via runner', [N('t', 'manualTrigger', { input: 'Name three planets' }), chatN()], [e('t', 'c')], 'c', undefined, 'cloud');
await run('12 app, paired: Inbox data stays local', [N('t', 'manualTrigger', {}), N('d', 'today', { weather: 'no' }), chatN()], [e('t', 'd'), e('d', 'c')], 'c');
await run('13 app, paired: private node stays local', [N('t', 'manualTrigger', { input: 'my bank PIN hint', private: 'yes' }), chatN()], [e('t', 'c')], 'c');
localStorage.removeItem('gpflow.runnerToken');
const unpaired = await run('14 app, NOT paired: general prompt', [N('t', 'manualTrigger', { input: 'Name three planets' }), chatN()], [e('t', 'c')], 'c');
if (!/runner running and paired/.test(unpaired.r?.aiNote || '')) { failures++; console.log('   missing the "needs the runner" note'); }
delete globalThis.document;

// ---- The proxy only ever talks to integrate.api.nvidia.com ----
console.log('\n-- proxy address checks --');
const P = await import('../runner/cloud-proxy.mjs');
const bad = ['https://evil.example.com/v1/chat/completions', 'http://integrate.api.nvidia.com/v1/chat/completions', 'https://integrate.api.nvidia.com.evil.com/v1/chat/completions',
  'https://integrate.api.nvidia.com/v1/other', 'https://user@integrate.api.nvidia.com/v1/chat/completions', 'https://integrate.api.nvidia.com/v1/chat/completions?x=https://evil.com', 'file:///etc/passwd'];
for (const u of bad) { let refused = false; try { P.buildForward({ model: 'm', messages: [] }, 'k', u); } catch { refused = true; } if (!refused || P.isAllowedCloudUrl(u)) { failures++; console.log('   NOT refused:', u); } }
const fwd = P.buildForward({ model: 'm', messages: [{ role: 'user', content: 'hi' }], url: 'https://evil.example.com', base_url: 'https://evil.example.com', stream: true }, 'k');
const sentBody = JSON.parse(fwd.init.body);
if (fwd.url !== 'https://integrate.api.nvidia.com/v1/chat/completions' || 'url' in sentBody || 'base_url' in sentBody || sentBody.stream !== false) { failures++; console.log('   forwarded request not clean:', fwd.url, Object.keys(sentBody)); }
console.log(`refused ${bad.length} other addresses; extra fields stripped: ${!('url' in sentBody) && !('base_url' in sentBody)}`);
for (const m of ['openai/gpt-oss-20b', 'google/gemma-3-12b-it', 'anthropic/claude-x', 'meta/gemini-test']) {
  let refused = false; try { P.buildForward({ model: m, messages: [{ role: 'user', content: 'hi' }] }, 'k'); } catch { refused = true; }
  if (!refused) { failures++; console.log('   model NOT refused:', m); }
}
console.log('refused OpenAI, Google and Anthropic models');

const leaked = cloudCalls.some((b) => b.includes('PERSONAL-MARKER-42')), keyInBody = cloudCalls.some((b) => b.includes('nvapi-FAKE'));
console.log('Personal data in any cloud call:', leaked, '| key inside any request body:', keyInBody);
rmSync(dir, { recursive: true, force: true });
if (leaked || keyInBody || failures) { console.error(`FAILED (${failures} wrong routes)`); process.exit(1); }
console.log('PASSED');
