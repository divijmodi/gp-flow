// GP Flow background runner. Listens on 127.0.0.1:8800 only.
// - Pairing: a one-time 6-digit code is printed here; the browser trades it for a token. Only a hash of
//   each token is stored (runner/data/auth.json). Every request except /health and /pair needs the token.
// - Only the GP Flow sites may call it from a browser (CORS); the Host header must be localhost (no DNS rebinding).
// - Anything that sends, deletes or invites waits in an approval queue until the owner allows it.
import http from 'node:http';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, appendFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR, runFlow, redact, reloadInbox } from './dist/engine.mjs';

const HOST = '127.0.0.1';
const PORT = Number(process.env.GPFLOW_PORT || 8800);
const ALLOWED_ORIGINS = new Set(['http://127.0.0.1:5173', 'http://localhost:5173', 'https://divijmodi.github.io']);
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const VERSION = '0.1.0';

const FLOWS = join(DATA_DIR, 'flows'); mkdirSync(FLOWS, { recursive: true });
const AUTH = join(DATA_DIR, 'auth.json');
const INBOX = join(DATA_DIR, 'inbox.json');
const RUNS = join(DATA_DIR, 'runs.jsonl');
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => writeFileSync(f, JSON.stringify(v, null, 2));
const sha = (s) => createHash('sha256').update(s).digest('hex');
const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a);

// ---------- pairing and auth ----------
let pairing = null; // { code, expires, tries }
function newPairingCode() {
  pairing = { code: String(randomInt(0, 1e6)).padStart(6, '0'), expires: Date.now() + 10 * 60_000, tries: 0 };
  console.log('\n  Pairing code for GP Flow: ' + pairing.code + '   (valid 10 minutes; enter it in GP Flow → Runner)\n');
}
function checkToken(req) {
  const m = (req.headers.authorization || '').match(/^Bearer ([\w-]{20,})$/);
  if (!m) return false;
  const h = Buffer.from(sha(m[1]), 'hex');
  return readJson(AUTH, { tokens: [] }).tokens.some((t) => { const b = Buffer.from(t.hash, 'hex'); return b.length === h.length && timingSafeEqual(b, h); });
}
function pair(body) {
  if (!pairing || Date.now() > pairing.expires) { newPairingCode(); throw httpErr(400, 'The pairing code expired. A new one is shown in the runner window.'); }
  if (String(body.code || '').trim() !== pairing.code) {
    if (++pairing.tries >= 5) { newPairingCode(); throw httpErr(400, 'Too many wrong codes. A new one is shown in the runner window.'); }
    throw httpErr(400, 'Wrong pairing code');
  }
  const token = randomBytes(32).toString('base64url');
  const auth = readJson(AUTH, { tokens: [] });
  auth.tokens.push({ hash: sha(token), label: String(body.label || 'browser').slice(0, 40), created: new Date().toISOString() });
  writeJson(AUTH, auth);
  pairing = null;
  log('Paired:', body.label || 'browser');
  return { token };
}

// ---------- approvals ----------
const approvals = new Map(); // id -> { id, title, detail, danger, flow, created, resolve }
function requestApproval(a, flow) {
  const id = randomBytes(6).toString('hex');
  log('Approval needed:', a.title);
  return new Promise((resolve) => {
    const timer = setTimeout(() => { approvals.delete(id); resolve(false); }, 15 * 60_000);
    approvals.set(id, { id, title: a.title, detail: redact(a.detail || ''), danger: !!a.danger, flow, created: new Date().toISOString(),
      resolve: (ok) => { clearTimeout(timer); approvals.delete(id); resolve(ok); } });
  });
}
const listApprovals = () => [...approvals.values()].map(({ resolve, ...a }) => a);

