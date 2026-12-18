import { useEffect, useMemo, useState } from 'react';
import * as inbox from './lib/inbox';
import * as people from './lib/people';
import * as habits from './lib/habits';
import * as rn from './lib/runner';
import * as rag from './lib/rag';
import { chat, chatJson } from './lib/ollama';
import type { InboxItem } from './lib/inbox';

type Tab = 'ideas' | 'people' | 'habits' | 'week' | 'search';
type Props = { models: string[] };
const pickModel = (models: string[]) => localStorage.getItem('rioflow.inboxModel') || models.find((m) => /qwen2\.5:3b/.test(m)) || models[0] || '';

export function AssistantView({ models }: Props) {
  const [tab, setTab] = useState<Tab>(() => (localStorage.getItem('gpflow.assistantTab') as Tab) || 'ideas');
  useEffect(() => { localStorage.setItem('gpflow.assistantTab', tab); }, [tab]);
  const [, bump] = useState(0);
  useEffect(() => { const f = () => bump((n) => n + 1); const a = inbox.onInboxChange(f), b = people.onPeople(f), c = habits.onHabits(f); return () => { a(); b(); c(); }; }, []);
  const model = pickModel(models);
  const TABS: [Tab, string][] = [['ideas', '💡 Ideas'], ['people', '👤 People'], ['habits', '🔥 Habits'], ['week', '🗓 Weekly review'], ['search', '🔎 Search']];
  return (
    <div className="ib-page">
      <nav className="ib-filters" aria-label="Assistant sections">{TABS.map(([k, l]) => <button key={k} className={'ib-chip' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>{l}</button>)}</nav>
      {tab === 'ideas' && <Ideas model={model} />}
      {tab === 'people' && <People />}
      {tab === 'habits' && <Habits />}
      {tab === 'week' && <Week model={model} />}
      {tab === 'search' && <Search />}
    </div>
  );
}

// ---------------- Ideas board ----------------
function Ideas({ model }: { model: string }) {
  const ideas = inbox.all().filter((i) => i.kind === 'idea' && i.status !== 'archived');
  const [tag, setTag] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const tags = [...new Set(ideas.flatMap((i) => i.tags || []))].sort();
  const shown = tag ? ideas.filter((i) => i.tags?.includes(tag)) : ideas;
  const group = async () => {
    if (!model) return setMsg('The local AI is needed to group ideas.');
    setBusy('group'); setMsg('');
    try {
      const list = ideas.map((i, n) => `${n + 1}. ${i.title || i.text}`).join('\n');
      const r = await chatJson<{ groups: { theme: string; items: number[] }[] }>(model, [
        { role: 'system', content: 'Group these ideas into 2-6 short themes (1-2 words each). Every idea goes in exactly one group. Answer JSON only.' },
        { role: 'user', content: list }], { type: 'object', properties: { groups: { type: 'array', items: { type: 'object', properties: { theme: { type: 'string' }, items: { type: 'array', items: { type: 'integer' } } }, required: ['theme', 'items'] } } }, required: ['groups'] });
      for (const g of r.groups || []) for (const n of g.items || []) {
        const it = ideas[n - 1]; const t = String(g.theme || '').trim().toLowerCase().slice(0, 24);
        if (it && t) inbox.update(it.id, { tags: [...new Set([...(it.tags || []).filter((x) => !x.startsWith('#')), t])] });
      }
      setMsg(`Grouped into ${r.groups?.length || 0} themes.`);
    } catch (e: any) { setMsg(String(e?.message || e).split('\n')[0]); } finally { setBusy(''); }
  };
  const expand = async (i: InboxItem) => {
    if (!model) return setMsg('The local AI is needed to expand ideas.');
    setBusy(i.id);
    try {
      const plan = await chat(model, [{ role: 'system', content: 'You turn a rough idea into a short, practical plan: one line on why it matters, 3-5 numbered first steps, and one risk. Be brief.' }, { role: 'user', content: i.text }]);
      inbox.update(i.id, { expanded: plan.trim() });
    } catch (e: any) { setMsg(String(e?.message || e).split('\n')[0]); } finally { setBusy(''); }
  };
  return (
    <>
      <h1>Ideas <span className="af-hint">{ideas.length} ideas from your Inbox</span></h1>
      <div className="ib-capture-row">
        <button className={'ib-chip' + (!tag ? ' on' : '')} onClick={() => setTag('')}>All</button>
        {tags.map((t) => <button key={t} className={'ib-chip' + (tag === t ? ' on' : '')} onClick={() => setTag(t)}>{t}</button>)}
        <span className="af-spacer" />
        <button disabled={!ideas.length || busy === 'group'} onClick={group}>{busy === 'group' ? 'Grouping…' : '✨ Group with AI'}</button>
      </div>
      {msg && <p className="af-status">{msg}</p>}
      {!ideas.length && <p className="af-hint">No ideas yet. Capture one in the Inbox (or send /idea … on Telegram).</p>}
      <div className="as-cards">{shown.map((i) => (
        <div key={i.id} className="as-card">
          <b>{i.title || i.text}</b>
          {i.title && i.title !== i.text && <p className="af-hint">{i.text}</p>}
          <div className="as-tags">{(i.tags || []).map((t) => (
            <span key={t} className="as-tag">{t}<button aria-label={`Remove tag ${t}`} onClick={() => inbox.update(i.id, { tags: (i.tags || []).filter((x) => x !== t) })}>×</button></span>))}
            <input className="as-tag-input" placeholder="+ tag" aria-label="Add a tag" onKeyDown={(e) => {
              const v = (e.target as HTMLInputElement).value.trim().toLowerCase();
              if (e.key === 'Enter' && v) { inbox.update(i.id, { tags: [...new Set([...(i.tags || []), v.slice(0, 24)])] }); (e.target as HTMLInputElement).value = ''; }
            }} /></div>
          {i.expanded && <pre className="as-plan">{i.expanded}</pre>}
          <div className="ib-actions">
            <button disabled={busy === i.id} onClick={() => expand(i)}>{busy === i.id ? 'Thinking…' : i.expanded ? 'Expand again' : '✨ Expand idea'}</button>
            <button onClick={() => inbox.update(i.id, { status: 'done' })}>Done</button>
            <button onClick={() => inbox.update(i.id, { status: 'archived' })}>Archive</button>
          </div>
        </div>))}</div>
    </>
  );
}

// ---------------- People notes ----------------
function People() {
  const list = people.all();
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<people.Person | null>(null);
  const shown = list.filter((p) => `${p.name} ${p.notes} ${p.tags.join(' ')}`.toLowerCase().includes(q.toLowerCase()));
  const mentions = (name: string) => inbox.all().filter((i) => (i.people || []).some((x) => x.toLowerCase().includes(name.split(' ')[0].toLowerCase()))).length;
  return (
    <>
      <h1>People <span className="af-hint">notes about the people in your life; the AI Agent can look them up (recall_person)</span></h1>
      <div className="ib-capture-row">
        <input className="as-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a person…" aria-label="Find a person" />
        <button className="af-primary" onClick={() => setEdit({ id: '', name: '', notes: '', tags: [], updated: '' })}>+ Add person</button>
      </div>
      {edit && (
        <form className="as-card as-edit" onSubmit={(e) => { e.preventDefault(); if (!edit.name.trim()) return; people.upsert({ ...edit, id: edit.id || undefined }); setEdit(null); }}>
          <label>Name<input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} autoFocus /></label>
          <label>Notes (birthday, how you met, kids' names, what they like…)<textarea rows={4} value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></label>
          <label>Tags (comma separated)<input value={edit.tags.join(', ')} onChange={(e) => setEdit({ ...edit, tags: e.target.value.split(',').map((t) => t.trim()).filter(Boolean) })} /></label>
          <div className="ib-actions"><button type="button" onClick={() => setEdit(null)}>Cancel</button><button className="af-primary" type="submit">Save</button></div>
        </form>)}
      {!list.length && !edit && <p className="af-hint">No one yet. Names the AI finds in your Inbox show up here as suggestions.</p>}
      <SuggestPeople />
      <div className="as-cards">{shown.map((p) => (
        <div key={p.id} className="as-card">
          <b>{p.name}</b>{p.tags.length > 0 && <div className="as-tags">{p.tags.map((t) => <span key={t} className="as-tag">{t}</span>)}</div>}
          <p className="as-notes">{p.notes || <span className="af-hint">No notes yet.</span>}</p>
          <span className="af-hint">{mentions(p.name)} Inbox items mention them</span>
          <div className="ib-actions"><button onClick={() => setEdit(p)}>Edit</button>
            <button onClick={() => { if (window.confirm(`Delete the notes about ${p.name}?`)) people.remove(p.id); }}>Delete</button></div>
        </div>))}</div>
    </>
  );
}
function SuggestPeople() {
  const known = new Set(people.all().map((p) => p.name.toLowerCase()));
  const names = [...new Set(inbox.all().flatMap((i) => i.people || []))].filter((n) => n && !known.has(n.toLowerCase())).slice(0, 8);
  if (!names.length) return null;
  return <div className="ib-capture-row"><span className="af-hint">From your Inbox:</span>{names.map((n) => <button key={n} onClick={() => people.upsert({ name: n })}>+ {n}</button>)}</div>;
}

// ---------------- Habit tracker ----------------
function Habits() {
  const list = habits.all();
  const [name, setName] = useState('');
  return (
    <>
      <h1>Habits <span className="af-hint">check in daily; also on Telegram with /habit &lt;name&gt;</span></h1>
      <form className="ib-capture-row" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { habits.add(name); setName(''); } }}>
        <input className="as-search" value={name} onChange={(e) => setName(e.target.value)} placeholder="New habit, e.g. Walk 30 min" aria-label="New habit" />
        <button className="af-primary" type="submit" disabled={!name.trim()}>Add habit</button>
      </form>
      {!list.length && <p className="af-hint">No habits yet.</p>}
      <div className="as-cards">{list.map((h) => {
        const today = h.days.includes(habits.day());
        return (
          <div key={h.id} className="as-card">
            <div className="as-habit-head"><b>{h.name}</b><span className="as-streak">🔥 {habits.streak(h)}</span></div>
            <div className="as-days" aria-label="Last 14 days">{habits.lastDays(h).map((d) => <span key={d.d} title={d.d} className={d.on ? 'on' : ''} />)}</div>
            <span className="af-hint">{habits.doneThisWeek(h)}/7 in the last week · {h.days.length} total</span>
            <div className="ib-actions">
              {today ? <button onClick={() => habits.undoCheckIn(h.id)}>Undo today</button> : <button className="af-primary" onClick={() => habits.checkIn(h.id)}>✓ Done today</button>}
              <button onClick={() => { if (window.confirm(`Delete the habit "${h.name}" and its history?`)) habits.remove(h.id); }}>Delete</button>
            </div>
          </div>);
      })}</div>
    </>
  );
}

