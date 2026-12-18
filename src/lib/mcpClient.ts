// MCP client for the MCP Tool node, in the browser.
//   "runner:<id>"   a starter-pack server on the background runner (stdio, through the runner's bridge)
//   "https://…/mcp" a remote MCP server over Streamable HTTP (it must allow this site via CORS)
// On the runner itself, runner/mcp-bridge.mjs installs its own globalThis.__gpMcp first, so this does nothing there.
import * as rn from './runner';

export type McpToolInfo = { name: string; description?: string; readOnly?: boolean; inputSchema?: any };
export type McpApi = { tools: (server: string) => Promise<McpToolInfo[]>; call: (server: string, tool: string, args: any) => Promise<{ text: string; isError: boolean }> };

const remote = new Map<string, Promise<any>>();
async function remoteClient(url: string) {
  if (!remote.has(url)) {
    remote.set(url, (async () => {
      const [{ Client }, { StreamableHTTPClientTransport }] = await Promise.all([
        import('@modelcontextprotocol/sdk/client/index.js'), import('@modelcontextprotocol/sdk/client/streamableHttp.js')]);
      const c = new Client({ name: 'gp-flow', version: '0.1.0' });
      await c.connect(new StreamableHTTPClientTransport(new URL(url)));
      return c;
    })().catch((e) => { remote.delete(url); throw new Error(`Can't connect to ${url}: ${e?.message || e}`); }));
  }
  return remote.get(url)!;
}

export const api: McpApi = {
  async tools(server) {
    if (server.startsWith('runner:')) return (await rn.mcpServers()).find((s) => s.id === server.slice(7))?.tools || [];
    const c = await remoteClient(server);
    return (await c.listTools()).tools.map((t: any) => ({ name: t.name, description: t.description, readOnly: !!t.annotations?.readOnlyHint, inputSchema: t.inputSchema }));
  },
  async call(server, tool, args) {
    if (server.startsWith('runner:')) return rn.mcpCall(server.slice(7), tool, args);
    const c = await remoteClient(server);
    const r = await c.callTool({ name: tool, arguments: args });
    return { text: (r.content || []).map((x: any) => (x.type === 'text' ? x.text : `[${x.type}]`)).join('\n'), isError: !!r.isError };
  },
};

const g = globalThis as any;
if (!g.__gpMcp) g.__gpMcp = api;

// Python Code node in the browser: sent to the paired runner, which runs it with the drive's Python.
if (!g.__gpPython) g.__gpPython = (code: string, input: string, vars: Record<string, string>, opts: any) => {
  if (!rn.isPaired()) throw new Error('Python runs on the background runner: start it and pair it in ⚙ Runner');
  return rn.python(code, input, vars, opts);
};

// "Run another flow" in the browser: runs a flow stored on the paired background runner.
if (!g.__gpSubflow) g.__gpSubflow = async (nameOrId: string, input: string) => {
  const flows = await rn.listFlows();
  const f = flows.find((x) => x.id === nameOrId) || flows.find((x) => x.name.toLowerCase() === nameOrId.toLowerCase());
  if (!f) throw new Error(`No flow called "${nameOrId}" on the runner (send it there with ⚙ Runner)`);
  const r = await rn.runFlow(f.id, input);
  if (r.status !== 'ok' && !r.output) throw new Error(r.errors.join('; ') || 'The flow failed');
  return r.output;
};
