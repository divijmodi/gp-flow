// MCP servers on the runner: a small curated catalog of official open-source servers (mcp-catalog.json).
// Built-in ones ship in node_modules; others are installed on request into runner/data (npm --prefix or
// pip --target), so neither GP Flow's package.json nor the drive's shared Python changes.
//   GET  /mcp-servers                 → enabled servers and their tools
//   POST /mcp-servers/:id/call        → { tool, args } → { text, isError }
//   GET  /mcp-catalog                 → every catalog entry with installed/enabled state
//   POST /mcp-catalog/:id/install     → download and install (the app asks the owner first)
//   POST /mcp-catalog/:id/enable      → { on: boolean }
// Approval for tools that change things is asked by the MCP Tool node itself, before it calls here.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname, parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { DATA_DIR } from './dist/engine.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const DRIVE = parse(REPO).root.replace(/\\$/, '');
const PYTHON = process.env.GPFLOW_PYTHON || join(DRIVE, 'AI-Companion', 'python', 'python.exe');
const NODE_PREFIX = join(DATA_DIR, 'mcp-node');
const PY_TARGET = join(DATA_DIR, 'mcp-python');
const STATE = join(DATA_DIR, 'mcp-state.json');
const fill = (s) => s.replace('{DRIVE}', DRIVE).replace('{DATA}', DATA_DIR);
const CATALOG = JSON.parse(readFileSync(join(HERE, 'mcp-catalog.json'), 'utf8'));

const state = () => { try { return JSON.parse(readFileSync(STATE, 'utf8')); } catch { return { enabled: {}, installed: {} }; } };
const saveState = (s) => writeFileSync(STATE, JSON.stringify(s, null, 2));
const npmPath = (pkg) => [join(REPO, 'node_modules', pkg), join(NODE_PREFIX, 'node_modules', pkg)].find((p) => existsSync(join(p, 'package.json')));
const isInstalled = (s) => s.kind === 'npm' ? !!npmPath(s.package) : existsSync(join(PY_TARGET, s.module));
const isEnabled = (s) => { const e = state().enabled[s.id]; return isInstalled(s) && (e === undefined ? !!s.builtin : e); };

const clients = new Map(); // id -> Promise<Client>
function launch(s) {
  const args = (s.args || []).map(fill);
  for (const a of args) if (/GPFlow-files$/.test(a)) mkdirSync(a, { recursive: true });
  const env = { PATH: process.env.PATH || '', SYSTEMROOT: process.env.SYSTEMROOT || '', TEMP: process.env.TEMP || '', TMP: process.env.TMP || '', PYTHONIOENCODING: 'utf-8' };
  for (const [k, v] of Object.entries(s.env || {})) env[k] = fill(v);
  if (s.kind === 'npm') {
    const dir = npmPath(s.package);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    return { command: process.execPath, args: [join(dir, typeof pkg.bin === 'string' ? pkg.bin : Object.values(pkg.bin)[0]), ...args], env };
  }
  // pip --target folder first on the path; -s keeps the user's own site-packages out.
  const boot = `import sys, runpy; sys.path.insert(0, ${JSON.stringify(PY_TARGET)}); sys.argv = [${JSON.stringify(s.module)}] + sys.argv[1:]; runpy.run_module(${JSON.stringify(s.module)}, run_name='__main__')`;
  return { command: PYTHON, args: ['-s', '-c', boot, ...args], env };
}
function connect(s) {
  if (clients.has(s.id)) return clients.get(s.id);
  const p = (async () => {
    const c = new Client({ name: 'gp-flow-runner', version: '0.1.0' });
    await c.connect(new StdioClientTransport({ ...launch(s), stderr: 'ignore' }));
    return c;
  })();
  p.catch(() => clients.delete(s.id));
  clients.set(s.id, p);
  return p;
}
function disconnect(id) { const p = clients.get(id); clients.delete(id); p?.then((c) => c.close()).catch(() => {}); }
const serverById = (id) => CATALOG.find((s) => s.id === id);

