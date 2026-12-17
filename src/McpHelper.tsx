import { useEffect, useState } from 'react';
import * as rn from './lib/runner';

/** Lists the runner's MCP servers and tools under the MCP Tool node, and fills the fields on click. */
export function McpHelper({ server, onPick }: { server: string; onPick: (patch: Record<string, string>) => void }) {
  const [servers, setServers] = useState<rn.McpServerInfo[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { rn.mcpServers().then(setServers, (e) => setErr(e?.message || String(e))); }, []);
  if (err) return <p className="af-hint">Starter-pack servers run on the background runner: {err}</p>;
  if (!servers) return <p className="af-hint">Loading MCP servers from the runner…</p>;
  const cur = servers.find((s) => `runner:${s.id}` === server);
  const example = (schema: any) => {
    const props = schema?.properties || {}; const out: Record<string, unknown> = {};
    for (const k of schema?.required || Object.keys(props).slice(0, 1)) out[k] = props[k]?.type === 'number' ? 0 : props[k]?.type === 'array' ? [] : props[k]?.type === 'boolean' ? false : '';
    return JSON.stringify(out, null, 1);
  };
  return (
    <div className="af-mcp">
      <div className="af-mcp-servers">{servers.map((s) => (
        <button key={s.id} className={`runner:${s.id}` === server ? 'on' : ''} title={s.error || s.about} onClick={() => onPick({ server: `runner:${s.id}` })}>
          {s.name}{s.error ? ' ⚠' : ''}</button>))}</div>
      {cur && <ul className="af-secrets">{cur.tools.map((t) => (
        <li key={t.name}><button onClick={() => onPick({ tool: t.name, args: example(t.inputSchema) })}>{t.name}</button>
          <span className="af-hint">{t.readOnly ? 'read-only' : 'asks first'} · {t.description?.slice(0, 90)}</span></li>))}</ul>}
    </div>
  );
}
