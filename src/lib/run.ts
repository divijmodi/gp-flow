// In-browser flow runner (Phase 2). Runs nodes in dependency order from trigger nodes.
import type { Edge } from '@xyflow/react';
import type { AFNode } from '../nodes/types';
import { describeImages, type AgentMsg } from './ollama';
import { routedChat, routedTurn, badge } from './brain';
import { TOOLS } from './tools';
import * as vault from './vault';
import * as inboxStore from './inbox';
import { summarize, toText } from './today';
import { runCode } from './codeSandbox';
import { isGoogleNode, runGoogleNode } from '../nodes/googleNodes';
import { runTelegramNode } from '../nodes/telegramNodes';
import { runRagNode } from '../nodes/ragNodes';

const isTrigger = (t?: string) => t === 'manualTrigger' || t === 'telegramTrigger' || t === 'schedule' || t === 'webhook' || t === 'catch';

export type Approval = { title: string; detail: string; danger?: boolean };
export type TraceStep = { kind: 'thought' | 'call' | 'result' | 'error'; text: string };
export type NodeResult = { status: 'ok' | 'error' | 'skipped'; input?: string; output?: string; error?: string; ms?: number; branch?: string; trace?: TraceStep[];
  /** This output holds personal data: anything that uses it stays on this computer. */
  private?: boolean;
  /** Where an AI answer came from, and a note if it fell back to the local AI. */
  via?: 'cloud' | 'local'; aiNote?: string };

/** Nodes whose output is personal data (email, calendar, tasks, Inbox, knowledge base, images, incoming messages…). */
export const PERSONAL_NODES = new Set(['gMailSearch', 'gMailRead', 'gDraftCreate', 'gTaskList', 'gEventList', 'today', 'ragAsk', 'ragAdd', 'vision',
  'telegramTrigger', 'webhook', 'catch', 'mcpTool', 'subflow']);
/** Agent tools whose results are personal. */
const PERSONAL_TOOLS = new Set(['recall_person', 'search_knowledge', 'get_variable', 'list_variables']);
export type RunCtx = {
  signal: AbortSignal;
  onNode: (id: string, r: NodeResult | { status: 'running' }) => void;
  /** Ask the owner before anything that changes something or sends a secret. Resolves false if denied. */
  approve: (a: Approval) => Promise<boolean>;
  notify: (msg: string) => void;
};

/** Replace {{input}} and {{vars.name}}. Plain text substitution only; nothing is evaluated.
 *  {{secret.name}} is resolved only where allowSecrets is passed (HTTP request fields). */
export function template(s: string, input: string, vars: Record<string, string>, allowSecrets = false, used?: Set<string>) {
  return (s || '').replace(/\{\{\s*(input|vars\.([\w-]+)|secret\.([\w.-]+))\s*\}\}/g, (m, all, v, sec) => {
    if (all === 'input') return input;
    if (v) return vars[v] ?? '';
    if (!allowSecrets) throw new Error(`{{secret.${sec}}} can only be used in HTTP request fields`);
    const val = vault.getSecret(sec);
    if (val === undefined) throw new Error(vault.isUnlocked() ? `No secret named "${sec}" in the vault` : 'Unlock the vault to use secrets');
    used?.add(sec);
    return val;
  });
}

/** Safe condition mini-language: "contains: x", "equals: x", "starts with: x", "matches: regex", "not empty", "empty", "> n", "< n". */
export function evalCondition(cond: string, input: string): boolean {
  const c = cond.trim();
  const m = c.match(/^(contains|equals|starts with|ends with|matches|not contains)\s*:\s*([\s\S]*)$/i);
  const t = input.trim();
  if (m) {
    const op = m[1].toLowerCase(), v = m[2].trim();
    if (op === 'contains') return t.toLowerCase().includes(v.toLowerCase());
    if (op === 'not contains') return !t.toLowerCase().includes(v.toLowerCase());
    if (op === 'equals') return t.toLowerCase() === v.toLowerCase();
    if (op === 'starts with') return t.toLowerCase().startsWith(v.toLowerCase());
    if (op === 'ends with') return t.toLowerCase().endsWith(v.toLowerCase());
    if (op === 'matches') { try { return new RegExp(v, 'i').test(t); } catch { throw new Error('Bad regex in condition'); } }
  }
  if (/^not empty$/i.test(c)) return t.length > 0;
  if (/^empty$/i.test(c)) return t.length === 0;
  const n = c.match(/^(>=|<=|>|<)\s*(-?\d+(\.\d+)?)$/);
  if (n) {
    const x = parseFloat(t); if (isNaN(x)) return false;
    const y = parseFloat(n[2]);
    return n[1] === '>' ? x > y : n[1] === '<' ? x < y : n[1] === '>=' ? x >= y : x <= y;
  }
  throw new Error(`Unknown condition "${c}". Use e.g. "contains: yes", "equals: done", "not empty", "> 5".`);
}

