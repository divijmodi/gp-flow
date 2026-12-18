// Variable sets ("environments"), e.g. Home and Office. The active set's values are available in every
// flow as {{vars.name}} (a Set node can still override them). Not for secrets: those belong in the vault.
export type Env = { id: string; name: string; vars: Record<string, string> };
const KEY = 'gpflow.envs', ACTIVE = 'gpflow.activeEnv';
const DEFAULTS: Env[] = [
  { id: 'home', name: 'Home', vars: { place: 'home', city: '' } },
  { id: 'office', name: 'Office', vars: { place: 'office', city: '' } },
];
export const list = (): Env[] => { try { return JSON.parse(localStorage.getItem(KEY) || 'null') || DEFAULTS; } catch { return DEFAULTS; } };
export const save = (e: Env[]) => localStorage.setItem(KEY, JSON.stringify(e));
export const activeId = () => localStorage.getItem(ACTIVE) || '';
export const setActive = (id: string) => (id ? localStorage.setItem(ACTIVE, id) : localStorage.removeItem(ACTIVE));
export const active = (): Env | undefined => list().find((e) => e.id === activeId());
export const activeVars = (): Record<string, string> => ({ ...(active()?.vars || {}) });

const SECRETISH = /(pass(word)?|secret|token|api[_-]?key|private)/i;
/** "name = value" lines ⇄ object. Lines that look like secrets are refused. */
export function parse(text: string): { vars: Record<string, string>; errors: string[] } {
  const vars: Record<string, string> = {}; const errors: string[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const t = line.trim(); if (!t || t.startsWith('#')) return;
    const m = t.match(/^([\w-]{1,40})\s*[=:]\s*(.*)$/);
    if (!m) return errors.push(`Line ${i + 1}: write it as name = value`);
    if (SECRETISH.test(m[1])) return errors.push(`Line ${i + 1}: "${m[1]}" looks like a secret; put it in the Vault instead`);
    vars[m[1]] = m[2];
  });
  return { vars, errors };
}
export const format = (v: Record<string, string>) => Object.entries(v).map(([k, x]) => `${k} = ${x}`).join('\n');
