import { Handle, Position, type NodeProps, type Node } from '@xyflow/react';

export type RunState = 'running' | 'ok' | 'error' | 'skipped';
export type AFData = { label: string; config?: Record<string, string>; run?: RunState };
export type AFNode = Node<AFData>;

export const NODE_KINDS = {
  manualTrigger: { title: 'Manual trigger', group: 'Trigger', color: '#2e7d32', inputs: false, defaults: { input: '' } },
  chat: { title: 'Chat (Ollama)', group: 'AI', color: '#6a1b9a', inputs: true, defaults: { model: '', system: '', prompt: '{{input}}' } },
  agent: { title: 'AI Agent', group: 'AI', color: '#6a1b9a', inputs: true, defaults: { model: '', system: 'You are Rio, a helpful personal assistant. Use tools when they help. Answer briefly.', prompt: '{{input}}', tools: 'calculator, current_time, http_get, get_variable, list_variables', maxSteps: '6' } },
  httpRequest: { title: 'HTTP request', group: 'Tool', color: '#1565c0', inputs: true, defaults: { method: 'GET', url: '', headers: '', body: '' } },
  ifElse: { title: 'If / else', group: 'Logic', color: '#ef6c00', inputs: true, defaults: { condition: 'not empty' } },
  set: { title: 'Set', group: 'Logic', color: '#ef6c00', inputs: true, defaults: { key: '', value: '' } },
  notify: { title: 'Notify', group: 'Output', color: '#c62828', inputs: true, defaults: { message: '{{input}}' } },
} as const;

export type NodeKind = keyof typeof NODE_KINDS;

function makeNode(kind: NodeKind) {
  const spec = NODE_KINDS[kind];
  return function AFNodeView({ data, selected }: NodeProps<AFNode>) {
    return (
      <div className={'af-node' + (selected ? ' selected' : '') + (data.run ? ' run-' + data.run : '')} style={{ borderTopColor: spec.color }}>
        {data.run && <span className={'af-run-dot ' + data.run} title={data.run} />}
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
