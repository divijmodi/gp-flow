import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  ReactFlow, ReactFlowProvider, Background, Controls, MiniMap, addEdge, useNodesState, useEdgesState, useReactFlow,
  SelectionMode, type Connection, type Edge, type IsValidConnection,
} from '@xyflow/react';
import { NODE_KINDS, nodeTypes, type AFNode, type NodeKind } from './nodes/types';
import * as g from './lib/google';
import * as ol from './lib/ollama';
import { runFlow, type NodeResult } from './lib/run';
import { TOOL_NAMES } from './lib/tools';
import * as vault from './lib/vault';
import { useApproval } from './Approval';
import * as rn from './lib/runner';
import { nextRuns } from './lib/schedule';
import './lib/mcpClient';
import type { Export } from './lib/appsScript';
import { getTheme, setTheme, type Theme } from './lib/theme';
import * as history from './lib/history';
import * as versions from './lib/versions';
import * as envs from './lib/envs';
import * as reminders from './lib/reminders';
import * as brain from './lib/brain';
import { RAG_HINTS, RAG_LABELS, RagFilePicker, isRagKind } from './nodes/ragNodes';
import { forgetGoogleTokens } from './lib/google/auth';
import { TELEGRAM_HINTS, isTelegramKind } from './nodes/telegramNodes';
import * as inboxStore from './lib/inbox';

// Screens and panels load the first time they are opened, so the first page load stays light on a slow drive.
const VaultPanel = lazy(() => import('./VaultPanel').then((m) => ({ default: m.VaultPanel })));
const InboxView = lazy(() => import('./InboxView').then((m) => ({ default: m.InboxView })));
const RunnerPanel = lazy(() => import('./RunnerPanel').then((m) => ({ default: m.RunnerPanel })));
const TemplatesView = lazy(() => import('./components/TemplatesView'));
const McpHelper = lazy(() => import('./McpHelper').then((m) => ({ default: m.McpHelper })));
const VisionPicker = lazy(() => import('./VisionPicker').then((m) => ({ default: m.VisionPicker })));
const ExportScriptDialog = lazy(() => import('./ExportScriptDialog').then((m) => ({ default: m.ExportScriptDialog })));
const StatusPanel = lazy(() => import('./StatusPanel').then((m) => ({ default: m.StatusPanel })));
const VersionsPanel = lazy(() => import('./VersionsPanel').then((m) => ({ default: m.VersionsPanel })));
const Onboarding = lazy(() => import('./Onboarding').then((m) => ({ default: m.Onboarding })));
const DashboardView = lazy(() => import('./components/DashboardView'));
const KnowledgeView = lazy(() => import('./components/KnowledgeView').then((m) => ({ default: m.KnowledgeView })));
const AssistantView = lazy(() => import('./AssistantView').then((m) => ({ default: m.AssistantView })));
const ONBOARDED_KEY = 'gpflow.onboarded';
const Loading = () => <p className="af-hint af-loading">Loading…</p>;

const DND_TYPE = 'application/x-gpflow-node';

const FORMAT = 'gpflow/v1';
const LEGACY_FORMATS = ['rioflow/v1', 'agentflow/v1'];
let seq = 1;
const newId = () => `n${Date.now().toString(36)}${seq++}`;

const starter: AFNode[] = [
  { id: 'start', type: 'manualTrigger', position: { x: 0, y: 80 }, data: { label: 'Manual trigger', config: {} } },
  { id: 'chat', type: 'chat', position: { x: 260, y: 80 }, data: { label: 'Chat (Ollama)', config: { ...NODE_KINDS.chat.defaults } } },
];
const starterEdges: Edge[] = [{ id: 'e1', source: 'start', target: 'chat' }];

export default function App() {
  return <ReactFlowProvider><Editor /></ReactFlowProvider>;
}

