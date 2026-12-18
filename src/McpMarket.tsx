import { useEffect, useState } from 'react';
import * as rn from './lib/runner';
import type { Approval } from './lib/run';

/** Curated official MCP servers on the runner: install (asks first), turn on or off. */
export function McpMarket({ approve }: { approve: (a: Approval) => Promise<boolean> }) {
  const [list, setList] = useState<rn.CatalogEntry[] | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const load = () => rn.mcpCatalog().then(setList, (e) => setMsg(e?.message || String(e)));
  useEffect(() => { load(); }, []);
  const install = async (s: rn.CatalogEntry) => {
    const ok = await approve({
      title: `Download and install the MCP server "${s.name}"?`,
      detail: `${s.package} from the official ${s.kind === 'npm' ? 'npm registry (npmjs.com)' : 'Python package index (pypi.org)'}.\nSize: ${s.size}.\nIt is installed into runner/data on the drive and can be removed by deleting that folder.\n\n${s.about}`,
    });
    if (!ok) return;
    setBusy(s.id); setMsg(`Installing ${s.name}… this can take a few minutes on the drive.`);
    try { await rn.mcpInstall(s.id); setMsg(`${s.name} is installed and on.`); } catch (e: any) { setMsg(e?.message || String(e)); }
    finally { setBusy(''); load(); }
  };
  if (!list) return <p className="af-hint">{msg || 'Loading the MCP catalog…'}</p>;
  return (
    <div className="af-market">
      <p className="af-hint">Official open-source MCP servers. Turned-on servers appear in the MCP tool node as <code>runner:&lt;name&gt;</code>.</p>
      {list.map((s) => (
        <div key={s.id} className="af-market-row">
          <div><b>{s.name}</b> <code>runner:{s.id}</code><br /><span className="af-hint">{s.about}</span><br />
            <span className="af-hint">{s.package} · {s.builtin ? 'included' : s.size}</span></div>
          <div className="af-versions-actions">
            {!s.installed
              ? <button disabled={!!busy} onClick={() => install(s)}>{busy === s.id || s.installing ? 'Installing…' : 'Install'}</button>
              : <label className="af-check"><input type="checkbox" checked={s.enabled} onChange={async (e) => { try { await rn.mcpEnable(s.id, e.target.checked); } catch (x: any) { setMsg(x?.message); } load(); }} /> On</label>}
          </div>
        </div>))}
      {msg && <p className="af-status">{msg}</p>}
    </div>
  );
}