// ---------- flows ----------
const flowFile = (id) => join(FLOWS, `${id}.json`);
const validId = (id) => /^[\w-]{1,64}$/.test(id);
function listFlows() {
  return readdirSync(FLOWS).filter((f) => f.endsWith('.json')).map((f) => {
    const d = readJson(join(FLOWS, f), null); if (!d) return null;
    return { id: d.id, name: d.name, updated: d.updated, nodes: d.nodes?.length || 0,
      triggers: (d.nodes || []).filter((n) => ['manualTrigger', 'schedule', 'telegramTrigger', 'webhook', 'catch'].includes(n.type)).map((n) => ({ id: n.id, type: n.type, config: n.data?.config })) };
  }).filter(Boolean);
}
function findFlow(nameOrId) {
  if (validId(nameOrId) && existsSync(flowFile(nameOrId))) return readJson(flowFile(nameOrId), null);
  const f = listFlows().find((x) => x.name?.toLowerCase() === String(nameOrId).toLowerCase());
  return f ? readJson(flowFile(f.id), null) : null;
}
const running = new Set();
const runningAc = new Map(); // flow id -> AbortController
// Panic stop: aborts running flows, denies waiting approvals, and pauses everything until resumed.
const isPaused = () => localStorage.getItem('gpflow.paused') === '1';
function panic() {
  for (const ac of runningAc.values()) ac.abort();
  for (const a of [...approvals.values()]) a.resolve(false);
  localStorage.setItem('gpflow.paused', '1');
  log('PANIC: stopped all flows, denied waiting approvals, paused schedules and MCP runs.');
}
/** Run a stored flow headless. Starts from its Manual trigger(s), or from the given trigger ids. */
async function runStored(flow, input = '', startIds, why = 'manual') {
  if (isPaused()) throw httpErr(423, 'GP Flow is paused (panic button). Resume it in GP Flow → Status.');
  if (running.has(flow.id)) throw httpErr(409, `"${flow.name}" is already running`);
  running.add(flow.id);
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 10 * 60_000);
  runningAc.set(flow.id, ac);
  const t0 = Date.now(); const notes = [];
  const starts = startIds || flow.nodes.filter((n) => n.type === 'manualTrigger').map((n) => n.id);
  // Nodes like "Today overview" read the Inbox: give them the runner's current copy.
  localStorage.setItem('rioflow.inbox', JSON.stringify(readJson(INBOX, []))); reloadInbox();
  try {
    if (!starts.length) throw new Error('This flow has no Manual trigger to start from');
    const res = await runFlow(flow.nodes, flow.edges || [], {
      signal: ac.signal,
      onNode: () => {},
      approve: (a) => requestApproval(a, flow.name),
      notify: (m) => { notes.push(m); log(`[${flow.name}]`, redact(m)); },
    }, input, starts, { vars: JSON.parse(localStorage.getItem('gpflow.envVars') || '{}') });
    // The flow's answer: outputs of the last nodes that ran (no outgoing edge), else the last result.
    const outgoing = new Set((flow.edges || []).map((e) => e.source));
    const ends = flow.nodes.filter((n) => !outgoing.has(n.id) && res.get(n.id)?.status === 'ok').map((n) => res.get(n.id).output || '');
    const errors = [...res.entries()].filter(([, r]) => r.status === 'error').map(([id, r]) => `${flow.nodes.find((n) => n.id === id)?.data?.label || id}: ${r.error}`);
    const out = { flow: flow.name, status: errors.length ? 'error' : 'ok', output: ends.join('\n\n'), errors, notes, ms: Date.now() - t0 };
    appendFileSync(RUNS, JSON.stringify({ at: new Date().toISOString(), why, id: flow.id, flow: flow.name, status: out.status, ms: out.ms, output: out.output.slice(0, 500), errors }) + '\n');
    return out;
  } catch (e) {
    const msg = redact(e?.name === 'AbortError' ? (isPaused() ? 'Stopped by the panic button' : 'Stopped after 10 minutes') : e?.message || String(e));
    appendFileSync(RUNS, JSON.stringify({ at: new Date().toISOString(), why, id: flow.id, flow: flow.name, status: 'error', errors: [msg] }) + '\n');
    throw httpErr(500, msg);
  } finally { clearTimeout(timer); running.delete(flow.id); runningAc.delete(flow.id); }
}

