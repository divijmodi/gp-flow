import { useEffect, useState } from 'react';
import * as versions from './lib/versions';
import * as g from './lib/google';

type Props = { flowId: string; current: () => versions.FlowDoc; signedIn: boolean; onRestore: (doc: versions.FlowDoc) => void; onClose: () => void };

export function VersionsPanel({ flowId, current, signedIn, onRestore, onClose }: Props) {
  const [list, setList] = useState(versions.list(flowId));
  const [note, setNote] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const refresh = () => setList(versions.list(flowId));
  useEffect(() => {
    if (!signedIn) return;
    g.loadVersionsFromDrive(flowId).then((r) => { if (r) { versions.merge(flowId, r); refresh(); } }).catch(() => {});
  }, [flowId, signedIn]);
  const sync = async () => { if (signedIn) try { await g.saveVersionsToDrive(flowId, versions.list(flowId)); } catch (e: any) { setMsg(`Saved here; Drive copy failed: ${e?.message || e}`); } };

  const now = current();
  return (
    <>
      <h3>🗂 Versions of “{now.name}”</h3>
      <p className="af-hint">The last 20 versions, kept in this browser{signedIn ? ' and in Drive' : ' (sign in to keep them in Drive too)'}. A version is saved when you save to Drive, send to the runner, or press Save version.</p>
      <form className="af-rule" onSubmit={async (e) => { e.preventDefault(); const ok = versions.save(flowId, now, note.trim() || 'Saved by hand'); setNote(''); refresh(); setMsg(ok ? 'Version saved' : 'Nothing changed since the last version'); if (ok) await sync(); }}>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" aria-label="Version note" />
        <button type="submit">Save version</button>
      </form>
      {list.length === 0 && <p className="af-hint">No versions yet.</p>}
      <ul className="af-versions">{list.map((v, i) => {
        const d = versions.diff(v.doc, now);
        const same = !d.added.length && !d.removed.length && !d.changed.length && !d.renamed && d.links === 'connections unchanged';
        return (
          <li key={v.id}>
            <div><b>{new Date(v.at).toLocaleString()}</b>{i === 0 && <span className="af-hint"> · newest</span>}<br /><span className="af-hint">{v.note} · {v.doc.nodes.length} nodes</span></div>
            <div className="af-versions-actions">
              <button onClick={() => setOpen(open === v.id ? null : v.id)}>{open === v.id ? 'Hide' : 'Compare with now'}</button>
              <button disabled={same} onClick={async () => {
                if (!window.confirm(`Restore the version from ${new Date(v.at).toLocaleString()}? The current flow is saved as a version first.`)) return;
                versions.save(flowId, now, 'Before restoring an older version'); onRestore(v.doc); refresh(); await sync(); setMsg('Restored');
              }}>Restore</button>
            </div>
            {open === v.id && (same ? <p className="af-hint">Same as now (positions aside).</p> : (
              <ul className="af-diff">
                {d.renamed && <li>Renamed: {d.renamed}</li>}
                {d.added.map((x) => <li key={'a' + x} className="add">+ {x}</li>)}
                {d.removed.map((x) => <li key={'r' + x} className="del">− {x}</li>)}
                {d.changed.map((x) => <li key={'c' + x} className="chg">~ {x}</li>)}
                <li className="af-hint">{d.links}</li>
              </ul>))}
          </li>);
      })}</ul>
      {msg && <p className="af-status">{msg}</p>}
      <button onClick={onClose}>Close</button>
    </>
  );
}