function Editor() {
  const [nodes, setNodes, onNodesChange] = useNodesState<AFNode>(starter);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(starterEdges);
  const [name, setName] = useState('My workflow');
  const [fileId, setFileId] = useState<string | undefined>();
  const [flowId, setFlowId] = useState<string>(() => crypto.randomUUID());
  const [signedIn, setSignedIn] = useState(false);
  const [files, setFiles] = useState<g.DriveFile[] | null>(null);
  const [status, setStatus] = useState('');
  const [boxSelect, setBoxSelect] = useState(false);
  const [paletteQ, setPaletteQ] = useState('');
  const [fileOver, setFileOver] = useState(false);
  const { screenToFlowPosition } = useReactFlow();
  const canvasRef = useRef<HTMLDivElement>(null);
  const selectedNodes = nodes.filter((n) => n.selected);
  const selected = selectedNodes.length === 1 ? selectedNodes[0] : undefined;

  // ---- Phase 2: run with local Ollama ----
  const [results, setResults] = useState<Record<string, NodeResult>>({});
  const [running, setRunning] = useState<AbortController | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [ollamaUrl, setOllamaUrlState] = useState(ol.getOllamaUrl());
  const [ollamaMsg, setOllamaMsg] = useState('');
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [, bumpBrain] = useState(0);
  const [showVault, setShowVault] = useState(false);
  const [showRunner, setShowRunner] = useState(false);
  const [theme, setThemeState] = useState<Theme>(getTheme());
  const [scriptExport, setScriptExport] = useState<Export | null>(null);
  const [showStatus, setShowStatus] = useState(false);
  const [showGuide, setShowGuide] = useState(() => !localStorage.getItem(ONBOARDED_KEY));
  const [runnerApprovals, setRunnerApprovals] = useState<rn.RunnerApproval[]>([]);
  const seenApprovals = useRef(new Set<string>());
  const pollApprovals = useCallback(async () => {
    if (!rn.isPaired()) return setRunnerApprovals([]);
    if (rn.recentlyDown()) return; // runner off: try again in a minute
    try {
      const list = await rn.approvals();
      setRunnerApprovals(list);
      for (const a of list) if (!seenApprovals.current.has(a.id)) { seenApprovals.current.add(a.id); toast(`The runner needs your approval: ${a.title}`); }
    } catch { /* runner off: no badge */ setRunnerApprovals([]); }
  }, []);
  useEffect(() => { pollApprovals(); const t = setInterval(pollApprovals, 5000); return () => clearInterval(t); }, [pollApprovals]);
  // Does the paired runner hold a borrowed NVIDIA key (GP drive vault)? Then cloud AI works without the browser vault.
  useEffect(() => {
    const look = () => { if (rn.isPaired() && !rn.recentlyDown()) rn.status().then((s) => brain.setRunnerHasKey(!!s.cloudKey), () => brain.setRunnerHasKey(false)); };
    look(); const t = setInterval(look, 60_000); return () => clearInterval(t);
  }, []);
  // Smart reminders: time ones are checked every 30 s; "when I'm at" ones fire when that variable set is active.
  const fireReminders = (list: reminders.Reminder[]) => list.forEach((r) => { reminders.fired(r); toast(`⏰ ${r.text}`); });
  useEffect(() => {
    const id = envs.activeId(); if (id) fireReminders(reminders.arriving(id));
    const tick = () => fireReminders(reminders.dueNow());
    tick(); const t = setInterval(tick, 30_000); return () => clearInterval(t);
  }, []);
  // Backup reminder: if Drive is set up and nothing has been saved there for 7 days, say so once per day.
  useEffect(() => {
    if (!g.hasClientId()) return;
    const last = g.lastDriveSaveLocal(); const today = new Date().toLocaleDateString('en-CA');
    if (localStorage.getItem('gpflow.backupNag') === today) return;
    const days = last ? Math.floor((Date.now() - new Date(last).getTime()) / 86400000) : null;
    if (days === null || days > 7) {
      localStorage.setItem('gpflow.backupNag', today);
      setTimeout(() => toast(days === null ? 'Nothing from this browser has been saved to Drive yet. Sign in and use Save to Drive (and Sync with Drive in the Inbox) to keep a backup.'
        : `Your last save to Drive from this browser was ${days} days ago. Consider saving now.`), 1500);
    }
  }, []);
  const [vaultOpen, setVaultOpen] = useState(vault.isUnlocked());
  useEffect(() => vault.onVaultChange(() => setVaultOpen(vault.isUnlocked())), []);
  const { approve, dialog } = useApproval();
  const [view, setView] = useState<'home' | 'flows' | 'templates' | 'knowledge' | 'assistant' | 'inbox' | 'review'>(() => (localStorage.getItem('rioflow.view') as any) || 'home');
  useEffect(() => { localStorage.setItem('rioflow.view', view); }, [view]);
  const [, bump] = useState(0);
  useEffect(() => inboxStore.onInboxChange(() => bump((n) => n + 1)), []);
  const toReview = inboxStore.all().filter((i) => i.status === 'sorted' && !i.reviewed).length;
  const [forceCpu, setForceCpuState] = useState(ol.getForceCpu());
  useEffect(() => ol.onAutoCpuFallback(() => {
    setForceCpuState(true);
    toast('The GPU crashed Ollama, so GP Flow switched to CPU mode (Force CPU). You can change this under AI.');
  }), []);

  const refreshModels = useCallback(async () => {
    try { const m = await ol.listModels(); setModels(m); setOllamaMsg(m.length ? '' : 'Ollama has no chat models'); }
    catch (e: any) { setModels([]); setOllamaMsg(e?.message || String(e)); }
  }, []);
  useEffect(() => { refreshModels(); }, [refreshModels, ollamaUrl]);

  const setRunState = (id: string, run?: AFNode['data']['run']) =>
    setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, data: { ...n.data, run } } : n)));

  const toast = (text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 8000);
    if ('Notification' in window && Notification.permission === 'granted') new Notification('GP Flow', { body: text.slice(0, 200) });
  };

  // ---- Run, rerun from a node, step-by-step debugger, history ----
  const [stepMode, setStepMode] = useState(false);
  const [paused, setPausedStep] = useState<{ id: string; input: string; go: () => void; stop: () => void } | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [envId, setEnvId] = useState(envs.activeId());
  const [showEnvs, setShowEnvs] = useState(false);
  const [envText, setEnvText] = useState<Record<string, string>>({});
  const [envMsg, setEnvMsg] = useState('');
  const runAll = (fromId?: string) => runWith(fromId);
  const runWith = async (fromId?: string) => {
    if (running) return;
    if (localStorage.getItem('gpflow.paused') === '1') { setStatus('GP Flow is paused (panic button). Resume it in 🩺 Status.'); return; }
    const ac = new AbortController();
    const prev = results;
    const t0 = Date.now();
    setRunning(ac); setStatus(fromId ? 'Running from the selected node…' : 'Running…');
    if (!fromId) setResults({});
    setNodes((ns) => ns.map((n) => ({ ...n, data: { ...n.data, run: undefined } })));
    // Rerun from a node: a temporary start node feeds it the input it got last time.
    const START = '__rerun_start';
    const runNodes = fromId ? [...nodes, { id: START, type: 'manualTrigger', position: { x: 0, y: 0 }, data: { label: 'Rerun', config: {} } } as AFNode] : nodes;
    const runEdges = fromId ? [...edges, { id: `${START}-${fromId}`, source: START, target: fromId }] : edges;
    const collected: Record<string, NodeResult> = {};
    let status: 'ok' | 'error' | 'stopped' = 'ok';
    try {
      const res = await runFlow(runNodes, runEdges, {
        signal: ac.signal,
        onNode: (id, r) => {
          if (id === START) return;
          setRunState(id, r.status);
          if (r.status !== 'running') { collected[id] = r as NodeResult; setResults((x) => ({ ...x, [id]: r as NodeResult })); }
        },
        // Approval prompt before anything that changes something outside the browser or sends a secret.
        approve,
        notify: toast,
      }, fromId ? prev[fromId]?.input ?? '' : '', fromId ? [START] : undefined, {
        vars: envs.activeVars(),
        beforeNode: stepMode ? (id, input) => id === START ? Promise.resolve() : new Promise<void>((go, stop) => {
          setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === id })));
          setPausedStep({ id, input, go: () => { setPausedStep(null); go(); }, stop: () => { setPausedStep(null); stop(new DOMException('Stopped', 'AbortError')); } });
        }) : undefined,
      });
      const errs = [...res.values()].filter((r) => r.status === 'error').length;
      if (errs) status = 'error';
      setStatus(errs ? `Run finished with ${errs} error(s)` : 'Run finished');
    } catch (e: any) {
      status = e?.name === 'AbortError' ? 'stopped' : 'error';
      setStatus(e?.name === 'AbortError' ? 'Stopped' : e?.message || String(e));
      setNodes((ns) => ns.map((n) => (n.data.run === 'running' ? { ...n, data: { ...n.data, run: undefined } } : n)));
    } finally {
      setRunning(null); setPausedStep(null);
      const labels = Object.fromEntries(nodes.map((n) => [n.id, n.data.label]));
      history.add({ id: crypto.randomUUID(), at: new Date(t0).toISOString(), ms: Date.now() - t0, flowId, flowName: name, status,
        from: fromId ? labels[fromId] : undefined,
        nodes: Object.fromEntries(Object.entries(collected).map(([id, r]) => [id, { ...r, label: labels[id] }])) });
    }
  };
  const showRun = (rec: history.RunRecord) => {
    setResults(rec.nodes);
    setNodes((ns) => ns.map((n) => ({ ...n, data: { ...n.data, run: rec.nodes[n.id]?.status } })));
    setStatus(`Showing the run from ${new Date(rec.at).toLocaleString()}${rec.flowId !== flowId ? ' (a different flow: nodes may not match)' : ''}`);
  };


  const onConnect = useCallback((c: Connection) => setEdges((es) => addEdge(c, es)), [setEdges]);

  // Block self-links, duplicate links and cycles.
  const isValidConnection: IsValidConnection = useCallback((c) => {
    if (!c.source || !c.target || c.source === c.target) return false;
    if (edges.some((e) => e.source === c.source && e.target === c.target && (e.sourceHandle ?? null) === (c.sourceHandle ?? null))) return false;
    const seen = new Set<string>(); const stack = [c.target];
    while (stack.length) {
      const id = stack.pop()!;
      if (id === c.source) return false;
      if (seen.has(id)) continue; seen.add(id);
      edges.forEach((e) => { if (e.source === id) stack.push(e.target); });
    }
    return true;
  }, [edges]);

  const addNode = (kind: NodeKind, position?: { x: number; y: number }) => {
    const spec = NODE_KINDS[kind];
    if (!spec) return;
    setNodes((ns) => [
      ...ns.map((n) => ({ ...n, selected: false })),
      {
        id: newId(), type: kind, selected: true,
        position: position ?? { x: 120 + Math.random() * 200, y: 200 + Math.random() * 160 },
        data: { label: spec.title, config: { ...spec.defaults, ...('model' in spec.defaults ? { model: ol.getLastModel() } : {}) } },
      },
    ]);
  };

  const overCanvas = (x: number, y: number) => {
    const r = canvasRef.current?.getBoundingClientRect();
    return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  };

  // Touch / pen fallback for palette drag (HTML5 drag events do not fire on touch).
  const suppressClick = useRef(false);
  const touchDrag = useRef<{ kind: NodeKind; ghost: HTMLDivElement; moved: boolean } | null>(null);
  const onPalettePointerDown = (kind: NodeKind) => (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse') return;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    const ghost = document.createElement('div');
    ghost.className = 'af-ghost'; ghost.textContent = NODE_KINDS[kind].title;
    ghost.style.left = e.clientX + 'px'; ghost.style.top = e.clientY + 'px';
    document.body.appendChild(ghost);
    touchDrag.current = { kind, ghost, moved: false };
  };
  const onPalettePointerMove = (e: React.PointerEvent) => {
    const t = touchDrag.current; if (!t) return;
    t.moved = true; t.ghost.style.left = e.clientX + 'px'; t.ghost.style.top = e.clientY + 'px';
  };
  const onPalettePointerUp = (e: React.PointerEvent) => {
    const t = touchDrag.current; if (!t) return;
    t.ghost.remove(); touchDrag.current = null;
    if (t.moved) {
      suppressClick.current = true;
      if (overCanvas(e.clientX, e.clientY)) addNode(t.kind, screenToFlowPosition({ x: e.clientX, y: e.clientY }));
    }
  };

  const onCanvasDragOver = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes(DND_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
  };
  const onCanvasDrop = (e: React.DragEvent) => {
    const kind = e.dataTransfer.getData(DND_TYPE) as NodeKind;
    if (!kind) return;
    e.preventDefault(); e.stopPropagation();
    addNode(kind, screenToFlowPosition({ x: e.clientX, y: e.clientY }));
  };

  // Drop a workflow .json anywhere on the page to import it.
  const isFileDrag = (e: React.DragEvent) => e.dataTransfer.types.includes('Files');
  const onPageDragOver = (e: React.DragEvent) => { if (isFileDrag(e)) { e.preventDefault(); setFileOver(true); } };
  const onPageDrop = (e: React.DragEvent) => {
    setFileOver(false);
    if (!isFileDrag(e)) return;
    e.preventDefault();
    const f = Array.from(e.dataTransfer.files).find((x) => x.name.toLowerCase().endsWith('.json'));
    if (f) importJson(f); else setStatus('Drop a workflow .json file');
  };

  const deleteSelected = () => {
    const ids = new Set(selectedNodes.map((n) => n.id));
    setNodes((ns) => ns.filter((n) => !ids.has(n.id)));
    setEdges((es) => es.filter((e) => !e.selected && !ids.has(e.source) && !ids.has(e.target)));
  };

  const updateSelected = (patch: Partial<AFNode['data']>) =>
    setNodes((ns) => ns.map((n) => (n.selected ? { ...n, data: { ...n.data, ...patch } } : n)));

  const run = async (label: string, fn: () => Promise<void>) => {
    setStatus(label + '…');
    try { await fn(); setStatus(''); } catch (e: any) { setStatus(e?.message || String(e)); }
  };

  const doc = () => ({ format: FORMAT, id: flowId, name, nodes: nodes.map(({ selected, dragging, measured, ...n }: any) => ({ ...n, data: { ...n.data, run: undefined } })), edges });

  const open = (d: any, id?: string) => {
    if (d?.format !== FORMAT && !LEGACY_FORMATS.includes(d?.format)) throw new Error('Not a GP Flow workflow');
    setName(d.name || 'Untitled'); setNodes(d.nodes || []); setEdges(d.edges || []); setFileId(id);
    setFlowId(typeof d.id === 'string' && /^[\w-]{1,64}$/.test(d.id) ? d.id : crypto.randomUUID());
  };

  const exportJson = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(doc(), null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `${name}.json`; a.click();
    URL.revokeObjectURL(url);
  };
  const importJson = (f?: File) => f && run('Importing', async () => open(JSON.parse(await f.text())));

  return (
    <div className={'af-app' + (fileOver ? ' file-over' : '')} onDragOver={onPageDragOver} onDrop={onPageDrop}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) setFileOver(false); }}>
      <header className="af-bar">
        <span className="af-brand"><img src={`${import.meta.env.BASE_URL}logo.svg`} alt="" width="28" height="28" /><strong>GP <span>Flow</span></strong></span>
        <nav className="af-tabs" aria-label="Views">
          <button className={view === 'home' ? 'on' : ''} onClick={() => setView('home')}>Home</button>
          <button className={view === 'flows' ? 'on' : ''} onClick={() => setView('flows')}>Flows</button>
          <button className={view === 'templates' ? 'on' : ''} onClick={() => setView('templates')}>Templates</button>
          <button className={view === 'inbox' ? 'on' : ''} onClick={() => setView('inbox')}>Inbox</button>
          <button className={view === 'assistant' ? 'on' : ''} onClick={() => setView('assistant')}>Assistant</button>
          <button className={view === 'knowledge' ? 'on' : ''} onClick={() => setView('knowledge')}>Knowledge</button>
          <button className={view === 'review' ? 'on' : ''} onClick={() => setView('review')}>
            Daily review{toReview > 0 && <span className="af-badge">{toReview}</span>}</button>
        </nav>
        {view === 'flows' && <>
        <input className="af-name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Workflow name" />
        <Menu label="File">
          <button onClick={() => { setName('My workflow'); setNodes(starter); setEdges(starterEdges); setFileId(undefined); setFlowId(crypto.randomUUID()); }}>New flow</button>
          <label className="af-btn">Import JSON…<input type="file" accept=".json" hidden onChange={(e) => importJson(e.target.files?.[0])} /></label>
          <button onClick={exportJson}>Export JSON</button>
          <button onClick={() => import('./lib/appsScript').then((m) => setScriptExport(m.exportToAppsScript(doc() as any)))} title="Run this flow on Google's servers, free, even with the laptop off">Export to Apps Script…</button>
        </Menu>
        <Menu label="Edit">
          <button className={boxSelect ? 'on' : ''} onClick={() => setBoxSelect((b) => !b)}
            title="Drag on the canvas to box-select (Shift+drag works anytime)">{boxSelect ? '✓ ' : ''}Box select</button>
          <button onClick={deleteSelected} disabled={!selectedNodes.length && !edges.some((e) => e.selected)}>Delete selected</button>
        </Menu>
        {running ? (
          <button className="af-primary" onClick={() => running.abort()}>■ Stop</button>
        ) : (
          <button className="af-primary" onClick={() => runAll()} title="Run from the Manual trigger">▶ Run</button>
        )}
        <button className={stepMode ? 'on' : ''} onClick={() => setStepMode((v) => !v)} title="Debugger: pause before each node">⏯ Step</button>
        <select className="af-env" value={envId} aria-label="Variable set" title="Variable set: its values are {{vars.name}} in every flow"
          onChange={(e) => { if (e.target.value === '__edit') { setEnvText(Object.fromEntries(envs.list().map((x) => [x.id, envs.format(x.vars)]))); setShowEnvs(true); setView('flows'); return; }
            envs.setActive(e.target.value); setEnvId(e.target.value); fireReminders(reminders.arriving(e.target.value)); rn.isPaired() && rn.saveSettings({ envVars: envs.activeVars() } as any).catch(() => {}); }}>
          <option value="">No variable set</option>
          {envs.list().map((x) => <option key={x.id} value={x.id}>Vars: {x.name}</option>)}
          <option value="__edit">Edit variable sets…</option>
        </select>
        <Menu label="History">
          <button className={showVersions ? 'on' : ''} title="Version history of this flow"
            onClick={() => { setShowVersions((v) => !v); setShowEnvs(false); setShowHistory(false); setShowStatus(false); setShowRunner(false); setShowVault(false); setShowSettings(false); }}>🗂 Versions of this flow</button>
          <button className={showHistory ? 'on' : ''} title="Run history"
            onClick={() => { setShowHistory((v) => !v); setShowStatus(false); setShowRunner(false); setShowVault(false); setShowSettings(false); setShowVersions(false); setShowEnvs(false); }}>🕘 Run history</button>
        </Menu>
        </>}
        <button className={showSettings ? 'on' : ''} onClick={() => { setShowSettings((v) => !v); setShowRunner(false); setShowStatus(false); setShowHistory(false); setShowVersions(false); setShowEnvs(false); setView('flows'); }}
          title="Local AI settings" onClickCapture={() => setShowVault(false)}>{brain.isPrivateMode() ? '🔒' : brain.getBrain() === 'local' ? '🧠' : '⚡'}<span className="af-lbl"> AI: {ollamaMsg ? '⚠' : brain.isPrivateMode() ? 'private' : brain.getBrain() === 'local' ? `${models.length} models` : 'hybrid'}</span>{ollamaMsg && <span className="af-mob">⚠</span>}</button>
        <button className={showVault ? 'on' : ''} onClick={() => { setShowVault((v) => !v); setShowSettings(false); setShowRunner(false); setShowStatus(false); setShowHistory(false); setShowVersions(false); setShowEnvs(false); setView('flows'); }}
          title="Encrypted vault for tokens and keys">{vaultOpen ? '🔓' : '🔒'}<span className="af-lbl"> Vault</span></button>
        <button className={showRunner ? 'on' : ''} title="Background runner on this computer"
          onClick={() => { setShowRunner((v) => !v); setShowVault(false); setShowSettings(false); setShowStatus(false); setShowHistory(false); setShowVersions(false); setShowEnvs(false); setView('flows'); }}>
          ⚙<span className="af-lbl"> Runner</span>{runnerApprovals.length > 0 && <span className="af-badge">{runnerApprovals.length}</span>}</button>
        <button className={showStatus ? 'on' : ''} title="Status, panic button and approval rules"
          onClick={() => { setShowStatus((v) => !v); setShowRunner(false); setShowVault(false); setShowSettings(false); setShowHistory(false); setShowVersions(false); setShowEnvs(false); setView('flows'); }}>🩺<span className="af-lbl"> Status</span></button>
        <button className="af-theme" title={`Theme: ${theme} (click to change)`} aria-label={`Theme: ${theme}`}
          onClick={() => { const next: Theme = theme === 'auto' ? 'light' : theme === 'light' ? 'dark' : 'auto'; setTheme(next); setThemeState(next); }}>
          {theme === 'dark' ? '🌙' : theme === 'light' ? '☀️' : '🌓'}</button>
        <span className="af-spacer" />
        {!g.hasClientId() ? (
          <span className="af-hint">Drive off: add VITE_GOOGLE_CLIENT_ID (see README)</span>
        ) : !signedIn ? (
          <button className="af-primary" onClick={() => run('Signing in', async () => { await g.signIn(); setSignedIn(true); })}>Sign in with Google</button>
        ) : (
          <>
            {view === 'flows' && <>
            <button onClick={() => run('Saving', async () => {
              setFileId(await g.saveWorkflow(`${name}.json`, doc(), fileId));
              if (versions.save(flowId, doc() as any, 'Saved to Drive')) await g.saveVersionsToDrive(flowId, versions.list(flowId)).catch(() => {});
            })}>
              Save to Drive
            </button>
            <button onClick={() => run('Listing', async () => setFiles(await g.listWorkflows()))}>Open from Drive</button>
            </>}
            <button onClick={() => { g.signOut(); forgetGoogleTokens(); setSignedIn(false); setFiles(null); }}>Sign out</button>
          </>
        )}
        {status && <span className="af-status">{status}</span>}
      </header>
      <Suspense fallback={<Loading />}>
      {view === 'home' ? (
        <DashboardView onOpenInbox={() => setView('inbox')} onOpenTemplates={() => setView('templates')} />
      ) : view === 'templates' ? (
        <TemplatesView onUse={(d) => {
          if (nodes.length > 2 && !window.confirm('Replace the flow on the canvas with this template?')) return;
          open(d); setFileId(undefined); setView('flows');
        }} />
      ) : view === 'assistant' ? (
        <AssistantView models={models} />
      ) : view === 'knowledge' ? (
        <KnowledgeView models={models} signedIn={signedIn} />
      ) : view !== 'flows' ? (
        <InboxView models={models} signedIn={signedIn} approve={approve} mode={view} />
      ) : (
      <div className="af-main">
        <aside className="af-palette">
          <input className="af-palette-search" value={paletteQ} onChange={(e) => setPaletteQ(e.target.value)} placeholder="Find a node…" aria-label="Find a node" />
          {PALETTE_GROUPS.map((grp) => {
            const kinds = (Object.keys(NODE_KINDS) as NodeKind[]).filter((k) => NODE_KINDS[k].group === grp &&
              (!paletteQ.trim() || `${NODE_KINDS[k].title} ${grp}`.toLowerCase().includes(paletteQ.trim().toLowerCase())));
            if (!kinds.length) return null;
            return (<div key={grp} className="af-palette-group"><h4>{grp}</h4>
              {kinds.map((k) => (
                <button key={k} draggable style={{ borderLeftColor: NODE_KINDS[k].color }}
                  onDragStart={(e) => { e.dataTransfer.setData(DND_TYPE, k); e.dataTransfer.effectAllowed = 'copy'; }}
                  onClick={() => { if (suppressClick.current) { suppressClick.current = false; return; } addNode(k); }}
                  onPointerDown={onPalettePointerDown(k)} onPointerMove={onPalettePointerMove}
                  onPointerUp={onPalettePointerUp} onPointerCancel={onPalettePointerUp}>
                  {NODE_KINDS[k].title}
                </button>))}
            </div>);
          })}
        </aside>
        <div className="af-canvas" ref={canvasRef} onDragOver={onCanvasDragOver} onDrop={onCanvasDrop}>
          <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange} onConnect={onConnect} isValidConnection={isValidConnection} fitView
            deleteKeyCode={['Delete', 'Backspace']} selectionKeyCode="Shift" multiSelectionKeyCode={['Control', 'Meta']}
            selectionOnDrag={boxSelect} panOnDrag={!boxSelect} selectionMode={SelectionMode.Partial}>
            <Background /><Controls /><MiniMap />
          </ReactFlow>
        </div>
        <aside className="af-inspector"><Suspense fallback={<Loading />}>
          {showEnvs ? (
            <>
              <h3>Variable sets</h3>
              <p className="af-hint">One <code>name = value</code> per line. The selected set's values are <code>{'{{vars.name}}'}</code> in every flow (and on the runner).
                Not for passwords or tokens: put those in the Vault.</p>
              {envs.list().map((x) => (
                <label key={x.id}>{x.name}<textarea rows={4} value={envText[x.id] ?? ''} onChange={(e) => setEnvText((t) => ({ ...t, [x.id]: e.target.value }))} /></label>))}
              <button className="af-primary" onClick={() => {
                const errs: string[] = [];
                const next = envs.list().map((x) => { const p = envs.parse(envText[x.id] ?? ''); errs.push(...p.errors.map((m) => `${x.name}: ${m}`)); return { ...x, vars: p.vars }; });
                if (errs.length) { setEnvMsg(errs.join('\n')); return; }
                envs.save(next); setEnvMsg('Saved');
                if (rn.isPaired()) rn.saveSettings({ envVars: envs.activeVars() } as any).catch(() => {});
              }}>Save</button>
              <button onClick={() => { const name = window.prompt('Name of the new variable set (e.g. Travel)'); if (!name?.trim()) return;
                const id = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30) || crypto.randomUUID();
                envs.save([...envs.list(), { id, name: name.trim(), vars: {} }]); setEnvText((t) => ({ ...t, [id]: '' })); }}>Add a set</button>
              {envMsg && <p className="af-status af-pre">{envMsg}</p>}
              <button onClick={() => { setShowEnvs(false); setEnvMsg(''); }}>Close</button>
            </>
          ) : showVersions ? (
            <VersionsPanel flowId={flowId} signedIn={signedIn} current={() => doc() as any} onClose={() => setShowVersions(false)}
              onRestore={(d) => { setName(d.name); setNodes(d.nodes as AFNode[]); setEdges(d.edges); setResults({}); }} />
          ) : showHistory ? (
            <>
              <h3>🕘 Run history</h3>
              <p className="af-hint">The last 30 runs in this browser, with each step's input and output (secrets hidden). Click one to see it on the canvas.</p>
              {history.all().length === 0 && <p className="af-hint">No runs yet.</p>}
              <ul className="af-secrets">{history.all().map((h) => (
                <li key={h.id}><button onClick={() => showRun(h)}><span className={'af-run-dot ' + (h.status === 'ok' ? 'ok' : 'error')} /> {h.flowName}</button>
                  <span className="af-hint">{new Date(h.at).toLocaleString()} · {h.ms} ms{h.from ? ` · from "${h.from}"` : ''}</span></li>))}</ul>
              <button onClick={() => { history.clear(); setShowHistory(false); }}>Clear history</button>
              <button onClick={() => setShowHistory(false)}>Close</button>
            </>
          ) : showStatus ? (
            <StatusPanel signedIn={signedIn} onGuide={() => setShowGuide(true)} onClose={() => setShowStatus(false)} onPanic={() => {
              running?.abort(); g.signOut(); forgetGoogleTokens(); setSignedIn(false); vault.lock();
            }} />
          ) : showRunner ? (
            <RunnerPanel approve={approve} flowId={flowId} flowName={name} getDoc={doc} onSent={() => versions.save(flowId, doc() as any, 'Sent to the runner')} onClose={() => setShowRunner(false)}
              approvals={runnerApprovals} refresh={pollApprovals} />
          ) : showVault ? (
            <VaultPanel signedIn={signedIn} approve={approve} onClose={() => setShowVault(false)} />
          ) : showSettings ? (
            <>
              <h3>AI brain</h3>
              <BrainSettings onChange={() => bumpBrain((n) => n + 1)} />
              <h3>Local AI (Ollama)</h3>
              <label>Ollama URL<input value={ollamaUrl} onChange={(e) => setOllamaUrlState(e.target.value)}
                onBlur={() => { ol.setOllamaUrl(ollamaUrl); refreshModels(); }} /></label>
              <button onClick={() => { ol.setOllamaUrl(ollamaUrl); refreshModels(); }}>Check connection</button>
              <label className="af-check"><input type="checkbox" checked={forceCpu}
                onChange={(e) => { ol.setForceCpu(e.target.checked); setForceCpuState(e.target.checked); }} />
                Force CPU (num_gpu=0): slower, but works on laptops whose graphics driver crashes Ollama.
                Switched on automatically if a GPU crash is detected.</label>
              {ollamaMsg ? <p className="af-status af-pre">{ollamaMsg}</p> : <p className="af-hint">Connected. Models: {models.join(', ')}</p>}
              <p className="af-hint">Ollama runs on this computer; nothing is sent to any cloud AI. For the online site, Ollama's
                OLLAMA_ORIGINS must include https://divijmodi.github.io (see README).</p>
              {'Notification' in window && Notification.permission === 'default' && (
                <button onClick={() => Notification.requestPermission()}>Allow desktop notifications</button>)}
              <button onClick={() => setShowSettings(false)}>Close</button>
            </>
          ) : files ? (
            <>
              <h3>Drive: GP Flow/</h3>
              {files.length === 0 && <p>No workflows yet.</p>}
              {files.map((f) => (
                <button key={f.id} onClick={() => run('Loading', async () => { open(await g.loadWorkflow(f.id), f.id); setFiles(null); })}>
                  {f.name}<br /><small>{new Date(f.modifiedTime).toLocaleString()}</small>
                </button>
              ))}
              <button onClick={() => setFiles(null)}>Close</button>
            </>
          ) : selected ? (
            <>
              <h3>{NODE_KINDS[selected.type as NodeKind]?.title}</h3>
              <label>Label<input value={selected.data.label} onChange={(e) => updateSelected({ label: e.target.value })} /></label>
              {Object.entries({ ...(NODE_KINDS[selected.type as NodeKind]?.defaults || {}), ...(selected.data.config || {}) }).filter(([k]) => k !== 'private').map(([k, v]) => {
                const set = (val: string) => updateSelected({ config: { ...selected.data.config, [k]: val } });
                return (
                  <label key={k}>{FIELD_LABELS[k] || k}
                    {k === 'model' ? (
                      <>
                        <input list="af-models" value={v} placeholder="Pick or type, e.g. qwen2.5:3b"
                          onChange={(e) => { set(e.target.value); if (selected.type !== 'vision') ol.setLastModel(e.target.value); }} />
                        <span className={models.length ? 'af-hint' : 'af-status'}>
                          {models.length ? `${models.length} models found on this computer` : 'No models found: check AI settings (you can still type a model name).'}
                        </span>
                      </>
                    ) : k === 'image' && String(v).startsWith('data:') ? (
                      <span className="af-hint">An image file is chosen (preview below). <button onClick={() => set('{{input}}')}>Clear</button></span>
                    ) : k === 'method' ? (
                      <select value={v} onChange={(e) => set(e.target.value)}>
                        {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => <option key={m}>{m}</option>)}
                      </select>
                    ) : (
                      <textarea rows={['prompt', 'system', 'body', 'input', 'headers', 'args'].includes(k) ? 4 : k === 'code' ? 8 : k === 'tools' ? 2 : 1} value={v} onChange={(e) => set(e.target.value)} />
                    )}
                  </label>
                );
              })}
              <label className="af-check" title="Its data never goes to the cloud AI, nor does anything after it that uses its output">
                <input type="checkbox" checked={selected.data.config?.private === 'yes'}
                  onChange={(e) => updateSelected({ config: { ...selected.data.config, private: e.target.checked ? 'yes' : '' } })} />
                🔒 Private: keep this node's data on this computer</label>
              <p className="af-hint">Use {'{{input}}'} for the previous node's output and {'{{vars.name}}'} for values from Set nodes.
                {selected.type === 'ifElse' && ' Conditions: contains: x, equals: x, starts with: x, matches: regex, not empty, > 5.'}
                {selected.type === 'schedule' && <SchedulePreview when={selected.data.config?.when || ''} enabled={selected.data.config?.enabled !== 'no'} />}
                {selected.type ? NODE_HINTS[selected.type] ? ' ' + NODE_HINTS[selected.type] : '' : ''}
                {isRagKind(selected.type) && ` ${RAG_HINTS[selected.type]}`}
                {isTelegramKind(selected.type) && ` ${TELEGRAM_HINTS[selected.type]}`}
                {NODE_KINDS[selected.type as NodeKind]?.group === 'Google' && ' Google nodes ask you to sign in with Google the first time and request only the permission they need. Sending email and invites with guests always asks you first.'}
                {selected.type === 'httpRequest' && ' Secrets from the vault: {{secret.name}} (you are asked before one is sent).'}
                {selected.type === 'agent' && ` Tools available: ${TOOL_NAMES.join(', ')}. The model must support tools (e.g. qwen2.5, llama3.1).`}</p>
              {selected.type === 'vision' && <VisionPicker image={selected.data.config?.image || ''} models={models} onPick={(patch) => updateSelected({ config: { ...selected.data.config, ...patch } })} />}
              {selected.type === 'mcpTool' && <McpHelper server={selected.data.config?.server || ''} onPick={(patch) => updateSelected({ config: { ...selected.data.config, ...patch } })} />}
              {selected.type === 'ragAdd' && <RagFilePicker onPick={(patch) => updateSelected({ config: { ...selected.data.config, ...patch } })} />}
              {results[selected.id]?.input !== undefined && (
                <details className="af-output"><summary>Input to this step</summary><pre>{results[selected.id].input || '(empty)'}</pre></details>)}
              {results[selected.id] && !running && (
                <button onClick={() => runAll(selected.id)} title="Run again from this node, with the input it got last time">↻ Run from here</button>)}
              {results[selected.id] && (
                <div className={'af-output ' + results[selected.id].status}>
                  <h3>Output · {results[selected.id].status}{results[selected.id].ms != null && ` · ${results[selected.id].ms} ms`}
                    {results[selected.id].branch && ` · branch: ${results[selected.id].branch}`}
                    {results[selected.id].via && ` · ${brain.badge(results[selected.id].via)}`}{results[selected.id].private && ' · 🔒 personal'}</h3>
                  {results[selected.id].aiNote && <p className="af-hint">{results[selected.id].aiNote}</p>}
                  <pre>{results[selected.id].error || results[selected.id].output || '(empty)'}</pre>
                  {!!results[selected.id].trace?.length && (
                    <details open><summary>Tool calls ({results[selected.id].trace!.filter((t) => t.kind === 'call').length})</summary>
                      <ol className="af-trace">{results[selected.id].trace!.map((t, i) => <li key={i} className={t.kind}><b>{t.kind}</b> {t.text}</li>)}</ol>
                    </details>)}
                </div>
              )}
            </>
          ) : selectedNodes.length > 1 ? (
            <p className="af-hint">{selectedNodes.length} nodes selected. Drag any of them to move all; Delete removes them.</p>
          ) : (
            <>{Object.keys(results).length > 0 && (
              <div className="af-output"><h3>Last run</h3>
                {nodes.filter((n) => results[n.id]).map((n) => (
                  <button key={n.id} onClick={() => setNodes((ns) => ns.map((x) => ({ ...x, selected: x.id === n.id })))}>
                    <span className={'af-run-dot ' + results[n.id].status} /> {n.data.label} <small>{results[n.id].status}</small>
                  </button>))}
              </div>)}
            <p className="af-hint">Drag a node from the left (or click it) onto the canvas. Drop a workflow .json on the page to import. Select a node to edit it. Drag between handles to connect. Delete key removes. Press ▶ Run to run the flow; click a node to see its output.</p></>
          )}
        </Suspense></aside>
      </div>
      )}
      </Suspense>
      {paused && (
        <div className="af-stepbar" role="status">
          <b>⏸ Paused before “{nodes.find((n) => n.id === paused.id)?.data.label}”</b>
          <pre>{paused.input.slice(0, 400) || '(no input)'}</pre>
          <div className="af-modal-actions">
            <button onClick={paused.stop}>■ Stop</button>
            <button onClick={() => { setStepMode(false); paused.go(); }}>Continue to the end</button>
            <button className="af-primary" onClick={paused.go}>Next step ▶</button>
          </div>
        </div>)}
      {dialog}
      <Suspense fallback={null}>
      {showGuide && <Onboarding onClose={() => setShowGuide(false)} openPanel={(p) => {
        setShowGuide(false);
        if (p === 'templates' || p === 'inbox') { setView(p); return; }
        setView('flows'); setShowStatus(false); setShowSettings(false);
        setShowVault(p === 'vault'); setShowRunner(p === 'runner');
      }} />}
      {scriptExport && <ExportScriptDialog ex={scriptExport} onClose={() => setScriptExport(null)} />}
      </Suspense>
      <datalist id="af-models">
        {[...new Set([...models, ...ol.SUGGESTED_MODELS])].map((m) => <option key={m} value={m} />)}
      </datalist>
      <div className="af-toasts">{toasts.map((t) => (
        <div key={t.id} className="af-toast" onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}>{t.text}</div>))}
      </div>
    </div>
  );
}

