import { useCallback, useState } from 'react';
import {
  ReactFlow, Background, Controls, MiniMap, addEdge, useNodesState, useEdgesState,
  type Connection, type Edge,
} from '@xyflow/react';
import { NODE_KINDS, nodeTypes, type AFNode, type NodeKind } from './nodes/types';
import * as g from './lib/google';

const FORMAT = 'agentflow/v1';
let seq = 1;
const newId = () => `n${Date.now().toString(36)}${seq++}`;

const starter: AFNode[] = [
  { id: 'start', type: 'manualTrigger', position: { x: 0, y: 80 }, data: { label: 'Manual trigger', config: {} } },
  { id: 'chat', type: 'chat', position: { x: 260, y: 80 }, data: { label: 'Chat (Ollama)', config: { ...NODE_KINDS.chat.defaults } } },
];
const starterEdges: Edge[] = [{ id: 'e1', source: 'start', target: 'chat' }];

export default function App() {
  const [nodes, setNodes, onNodesChange] = useNodesState<AFNode>(starter);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(starterEdges);
  const [name, setName] = useState('My workflow');
  const [fileId, setFileId] = useState<string | undefined>();
  const [signedIn, setSignedIn] = useState(false);
  const [files, setFiles] = useState<g.DriveFile[] | null>(null);
  const [status, setStatus] = useState('');
  const selected = nodes.find((n) => n.selected);

  const onConnect = useCallback((c: Connection) => setEdges((es) => addEdge(c, es)), [setEdges]);

  const addNode = (kind: NodeKind) => {
    const spec = NODE_KINDS[kind];
    setNodes((ns) => [
      ...ns.map((n) => ({ ...n, selected: false })),
      {
        id: newId(), type: kind, selected: true,
        position: { x: 120 + Math.random() * 200, y: 200 + Math.random() * 160 },
        data: { label: spec.title, config: { ...spec.defaults } },
      },
    ]);
  };

  const updateSelected = (patch: Partial<AFNode['data']>) =>
    setNodes((ns) => ns.map((n) => (n.selected ? { ...n, data: { ...n.data, ...patch } } : n)));

  const run = async (label: string, fn: () => Promise<void>) => {
    setStatus(label + '…');
    try { await fn(); setStatus(''); } catch (e: any) { setStatus(e?.message || String(e)); }
  };

  const doc = () => ({ format: FORMAT, name, nodes: nodes.map(({ selected, dragging, measured, ...n }: any) => n), edges });

  const open = (d: any, id?: string) => {
    if (d?.format !== FORMAT) throw new Error('Not an AgentFlow workflow');
    setName(d.name || 'Untitled'); setNodes(d.nodes || []); setEdges(d.edges || []); setFileId(id);
  };

  const exportJson = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(doc(), null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `${name}.json`; a.click();
    URL.revokeObjectURL(url);
  };
  const importJson = (f?: File) => f && run('Importing', async () => open(JSON.parse(await f.text())));

  return (
    <div className="af-app">
      <header className="af-bar">
        <strong>AgentFlow</strong>
        <input className="af-name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Workflow name" />
        <button onClick={() => { setName('My workflow'); setNodes(starter); setEdges(starterEdges); setFileId(undefined); }}>New</button>
        <button onClick={exportJson}>Export JSON</button>
        <label className="af-btn">Import JSON<input type="file" accept=".json" hidden onChange={(e) => importJson(e.target.files?.[0])} /></label>
        <span className="af-spacer" />
        {!g.hasClientId() ? (
          <span className="af-hint">Drive off: add VITE_GOOGLE_CLIENT_ID (see README)</span>
        ) : !signedIn ? (
          <button onClick={() => run('Signing in', async () => { await g.signIn(); setSignedIn(true); })}>Sign in with Google</button>
        ) : (
          <>
            <button onClick={() => run('Saving', async () => setFileId(await g.saveWorkflow(`${name}.json`, doc(), fileId)))}>
              Save to Drive
            </button>
            <button onClick={() => run('Listing', async () => setFiles(await g.listWorkflows()))}>Open from Drive</button>
            <button onClick={() => { g.signOut(); setSignedIn(false); setFiles(null); }}>Sign out</button>
          </>
        )}
        {status && <span className="af-status">{status}</span>}
      </header>
      <div className="af-main">
        <aside className="af-palette">
          <h3>Nodes</h3>
          {(Object.keys(NODE_KINDS) as NodeKind[]).map((k) => (
            <button key={k} onClick={() => addNode(k)} style={{ borderLeftColor: NODE_KINDS[k].color }}>
              <small>{NODE_KINDS[k].group}</small> {NODE_KINDS[k].title}
            </button>
          ))}
        </aside>
        <div className="af-canvas">
          <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange} onConnect={onConnect} fitView deleteKeyCode={['Delete', 'Backspace']}>
            <Background /><Controls /><MiniMap />
          </ReactFlow>
        </div>
        <aside className="af-inspector">
          {files ? (
            <>
              <h3>Drive: AgentFlow/</h3>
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
              {Object.entries(selected.data.config || {}).map(([k, v]) => (
                <label key={k}>{k}
                  <textarea rows={k === 'prompt' ? 4 : 1} value={v}
                    onChange={(e) => updateSelected({ config: { ...selected.data.config, [k]: e.target.value } })} />
                </label>
              ))}
              <p className="af-hint">Running nodes comes in Phase 2.</p>
            </>
          ) : (
            <p className="af-hint">Select a node to edit it. Drag between handles to connect. Delete key removes.</p>
          )}
        </aside>
      </div>
    </div>
  );
}
