import { useEffect, useState } from 'react';
import * as ol from './lib/ollama';
import * as rn from './lib/runner';
import * as g from './lib/google';

export const ONBOARDED_KEY = 'gpflow.onboarded';
type Props = { onClose: () => void; openPanel: (p: 'vault' | 'runner' | 'templates' | 'inbox') => void };

/** First-run guide: checks the local AI and runner, explains the vault and Google, and suggests a first flow. */
export function Onboarding({ onClose, openPanel }: Props) {
  const [step, setStep] = useState(0);
  const [ai, setAi] = useState<{ ok: boolean; text: string } | null>(null);
  const [runner, setRunner] = useState<'checking' | 'off' | 'unpaired' | 'paired'>('checking');
  const [cpu, setCpu] = useState(ol.getForceCpu());
  const finish = () => { localStorage.setItem(ONBOARDED_KEY, '1'); onClose(); };

  useEffect(() => {
    if (step === 1) ol.listModels().then((m) => setAi({ ok: m.length > 0, text: m.length ? `Found ${m.length} models: ${m.join(', ')}` : 'Ollama is running but has no chat models yet.' }),
      (e) => setAi({ ok: false, text: String(e?.message || e) }));
    if (step === 2) rn.health().then(() => setRunner(rn.isPaired() ? 'paired' : 'unpaired'), () => setRunner('off'));
  }, [step]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') finish(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);

  const steps = [
    { title: 'Welcome to GP Flow', body: <>
      <p>GP Flow is your free, private assistant: it sorts what you capture, runs small automations, and answers with the AI on <b>your own computer</b>. No paid AI and no cloud AI.</p>
      <p>This short guide checks that everything is ready. It takes a minute and you can skip any step.</p></> },
    { title: '1 · Local AI', body: <>
      <p>GP Flow talks to Ollama on this computer (<code>{ol.getOllamaUrl()}</code>). Start it with the drive's launcher (<b>Start Rio.bat</b> / Start-Engine.bat).</p>
      {!ai ? <p className="af-hint">Checking…</p> : <p className={ai.ok ? 'ob-ok' : 'af-status af-pre'}>{ai.ok ? '✓ ' : '⚠ '}{ai.text}</p>}
      <label className="af-check"><input type="checkbox" checked={cpu} onChange={(e) => { ol.setForceCpu(e.target.checked); setCpu(e.target.checked); }} />
        Force CPU: slower, but works on laptops whose graphics driver crashes Ollama.</label>
      <button onClick={() => { setAi(null); setStep(1); ol.listModels().then((m) => setAi({ ok: m.length > 0, text: `Found ${m.length} models` }), (e) => setAi({ ok: false, text: String(e?.message || e) })); }}>Check again</button></> },
    { title: '2 · Background runner (optional)', body: <>
      <p>The runner keeps schedules, voice notes and the voice app working while this tab is closed. Double-click <b>E:\Start-GPFlow-Runner.bat</b>; its window shows a 6-digit pairing code.</p>
      <p className={runner === 'paired' ? 'ob-ok' : 'af-hint'}>{runner === 'checking' ? 'Checking…' : runner === 'off' ? 'The runner is not running right now. That’s fine: you can start it any time.' : runner === 'unpaired' ? 'The runner is on. Pair it to finish.' : '✓ The runner is on and paired.'}</p>
      {runner === 'unpaired' && <button className="af-primary" onClick={() => openPanel('runner')}>Pair the runner</button>}</> },
    { title: '3 · Your secrets stay yours', body: <>
      <p>Tokens (like a Telegram bot token) go in the <b>Vault</b>, encrypted with a master password only you know. GP Flow never stores or sends the password, and asks you before anything sends, deletes or invites.</p>
      <button onClick={() => openPanel('vault')}>Open the vault</button></> },
    { title: '4 · Google (when you want it)', body: <>
      <p>Signing in with your project Google account lets GP Flow save flows to Drive and file tasks, events, ideas and notes. Google asks for each permission the first time it is needed.</p>
      <p className="af-hint">{g.hasClientId() ? 'Use “Sign in with Google” in the top bar when you are ready.' : 'First add your Google Client ID (see README → Owner setup).'}</p></> },
    { title: 'You’re ready', body: <>
      <p>Good first steps:</p>
      <ul><li><b>Inbox</b>: type anything and watch it get sorted.</li><li><b>Templates</b>: try “Morning briefing” or “Ask GP”.</li><li><b>🩺 Status</b>: health checks, the panic button and approval rules.</li></ul>
      <div className="af-modal-actions"><button onClick={() => { finish(); openPanel('inbox'); }}>Open Inbox</button>
        <button className="af-primary" onClick={() => { finish(); openPanel('templates'); }}>Browse templates</button></div></> },
  ];
  const s = steps[step];
  return (
    <div className="af-modal-bg" role="dialog" aria-modal="true" aria-labelledby="ob-title">
      <div className="af-modal ob">
        <div className="af-modal-tag">Setup · {step + 1} of {steps.length}</div>
        <h2 id="ob-title">{s.title}</h2>
        <div className="ob-body">{s.body}</div>
        <div className="ob-dots">{steps.map((_, i) => <span key={i} className={i === step ? 'on' : ''} />)}</div>
        <div className="af-modal-actions">
          <button onClick={finish}>{step === steps.length - 1 ? 'Close' : 'Skip setup'}</button>
          {step > 0 && <button onClick={() => setStep(step - 1)}>Back</button>}
          {step < steps.length - 1 && <button className="af-primary" onClick={() => setStep(step + 1)}>Next</button>}
        </div>
      </div>
    </div>
  );
}