export type RunOpts = {
  vars?: Record<string, string>;
  /** Treat everything in this run as personal (e.g. a loop body fed private items). */
  private?: boolean;
  depth?: number;
  /** Called before each node runs (debugger): resolve to continue, reject to stop. */
  beforeNode?: (id: string, input: string) => Promise<void>;
};

/** Run a flow. `startIds` limits which trigger nodes start it (the runner uses this); default: every trigger
 *  (except Error handler nodes, which run only when something fails). */
export async function runFlow(nodes: AFNode[], edges: Edge[], ctx: RunCtx, startInput = '', startIds?: string[], opts: RunOpts = {}) {
  const depth = opts.depth ?? 0;
  if (depth > 8) throw new Error('Too many nested loops or sub-flows (more than 8 levels)');
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const incoming = new Map<string, Edge[]>();
  edges.forEach((e) => incoming.set(e.target, [...(incoming.get(e.target) || []), e]));
  // Order: Kahn topological sort over nodes reachable from triggers.
  const reach = new Set<string>();
  const stack = nodes.filter((n) => isTrigger(n.type) && (startIds ? startIds.includes(n.id) : n.type !== 'catch')).map((n) => n.id);
  if (!stack.length) throw new Error('Add a Manual or Telegram trigger node to start the flow.');
  while (stack.length) {
    const id = stack.pop()!; if (reach.has(id)) continue; reach.add(id);
    edges.forEach((e) => { if (e.source === id) stack.push(e.target); });
  }
  const indeg = new Map<string, number>();
  reach.forEach((id) => indeg.set(id, (incoming.get(id) || []).filter((e) => reach.has(e.source)).length));
  const queue = [...reach].filter((id) => indeg.get(id) === 0);
  const order: string[] = [];
  while (queue.length) {
    const id = queue.shift()!; order.push(id);
    edges.forEach((e) => { if (e.source === id && reach.has(e.target)) { indeg.set(e.target, indeg.get(e.target)! - 1); if (indeg.get(e.target) === 0) queue.push(e.target); } });
  }

  const results = new Map<string, NodeResult>();
  const vars: Record<string, string> = opts.vars ?? {};
  const handled = new Set<string>(); // nodes already run as a loop body
  let privateRan = !!opts.private;
  const finish = (id: string, r: NodeResult, t0: number) => {
    // Secret values never appear in outputs, errors or traces.
    if (r.output) r.output = vault.redact(r.output);
    if (r.error) r.error = vault.redact(r.error);
    if (r.input) r.input = vault.redact(r.input);
    r.trace = r.trace?.map((t) => ({ ...t, text: vault.redact(t.text) }));
    r.ms = Math.round(performance.now() - t0);
    results.set(id, r); ctx.onNode(id, r);
  };
  for (const id of order) {
    if (ctx.signal.aborted) throw new DOMException('Stopped', 'AbortError');
    if (handled.has(id)) continue;
    const node = byId.get(id)!;
    const cfg = node.data.config || {};
    const ins = (incoming.get(id) || []).filter((e) => reach.has(e.source));
    // An input edge is live if its source ran ok and (for If/else, Loop) took this branch.
    const live = ins.filter((e) => {
      const r = results.get(e.source);
      return r?.status === 'ok' && (!r.branch || (e.sourceHandle ?? 'true') === r.branch);
    });
    if (!isTrigger(node.type) && !live.length) { const r: NodeResult = { status: 'skipped' }; results.set(id, r); ctx.onNode(id, r); continue; }
    const input = isTrigger(node.type) ? startInput : live.map((e) => results.get(e.source)!.output ?? '').join('\n\n');
    // Personal-data taint: from the node itself, a node marked private, any input that is private, or
    // (for {{vars.…}}) any private node that ran earlier in this run.
    const priv = !!opts.private || cfg.private === 'yes' || PERSONAL_NODES.has(node.type || '') || live.some((e) => results.get(e.source)?.private)
      || (privateRan && /\{\{\s*vars\./.test(JSON.stringify(cfg)));
    if (opts.beforeNode) await opts.beforeNode(id, input);
    ctx.onNode(id, { status: 'running' });
    const t0 = performance.now();
    let r: NodeResult;
    try {
      if (node.type === 'loop') r = { status: 'ok', ...(await runLoop(node, cfg, input, vars, ctx, nodes, edges, handled, results, depth, opts, priv)) };
      else if (node.type === 'merge') r = { status: 'ok', output: merge(cfg.mode, live.map((e) => results.get(e.source)!.output ?? '')) };
      else r = { status: 'ok', ...(await runNode(node, cfg, input, vars, ctx, depth, priv)) };
    } catch (e: any) {
      if (e?.name === 'AbortError') throw e;
      r = { status: 'error', error: e?.message || String(e), trace: e?.trace };
    }
    r.input = input.length > 20000 ? input.slice(0, 20000) + '…' : input;
    if (priv) { r.private = true; privateRan = true; }
    finish(id, r, t0);
  }

  // Error handler: if anything failed, run the "Error handler" nodes with a description of the failure.
  const failed = [...results.entries()].filter(([, r]) => r.status === 'error');
  const catchers = nodes.filter((n) => n.type === 'catch' && !reach.has(n.id));
  if (failed.length && catchers.length && !startIds?.some((x) => byId.get(x)?.type === 'catch')) {
    const text = failed.map(([id, r]) => `${byId.get(id)?.data.label || id}: ${r.error}`).join('\n');
    vars.error = text; vars.failed_node = byId.get(failed[0][0])?.data.label || failed[0][0];
    const more = await runFlow(nodes, edges, ctx, text, catchers.map((n) => n.id), { ...opts, vars, depth });
    more.forEach((r, id) => { if (!results.has(id)) results.set(id, r); });
  }
  return results;
}

function merge(mode: string | undefined, parts: string[]): string {
  const m = (mode || 'text').toLowerCase();
  if (m.startsWith('json')) return JSON.stringify(parts.map((p) => { try { return JSON.parse(p); } catch { return p; } }), null, 2);
  if (m.startsWith('first')) return parts.find((p) => p.trim()) ?? '';
  return parts.join('\n\n');
}

/** Loop: runs the nodes connected to its "each" handle once per item; "done" gets the list of results. */
async function runLoop(node: AFNode, cfg: Record<string, string>, input: string, vars: Record<string, string>, ctx: RunCtx,
  nodes: AFNode[], edges: Edge[], handled: Set<string>, results: Map<string, NodeResult>, depth: number, opts: RunOpts, loopPrivate = false): Promise<Partial<NodeResult>> {
  const src = template(cfg.items || '{{input}}', input, vars);
  let items: unknown[];
  try { const j = JSON.parse(src); items = Array.isArray(j) ? j : [j]; }
  catch { items = src.split(/\r?\n/).map((l) => l.trim()).filter(Boolean); }
  const max = Math.min(Math.max(parseInt(cfg.max || '100', 10) || 100, 1), 1000);
  if (items.length > max) throw new Error(`${items.length} items is more than the limit of ${max} (change "max")`);
  // Body: everything reachable from the "each" handle.
  const body = new Set<string>(); const st = edges.filter((e) => e.source === node.id && e.sourceHandle === 'each').map((e) => e.target);
  while (st.length) { const id = st.pop()!; if (body.has(id) || id === node.id) continue; body.add(id); edges.forEach((e) => { if (e.source === id) st.push(e.target); }); }
  const START = '__loop_item';
  const bodyNodes = [{ id: START, type: 'manualTrigger', position: { x: 0, y: 0 }, data: { label: 'Loop item', config: {} } } as AFNode, ...nodes.filter((n) => body.has(n.id))];
  const bodyEdges = [...edges.filter((e) => body.has(e.source) && body.has(e.target)),
    ...edges.filter((e) => e.source === node.id && e.sourceHandle === 'each').map((e) => ({ ...e, id: `${e.id}~`, source: START, sourceHandle: undefined }))];
  const outgoing = new Set(bodyEdges.map((e) => e.source));
  const out: string[] = [];
  let last = new Map<string, NodeResult>();
  for (let i = 0; i < items.length; i++) {
    if (ctx.signal.aborted) throw new DOMException('Stopped', 'AbortError');
    const it = items[i];
    vars.item = typeof it === 'string' ? it : JSON.stringify(it); vars.index = String(i);
    last = await runFlow(bodyNodes, bodyEdges, { ...ctx, onNode: () => {} }, vars.item, [START], { ...opts, vars, depth: depth + 1, private: opts.private || loopPrivate });
    const failed = [...last.entries()].find(([, r]) => r.status === 'error');
    if (failed && cfg.onError !== 'continue') throw new Error(`Item ${i + 1}: ${nodes.find((n) => n.id === failed[0])?.data.label}: ${failed[1].error}`);
    const ends = [...body].filter((id) => !outgoing.has(id) && last.get(id)?.status === 'ok').map((id) => last.get(id)!.output ?? '');
    out.push(ends.join('\n'));
  }
  // Show the last item's results on the body nodes, and don't run them again in the main pass.
  body.forEach((id) => { handled.add(id); const r = last.get(id) || { status: 'skipped' as const }; results.set(id, r); ctx.onNode(id, r); });
  return { output: JSON.stringify(out, null, 2), branch: 'done' };
}

async function runNode(node: AFNode, cfg: Record<string, string>, input: string, vars: Record<string, string>, ctx: RunCtx, depth = 0, priv = false): Promise<Partial<NodeResult>> {
  const T = (s: string) => template(s, input, vars);
  if (isGoogleNode(node.type)) return runGoogleNode(node.type, cfg, T, ctx);
  const tgr = await runTelegramNode(node, cfg, input, vars, ctx);
  if (tgr) return tgr;
  const rr = await runRagNode(node.type, cfg, T, ctx);
  if (rr) return rr;
  switch (node.type) {
    case 'webhook':  // In the browser a Webhook trigger runs like a manual one; the runner receives the calls.
    case 'catch':    // Error handler: its input is the description of what failed.
    case 'schedule': // In the browser a Schedule trigger runs like a manual one; the runner fires it on time.
    case 'manualTrigger':
      // Input given to the run (runner, MCP) wins over the start text typed in the node.
      return { output: input || T(cfg.input || '') };
    case 'chat': {
      if (!cfg.model) throw new Error('Pick a model');
      const prompt = T(cfg.prompt || '{{input}}');
      const msgs = [
        ...(cfg.system ? [{ role: 'system' as const, content: T(cfg.system) }] : []),
        { role: 'user' as const, content: prompt },
      ];
      const a = await routedChat(cfg.model, msgs, priv, ctx.signal);
      return { output: a.value, via: a.via, aiNote: a.note };
    }
    case 'agent': {
      if (!cfg.model) throw new Error('Pick a model');
      const allowed = (cfg.tools || '').split(/[\s,]+/).filter((t) => TOOLS[t]);
      const unknown = (cfg.tools || '').split(/[\s,]+/).filter((t) => t && !TOOLS[t]);
      if (unknown.length) throw new Error(`Unknown tool(s): ${unknown.join(', ')}`);
      const maxSteps = Math.min(Math.max(parseInt(cfg.maxSteps || '6', 10) || 6, 1), 20);
      const msgs: AgentMsg[] = [
        ...(cfg.system ? [{ role: 'system' as const, content: T(cfg.system) }] : []),
        { role: 'user', content: T(cfg.prompt || '{{input}}') },
      ];
      const trace: TraceStep[] = [];
      const specs = allowed.map((t) => TOOLS[t].spec);
      let personal = priv; let usedCloud = false; let note: string | undefined;
      for (let step = 0; step < maxSteps; step++) {
        const turn = await routedTurn(cfg.model, msgs, specs, personal, ctx.signal);
        const reply = turn.value;
        if (turn.via === 'cloud') usedCloud = true;
        if (turn.note) { note = turn.note; trace.push({ kind: 'error', text: turn.note }); }
        msgs.push(reply);
        if (!reply.tool_calls?.length) return { output: reply.content, trace: [...trace, { kind: 'thought', text: `Answer from ${badge(turn.via)} (${turn.model})` }],
          via: usedCloud && turn.via === 'cloud' ? 'cloud' : 'local', aiNote: note, private: personal || undefined };
        trace.push({ kind: 'thought', text: `${badge(turn.via)} step ${step + 1}${reply.content ? ': ' + reply.content : ''}` });
        if (reply.content) trace.push({ kind: 'thought', text: reply.content });
        for (const call of reply.tool_calls) {
          const name = call.function.name;
          let args: Record<string, any> = {};
          try { args = typeof call.function.arguments === 'string' ? JSON.parse(call.function.arguments || '{}') : call.function.arguments || {}; }
          catch { /* leave empty */ }
          trace.push({ kind: 'call', text: `${name}(${JSON.stringify(args)})` });
          let out: string;
          if (!allowed.includes(name)) out = `Error: tool "${name}" is not available`;
          else {
            try { out = await TOOLS[name].run(args, { signal: ctx.signal, vars, approve: ctx.approve }); }
            catch (e: any) { if (e?.name === 'AbortError') throw e; out = `Error: ${e?.message || e}`; }
          }
          trace.push({ kind: out.startsWith('Error:') ? 'error' : 'result', text: out.length > 600 ? out.slice(0, 600) + '…' : out });
          msgs.push({ role: 'tool', content: out, tool_name: name, tool_call_id: (call as any).id } as AgentMsg);
          // A personal tool result must never be sent to the cloud: the rest of this answer stays local.
          if (PERSONAL_TOOLS.has(name) && !personal) { personal = true; trace.push({ kind: 'thought', text: '🔒 That result is personal: the rest of this answer stays on this computer.' }); }
        }
      }
      throw Object.assign(new Error(`Agent stopped after ${maxSteps} steps without a final answer`), { trace });
    }
    case 'httpRequest': {
      const method = (cfg.method || 'GET').toUpperCase();
      const used = new Set<string>();
      const S = (s: string) => template(s, input, vars, true, used);
      const url = S(cfg.url);
      if (!/^https?:\/\//i.test(url)) throw new Error('URL must start with http:// or https://');
      const headers: Record<string, string> = {};
      for (const line of S(cfg.headers || '').split(/\r?\n/)) {
        const i = line.indexOf(':'); if (i > 0) headers[line.slice(0, i).trim()] = line.slice(i + 1).trim();
      }
      const hasBody = method !== 'GET' && method !== 'HEAD' && !!cfg.body;
      const body = hasBody ? S(cfg.body) : undefined;
      const changes = method !== 'GET' && method !== 'HEAD';
      if (changes || used.size) {
        const host = new URL(url).host;
        const ok = await ctx.approve({
          title: changes ? `Send a ${method} request to ${host}?` : `Send vault secret(s) to ${host}?`,
          detail: `${method} ${vault.redact(url)}` +
            (used.size ? `\nUses secret(s): ${[...used].join(', ')} (values hidden)` : '') +
            (body ? `\n\nBody:\n${vault.redact(body).slice(0, 500)}` : ''),
          danger: changes,
        });
        if (!ok) throw new Error('Not approved');
      }
      const res = await fetch(url, { method, signal: ctx.signal, headers, ...(body !== undefined ? { body } : {}) });
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
      return { output: text };
    }
    case 'ifElse': {
      const ok = evalCondition(cfg.condition || 'not empty', input);
      return { output: input, branch: ok ? 'true' : 'false' };
    }
    case 'mcpTool': {
      const mcp = (globalThis as any).__gpMcp;
      if (!mcp) throw new Error('MCP is not available here');
      const server = T(cfg.server || '').trim(), tool = T(cfg.tool || '').trim();
      if (!server) throw new Error('Choose a server, e.g. runner:files or an https://…/mcp address');
      if (!tool) throw new Error('Choose a tool (the panel lists them)');
      let args: any;
      try { args = JSON.parse(cfg.args || '{}'); } catch { throw new Error('Arguments must be JSON, e.g. {"path": "notes.txt"}'); }
      // Fill {{input}} / {{vars.x}} inside string values only, so the JSON stays valid.
      const fillDeep = (v: any): any => typeof v === 'string' ? T(v) : Array.isArray(v) ? v.map(fillDeep) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fillDeep(x)])) : v;
      args = fillDeep(args);
      const info = (await mcp.tools(server)).find((t: any) => t.name === tool);
      if (!info) throw new Error(`Tool "${tool}" not found on ${server}`);
      if (!info.readOnly && !(await ctx.approve({ title: `Run the MCP tool "${tool}" on ${server}?`, detail: `It may change something.\n\nArguments:\n${JSON.stringify(args, null, 2).slice(0, 1200)}`, danger: true })))
        throw new Error('Not approved');
      const r = await mcp.call(server, tool, args);
      if (r.isError) throw new Error(r.text.slice(0, 500) || 'The tool reported an error');
      return { output: r.text };
    }
    case 'wait': {
      const secs = Math.min(Math.max(parseFloat(T(cfg.seconds || '5')) || 0, 0), 3600);
      await new Promise<void>((res, rej) => {
        const t = setTimeout(res, secs * 1000);
        ctx.signal.addEventListener('abort', () => { clearTimeout(t); rej(new DOMException('Stopped', 'AbortError')); }, { once: true });
      });
      return { output: input };
    }
    case 'code': {
      const ms = Math.min(Math.max(parseInt(cfg.timeout || '5', 10) || 5, 1), 60) * 1000;
      const r = await runCode(cfg.code || 'return input;', input, vars, ms);
      Object.assign(vars, r.vars);
      return { output: r.output };
    }
    case 'python': {
      const py = (globalThis as any).__gpPython;
      if (!py) throw new Error('Python runs on the background runner: start it and pair it in ⚙ Runner');
      const net = /^y/i.test(cfg.allowNetwork || 'no');
      if (net && !(await ctx.approve({ title: 'Let this Python code use the network?', detail: (cfg.code || '').slice(0, 1200), danger: true })))
        throw new Error('Not approved');
      const r = await py(cfg.code || 'result = input', input, vars, { timeout: cfg.timeout, allowNetwork: net });
      Object.assign(vars, r.vars);
      return { output: r.output };
    }
    case 'subflow': {
      const sub = (globalThis as any).__gpSubflow;
      if (!sub) throw new Error('Sub-flows run flows stored on the background runner: pair it in ⚙ Runner');
      const name = T(cfg.flow || '').trim(); if (!name) throw new Error('Choose the flow to run (its name or id)');
      return { output: await sub(name, T(cfg.input || '{{input}}'), depth + 1) };
    }
    case 'jsonParse': {
      // Takes the first JSON object in the input (AI answers often wrap it in text or ```), and saves each
      // top-level field as a flow variable: {{vars.<prefix><field>}}.
      const t = input.replace(/```(?:json)?/g, '');
      const start = t.indexOf('{'), end = t.lastIndexOf('}');
      if (start < 0 || end <= start) throw new Error('No JSON object found in the input');
      let obj: any;
      try { obj = JSON.parse(t.slice(start, end + 1)); } catch { throw new Error('The input has a JSON object, but it is not valid JSON'); }
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('Expected a JSON object');
      const prefix = (cfg.prefix || '').replace(/[^\w-]/g, '');
      for (const [k, v] of Object.entries(obj)) if (/^[\w-]{1,40}$/.test(k)) vars[prefix + k] = typeof v === 'string' ? v : JSON.stringify(v);
      return { output: JSON.stringify(obj, null, 2) };
    }
    case 'vision': {
      // Image: a data: URL (from the file picker), an http(s) URL, or {{input}} holding either.
      const src = (cfg.image?.startsWith('data:') ? cfg.image : T(cfg.image || '{{input}}')).trim();
      let b64: string;
      if (src.startsWith('data:image/')) b64 = src.slice(src.indexOf(',') + 1);
      else if (/^https?:\/\//i.test(src)) {
        const res = await fetch(src, { signal: ctx.signal });
        if (!res.ok) throw new Error(`Could not download the image (HTTP ${res.status})`);
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.length > 8e6) throw new Error('Image is larger than 8 MB');
        let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        b64 = btoa(bin);
      } else throw new Error('Pick an image file in the panel, or give an image URL (http… or data:image/…)');
      const text = await describeImages(cfg.model || 'moondream', T(cfg.prompt || 'Describe this image.'), [b64], ctx.signal);
      return { output: text };
    }
    case 'weather': {
      const w = await (await import('./weather')).getWeather(T(cfg.city || '{{vars.city}}'), ctx.signal);
      Object.assign(vars, { weather: w.text, weather_now: `${w.now.temp}°C ${w.now.desc}`, weather_high: String(w.today.high), weather_low: String(w.today.low), weather_rain: String(w.today.rainChance) });
      return { output: w.text };
    }
    case 'backupAge': {
      // Days since anything in the GP Flow Drive folder last changed (Drive when signed in, else this browser's record).
      const g = await import('./google');
      let at: string | null = null, where = 'Drive';
      if (typeof document !== 'undefined' && g.isSignedIn()) at = await g.lastDriveSave();
      else { at = g.lastDriveSaveLocal(); where = 'this browser\'s record of Drive saves'; }
      if (!at) { vars.backup_days = '9999'; vars.backup_text = 'has never been saved to Drive'; return { output: '9999' }; }
      const days = Math.floor((Date.now() - new Date(at).getTime()) / 86400000);
      vars.backup_days = String(days); vars.backup_at = at; vars.backup_text = days === 0 ? 'was saved today' : `is ${days} day${days === 1 ? '' : 's'} old`;
      ctx.notify(`Last backup ${days} day(s) ago (${new Date(at).toLocaleString()}, from ${where}).`);
      return { output: String(days) };
    }
    case 'today': {
      // Local Inbox always; Google Tasks and Calendar only when asked (google: yes) and signed in in the browser.
      const t = summarize(inboxStore.all());
      if (/^y/i.test(cfg.google || '') && typeof (globalThis as any).document !== 'undefined') {
        try {
          const [tasksMod, calMod] = await Promise.all([import('./google/tasks'), import('./google/calendar')]);
          const end = new Date(); end.setHours(23, 59, 59, 999);
          const [gt, ge] = await Promise.all([
            tasksMod.listTasks('@default', { max: 50, signal: ctx.signal }),
            calMod.listEvents({ timeMin: new Date().toISOString(), timeMax: end.toISOString(), max: 50, signal: ctx.signal }),
          ]);
          t.google = {
            tasks: gt.filter((x) => x.due && x.due.slice(0, 10) <= t.date).map((x) => ({ title: x.title, due: x.due?.slice(0, 10) })),
            events: ge.map((e) => ({ title: e.summary || '(no title)', time: e.start.dateTime ? new Date(e.start.dateTime).toTimeString().slice(0, 5) : undefined })),
          };
        } catch (e: any) { t.google = { note: `(Google not included: ${e?.message || e})` }; }
      }
      // Weather line when a city is known (vars.city from the variable set) and weather isn't turned off.
      const extra: string[] = [];
      if (!/^n/i.test(cfg.weather || 'yes') && vars.city) {
        try { extra.push((await (await import('./weather')).getWeather(vars.city, ctx.signal)).text); }
        catch (e: any) { extra.push(`(Weather not included: ${e?.message || e})`); }
      }
      return { output: toText(t, extra) };
    }
    case 'set': {
      if (cfg.key) vars[cfg.key] = T(cfg.value);
      return { output: cfg.key ? input : T(cfg.value) };
    }
    case 'notify': {
      const msg = T(cfg.message || '{{input}}');
      ctx.notify(msg);
      return { output: msg };
    }
    default:
      throw new Error(`Node type "${node.type}" cannot run yet`);
  }
}