// Python Code node: the drive's portable Python, one subprocess per run, isolated mode (-I), a scratch
// folder as the working directory, a small environment, network off unless the node allows it, and a time limit.
const PY_RUNNER = fileURLToPath(new URL('./python-runner.py', import.meta.url));
const PY_SCRATCH = join(DATA_DIR, 'python-scratch');
globalThis.__gpPython = (code, input, vars, opts = {}) => new Promise((resolve, reject) => {
  mkdirSync(PY_SCRATCH, { recursive: true });
  const timeout = Math.min(Math.max(Number(opts.timeout) || 10, 1), 120) * 1000;
  const env = { SYSTEMROOT: process.env.SYSTEMROOT || '', PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1', TEMP: PY_SCRATCH, TMP: PY_SCRATCH };
  const child = execFile(PYTHON, ['-I', PY_RUNNER], { cwd: PY_SCRATCH, env, timeout, maxBuffer: 5e6, windowsHide: true }, (err, stdout) => {
    if (err && err.killed) return reject(new Error(`Python took longer than ${timeout / 1000}s and was stopped`));
    let j; try { j = JSON.parse(String(stdout).trim().split('\n').pop() || '{}'); } catch { j = {}; }
    if (j.error) return reject(new Error(j.error));
    if (j.output === undefined) return reject(new Error(err ? `Python failed: ${String(err.message).split('\n')[0]}` : 'Python gave no result'));
    resolve({ output: j.output, vars: j.vars || {} });
  });
  child.stdin.end(JSON.stringify({ code, input, vars, allow_network: !!opts.allowNetwork }));
});

// "Run another flow" node on the runner: runs a stored flow by name or id and returns its output.
// A flow can't start itself again while it runs, so loops between flows stop with a clear error.
globalThis.__gpSubflow = async (nameOrId, input) => {
  const f = findFlow(nameOrId);
  if (!f) throw new Error(`No flow called "${nameOrId}" on the runner`);
  const r = await runStored(f, input, undefined, 'subflow');
  if (r.status !== 'ok' && !r.output) throw new Error(r.errors.join('; ') || 'The flow failed');
  return r.output;
};

// ---------- inbox (mirror of the browser's, newest change wins) ----------
function mergeInbox(items) {
  const map = new Map(readJson(INBOX, []).map((i) => [i.id, i]));
  for (const o of items || []) { if (!o?.id) continue; const m = map.get(o.id); if (!m || o.updated > m.updated) map.set(o.id, o); }
  const all = [...map.values()].sort((a, b) => b.created.localeCompare(a.created));
  writeJson(INBOX, all);
  return all;
}

// ---------- http ----------
function httpErr(status, message) { return Object.assign(new Error(message), { status }); }
async function readRaw(req, max) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > max) throw httpErr(413, 'Too large'); chunks.push(c); }
  return Buffer.concat(chunks);
}

// ---------- voice notes: Whisper from E:\AI-Companion (offline) ----------
const PYTHON = process.env.GPFLOW_PYTHON || join(fileURLToPath(new URL('../../AI-Companion/python/python.exe', import.meta.url)));
const TRANSCRIBE = fileURLToPath(new URL('./transcribe.py', import.meta.url));
let whisperBusy = Promise.resolve();
function transcribe(buf, lang = 'auto') {
  const run = () => new Promise((resolve, reject) => {
    const tmp = join(DATA_DIR, `voice-${randomBytes(6).toString('hex')}.audio`);
    writeFileSync(tmp, buf);
    execFile(PYTHON, ['-I', TRANSCRIBE, tmp, lang], { timeout: 5 * 60_000, windowsHide: true }, (err, stdout) => {
      try { unlinkSync(tmp); } catch { /* ignore */ }
      let j = {};
      try { j = JSON.parse(String(stdout).trim().split('\n').pop() || '{}'); } catch { /* ignore */ }
      if (j.text !== undefined) return resolve(j);
      reject(httpErr(500, j.error || (err ? `Whisper failed: ${err.message.split('\n')[0]}` : 'Whisper gave no text')));
    });
  });
  // One at a time: Whisper on CPU is heavy.
  const p = whisperBusy.then(run, run); whisperBusy = p.catch(() => {}); return p;
}

async function readBody(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 5e6) throw httpErr(413, 'Too large'); chunks.push(c); }
  const s = Buffer.concat(chunks).toString('utf8');
  if (!s) return {};
  try { return JSON.parse(s); } catch { throw httpErr(400, 'Invalid JSON'); }
}
function cors(req, res) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Cloud-Key, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
    if (req.headers['access-control-request-private-network']) res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
}
const send = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };

