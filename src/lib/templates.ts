// Ready-made flows. Each returns a fresh copy (new ids) so a template can be used many times.
import { getLastModel } from './ollama';

type T = { id: string; name: string; description: string; build: () => { name: string; nodes: any[]; edges: any[] } };
const n = (id: string, type: string, x: number, y: number, label: string, config: Record<string, string>) =>
  ({ id, type, position: { x, y }, data: { label, config } });
const e = (source: string, target: string, sourceHandle?: string) => ({ id: `${source}-${target}`, source, target, ...(sourceHandle ? { sourceHandle } : {}) });

export const TEMPLATES: T[] = [
  {
    id: 'daily-briefing', name: 'Daily briefing',
    description: 'Every weekday at 7:30 the runner reads your Inbox (and Google, when signed in), writes a short briefing with the local AI, and shows it.',
    build: () => ({
      name: 'Daily briefing',
      nodes: [
        n('when', 'schedule', 0, 0, 'Weekdays 7:30', { when: 'weekdays at 7:30', input: '', enabled: 'yes' }),
        n('today', 'today', 240, 0, "What's on today", { google: 'no' }),
        n('write', 'chat', 480, 0, 'Write briefing', { model: getLastModel() || 'qwen2.5:3b', system: 'You are GP, a warm, brief personal assistant.',
          prompt: 'Write a short morning briefing (max 6 lines) for the owner from this overview. Start with the most important thing. No made-up items.\n\n{{input}}' }),
        n('show', 'notify', 720, 0, 'Show it', { message: '{{input}}' }),
      ],
      edges: [e('when', 'today'), e('today', 'write'), e('write', 'show')],
    }),
  },
  {
    id: 'ask-ai', name: 'Ask the local AI',
    description: 'Type a question in the trigger and the AI Agent answers, using the calculator, clock and web pages when useful.',
    build: () => ({
      name: 'Ask the local AI',
      nodes: [
        n('start', 'manualTrigger', 0, 0, 'Question', { input: 'What day of the week is 25 December 2027?' }),
        n('agent', 'agent', 260, 0, 'AI Agent', { model: getLastModel() || 'qwen2.5:3b', system: 'You are GP, a helpful personal assistant. Use tools when they help. Answer briefly.',
          prompt: '{{input}}', tools: 'calculator, current_time, http_get', maxSteps: '6' }),
        n('show', 'notify', 520, 0, 'Show answer', { message: '{{input}}' }),
      ],
      edges: [e('start', 'agent'), e('agent', 'show')],
    }),
  },
  {
    id: 'evening-wrap', name: 'Evening wrap-up',
    description: 'Every day at 21:00: what is still open and overdue, as a short list, so nothing slips to tomorrow unseen.',
    build: () => ({
      name: 'Evening wrap-up',
      nodes: [
        n('when', 'schedule', 0, 0, 'Every day 21:00', { when: 'every day at 21:00', input: '', enabled: 'yes' }),
        n('today', 'today', 240, 0, 'Overview', { google: 'no' }),
        n('check', 'ifElse', 480, 0, 'Anything overdue?', { condition: 'contains: Overdue' }),
        n('warn', 'notify', 720, -70, 'Remind me', { message: 'Still open tonight:\n{{input}}' }),
        n('ok', 'notify', 720, 70, 'All clear', { message: 'Nothing overdue. Good night!' }),
      ],
      edges: [e('when', 'today'), e('today', 'check'), e('check', 'warn', 'true'), e('check', 'ok', 'false')],
    }),
  },
];