// ---------------- Weekly review ----------------
function Week({ model }: { model: string }) {
  const [summary, setSummary] = useState(''); const [busy, setBusy] = useState(false);
  const data = useMemo(() => {
    const now = new Date(); const since = new Date(now); since.setDate(now.getDate() - 7);
    const ahead = new Date(now); ahead.setDate(now.getDate() + 7);
    const d = (x: Date) => x.toLocaleDateString('en-CA');
    const items = inbox.all();
    const recent = items.filter((i) => new Date(i.created) >= since);
    return {
      captured: recent.length,
      done: items.filter((i) => i.status === 'done' && new Date(i.updated) >= since),
      ideas: recent.filter((i) => i.kind === 'idea'),
      open: items.filter((i) => i.status !== 'done' && i.status !== 'archived'),
      overdue: items.filter((i) => i.due && i.due < d(now) && i.status !== 'done' && i.status !== 'archived'),
      coming: items.filter((i) => i.due && i.due >= d(now) && i.due <= d(ahead) && i.status !== 'done' && i.status !== 'archived').sort((a, b) => (a.due! + (a.time || '')).localeCompare(b.due! + (b.time || ''))),
      habits: habits.all().map((h) => ({ name: h.name, week: habits.doneThisWeek(h), streak: habits.streak(h) })),
    };
  }, []);
  const write = async () => {
    if (!model) return setSummary('The local AI is needed for the summary.');
    setBusy(true);
    const facts = `Captured ${data.captured}, finished ${data.done.length}: ${data.done.map((i) => i.title || i.text).join('; ')}.
New ideas: ${data.ideas.map((i) => i.title || i.text).join('; ') || 'none'}.
Overdue: ${data.overdue.map((i) => `${i.title || i.text} (${i.due})`).join('; ') || 'none'}.
Next 7 days: ${data.coming.map((i) => `${i.due} ${i.title || i.text}`).join('; ') || 'nothing scheduled'}.
Habits: ${data.habits.map((h) => `${h.name} ${h.week}/7`).join('; ') || 'none'}.`;
    try { setSummary(await chat(model, [{ role: 'system', content: 'You are GP. Write a warm, honest weekly review in under 120 words: wins, what slipped, and the top 3 priorities for next week. Use only the facts given.' }, { role: 'user', content: facts }])); }
    catch (e: any) { setSummary(String(e?.message || e).split('\n')[0]); } finally { setBusy(false); }
  };
  const L = ({ items }: { items: InboxItem[] }) => items.length ? <ul>{items.slice(0, 12).map((i) => <li key={i.id}>{i.due ? <span className="af-hint">{i.due}{i.time ? ' ' + i.time : ''} · </span> : null}{i.title || i.text}</li>)}</ul> : <p className="af-hint">None.</p>;
  return (
    <>
      <h1>Weekly review <span className="af-hint">the last 7 days and the next 7</span></h1>
      <div className="ib-stats">
        <div className="ib-stat"><b>{data.captured}</b><span>captured</span></div>
        <div className="ib-stat"><b>{data.done.length}</b><span>finished</span></div>
        <div className="ib-stat"><b>{data.ideas.length}</b><span>new ideas</span></div>
        <div className={'ib-stat' + (data.overdue.length ? ' accent' : '')}><b>{data.overdue.length}</b><span>overdue</span></div>
        <div className="ib-stat"><b>{data.open.length}</b><span>still open</span></div>
      </div>
      <div className="as-card"><div className="as-habit-head"><b>Summary</b><button onClick={write} disabled={busy}>{busy ? 'Writing…' : '✨ Write my weekly review'}</button></div>
        {summary ? <pre className="as-plan">{summary}</pre> : <p className="af-hint">The local AI writes a short review from the numbers on this page.</p>}</div>
      <div className="as-cards">
        <div className="as-card"><b>✅ Finished</b><L items={data.done} /></div>
        <div className="as-card"><b>📅 Coming up</b><L items={data.coming} /></div>
        <div className="as-card"><b>⚠ Overdue</b><L items={data.overdue} /></div>
        <div className="as-card"><b>🔥 Habits</b>{data.habits.length ? <ul>{data.habits.map((h) => <li key={h.name}>{h.name}: {h.week}/7, streak {h.streak}</li>)}</ul> : <p className="af-hint">None.</p>}</div>
      </div>
    </>
  );
}

