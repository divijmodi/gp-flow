import { Handle, Position, type NodeProps, type Node } from '@xyflow/react';
import { GOOGLE_NODE_KINDS, googleNodeTypes } from './googleNodes';
import { TELEGRAM_KINDS, telegramNodeTypes } from './telegramNodes';
import { RAG_KINDS, ragNodeTypes } from './ragNodes';

export type RunState = 'running' | 'ok' | 'error' | 'skipped';
export type AFData = { label: string; config?: Record<string, string>; run?: RunState };
export type AFNode = Node<AFData>;

const BASE_KINDS = {
  manualTrigger: { title: 'Manual trigger', group: 'Trigger', color: '#2e7d32', inputs: false, defaults: { input: '' } },
  schedule: { title: 'Schedule', group: 'Trigger', color: '#2e7d32', inputs: false, defaults: { when: 'every day at 08:00', input: '', enabled: 'yes' } },
  webhook: { title: 'Webhook', group: 'Trigger', color: '#2e7d32', inputs: false, defaults: { input: '' } },
  catch: { title: 'Error handler', group: 'Trigger', color: '#b71c1c', inputs: false, defaults: {} as Record<string, string> },
  chat: { title: 'Chat (Ollama)', group: 'AI', color: '#6a1b9a', inputs: true, defaults: { model: '', system: '', prompt: '{{input}}' } },
  vision: { title: 'Describe image', group: 'AI', color: '#6a1b9a', inputs: true, defaults: { model: 'moondream', image: '{{input}}', prompt: 'Describe this image in a few sentences. Mention any text you can read.' } },
  agent: { title: 'AI Agent', group: 'AI', color: '#6a1b9a', inputs: true, defaults: { model: '', system: 'You are GP, a helpful personal assistant. Use tools when they help. Answer briefly.', prompt: '{{input}}', tools: 'calculator, current_time, get_weather, http_get, get_variable, list_variables, search_knowledge', maxSteps: '6' } },
  httpRequest: { title: 'HTTP request', group: 'Tool', color: '#1565c0', inputs: true, defaults: { method: 'GET', url: '', headers: '', body: '' } },
  mcpTool: { title: 'MCP tool', group: 'Tool', color: '#5e35b1', inputs: true, defaults: { server: 'runner:files', tool: '', args: '{}' } },
  jsonParse: { title: 'Parse JSON', group: 'Data', color: '#00897b', inputs: true, defaults: { prefix: '' } },
  backupAge: { title: 'Last Drive backup', group: 'Data', color: '#00897b', inputs: true, defaults: {} as Record<string, string> },
  weather: { title: 'Weather', group: 'Data', color: '#00897b', inputs: true, defaults: { city: '{{vars.city}}' } },
  today: { title: 'Today overview', group: 'Data', color: '#00897b', inputs: true, defaults: { google: 'no', weather: 'yes' } },
  loop: { title: 'Loop (for each)', group: 'Logic', color: '#ef6c00', inputs: true, defaults: { items: '{{input}}', max: '100', onError: 'stop' } },
  merge: { title: 'Merge', group: 'Logic', color: '#ef6c00', inputs: true, defaults: { mode: 'text' } },
  wait: { title: 'Wait', group: 'Logic', color: '#ef6c00', inputs: true, defaults: { seconds: '5' } },
  code: { title: 'Code (JavaScript)', group: 'Tool', color: '#1565c0', inputs: true, defaults: { code: '// input (text), json (parsed input), vars\nreturn input.toUpperCase();', timeout: '5' } },
  python: { title: 'Python (on the runner)', group: 'Tool', color: '#1565c0', inputs: true, defaults: { code: '# input (text), json_input (parsed), vars (dict)\nresult = input.upper()', timeout: '10', allowNetwork: 'no' } },
  subflow: { title: 'Run another flow', group: 'Tool', color: '#1565c0', inputs: true, defaults: { flow: '', input: '{{input}}' } },
  ifElse: { title: 'If / else', group: 'Logic', color: '#ef6c00', inputs: true, defaults: { condition: 'not empty' } },
  set: { title: 'Set', group: 'Logic', color: '#ef6c00', inputs: true, defaults: { key: '', value: '' } },
  notify: { title: 'Notify', group: 'Output', color: '#c62828', inputs: true, defaults: { message: '{{input}}' } },
} as const;

/** Every node the palette offers: the built-in ones, Google (phase 5) and Telegram (phase 6). */
export const NODE_KINDS = { ...BASE_KINDS, ...TELEGRAM_KINDS, ...GOOGLE_NODE_KINDS, ...RAG_KINDS };

export type NodeKind = keyof typeof NODE_KINDS;
type BaseKind = keyof typeof BASE_KINDS;

function makeNode(kind: BaseKind) {
  const spec = BASE_KINDS[kind];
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
        ) : kind === 'loop' ? (
          <>
            <Handle id="each" type="source" position={Position.Right} style={{ top: '35%' }} title="each item" />
            <span className="af-handle-label" style={{ top: '35%' }}>each</span>
            <Handle id="done" type="source" position={Position.Right} style={{ top: '75%' }} title="when all items are done" />
            <span className="af-handle-label" style={{ top: '75%' }}>done</span>
          </>
        ) : (
          <Handle type="source" position={Position.Right} />
        )}
      </div>
    );
  };
}

export const nodeTypes = {
  ...Object.fromEntries((Object.keys(BASE_KINDS) as BaseKind[]).map((k) => [k, makeNode(k)])),
  ...telegramNodeTypes,
  ...googleNodeTypes,
  ...ragNodeTypes,
};