function SchedulePreview({ when, enabled }: { when: string; enabled: boolean }) {
  let body: React.ReactNode;
  try {
    const next = nextRuns(when, 3);
    body = <>Next runs: {next.map((d) => d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })).join(' · ')}</>;
  } catch (e: any) { body = <span className="af-status">{e?.message || String(e)}</span>; }
  return (
    <span className="af-sched"> {body}. {enabled ? '' : 'Turned off (enabled: no). '}
      Schedules run only on the background runner: send this flow there with ⚙ Runner, and keep the runner on.
      Examples: "every day at 08:00", "weekdays at 7:30", "mon, wed at 6pm", "every 15 minutes", or cron "0 8 * * 1-5".</span>
  );
}

/** AI brain: Local / Smart hybrid / Cloud, the cloud model, and Private mode. */
function BrainSettings({ onChange }: { onChange: () => void }) {
  const [b, setB] = useState(brain.getBrain()); const [m, setM] = useState(brain.getCloudModel()); const [p, setP] = useState(brain.isPrivateMode());
  const [cloudList, setCloudList] = useState<string[]>([]);
  const sync = (s: Partial<{ aiBrain: string; cloudModel: string; privateMode: boolean }>) => { if (rn.isPaired()) rn.saveSettings(s).catch(() => {}); onChange(); };
  const key = brain.hasKey();
  return (
    <>
      <label>Where AI answers come from
        <select value={b} onChange={(e) => { const v = e.target.value as brain.Brain; brain.setBrain(v); setB(v); sync({ aiBrain: v }); }}>
          <option value="local">💻 Local only (private, slower)</option>
          <option value="hybrid">⚡ Smart hybrid (general questions to the cloud, personal data stays local)</option>
          <option value="cloud">☁️ Cloud first (still never personal data)</option>
        </select></label>
      {b !== 'local' && <>
        <label>Cloud model (NVIDIA)<input list="af-cloud-models" value={m} onChange={(e) => setM(e.target.value)} onBlur={() => { brain.setCloudModel(m); sync({ cloudModel: m }); }} placeholder={brain.DEFAULT_CLOUD_MODEL} /></label>
        <datalist id="af-cloud-models">{cloudList.map((x) => <option key={x} value={x} />)}</datalist>
        {rn.isPaired() ? <button onClick={() => rn.cloudModels().then(setCloudList, (e) => setCloudList([String(e?.message || e)]))}>Show NVIDIA's current models</button>
          : <p className="af-status">{rn.CLOUD_NEEDS_RUNNER} (⚙ Runner): NVIDIA doesn't accept calls straight from a web page.</p>}
        <p className={key ? 'af-hint' : 'af-status'}>{key ? `Uses the "${brain.KEY_NAME}" key from the vault, only with ${brain.CLOUD_HOST}.`
          : `No "${brain.KEY_NAME}" available: unlock the vault (or GP) and add it there. Until then everything runs locally.`}</p>
        <p className="af-hint">Never sent to the cloud: email, calendar and task details, Inbox items, people notes, knowledge-base text, images, vault values, and anything from a node marked 🔒 Private. If the cloud is slow (over 15 s) or fails, GP Flow answers locally and says so.</p>
      </>}
      <label className="af-check"><input type="checkbox" checked={p} onChange={(e) => { brain.setPrivateMode(e.target.checked); setP(e.target.checked); sync({ privateMode: e.target.checked }); }} />
        🔒 Private mode: everything stays on this computer</label>
    </>
  );
}

const PALETTE_GROUPS = ['Trigger', 'AI', 'Tool', 'Data', 'Logic', 'Output', 'Google'];

/** A small dropdown menu for the toolbar; closes after a choice or a click elsewhere. */
function Menu({ label, children }: { label: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current?.open && !ref.current.contains(e.target as globalThis.Node)) ref.current.open = false; };
    document.addEventListener('mousedown', close); return () => document.removeEventListener('mousedown', close);
  }, []);
  return (
    <details className="af-menu" ref={ref}>
      <summary>{label} ▾</summary>
      <div className="af-menu-items" onClick={(e) => { if ((e.target as HTMLElement).closest('button')) ref.current!.open = false; }}>{children}</div>
    </details>
  );
}

