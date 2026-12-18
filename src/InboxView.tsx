import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import * as filing from './lib/filing';
import * as activity from './lib/activity';
import * as inbox from './lib/inbox';
import * as g from './lib/google';
import * as tg from './lib/telegram';
import * as tgCommands from './lib/tgCommands';
import * as vault from './lib/vault';
import * as rn from './lib/runner';
import type { Approval } from './lib/run';
import type { InboxItem, Kind } from './lib/inbox';

type Props = { models: string[]; signedIn: boolean; approve: (a: Approval) => Promise<boolean>; mode: 'inbox' | 'review' };
const MODEL_KEY = 'rioflow.inboxModel';
const AUTO_KEY = 'gpflow.autoFile';
const FileCtx = createContext<{ signedIn: boolean; file: (i: InboxItem) => void; filing: Set<string> }>({ signedIn: false, file: () => {}, filing: new Set() });

export function InboxView({ models, signedIn, approve, mode }: Props) {
  const [, force] = useState(0);
  useEffect(() => inbox.onInboxChange(() => force((n) => n + 1)), []);
  const [text, setText] = useState('');
  const [filter, setFilter] = useState<Kind | 'all' | 'done'>('all');
  const [model, setModelState] = useState(localStorage.getItem(MODEL_KEY) || '');
  const [syncMsg, setSyncMsg] = useState('');

  // ---- Two-way Inbox sync with the background runner (captures from voice/MCP arrive there) ----
  useEffect(() => {
    if (!rn.isPaired()) return;
    const sync = async () => {
      if (rn.recentlyDown()) return;
      try { inbox.merge(await rn.getInbox()); await rn.syncInbox(inbox.raw()); } catch { /* runner off */ }
    };
    sync(); const t = setInterval(sync, 30_000);
    return () => clearInterval(t);
  }, []);

  // ---- Telegram capture: messages from the owner's own chat go into the Inbox ----
  const [tgChat, setTgChat] = useState(localStorage.getItem('rioflow.tgOwnerChat') || '');
  const [listening, setListening] = useState(false);
  const [tgMsg, setTgMsg] = useState('');
  // Telegram on the runner (with the GP drive vault): no browser tab needed.
  const [runnerTg, setRunnerTg] = useState<string | null>(null);
  useEffect(() => {
    if (!rn.isPaired()) return;
    const look = () => { if (!rn.recentlyDown()) rn.status().then((s) => setRunnerTg(s.telegram || 'off'), () => setRunnerTg(null)); };
    look(); const t = setInterval(look, 20_000); return () => clearInterval(t);
  }, []);
  const runnerListen = async (on: boolean) => {
    if (on && !tg.parseAllowList(tgChat).size) return setTgMsg('Enter your Telegram chat ID first (a number; ask @userinfobot).');
    try {
      if (on) stopListening('');
      await rn.saveSettings({ ...(tgChat.trim() ? { tgOwnerChat: tgChat.trim() } : {}), tgOnRunner: on });
      if (tgChat.trim()) localStorage.setItem('rioflow.tgOwnerChat', tgChat.trim());
      setTgMsg(on ? 'Handing Telegram to the runner…' : 'The runner stopped listening.');
      setTimeout(() => rn.status().then((s) => setRunnerTg(s.telegram || 'off'), () => {}), 1500);
    } catch (e: any) { setTgMsg(e?.message || String(e)); }
  };
  const tgAbort = useRef<AbortController | null>(null);
  const stopListening = (why = '') => { tgAbort.current?.abort(); tgAbort.current = null; setListening(false); setTgMsg(why); };
  useEffect(() => () => tgAbort.current?.abort(), []);
  useEffect(() => vault.onVaultChange(() => { if (!vault.isUnlocked() && tgAbort.current) stopListening('Stopped: the vault was locked.'); }), []);
  const startListening = () => {
    const allow = tg.parseAllowList(tgChat);
    if (!allow.size) return setTgMsg('Enter your Telegram chat ID first (a number; ask @userinfobot).');
    if (!vault.isUnlocked()) return setTgMsg('Unlock the vault first (it holds the bot token "telegram_bot_token").');
    localStorage.setItem('rioflow.tgOwnerChat', tgChat.trim());
    const ac = new AbortController(); tgAbort.current = ac;
    setListening(true); setTgMsg('Listening. Messages you send to your bot appear here.');
    tg.poll({
      allow, signal: ac.signal,
      onMessage: async (m) => {
        const text = m.text || m.caption;
        let reply = '';
        if (text) reply = await tgCommands.handle(text, activeModelRef.current);
        else if (m.voice || (m as any).audio) {
          // Voice note: download it, transcribe it offline on the runner (Whisper), then treat it as text.
          try {
            const audio = await tg.downloadFile((m.voice || (m as any).audio).file_id, undefined, ac.signal);
            const t = (await rn.transcribe(audio)).text.trim();
            if (!t) reply = "I couldn't hear any words in that voice note.";
            else {
              const it = inbox.add(t, 'voice');
              inbox.sort(it.id, activeModelRef.current);
              reply = `🎙 "${t.slice(0, 300)}"\nSaved to Inbox ✓`;
            }
          } catch (e: any) { reply = `Couldn't transcribe the voice note: ${(e?.message || e).toString().split('\n')[0]}`; }
        }
        if (!reply) return;
        // Reply only to the owner's own (allow-listed) chat.
        try { await tg.sendMessage(m.chat.id, reply, undefined, ac.signal); } catch { /* reply is optional */ }
      },
      onIgnored: () => setTgMsg('A message from a chat that is not yours was ignored.'),
      onError: (msg) => setTgMsg(msg), // already redacted
    });
  };
  const setModel = (m: string) => { setModelState(m); localStorage.setItem(MODEL_KEY, m); };
  // Default: a small qwen model if present (fast on CPU), else the first one.
  useEffect(() => {
    if (!model && models.length) setModel(models.find((m) => /qwen2\.5:(1\.5|3)b/.test(m)) || models[0]);
  }, [models, model]);
  // A typed model name is used even when the list could not be loaded.
  const activeModel = models.includes(model) || (!models.length && model.trim()) ? model.trim() : null;
  useEffect(() => { if (activeModel) inbox.sortWaiting(activeModel); }, [activeModel]);
  const activeModelRef = useRef(activeModel); activeModelRef.current = activeModel;

  const capture = () => {
    const t = text.trim(); if (!t) return;
    const it = inbox.add(t); setText('');
    inbox.sort(it.id, activeModel);
  };

  const sync = async () => {
    setSyncMsg('Syncing…');
    try {
      const remote = await g.loadInboxFromDrive();
      if (remote) inbox.merge(remote);
      await g.saveInboxToDrive(inbox.raw());
      setSyncMsg(`Synced with Drive at ${new Date().toLocaleTimeString()}`);
    } catch (e: any) { setSyncMsg(e?.message || String(e)); }
  };

  const items = inbox.all();
  const shown = useMemo(() => items.filter((i) =>
    filter === 'all' ? i.status !== 'done' && i.status !== 'archived'
    : filter === 'done' ? i.status === 'done' || i.status === 'archived'
    : i.kind === filter && i.status !== 'done' && i.status !== 'archived'), [items, filter]);

  const del = async (i: InboxItem) => {
    if (!(await approve({ title: 'Delete this inbox item?', detail: i.title || i.text, danger: true }))) return;
    const before = inbox.remove(i.id);
    if (before) activity.log('Deleted from the Inbox', before.title || before.text, { kind: 'inbox-restore', item: before });
  };

  // ---- Filing into Google (Tasks, Calendar, Ideas sheet, Notes doc) ----
  const [autoFile, setAutoFile] = useState(localStorage.getItem(AUTO_KEY) === '1');
  const [busyFiling, setBusyFiling] = useState<Set<string>>(new Set());
  const file = async (i: InboxItem) => {
    setBusyFiling((s) => new Set(s).add(i.id));
    try { await filing.fileItem(i); } catch { /* the error is shown on the item */ }
    finally { setBusyFiling((s) => { const n = new Set(s); n.delete(i.id); return n; }); }
  };
  const autoBusy = useRef(false);
  useEffect(() => {
    if (!signedIn || !autoFile || autoBusy.current) return;
    const next = inbox.all().filter((i) => filing.canFile(i) && !i.fileError);
    if (!next.length) return;
    autoBusy.current = true;
    (async () => { for (const i of next) await file(i); autoBusy.current = false; })();
  });
  const fileCtx = { signedIn, file, filing: busyFiling };

  const [, bumpAct] = useState(0);
  useEffect(() => activity.onActivity(() => bumpAct((n) => n + 1)), []);
  const undo = async (a: activity.Activity) => {
    if (!a.undo) return;
    const deletes = a.undo.kind !== 'inbox-restore';
    if (deletes && !(await approve({ title: `Undo: delete "${a.detail}" from ${a.undo.kind === 'google-task' ? 'Google Tasks' : 'Google Calendar'}?`, detail: 'It is removed from your Google account. No one else is notified.', danger: true }))) return;
    try { await filing.undo(a.undo); activity.markUndone(a.id); }
    catch (e: any) { alert(e?.message || String(e)); }
  };

  const captureBox = (
    <div className="ib-capture">
      <textarea value={text} rows={2} placeholder="Type anything: a task, an idea, a note, an event, a message to answer… (Enter to add, Shift+Enter for a new line)"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); capture(); } }} />
      <div className="ib-capture-row">
        <button className="af-primary" onClick={capture} disabled={!text.trim()}>Add to inbox</button>
        <label className="ib-model">Sort with
          <input list="af-models" value={model} placeholder="e.g. qwen2.5:3b" onChange={(e) => setModel(e.target.value)} />
          {!models.length && <span className="af-status" title="Check AI settings">AI not reachable: simple rules for now</span>}
        </label>
        <span className="af-spacer" />
        {signedIn && <label className="ib-model" title="Tasks → Google Tasks, events → Calendar, ideas → Ideas sheet, notes → Notes doc">
          <input type="checkbox" checked={autoFile} onChange={(e) => { setAutoFile(e.target.checked); localStorage.setItem(AUTO_KEY, e.target.checked ? '1' : '0'); }} /> Auto-file to Google</label>}
        {signedIn ? <button onClick={sync}>Sync with Drive</button> : <span className="af-hint">Stored in this browser. Sign in to sync with Drive.</span>}
        {syncMsg && <span className="af-hint">{syncMsg}</span>}
      </div>
      <div className="ib-capture-row ib-tg">
        <span className="af-hint">Telegram</span>
        <input value={tgChat} placeholder="Your chat ID" aria-label="Your Telegram chat ID" disabled={listening}
          onChange={(e) => setTgChat(e.target.value)} />
        {runnerTg && runnerTg !== 'off'
          ? <><span className="af-hint">Runner: {runnerTg === 'listening' ? '● listening, no tab needed' : runnerTg}</span>
              <button onClick={() => runnerListen(false)}>Stop runner listening</button></>
          : <>
            {listening
              ? <button className="on" onClick={() => stopListening('Stopped listening.')}>■ Stop listening</button>
              : <button onClick={startListening}>Listen on Telegram</button>}
            {runnerTg === 'off' && <button onClick={() => runnerListen(true)} title="Needs GP running and unlocked (it lends the bot token)">Let the runner listen</button>}
          </>}
        {tgMsg && <span className="af-hint">{tgMsg}</span>}
      </div>
    </div>
  );

  if (mode === 'review') {
    const todayNew = items.filter((i) => inbox.capturedToday(i));
    const toCheck = items.filter((i) => i.status === 'sorted' && !i.reviewed);
    const overdue = items.filter(inbox.isOverdue);
    const dueToday = items.filter((i) => inbox.isToday(i) && i.status !== 'done' && i.status !== 'archived');
    const replies = items.filter((i) => i.kind === 'reply' && i.status !== 'done' && i.status !== 'archived');
    const ideas = todayNew.filter((i) => i.kind === 'idea');
    return (
      <FileCtx.Provider value={fileCtx}>
      <div className="ib-page">
        <h1>Daily review <span className="af-hint">{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</span></h1>
        <div className="ib-stats">
          <Stat n={todayNew.length} label="captured today" />
          <Stat n={toCheck.length} label="to check" accent />
          <Stat n={dueToday.length} label="due today" />
          <Stat n={overdue.length} label="overdue" accent={overdue.length > 0} />
          <Stat n={replies.length} label="replies waiting" />
        </div>
        <Section title="Check how the AI sorted these" hint="Fix the type or date if needed, then mark as checked."
          items={toCheck} approve={approve} onDelete={del}
          action={toCheck.length > 1 ? <button onClick={() => toCheck.forEach((i) => inbox.update(i.id, { reviewed: true }))}>Mark all checked</button> : null} />
        <Section title="Overdue" items={overdue} approve={approve} onDelete={del} />
        <Section title="Due today" items={dueToday} approve={approve} onDelete={del} />
        <Section title="Replies waiting" items={replies} approve={approve} onDelete={del} />
        <Section title="Ideas from today" items={ideas} approve={approve} onDelete={del} />
        {!signedIn && <p className="af-hint">Sign in with Google to file tasks into Google Tasks, events into Calendar, ideas into an Ideas sheet and notes into a Notes doc.</p>}
        <section className="ib-section">
          <div className="ib-section-head"><h2>Activity <span className="af-hint">what GP Flow did</span></h2>
            {activity.all().length > 0 && <button onClick={() => activity.clear()}>Clear log</button>}</div>
          {activity.all().length === 0 && <p className="af-hint">Nothing yet.</p>}
          <ul className="af-secrets">{activity.all().slice(0, 30).map((a) => (
            <li key={a.id}><span className="af-hint">{new Date(a.at).toLocaleString()}</span> <b>{a.action}</b> {a.detail}
              {a.undo && !a.undone && <button onClick={() => undo(a)}>Undo</button>}
              {a.undone && <span className="af-hint">undone</span>}</li>))}</ul>
        </section>
      </div>
      </FileCtx.Provider>
    );
  }

  const count = (k: Kind) => items.filter((i) => i.kind === k && i.status !== 'done' && i.status !== 'archived').length;
  return (
    <FileCtx.Provider value={fileCtx}>
    <div className="ib-page">
      <h1>Inbox</h1>
      {captureBox}
      <div className="ib-filters">
        <Chip on={filter === 'all'} onClick={() => setFilter('all')}>All open</Chip>
        {inbox.KINDS.map((k) => <Chip key={k} on={filter === k} kind={k} onClick={() => setFilter(k)}>{inbox.KIND_LABEL[k]} {count(k) || ''}</Chip>)}
        <Chip on={filter === 'done'} onClick={() => setFilter('done')}>Done / archived</Chip>
      </div>
      {shown.length === 0 && <p className="af-hint">Nothing here yet.</p>}
      <div className="ib-list">{shown.map((i) => <Row key={i.id} i={i} onDelete={del} model={activeModel} />)}</div>
    </div>
    </FileCtx.Provider>
  );
}

