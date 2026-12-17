// In-browser flow runner (Phase 2). Runs nodes in dependency order from trigger nodes.
import type { Edge } from '@xyflow/react';
import type { AFNode } from '../nodes/types';
import { chat, chatTurn, type AgentMsg } from './ollama';
import { TOOLS } from './tools';
import * as vault from './vault';
import * as inboxStore from './inbox';
import { summarize, toText } from './today';
import { isGoogleNode, runGoogleNode } from '../nodes/googleNodes';
import { runTelegramNode } from '../nodes/telegramNodes';
import { runRagNode } from '../nodes/ragNodes';

const isTrigger = (t?: string) => t === 'manualTrigger' || t === 'telegramTrigger' || t === 'schedule';

export type Approval = { title: string; detail: string; danger?: boolean };
export type TraceStep = { kind: 'thought' | 'call' | 'result' | 'error'; text: string };
export type NodeResult = { status: 'ok' | 'error' | 'skipped'; output?: string; error?: string; ms?: number; branch?: string; trace?: TraceStep[] };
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

/** Run a flow. `startIds` limits which trigger nodes start it (the runner uses this); default: every trigger. */
export async function runFlow(nodes: AFNode[], edges: Edge[], ctx: RunCtx, startInput = '', startIds?: string[]) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const incoming = new Map<string, Edge[]>();
  edges.forEach((e) => incoming.set(e.target, [...(incoming.get(e.target) || []), e]));
  // Order: Kahn topological sort over nodes reachable from triggers.
  const reach = new Set<string>();
  const stack = nodes.filter((n) => isTrigger(n.type) && (!startIds || startIds.includes(n.id))).map((n) => n.id);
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
  const vars: Record<string, string> = {};
  for (const id of order) {
    if (ctx.signal.aborted) throw new DOMException('Stopped', 'AbortError');
    const node = byId.get(id)!;
    const cfg = node.data.config || {};
    const ins = (incoming.get(id) || []).filter((e) => reach.has(e.source));
    // An input edge is live if its source ran ok and (for If/else) took this branch.
    const live = ins.filter((e) => {
      const r = results.get(e.source);
      return r?.status === 'ok' && (!r.branch || (e.sourceHandle ?? 'true') === r.branch);
    });
    if (!isTrigger(node.type) && !live.length) { const r: NodeResult = { status: 'skipped' }; results.set(id, r); ctx.onNode(id, r); continue; }
    const input = isTrigger(node.type) ? startInput : live.map((e) => results.get(e.source)!.output ?? '').join('\n\n');
    ctx.onNode(id, { status: 'running' });
    const t0 = performance.now();
    let r: NodeResult;
    try {
      r = { status: 'ok', ...(await runNode(node, cfg, input, vars, ctx)) };
    } catch (e: any) {
      if (e?.name === 'AbortError') throw e;
      r = { status: 'error', error: e?.message || String(e), trace: e?.trace };
    }
    // Secret values never appear in outputs, errors or traces.
    if (r.output) r.output = vault.redact(r.output);
    if (r.error) r.error = vault.redact(r.error);
    r.trace = r.trace?.map((t) => ({ ...t, text: vault.redact(t.text) }));
    r.ms = Math.round(performance.now() - t0);
    results.set(id, r); ctx.onNode(id, r);
  }
  return results;
}

async function runNode(node: AFNode, cfg: Record<string, string>, input: string, vars: Record<string, string>, ctx: RunCtx): Promise<Partial<NodeResult>> {
  const T = (s: string) => template(s, input, vars);
  if (isGoogleNode(node.type)) return runGoogleNode(node.type, cfg, T, ctx);
  const tgr = await runTelegramNode(node, cfg, input, vars, ctx);
  if (tgr) return tgr;
  const rr = await runRagNode(node.type, cfg, T, ctx);
  if (rr) return rr;
  switch (node.type) {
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
      return { output: await chat(cfg.model, msgs, ctx.signal) };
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
      for (let step = 0; step < maxSteps; step++) {
        const reply = await chatTurn(cfg.model, msgs, specs, ctx.signal);
        msgs.push(reply);
        if (!reply.tool_calls?.length) return { output: reply.content, trace };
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
          msgs.push({ role: 'tool', content: out, tool_name: name });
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
      return { output: toText(t) };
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
