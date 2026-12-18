import { useEffect, useState } from 'react';
import * as rn from './lib/runner';
import * as inbox from './lib/inbox';
import * as ol from './lib/ollama';
import * as envs from './lib/envs';
import { McpMarket } from './McpMarket';
import type { Approval } from './lib/run';

type Props = { flowId: string; flowName: string; getDoc: () => unknown; onSent?: () => void; onClose: () => void; approve: (a: Approval) => Promise<boolean>; approvals: rn.RunnerApproval[]; refresh: () => void };

export function RunnerPanel({ flowId, flowName, getDoc, onSent, onClose, approvals, refresh, approve }: Props) {
  const [showMarket, setShowMarket] = useState(false);
  const [state, setState] = useState<'checking' | 'down' | 'unpaired' | 'ready'>('checking');
  const [msg, setMsg] = useState('');
  const [code, setCode] = useState('');
  const [flows, setFlows] = useState<rn.RunnerFlow[]>([]);
  const [runs, setRuns] = useState<rn.RunRecord[]>([]);
  const [busy, setBusy] = useState(false);

  const check = async () => {
    try {
      await rn.health();
      if (!rn.isPaired()) return setState('unpaired');
      setFlows(await rn.listFlows()); setRuns(await rn.runs()); setState('ready');
    } catch (e: any) { setMsg(e?.message || String(e)); setState(rn.isPaired() && !/reach/.test(e?.message) ? 'unpaired' : 'down'); }
  };
  useEffect(() => { check(); }, []);

  const act = async (fn: () => Promise<unknown>, done = '') => {
    setBusy(true); setMsg('');
    try { await fn(); if (done) setMsg(done); await check(); refresh(); } catch (e: any) { setMsg(e?.message || String(e)); }
    finally { setBusy(false); }
  };
  const onRunner = flows.find((f) => f.id === flowId);

  return (
    <>
      <h3>⚙ Background runner</h3>
      <p className="af-hint">Runs your saved flows on this computer (127.0.0.1:8800) even with this tab closed:
        schedules now, and the voice app through MCP later. Start it with <b>Start-GPFlow-Runner.bat</b> on the drive.</p>
      {state === 'checking' && <p className="af-hint">Checking…</p>}
      {state === 'down' && <><p className="af-status af-pre">{msg || rn.unreachable()}</p><button onClick={check}>Try again</button></>}
      {state === 'unpaired' && (
        <form onSubmit={(e) => { e.preventDefault(); act(() => rn.pair(code), 'Paired with the runner'); setCode(''); }}>
          <label>Pairing code (shown in the runner window)
            <input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="6 digits" /></label>
          <button className="af-primary" disabled={busy || !/^\d{6}$/.test(code.trim())} type="submit">Pair</button>
          <button type="button" onClick={() => act(() => rn.newPairingCode(), 'A new code is shown in the runner window')}>Show a new code</button>
        </form>
      )}
      {state === 'ready' && (
        <>
          <p className="af-hint">● Connected and paired.</p>
          {approvals.length > 0 && (
            <div className="af-output error"><h3>Waiting for your approval</h3>
              {approvals.map((a) => (
                <div key={a.id} className="af-approval">
                  <b>{a.title}</b><small>{a.flow}</small><pre>{a.detail}</pre>
                  <div className="af-modal-actions">
                    <button onClick={() => act(() => rn.decide(a.id, false), 'Denied')}>Deny</button>
                    <button className="af-primary" onClick={() => act(() => rn.decide(a.id, true), 'Allowed')}>Allow once</button>
                  </div>
                </div>))}
            </div>)}
          <button className="af-primary" disabled={busy} onClick={() => act(async () => {
            await rn.saveFlow(flowId, getDoc()); onSent?.();
            await rn.saveSettings({ ollamaUrl: ol.getOllamaUrl(), forceCpu: ol.getForceCpu(), model: localStorage.getItem('rioflow.inboxModel') || ol.getLastModel() || undefined, envVars: envs.activeVars() } as any);
          }, `"${flowName}" is on the runner`)}>{onRunner ? 'Update this flow on the runner' : 'Send this flow to the runner'}</button>
          {onRunner && <button disabled={busy} onClick={() => act(async () => {
            const r = await rn.runFlow(flowId); setMsg(`${r.status === 'ok' ? 'Done' : 'Finished with errors'} in ${r.ms} ms\n${r.output}${r.errors.length ? '\n' + r.errors.join('\n') : ''}`);
          })}>Run it on the runner now</button>}
          {onRunner && <button disabled={busy} onClick={() => act(() => rn.deleteFlow(flowId), 'Removed from the runner')}>Remove from the runner</button>}
          <button disabled={busy} onClick={() => act(async () => { const r = await rn.syncInbox(inbox.raw()); setMsg(`Inbox copied to the runner (${r.count} items)`); })}>Copy Inbox to the runner</button>
          <h3>Flows on the runner ({flows.length})</h3>
          <ul className="af-secrets">{flows.map((f) => <li key={f.id}>{f.name} <span className="af-hint">{f.triggers.map((t) => t.type.replace('Trigger', '')).join(', ')}</span></li>)}</ul>
          {runs.length > 0 && <><h3>Recent runs</h3>
            <ul className="af-secrets">{runs.slice(0, 8).map((r, i) => (
              <li key={i} title={(r.errors || []).join('\n') || r.output}><span className={'af-run-dot ' + (r.status === 'ok' ? 'ok' : 'error')} /> {r.flow}
                <span className="af-hint">{r.why} · {new Date(r.at).toLocaleString()}</span></li>))}</ul></>}
          <h3>MCP servers</h3>
          {showMarket ? <McpMarket approve={approve} /> : <button onClick={() => setShowMarket(true)}>Show the MCP server catalog</button>}
          <button onClick={() => { rn.unpair(); setState('unpaired'); }}>Forget pairing</button>
        </>
      )}
      {msg && state !== 'down' && <p className="af-status af-pre">{msg}</p>}
      <button onClick={onClose}>Close</button>
    </>
  );
}
