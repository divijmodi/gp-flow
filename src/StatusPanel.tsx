import { useEffect, useState } from 'react';
import * as ol from './lib/ollama';
import * as rn from './lib/runner';
import * as vault from './lib/vault';
import * as g from './lib/google';
import * as inbox from './lib/inbox';
import * as activity from './lib/activity';
import * as rules from './lib/approvalRules';

type Check = { name: string; ok: boolean | null; text: string };
type Props = { signedIn: boolean; onPanic: () => void; onClose: () => void; onGuide: () => void };

/** Health of every part, the panic button, and approval rules. */
export function StatusPanel({ signedIn, onPanic, onClose, onGuide }: Props) {
  const [checks, setChecks] = useState<Check[]>([]);
  const [paused, setPaused] = useState(localStorage.getItem('gpflow.paused') === '1');
  const [list, setList] = useState(rules.rules());
  const [match, setMatch] = useState('');
  const [action, setAction] = useState<'allow' | 'deny'>('deny');
  const [msg, setMsg] = useState('');

  const refresh = async () => {
    const c: Check[] = [];
    try { const m = await ol.listModels(); c.push({ name: 'Local AI', ok: m.length > 0, text: `${m.length} models at ${ol.getOllamaUrl()}${ol.getForceCpu() ? ' · Force CPU on' : ''}` }); }
    catch (e: any) { c.push({ name: 'Local AI', ok: false, text: String(e?.message || e).split('\n')[0] }); }
    try {
      const h = await rn.health();
      if (!rn.isPaired()) c.push({ name: 'Background runner', ok: null, text: 'Running, not paired with this browser (⚙ Runner)' });
      else { const s = await rn.status(); c.push({ name: 'Background runner', ok: !s.paused, text: `${s.paused ? 'PAUSED · ' : ''}${s.flows} flows, ${s.running.length} running, ${s.approvals} waiting for approval · v${h.version}` }); }
    } catch { c.push({ name: 'Background runner', ok: null, text: 'Not running (start Start-GPFlow-Runner.bat)' }); }
    c.push({ name: 'Google', ok: g.hasClientId() ? signedIn : null, text: !g.hasClientId() ? 'No Client ID set' : signedIn ? 'Signed in' : 'Not signed in' });
    const last = g.lastDriveSaveLocal(); const days = last ? Math.floor((Date.now() - new Date(last).getTime()) / 86400000) : null;
    c.push({ name: 'Drive backup', ok: days === null ? null : days <= 7, text: days === null ? 'No save to Drive from this browser yet' : `Last save ${days === 0 ? 'today' : days + ' day(s) ago'} (${new Date(last!).toLocaleString()})` });
    c.push({ name: 'Vault', ok: vault.hasVault() ? vault.isUnlocked() : null, text: !vault.hasVault() ? 'Not created yet' : vault.isUnlocked() ? `Unlocked · ${vault.secretNames().length} secrets` : 'Locked' });
    const items = inbox.all();
    c.push({ name: 'Inbox', ok: true, text: `${items.filter((i) => i.status !== 'done' && i.status !== 'archived').length} open · ${items.filter((i) => i.status === 'sorted' && !i.reviewed).length} to check` });
    const sw = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration().catch(() => undefined) : undefined;
    c.push({ name: 'Offline app shell', ok: sw ? true : null, text: sw ? 'Installed' : 'Not installed (only on the online site)' });
    const est = await navigator.storage?.estimate?.().catch(() => undefined);
    if (est?.usage !== undefined) c.push({ name: 'Browser storage', ok: true, text: `${(est.usage / 1e6).toFixed(1)} MB used` });
    setChecks(c);
  };
  useEffect(() => { refresh(); }, []);

  const panic = async () => {
    onPanic(); // stops the run in this tab, Telegram listening, signs out of Google, locks the vault
    localStorage.setItem('gpflow.paused', '1'); setPaused(true);
    activity.log('Panic button', 'Stopped flows, locked the vault, signed out of Google, paused the runner');
    try { await rn.panic(); setMsg('Everything stopped. The runner is paused.'); } catch { setMsg('Stopped here. The runner was not reachable (if it is running, close its window to stop it).'); }
    refresh();
  };
  const resume = async () => {
    localStorage.removeItem('gpflow.paused'); setPaused(false);
    try { await rn.resume(); } catch { /* runner off */ }
    activity.log('Resumed', 'Flows and approvals work again'); setMsg('Resumed.'); refresh();
  };
  const add = () => {
    const r: rules.Rule = { id: crypto.randomUUID(), match: match.trim(), action };
    if (!r.match) return;
    if (action === 'allow' && rules.PROTECTED.test(r.match)) { setMsg('Allow rules can’t cover email, Telegram, invitations, deleting or secrets. Those always ask you.'); return; }
    const next = [...list, r]; rules.saveRules(next); setList(next); setMatch(''); setMsg('');
  };

  return (
    <>
      <h3>🩺 Status</h3>
      <ul className="af-status-list">{checks.map((c) => (
        <li key={c.name}><span className={'af-run-dot ' + (c.ok === true ? 'ok' : c.ok === false ? 'error' : 'skipped')} /> <b>{c.name}</b> <span className="af-hint">{c.text}</span></li>))}</ul>
      <button onClick={refresh}>Check again</button>
      <button onClick={onGuide}>Open the setup guide</button>

      <h3>🛑 Panic button</h3>
      <p className="af-hint">Stops the flow running here, stops Telegram listening, signs out of Google, locks the vault, and tells the
        runner to stop its flows, deny waiting approvals and pause schedules and MCP runs. Every approval is denied until you resume.</p>
      {paused
        ? <button className="af-primary" onClick={resume}>Resume GP Flow</button>
        : <button className="af-panic" onClick={panic}>STOP EVERYTHING</button>}

      <h3>✅ Approval rules</h3>
      <p className="af-hint">Answer some approval prompts automatically. A rule applies when its text appears in the prompt (e.g. a site name
        like <code>api.example.com</code> or a tool like <code>write_file</code>). Email, Telegram, invitations, deleting and secrets always ask you; a rule can only deny them.</p>
      <ul className="af-secrets">{list.length === 0 && <li className="af-hint">No rules: every action asks you.</li>}
        {list.map((r) => (
          <li key={r.id}><b className={r.action === 'deny' ? 'af-status' : ''}>{r.action === 'allow' ? 'Always allow' : 'Always deny'}</b> “{r.match}”
            <button onClick={() => { const next = list.filter((x) => x.id !== r.id); rules.saveRules(next); setList(next); }}>Remove</button></li>))}</ul>
      <form className="af-rule" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <select value={action} onChange={(e) => setAction(e.target.value as any)} aria-label="Rule action">
          <option value="deny">Always deny</option><option value="allow">Always allow</option></select>
        <input value={match} onChange={(e) => setMatch(e.target.value)} placeholder="text to match" aria-label="Text to match" />
        <button type="submit" disabled={!match.trim()}>Add</button>
      </form>
      {msg && <p className="af-status">{msg}</p>}
      <button onClick={onClose}>Close</button>
    </>
  );
}