const NODE_HINTS: Record<string, string> = {
  loop: 'Connect the "each" handle to the steps to repeat; {{vars.item}} and {{vars.index}} hold the current item. "done" receives the list of results.',
  merge: 'Waits for every connected branch that ran, then combines their outputs.',
  catch: 'Runs only when a node in this flow fails. {{input}} and {{vars.error}} describe what went wrong; {{vars.failed_node}} names the node.',
  code: 'Runs in a sandbox with no network or storage and a time limit. Return a value; you may set vars.name = "…".',
  python: 'Runs with the drive\'s Python on the background runner (pair it in ⚙ Runner). Set result = … (or print). input, json_input and vars are there; network is off unless you allow it.',
  subflow: 'Runs a flow stored on the background runner and gives back its output (pair the runner first).',
  webhook: 'On the runner: POST to http://127.0.0.1:8800/hook/<flow id>/<this node id> with the pairing token. The body becomes {{input}}; the reply is the flow output. In the editor, ▶ Run treats it like a manual trigger.',
};

const FIELD_LABELS: Record<string, string> = {
  ...RAG_LABELS,
  prefix: 'Variable name prefix (optional)',
  items: 'Items (a JSON list, or one item per line)', max: 'Most items', onError: 'If an item fails (stop/continue)',
  mode: 'Combine as (text / json / first)', seconds: 'Seconds to wait (max 3600)', code: 'JavaScript', timeout: 'Time limit (seconds)', allowNetwork: 'Allow network (yes/no; asks you first)', flow: 'Flow on the runner (name or id)',
  server: 'Server (runner:<name> from ⚙ Runner → MCP servers, or an https://…/mcp address)', tool: 'Tool', args: 'Arguments (JSON)',
  google: 'Include Google Tasks and Calendar (yes/no)', image: 'Image (URL, {{input}}, or choose a file below)', city: 'City (empty: {{vars.city}} from the variable set)', weather: 'Include weather (yes/no)', input: 'Start text', when: 'When', enabled: 'Enabled (yes/no)', model: 'Model', tools: 'Tools (comma separated)', maxSteps: 'Max steps', system: 'System instructions', prompt: 'Prompt',
  method: 'Method', url: 'URL', headers: 'Headers (one per line, Name: value)', body: 'Body', condition: 'Condition', key: 'Variable name', value: 'Value', message: 'Message',
};
