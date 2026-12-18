// Built-in tools the Agent node may use. All are read-only and run in the browser.
// Anything that changes something (sending, writing, deleting) will come later and always asks first.
import type { ToolSpec } from './ollama';
import { SEARCH_KNOWLEDGE_TOOL } from '../nodes/ragNodes';

export type ToolCtx = { signal: AbortSignal; vars: Record<string, string>; approve: (a: import('./run').Approval) => Promise<boolean> };
type Tool = { spec: ToolSpec; run: (args: Record<string, any>, ctx: ToolCtx) => Promise<string> };

const spec = (name: string, description: string, props: Record<string, { type: string; description: string }>, required: string[] = []): ToolSpec =>
  ({ type: 'function', function: { name, description, parameters: { type: 'object', properties: props, required } } });

/** Arithmetic only: numbers, + - * / % ^ and parentheses. No code is evaluated. */
export function calculate(expr: string): number {
  const s = expr.replace(/\s+/g, ''); let i = 0;
  const peek = () => s[i];
  const num = (): number => {
    if (peek() === '(') { i++; const v = add(); if (s[i++] !== ')') throw new Error('Missing )'); return v; }
    if (peek() === '-') { i++; return -num(); }
    if (peek() === '+') { i++; return num(); }
    const m = s.slice(i).match(/^\d+(\.\d+)?([eE][+-]?\d+)?/); if (!m) throw new Error(`Bad expression near "${s.slice(i, i + 8)}"`);
    i += m[0].length; return parseFloat(m[0]);
  };
  const pow = (): number => { const b = num(); if (peek() === '^') { i++; return Math.pow(b, pow()); } return b; };
  const mul = (): number => { let v = pow(); while ('*/%'.includes(peek() ?? 'x')) { const o = s[i++]; const r = pow(); v = o === '*' ? v * r : o === '/' ? v / r : v % r; } return v; };
  const add = (): number => { let v = mul(); while ('+-'.includes(peek() ?? 'x')) { const o = s[i++]; const r = mul(); v = o === '+' ? v + r : v - r; } return v; };
  const v = add(); if (i !== s.length) throw new Error(`Unexpected "${s[i]}"`); return v;
}

export const TOOLS: Record<string, Tool> = {
  calculator: {
    spec: spec('calculator', 'Do arithmetic. Input an expression like "(3+4)*2" or "15% of 80" as "0.15*80".', { expression: { type: 'string', description: 'Arithmetic expression' } }, ['expression']),
    run: async (a) => String(calculate(String(a.expression ?? ''))),
  },
  current_time: {
    spec: spec('current_time', 'Get the current local date, time, weekday and time zone.', {}),
    run: async () => { const d = new Date(); return `${d.toString()} (ISO ${d.toISOString()}, zone ${Intl.DateTimeFormat().resolvedOptions().timeZone})`; },
  },
  http_get: {
    spec: spec('http_get', 'Fetch a web page or API with HTTP GET and return its text (first 4000 characters). Read-only.', { url: { type: 'string', description: 'Full http(s) URL' } }, ['url']),
    run: async (a, ctx) => {
      const url = String(a.url ?? '');
      if (!/^https?:\/\//i.test(url)) throw new Error('URL must start with http:// or https://');
      const r = await fetch(url, { signal: ctx.signal });
      const t = await r.text();
      return `HTTP ${r.status}\n${t.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 4000)}`;
    },
  },
  get_variable: {
    spec: spec('get_variable', 'Read a value saved earlier in this flow by a Set node.', { name: { type: 'string', description: 'Variable name' } }, ['name']),
    run: async (a, ctx) => ctx.vars[String(a.name)] ?? `(no variable "${a.name}")`,
  },
  list_variables: {
    spec: spec('list_variables', 'List the names of variables saved in this flow.', {}),
    run: async (_a, ctx) => Object.keys(ctx.vars).join(', ') || '(none)',
  },
};

TOOLS.search_knowledge = SEARCH_KNOWLEDGE_TOOL as Tool;
TOOLS.get_weather = {
  spec: spec('get_weather', 'Current weather and today\'s forecast (high, low, chance of rain) for a city. Leave city empty to use the owner\'s usual city.',
    { city: { type: 'string', description: 'City name, e.g. "Ahmedabad"; optional' } }),
  run: async (a, ctx) => {
    const city = String(a.city || ctx.vars.city || '').trim();
    if (!city) return 'Which city? (The owner can set "city" in a variable set so it is known by default.)';
    return (await (await import('./weather')).getWeather(city, ctx.signal)).text;
  },
};
TOOLS.recall_person = {
  spec: spec('recall_person', "Look up the owner's notes about a person (and Inbox items that mention them).", { name: { type: 'string', description: 'The person\'s name' } }, ['name']),
  run: async (a) => (await import('./people')).recall(String(a.name ?? '')),
};

export const TOOL_NAMES = Object.keys(TOOLS);