function Stat({ n, label, accent }: { n: number; label: string; accent?: boolean }) {
  return <div className={'ib-stat' + (accent && n ? ' accent' : '')}><b>{n}</b><span>{label}</span></div>;
}
function Chip({ on, kind, onClick, children }: { on: boolean; kind?: Kind; onClick: () => void; children: React.ReactNode }) {
  return <button className={'ib-chip' + (on ? ' on' : '') + (kind ? ' k-' + kind : '')} onClick={onClick}>{children}</button>;
}
function Section({ title, hint, items, onDelete, action }: { title: string; hint?: string; items: InboxItem[]; approve: Props['approve']; onDelete: (i: InboxItem) => void; action?: React.ReactNode }) {
  if (!items.length) return null;
  return (
    <section className="ib-section">
      <div className="ib-section-head"><h2>{title} <span className="af-hint">{items.length}</span></h2>{action}</div>
      {hint && <p className="af-hint">{hint}</p>}
      <div className="ib-list">{items.map((i) => <Row key={i.id} i={i} onDelete={onDelete} review model={null} />)}</div>
    </section>
  );
}

function Row({ i, onDelete, review, model }: { i: InboxItem; onDelete: (i: InboxItem) => void; review?: boolean; model: string | null }) {
  const set = (p: Partial<InboxItem>) => inbox.update(i.id, p);
  const fc = useContext(FileCtx);
  const closed = i.status === 'done' || i.status === 'archived';
  return (
    <div className={'ib-row' + (i.kind ? ' k-' + i.kind : '') + (closed ? ' closed' : '') + (inbox.isOverdue(i) ? ' overdue' : '')}>
      {i.status === 'sorting' ? <span className="ib-kind sorting">Sorting…</span> : (
        <select className="ib-kind" value={i.kind || ''} aria-label="Type"
          onChange={(e) => set({ kind: e.target.value as Kind, sortedBy: 'you', reviewed: true })}>
          {!i.kind && <option value="">?</option>}
          {inbox.KINDS.map((k) => <option key={k} value={k}>{inbox.KIND_LABEL[k]}</option>)}
        </select>)}
      <div className="ib-main">
        <input className="ib-title" value={i.title ?? i.text} aria-label="Title" onChange={(e) => set({ title: e.target.value })} />
        {i.title && i.title !== i.text && <div className="ib-text">{i.text}</div>}
        <div className="ib-meta">
          <input type="date" value={i.due || ''} aria-label="Date" onChange={(e) => set({ due: e.target.value || undefined, reviewed: true })} />
          <input type="time" value={i.time || ''} aria-label="Time" onChange={(e) => set({ time: e.target.value || undefined })} />
          {!!i.people?.length && <span className="ib-people">👤 {i.people.join(', ')}</span>}
          <span className="af-hint">{i.source} · {new Date(i.created).toLocaleString()} {i.sortedBy && `· sorted by ${i.sortedBy === 'ai' ? 'local AI' : i.sortedBy}`}</span>
          {i.error && <span className="af-hint" title={i.error}>⚠ rules used</span>}
          {i.filed && (i.filed.link ? <a className="ib-filed" href={i.filed.link} target="_blank" rel="noreferrer">✓ {i.filed.to}</a> : <span className="ib-filed">✓ {i.filed.to}</span>)}
          {i.fileError && <span className="af-status" title={i.fileError}>⚠ not filed: {i.fileError.slice(0, 80)}</span>}
        </div>
      </div>
      <div className="ib-actions">
        {review && !i.reviewed && i.status === 'sorted' && <button onClick={() => set({ reviewed: true })}>✓ Checked</button>}
        {!closed && <button onClick={() => set({ status: 'done', reviewed: true })} title="Mark done">Done</button>}
        {!closed && <button onClick={() => set({ status: 'archived', reviewed: true })} title="Archive">Archive</button>}
        {closed && <button onClick={() => set({ status: 'sorted' })}>Reopen</button>}
        {fc.signedIn && filing.canFile(i) && <button disabled={fc.filing.has(i.id)} onClick={() => fc.file(i)} title={`File to ${filing.fileTarget(i)}`}>
          {fc.filing.has(i.id) ? 'Filing…' : `→ ${filing.fileTarget(i)}`}</button>}
        {!review && model && i.status !== 'sorting' && <button onClick={() => inbox.sort(i.id, model)} title="Sort again with the local AI">Re-sort</button>}
        <button onClick={() => onDelete(i)} title="Delete">✕</button>
      </div>
    </div>
  );
}
