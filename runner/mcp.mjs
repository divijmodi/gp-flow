// MCP server for GP Flow: Streamable HTTP at http://127.0.0.1:8800/mcp (official MCP TypeScript SDK).
// Same protection as the rest of the runner: localhost only, allowed Host/Origin, and the pairing token
// (Authorization: Bearer …) is checked by server.mjs before this route is reached.
//
// Fixed contract (the GP voice app is built against it):
//   inbox_add(text, source)        → adds a capture to the Inbox and sorts it with the local AI
//   list_flows()                   → flows stored on the runner
//   run_flow(name_or_id, input?)   → runs a flow, returns its text output
//   get_today()                    → today's tasks, events and Inbox summary
// Plus, for confirming by voice: list_approvals(), answer_approval(id, allow).
import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { classifyAI, classifyRules, summarize, toText } from './dist/engine.mjs';

const SOURCES = ['voice', 'typed', 'telegram', 'email'];
const text = (t, structured) => ({ content: [{ type: 'text', text: t }], ...(structured ? { structuredContent: structured } : {}) });

export function install(h) {
  const { listFlows, findFlow, runStored, mergeInbox, readInbox, listApprovals, answerApproval, readRuns, log } = h;

  const sortInBackground = async (item) => {
    const model = localStorage.getItem('rioflow.inboxModel') || localStorage.getItem('rioflow.lastModel') || 'qwen2.5:3b';
    let r, sortedBy = 'ai', error;
    try { r = await classifyAI(item.text, model); }
    catch (e) { r = classifyRules(item.text); sortedBy = 'rules'; error = `AI unavailable, sorted by simple rules: ${e.message}`; }
    mergeInbox([{ ...item, ...r, status: 'sorted', sortedBy, reviewed: false, error, updated: new Date().toISOString() }]);
  };

  function buildServer() {
    const server = new McpServer({ name: 'gp-flow', version: '0.1.0' });

    server.registerTool('inbox_add', {
      title: 'Add to GP Flow Inbox',
      description: 'Capture a task, idea, note, event or message to answer into the GP Flow Inbox. The local AI sorts it.',
      inputSchema: { text: z.string().min(1).max(4000), source: z.enum(SOURCES).default('voice') },
    }, async ({ text: t, source }) => {
      const now = new Date().toISOString();
      const item = { id: randomUUID(), text: t.trim(), source, created: now, updated: now, status: 'new' };
      mergeInbox([item]);
      sortInBackground(item).catch(() => {});
      log(`MCP inbox_add (${source})`);
      return text(`Added to your Inbox. It will be sorted in a moment.`, { id: item.id });
    });

    server.registerTool('list_flows', {
      title: 'List GP Flow flows',
      description: 'List the flows stored on the GP Flow runner, with their triggers.',
      inputSchema: {},
    }, async () => {
      const flows = listFlows().map((f) => ({ id: f.id, name: f.name, triggers: f.triggers.map((t) => t.type), updated: f.updated }));
      return text(flows.length ? flows.map((f) => `• ${f.name} (id ${f.id}; ${f.triggers.join(', ') || 'no trigger'})`).join('\n') : 'No flows on the runner yet.', { flows });
    });

    server.registerTool('run_flow', {
      title: 'Run a GP Flow flow',
      description: 'Run a stored flow by name or id and return its text output. If the flow wants to send, delete or invite, it waits until the owner approves.',
      inputSchema: { name_or_id: z.string().min(1).max(120), input: z.string().max(8000).optional() },
    }, async ({ name_or_id, input }) => {
      const flow = findFlow(name_or_id);
      if (!flow) return { ...text(`No flow called "${name_or_id}". Use list_flows to see them.`), isError: true };
      try {
        const r = await runStored(flow, input || '', undefined, 'mcp');
        const out = r.output || '(no output)';
        return { ...text(r.errors.length ? `${out}\n\nProblems: ${r.errors.join('; ')}` : out, { status: r.status, output: r.output, errors: r.errors }), isError: r.status !== 'ok' && !r.output };
      } catch (e) { return { ...text(e.message), isError: true }; }
    });

    server.registerTool('get_today', {
      title: "Today's overview",
      description: "Today's tasks, events and Inbox summary from GP Flow (local data; Google parts when connected).",
      inputSchema: {},
    }, async () => {
      const t = summarize(readInbox());
      t.google = { note: 'Google Tasks and Calendar are not read on the runner (they need the sign-in in the GP Flow app).' };
      const waiting = listApprovals().length;
      return text(toText(t, waiting ? [`${waiting} action(s) wait for your approval.`] : []), { ...t, approvals_waiting: waiting });
    });

    server.registerTool('list_approvals', {
      title: 'Actions waiting for approval',
      description: 'List actions (sending, deleting, inviting) that wait for the owner to approve.',
      inputSchema: {},
    }, async () => {
      const a = listApprovals();
      return text(a.length ? a.map((x) => `• [${x.id}] ${x.title} (flow "${x.flow}")\n${x.detail}`).join('\n\n') : 'Nothing waits for approval.', { approvals: a });
    });

    server.registerTool('answer_approval', {
      title: 'Approve or deny a waiting action',
      description: 'Answer a waiting approval. Call this ONLY after reading the action to the owner and hearing them clearly say yes (allow) or no (deny) for this exact action. Never decide on your own.',
      inputSchema: { id: z.string().regex(/^[0-9a-f]{12}$/), allow: z.boolean() },
      annotations: { destructiveHint: true },
    }, async ({ id, allow }) => {
      const ok = answerApproval(id, allow, 'voice');
      return ok ? text(allow ? 'Allowed. It will go ahead now.' : 'Denied. Nothing was done.') : { ...text('No such approval (already answered or expired).'), isError: true };
    });

    return server;
  }

  // Stateless Streamable HTTP: a fresh server and transport per request (simple and robust for local use).
  h.extraRoutes.push(async (req, res, url) => {
    if (url.pathname !== '/mcp') return false;
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }).end(); return true; }
    const body = await h.readBody(req);
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
    return true;
  });
  log('MCP server on http://127.0.0.1:8800/mcp (pairing token required).');
}