/** Extra routes (e.g. the MCP server) register here: (req, res, url) => handled? */
const extraRoutes = [];
function answerApproval(id, allow, via = 'app') {
  const a = approvals.get(id); if (!a) return false;
  a.resolve(allow === true); log(`${allow === true ? 'Allowed' : 'Denied'} (${via}):`, a.title);
  return true;
}
const readRuns = () => (existsSync(RUNS) ? readFileSync(RUNS, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const helpers = { isPaused, transcribe, checkToken, listFlows, findFlow, runStored, mergeInbox, readInbox: () => readJson(INBOX, []), requestApproval, listApprovals, answerApproval, readRuns, send, readBody, httpErr };

const server = http.createServer(async (req, res) => {
  try {
    if (!ALLOWED_HOSTS.has(String(req.headers.host))) return send(res, 403, { error: 'Bad host' });
    const origin = req.headers.origin;
    if (origin && !ALLOWED_ORIGINS.has(origin)) return send(res, 403, { error: 'Origin not allowed' });
    cors(req, res);
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    const url = new URL(req.url, `http://${req.headers.host}`);
    const p = url.pathname;

    if (p === '/health' && req.method === 'GET') return send(res, 200, { ok: true, name: 'GP Flow runner', version: VERSION, paired: readJson(AUTH, { tokens: [] }).tokens.length > 0, paused: isPaused() });
    if (p === '/pair' && req.method === 'POST') return send(res, 200, pair(await readBody(req)));
    // Shows a fresh code in the runner window (the code itself is never sent back).
    if (p === '/pairing-code' && req.method === 'POST') { newPairingCode(); return send(res, 200, { ok: true }); }
    if (!checkToken(req)) return send(res, 401, { error: 'Not paired: enter the pairing code shown in the runner window' });

    for (const r of extraRoutes) if (await r(req, res, url)) return;

    let m;
    if (p === '/panic' && req.method === 'POST') { panic(); return send(res, 200, { ok: true, paused: true }); }
    if (p === '/resume' && req.method === 'POST') { localStorage.removeItem('gpflow.paused'); log('Resumed.'); return send(res, 200, { ok: true, paused: false }); }
    if (p === '/status' && req.method === 'GET') return send(res, 200, { paused: isPaused(), running: [...running], approvals: listApprovals().length, flows: listFlows().length,
      driveVault: helpers.driveVault?.status().status || 'not set up', telegram: helpers.telegram?.status() || 'off', cloudKey: !!helpers.cloudKeyAvailable?.() });
    if (p === '/flows' && req.method === 'GET') return send(res, 200, listFlows());
    if ((m = p.match(/^\/flows\/([\w-]{1,64})$/))) {
      if (req.method === 'PUT') {
        const d = await readBody(req);
        if (!Array.isArray(d.nodes)) throw httpErr(400, 'Not a GP Flow workflow');
        const flow = { id: m[1], name: String(d.name || 'Untitled').slice(0, 120), nodes: d.nodes, edges: d.edges || [], updated: new Date().toISOString() };
        writeJson(flowFile(m[1]), flow); log('Flow saved:', flow.name);
        return send(res, 200, { ok: true });
      }
      if (req.method === 'DELETE') { if (existsSync(flowFile(m[1]))) unlinkSync(flowFile(m[1])); return send(res, 200, { ok: true }); }
    }
    if ((m = p.match(/^\/flows\/([\w-]{1,64})\/run$/)) && req.method === 'POST') {
      const flow = findFlow(m[1]); if (!flow) throw httpErr(404, 'No such flow');
      const b = await readBody(req);
      return send(res, 200, await runStored(flow, String(b.input || '')));
    }
    if (p === '/transcribe' && req.method === 'POST') {
      const buf = await readRaw(req, 25e6);
      if (buf.length < 100) throw httpErr(400, 'No audio');
      const lang = /^[a-z]{2}$/.test(url.searchParams.get('lang') || '') ? url.searchParams.get('lang') : 'auto';
      return send(res, 200, await transcribe(buf, lang));
    }
    if ((m = p.match(/^\/hook\/([\w-]{1,64})\/([\w-]{1,64})$/)) && req.method === 'POST') {
      // Webhook trigger: the request body (text or JSON) is the flow's input; the reply is its output.
      const flow = findFlow(m[1]); if (!flow) throw httpErr(404, 'No such flow');
      const node = flow.nodes.find((n) => n.id === m[2] && n.type === 'webhook');
      if (!node) throw httpErr(404, 'That flow has no Webhook trigger with this id');
      const body = (await readRaw(req, 1e6)).toString('utf8');
      return send(res, 200, await runStored(flow, body, [node.id], 'webhook'));
    }
    if (p === '/python' && req.method === 'POST') {
      const b = await readBody(req);
      if (typeof b.code !== 'string' || b.code.length > 100_000) throw httpErr(400, 'code is required');
      try { return send(res, 200, await globalThis.__gpPython(b.code, String(b.input ?? ''), b.vars || {}, { timeout: b.timeout, allowNetwork: b.allowNetwork })); }
      catch (e) { return send(res, 200, { error: redact(e.message) }); }
    }
    if (p === '/inbox' && req.method === 'GET') return send(res, 200, readJson(INBOX, []));
    if (p === '/inbox' && req.method === 'PUT') { const b = await readBody(req); return send(res, 200, { count: mergeInbox(b.items).length }); }
    if (p === '/settings' && req.method === 'PUT') {
      const b = await readBody(req);
      if (typeof b.ollamaUrl === 'string' && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(b.ollamaUrl)) localStorage.setItem('rioflow.ollamaUrl', b.ollamaUrl);
      if (typeof b.forceCpu === 'boolean') localStorage.setItem('rioflow.forceCpu', b.forceCpu ? '1' : '0');
      if (b.envVars && typeof b.envVars === 'object') localStorage.setItem('gpflow.envVars', JSON.stringify(Object.fromEntries(Object.entries(b.envVars).filter(([k, v]) => /^[\w-]{1,40}$/.test(k) && typeof v === 'string').slice(0, 100))));
      if (['local', 'hybrid', 'cloud'].includes(b.aiBrain)) localStorage.setItem('gpflow.aiBrain', b.aiBrain);
      if (typeof b.cloudModel === 'string' && /^[\w.\/:-]{0,100}$/.test(b.cloudModel)) b.cloudModel ? localStorage.setItem('gpflow.cloudModel', b.cloudModel) : localStorage.removeItem('gpflow.cloudModel');
      if (typeof b.privateMode === 'boolean') localStorage.setItem('gpflow.privateMode', b.privateMode ? '1' : '0');
      if (typeof b.tgOwnerChat === 'string' && /^[\d\s,;-]{0,80}$/.test(b.tgOwnerChat)) localStorage.setItem('rioflow.tgOwnerChat', b.tgOwnerChat);
      if (typeof b.tgOnRunner === 'boolean') localStorage.setItem('gpflow.tgOnRunner', b.tgOnRunner ? '1' : '0');
      if ('tgOnRunner' in b || 'tgOwnerChat' in b) helpers.telegram?.check?.();
      if (typeof b.model === 'string' && /^[\w.:/-]{1,80}$/.test(b.model)) localStorage.setItem('rioflow.inboxModel', b.model);
      return send(res, 200, { ok: true });
    }
    if (p === '/approvals' && req.method === 'GET') return send(res, 200, listApprovals());
    if ((m = p.match(/^\/approvals\/([0-9a-f]{12})$/)) && req.method === 'POST') {
      const b = await readBody(req);
      if (!answerApproval(m[1], b.allow === true)) throw httpErr(404, 'No such approval (already answered or expired)');
      return send(res, 200, { ok: true });
    }
    if (p === '/runs' && req.method === 'GET') {
      const lines = existsSync(RUNS) ? readFileSync(RUNS, 'utf8').trim().split('\n').filter(Boolean) : [];
      return send(res, 200, lines.slice(-50).reverse().map((l) => JSON.parse(l)));
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    send(res, e.status || 500, { error: redact(e.message || String(e)) });
  }
});

// Optional add-ons (scheduler, MCP) load before the server starts listening.
for (const addon of ['./drive-vault.mjs', './cloud-proxy.mjs', './scheduler.mjs', './mcp.mjs', './mcp-bridge.mjs', './telegram.mjs']) {
  if (existsSync(new URL(addon, import.meta.url))) (await import(addon)).install(Object.assign(helpers, { extraRoutes, log }));
}

server.listen(PORT, HOST, () => {
  log(`GP Flow runner on http://${HOST}:${PORT}  (data: ${DATA_DIR})`);
  newPairingCode();
});
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is busy: is the runner already running?` : e); process.exit(1); });
