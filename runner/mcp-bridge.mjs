// Bridge to local stdio MCP servers (the starter pack in mcp-starter.json, run from node_modules; no npx downloads).
//   GET  /mcp-servers                 → servers and their tools
//   POST /mcp-servers/:id/call        → { tool, args } → { text, isError }
// Approval for tools that change things is asked by the MCP Tool node itself, before it calls here.
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { DATA_DIR } from './dist/engine.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const DRIVE = parse(REPO).root.replace(/\\$/, '');
const fill = (s) => s.replace('{DRIVE}', DRIVE).replace('{DATA}', DATA_DIR);
const SERVERS = JSON.parse(readFileSync(join(HERE, 'mcp-starter.json'), 'utf8'));

const clients = new Map(); // id -> Promise<Client>
function connect(s) {
  if (clients.has(s.id)) return clients.get(s.id);
  const pkg = JSON.parse(readFileSync(join(REPO, 'node_modules', s.package, 'package.json'), 'utf8'));
  const bin = join(REPO, 'node_modules', s.package, typeof pkg.bin === 'string' ? pkg.bin : Object.values(pkg.bin)[0]);
  const args = (s.args || []).map(fill);
  for (const a of args) if (/GPFlow-files$/.test(a)) mkdirSync(a, { recursive: true });
  const env = { PATH: process.env.PATH || '', SYSTEMROOT: process.env.SYSTEMROOT || '', TEMP: process.env.TEMP || '', TMP: process.env.TMP || '' };
  for (const [k, v] of Object.entries(s.env || {})) env[k] = fill(v);
  const p = (async () => {
    const c = new Client({ name: 'gp-flow-runner', version: '0.1.0' });
    await c.connect(new StdioClientTransport({ command: process.execPath, args: [bin, ...args], env, stderr: 'ignore' }));
    return c;
  })();
  p.catch(() => clients.delete(s.id));
  clients.set(s.id, p);
  return p;
}
const serverById = (id) => SERVERS.find((s) => s.id === id);

export async function listServers() {
  return Promise.all(SERVERS.map(async (s) => {
    try {
      const c = await connect(s);
      const { tools } = await c.listTools();
      return { id: s.id, name: s.name, about: s.about, tools: tools.map((t) => ({ name: t.name, description: (t.description || '').slice(0, 300), readOnly: !!t.annotations?.readOnlyHint, inputSchema: t.inputSchema })) };
    } catch (e) { return { id: s.id, name: s.name, about: s.about, error: e.message, tools: [] }; }
  }));
}
export async function callTool(id, tool, args) {
  const s = serverById(id); if (!s) throw new Error(`No MCP server "${id}" on the runner`);
  const c = await connect(s);
  const r = await c.callTool({ name: tool, arguments: args || {} }, undefined, { timeout: 120_000 });
  const text = (r.content || []).map((x) => (x.type === 'text' ? x.text : `[${x.type}]`)).join('\n');
  return { text, isError: !!r.isError };
}

export function install(h) {
  // Lets flows running on the runner call these servers directly (used by the MCP Tool node).
  globalThis.__gpMcp = {
    tools: async (server) => (await listServers()).find((s) => s.id === server.replace(/^runner:/, ''))?.tools || [],
    call: (server, tool, args) => callTool(server.replace(/^runner:/, ''), tool, args),
  };
  h.extraRoutes.push(async (req, res, url) => {
    if (url.pathname === '/mcp-servers' && req.method === 'GET') { h.send(res, 200, await listServers()); return true; }
    const m = url.pathname.match(/^\/mcp-servers\/([\w-]+)\/call$/);
    if (m && req.method === 'POST') {
      const b = await h.readBody(req);
      if (typeof b.tool !== 'string') throw h.httpErr(400, 'tool is required');
      h.send(res, 200, await callTool(m[1], b.tool, b.args)); return true;
    }
    return false;
  });
  process.on('exit', () => { for (const p of clients.values()) p.then((c) => c.close()).catch(() => {}); });
  h.log(`MCP starter pack: ${SERVERS.map((s) => s.id).join(', ')} (started on first use).`);
}
