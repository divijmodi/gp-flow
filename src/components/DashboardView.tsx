// Home dashboard: today at a glance. Every card degrades on its own (signed out, Ollama or runner offline).
// Google data loads only when you press "Load today" (Google's consent popup needs a click the first time).
import { useEffect, useState } from 'react';
import * as inbox from '../lib/inbox';
import * as runner from '../lib/runner';
import { getOllamaUrl, listModels } from '../lib/ollama';
import { hasClientId } from '../lib/google';
import { listTasks, type Task } from '../lib/google/tasks';
import { listEvents, type CalEvent } from '../lib/google/calendar';
import './dashboard.css';

type Load<T> = { state: 'idle' | 'loading' | 'ok' | 'error'; data?: T; error?: string };
const msg = (e: any) => e?.message || String(e);
const todayKey = () => new Date().toLocaleDateString('en-CA');

export default function DashboardView({ onOpenInbox, onOpenTemplates }: { onOpenInbox?: () => void; onOpenTemplates?: () => void }) {
  return (
    <div className="dash-view">
      <header className="dash-head">
        <h2>{greeting()}</h2>
        <p>{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      </header>
      <Capture />
      <div className="dash-grid">
        <Agenda />
        <InboxCard onOpen={onOpenInbox} />
        <AiCard />
        <RunsCard />
        {onOpenTemplates && (
          <section className="dash-card dash-cta">
            <h3>Start from a template</h3>
            <p>Morning briefing, email triage, idea catcher and more.</p>
            <button onClick={onOpenTemplates}>Browse templates</button>
          </section>
        )}
      </div>
    </div>
  );
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function Capture() {
  const [text, setText] = useState('');
  const [saved, setSaved] = useState('');
  const submit = () => {
    const t = text.trim(); if (!t) return;
    inbox.add(t, 'typed'); setText(''); setSaved('Saved to Inbox');
    setTimeout(() => setSaved(''), 2000);
  };
  return (
    <form className="dash-capture" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Capture a task, idea or note… (Enter to save to Inbox)" aria-label="Quick capture" />
      <button type="submit" disabled={!text.trim()}>Capture</button>
      {saved && <span className="dash-saved" role="status">{saved}</span>}
    </form>
  );
}

function Agenda() {
  const [tasks, setTasks] = useState<Load<Task[]>>({ state: 'idle' });
  const [events, setEvents] = useState<Load<CalEvent[]>>({ state: 'idle' });
  const online = typeof navigator === 'undefined' || navigator.onLine;
  const load = () => {
    setTasks({ state: 'loading' }); setEvents({ state: 'loading' });
    listTasks('@default', { max: 20 }).then((d) => setTasks({ state: 'ok', data: d }), (e) => setTasks({ state: 'error', error: msg(e) }));
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const end = new Date(start); end.setDate(end.getDate() + 1);
    listEvents({ timeMin: start.toISOString(), timeMax: end.toISOString(), max: 20 }).then((d) => setEvents({ state: 'ok', data: d }), (e) => setEvents({ state: 'error', error: msg(e) }));
  };
  const today = todayKey();
  const dueSoon = (tasks.data || []).filter((t) => t.status !== 'completed').sort((a, b) => (a.due || '9').localeCompare(b.due || '9')).slice(0, 8);
  return (
    <section className="dash-card dash-wide">
      <div className="dash-card-head">
        <h3>Today</h3>
        {hasClientId() && online && <button className="dash-link" onClick={load} disabled={tasks.state === 'loading'}>{tasks.state === 'idle' ? 'Load today' : 'Refresh'}</button>}
      </div>
      {!hasClientId() ? <p className="dash-muted">Google is not set up on this site (no Client ID), so tasks and events are not shown.</p>
        : !online ? <p className="dash-muted">You are offline. Tasks and events will load when you are back online.</p>
        : tasks.state === 'idle' ? <p className="dash-muted">Press “Load today” to see your Google Tasks and today's calendar. Google may ask you to sign in.</p>
        : <div className="dash-cols">
            <div>
              <h4>Events</h4>
              {events.state === 'loading' && <p className="dash-muted">Loading…</p>}
              {events.state === 'error' && <p className="dash-err">{events.error}</p>}
              {events.state === 'ok' && (events.data!.length ? <ul className="dash-list">{events.data!.map((e) => (
                <li key={e.id}><span className="dash-time">{e.start.dateTime ? new Date(e.start.dateTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'All day'}</span>{e.summary || '(no title)'}</li>
              ))}</ul> : <p className="dash-muted">Nothing on the calendar today.</p>)}
            </div>
            <div>
              <h4>Tasks</h4>
              {tasks.state === 'loading' && <p className="dash-muted">Loading…</p>}
              {tasks.state === 'error' && <p className="dash-err">{tasks.error}</p>}
              {tasks.state === 'ok' && (dueSoon.length ? <ul className="dash-list">{dueSoon.map((t) => {
                const d = t.due?.slice(0, 10);
                return <li key={t.id}>{d && <span className={'dash-due' + (d < today ? ' late' : d === today ? ' today' : '')}>{d < today ? 'Overdue' : d === today ? 'Today' : d}</span>}{t.title}</li>;
              })}</ul> : <p className="dash-muted">No open tasks. Nice.</p>)}
            </div>
          </div>}
    </section>
  );
}

function InboxCard({ onOpen }: { onOpen?: () => void }) {
  const [, tick] = useState(0);
  useEffect(() => inbox.onInboxChange(() => tick((n) => n + 1)), []);
  const items = inbox.all();
  const open = items.filter((i) => i.status !== 'done' && i.status !== 'archived');
  const unsorted = open.filter((i) => i.status === 'new' || i.status === 'sorting').length;
  const overdue = open.filter(inbox.isOverdue).length;
  const dueToday = open.filter(inbox.isToday).length;
  return (
    <section className="dash-card">
      <h3>Inbox</h3>
      <div className="dash-big">{open.length}<span>open</span></div>
      <p className="dash-muted">{unsorted} to sort · {dueToday} due today{overdue ? ` · ` : ''}{overdue > 0 && <b className="dash-late">{overdue} overdue</b>}</p>
      {onOpen && <button className="dash-link" onClick={onOpen}>Open Inbox</button>}
    </section>
  );
}

function AiCard() {
  const [s, setS] = useState<Load<string[]>>({ state: 'loading' });
  const check = () => { setS({ state: 'loading' }); listModels().then((m) => setS({ state: 'ok', data: m }), (e) => setS({ state: 'error', error: msg(e) })); };
  useEffect(check, []);
  return (
    <section className="dash-card">
      <div className="dash-card-head"><h3>Local AI</h3><button className="dash-link" onClick={check}>Check</button></div>
      {s.state === 'loading' && <p className="dash-muted">Checking Ollama…</p>}
      {s.state === 'ok' && <>
        <p><span className="dash-dot ok" />Ollama reachable · {s.data!.length} model{s.data!.length === 1 ? '' : 's'}</p>
        {s.data!.length === 0 && <p className="dash-muted">No models yet. Pull one, e.g. qwen2.5:1.5b.</p>}
      </>}
      {s.state === 'error' && <><p><span className="dash-dot off" />Ollama not reachable</p><p className="dash-muted">Looked at {getOllamaUrl()}. Start Ollama from the USB drive, then press Check.</p></>}
    </section>
  );
}

function RunsCard() {
  const [s, setS] = useState<Load<runner.RunRecord[]>>({ state: 'idle' });
  useEffect(() => {
    if (!runner.isPaired()) return;
    setS({ state: 'loading' });
    runner.runs().then((r) => setS({ state: 'ok', data: r }), (e) => setS({ state: 'error', error: msg(e) }));
  }, []);
  const recent = (s.data || []).slice().sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6);
  return (
    <section className="dash-card">
      <h3>Recent runs</h3>
      {s.state === 'idle' && <p className="dash-muted">Pair the background runner to see scheduled and Telegram runs here.</p>}
      {s.state === 'loading' && <p className="dash-muted">Loading…</p>}
      {s.state === 'error' && <p className="dash-muted">Runner offline ({s.error}).</p>}
      {s.state === 'ok' && (recent.length ? <ul className="dash-list">{recent.map((r, i) => (
        <li key={r.at + i}><span className={'dash-dot ' + (r.status === 'ok' ? 'ok' : 'off')} />{r.flow} <span className="dash-muted">· {new Date(r.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></li>
      ))}</ul> : <p className="dash-muted">No runs yet.</p>)}
    </section>
  );
}
