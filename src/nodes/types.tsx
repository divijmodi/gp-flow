import { Handle, Position, type NodeProps, type Node } from '@xyflow/react';

export type AFData = { label: string; config?: Record<string, string> };
export type AFNode = Node<AFData>;

export const NODE_KINDS = {
  manualTrigger: { title: 'Manual trigger', group: 'Trigger', color: '#2e7d32', inputs: false, defaults: {} },
  chat: { title: 'Chat (Ollama)', group: 'AI', color: '#6a1b9a', inputs: true, defaults: { model: 'llama3.2', prompt: '' } },
  httpRequest: { title: 'HTTP request', group: 'Tool', color: '#1565c0', inputs: true, defaults: { method: 'GET', url: '' } },
  ifElse: { title: 'If / else', group: 'Logic', color: '#ef6c00', inputs: true, defaults: { condition: '' } },
  set: { title: 'Set', group: 'Logic', color: '#ef6c00', inputs: true, defaults: { key: '', value: '' } },
  notify: { title: 'Notify', group: 'Output', color: '#c62828', inputs: true, defaults: { message: '' } },
} as const;

export type NodeKind = keyof typeof NODE_KINDS;

function makeNode(kind: NodeKind) {
  const spec = NODE_KINDS[kind];
  return function AFNodeView({ data, selected }: NodeProps<AFNode>) {
    return (
      <div className={'af-node' + (selected ? ' selected' : '')} style={{ borderTopColor: spec.color }}>
        {spec.inputs && <Handle type="target" position={Position.Left} />}
        <div className="af-node-group" style={{ color: spec.color }}>{spec.group}</div>
        <div className="af-node-label">{data.label}</div>
        {kind === 'ifElse' ? (
          <>
            <Handle id="true" type="source" position={Position.Right} style={{ top: '35%' }} />
            <Handle id="false" type="source" position={Position.Right} style={{ top: '75%' }} />
          </>
        ) : (
          <Handle type="source" position={Position.Right} />
        )}
      </div>
    );
  };
}

export const nodeTypes = Object.fromEntries(
  (Object.keys(NODE_KINDS) as NodeKind[]).map((k) => [k, makeNode(k)]),
);