export async function listServers() {
  return Promise.all(CATALOG.filter(isEnabled).map(async (s) => {
    try {
      const c = await connect(s);
      const { tools } = await c.listTools();
      return { id: s.id, name: s.name, about: s.about, tools: tools.map((t) => ({ name: t.name, description: (t.description || '').slice(0, 300), readOnly: !!t.annotations?.readOnlyHint, inputSchema: t.inputSchema })) };
    } catch (e) { return { id: s.id, name: s.name, about: s.about, error: e.message, tools: [] }; }
  }));
}
export async function callTool(id, tool, args) {
  const s = serverById(id); if (!s || !isEnabled(s)) throw new Error(`MCP server "${id}" is not installed and turned on (⚙ Runner → MCP servers)`);
  const c = await connect(s);
  const r = await c.callTool({ name: tool, arguments: args || {} }, undefined, { timeout: 120_000 });
  const text = (r.content || []).map((x) => (x.type === 'text' ? x.text : `[${x.type}]`)).join('\n');
  return { text, isError: !!r.isError };
}

const installing = new Map(); // id -> Promise
function installServer(s, log) {
  if (installing.has(s.id)) return installing.get(s.id);
  const run = (cmd, args) => new Promise((res, rej) => execFile(cmd, args, { timeout: 15 * 60_000, windowsHide: true, maxBuffer: 2e7, env: { ...process.env, npm_config_cache: join(REPO, '.npm-cache') } },
    (err, _out, errOut) => (err ? rej(new Error((String(errOut).trim().split('\n').pop() || err.message).slice(0, 300))) : res())));
  log(`Installing MCP server "${s.name}" (${s.package})…`);
  const p = (async () => {
    if (s.kind === 'npm') {
      mkdirSync(NODE_PREFIX, { recursive: true });
      const npmCli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
      await run(process.execPath, [npmCli, 'install', '--prefix', NODE_PREFIX, '--no-fund', '--no-audit', '--omit=dev', s.package]);
    } else {
      mkdirSync(PY_TARGET, { recursive: true });
      await run(PYTHON, ['-s', '-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '--target', PY_TARGET, '--upgrade', s.package]);
    }
    const st = state(); st.installed[s.id] = new Date().toISOString(); st.enabled[s.id] = true; saveState(st);
    log(`Installed MCP server "${s.name}".`);
  })().finally(() => installing.delete(s.id));
  installing.set(s.id, p);
  return p;
}

export function install(h) { return installHook(h); }
function installHook(h) {
  // Lets flows running on the runner call these servers directly (used by the MCP Tool node).
  globalThis.__gpMcp = {
    tools: async (server) => (await listServers()).find((s) => s.id === server.replace(/^runner:/, ''))?.tools || [],
    call: (server, tool, args) => callTool(server.replace(/^runner:/, ''), tool, args),
  };
  h.extraRoutes.push(async (req, res, url) => {
    const p = url.pathname; let m;
    if (p === '/mcp-servers' && req.method === 'GET') { h.send(res, 200, await listServers()); return true; }
    if ((m = p.match(/^\/mcp-servers\/([\w-]+)\/call$/)) && req.method === 'POST') {
      const b = await h.readBody(req);
      if (typeof b.tool !== 'string') throw h.httpErr(400, 'tool is required');
      h.send(res, 200, await callTool(m[1], b.tool, b.args)); return true;
    }
    if (p === '/mcp-catalog' && req.method === 'GET') {
      h.send(res, 200, CATALOG.map((s) => ({ id: s.id, name: s.name, about: s.about, kind: s.kind, package: s.package, size: s.size, builtin: !!s.builtin,
        installed: isInstalled(s), enabled: isEnabled(s), installing: installing.has(s.id) })));
      return true;
    }
    if ((m = p.match(/^\/mcp-catalog\/([\w-]+)\/(install|enable)$/)) && req.method === 'POST') {
      const s = serverById(m[1]); if (!s) throw h.httpErr(404, 'Not in the catalog');
      if (m[2] === 'install') {
        if (isInstalled(s)) { h.send(res, 200, { ok: true, already: true }); return true; }
        try { await installServer(s, h.log); } catch (e) { throw h.httpErr(500, `Install failed: ${e.message}`); }
      } else {
        const b = await h.readBody(req);
        if (b.on && !isInstalled(s)) throw h.httpErr(400, 'Install it first');
        const st = state(); st.enabled[s.id] = !!b.on; saveState(st);
        if (!b.on) disconnect(s.id);
        h.log(`MCP server "${s.name}" turned ${b.on ? 'on' : 'off'}.`);
      }
      h.send(res, 200, { ok: true }); return true;
    }
    return false;
  });
  process.on('exit', () => { for (const p of clients.values()) p.then((c) => c.close()).catch(() => {}); });
  h.log(`MCP servers: ${CATALOG.filter(isEnabled).map((s) => s.id).join(', ') || 'none'} on (others in ⚙ Runner → MCP servers).`);
}