// ---------------- Second brain search ----------------
type Hit = { where: string; title: string; text: string; score: number };
function Search() {
  const [q, setQ] = useState(''); const [hits, setHits] = useState<Hit[] | null>(null); const [busy, setBusy] = useState(false); const [note, setNote] = useState('');
  const run = async () => {
    const query = q.trim(); if (!query) return;
    setBusy(true); setNote('');
    const words = query.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
    const score = (s: string) => { const t = s.toLowerCase(); return words.reduce((n, w) => n + (t.includes(w) ? 1 : 0), 0) / words.length; };
    const out: Hit[] = [];
    for (const i of inbox.all()) { const s = score(`${i.title} ${i.text} ${(i.tags || []).join(' ')} ${(i.people || []).join(' ')} ${i.expanded || ''}`); if (s > 0) out.push({ where: `Inbox · ${i.kind || 'unsorted'}`, title: i.title || i.text, text: i.text, score: s }); }
    for (const p of people.all()) { const s = score(`${p.name} ${p.notes} ${p.tags.join(' ')}`); if (s > 0) out.push({ where: 'People', title: p.name, text: p.notes, score: s + 0.05 }); }
    for (const h of habits.all()) { const s = score(h.name); if (s > 0) out.push({ where: 'Habit', title: h.name, text: `streak ${habits.streak(h)}`, score: s }); }
    if (rn.isPaired()) { try { for (const f of await rn.listFlows()) { const s = score(f.name); if (s > 0) out.push({ where: 'Flow (runner)', title: f.name, text: `${f.nodes} nodes`, score: s }); } } catch { /* runner off */ } }
    try {
      const kbs = await rag.listKbs();
      for (const kb of kbs) for (const h of await rag.search(kb.name, query, 3)) out.push({ where: `Knowledge · ${kb.name}`, title: h.source + (h.heading ? ' › ' + h.heading : ''), text: h.text.slice(0, 300), score: h.score });
      if (!kbs.length) setNote('No knowledge bases yet (Knowledge tab).');
    } catch (e: any) { setNote(`Knowledge bases not searched: ${String(e?.message || e).split('\n')[0]}`); }
    setHits(out.sort((a, b) => b.score - a.score).slice(0, 40)); setBusy(false);
  };
  return (
    <>
      <h1>Search everything <span className="af-hint">Inbox, people, habits, runner flows and knowledge bases</span></h1>
      <form className="ib-capture-row" onSubmit={(e) => { e.preventDefault(); run(); }}>
        <input className="as-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. plumber, Priya's birthday, budget…" aria-label="Search everything" autoFocus />
        <button className="af-primary" type="submit" disabled={busy || !q.trim()}>{busy ? 'Searching…' : 'Search'}</button>
      </form>
      {note && <p className="af-hint">{note}</p>}
      {hits && !hits.length && <p className="af-hint">Nothing found.</p>}
      <div className="ib-list">{(hits || []).map((h, n) => (
        <div key={n} className="ib-row"><div className="ib-main"><span className="af-hint">{h.where}</span><b>{h.title}</b>{h.text && h.text !== h.title && <span className="ib-text">{h.text.slice(0, 240)}</span>}</div></div>))}</div>
    </>
  );
}
