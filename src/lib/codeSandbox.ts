// Runs the Code node's JavaScript away from the page: in a Web Worker in the browser (no DOM, no storage,
// network functions removed) and in a fresh vm context on the runner. Either way it is stopped after the
// time limit. The code gets `input` (text), `json` (input parsed, if it is JSON) and `vars`, and its return
// value (or the value of its last `return`) becomes the node's output.
export async function runCode(code: string, input: string, vars: Record<string, string>, timeoutMs = 5000): Promise<{ output: string; vars: Record<string, string> }> {
  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof document !== 'undefined') return inWorker(code, input, vars, timeoutMs);
  return inNodeVm(code, input, vars, timeoutMs);
}

const PRELUDE = `
  self.fetch = undefined; self.XMLHttpRequest = undefined; self.WebSocket = undefined; self.EventSource = undefined;
  self.importScripts = undefined; self.indexedDB = undefined; self.caches = undefined; self.BroadcastChannel = undefined;
  self.Worker = undefined; self.SharedWorker = undefined; self.navigator && Object.defineProperty(self, 'navigator', { value: undefined });
`;
function inWorker(code: string, input: string, vars: Record<string, string>, timeoutMs: number) {
  const src = `${PRELUDE}
  self.onmessage = async (e) => {
    const { code, input, vars } = e.data;
    let json; try { json = JSON.parse(input); } catch {}
    try {
      const fn = new Function('input', 'json', 'vars', '"use strict";\\n' + code);
      let out = await fn(input, json, vars);
      if (out === undefined) out = '';
      self.postMessage({ ok: true, output: typeof out === 'string' ? out : JSON.stringify(out, null, 2), vars });
    } catch (err) { self.postMessage({ ok: false, error: String(err && err.message || err) }); }
  };`;
  const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
  return new Promise<{ output: string; vars: Record<string, string> }>((resolve, reject) => {
    const w = new Worker(url);
    const done = () => { clearTimeout(t); w.terminate(); URL.revokeObjectURL(url); };
    const t = setTimeout(() => { done(); reject(new Error(`Code took longer than ${timeoutMs / 1000}s and was stopped`)); }, timeoutMs);
    w.onmessage = (e) => { done(); e.data.ok ? resolve({ output: e.data.output, vars: stringify(e.data.vars) }) : reject(new Error(e.data.error)); };
    w.onerror = (e) => { done(); reject(new Error(e.message || 'Code failed')); };
    w.postMessage({ code, input, vars: { ...vars } });
  });
}
async function inNodeVm(code: string, input: string, vars: Record<string, string>, timeoutMs: number) {
  const vmName = 'node:vm'; // only on the runner (Node); never loaded in the browser
  const vm: any = await import(/* @vite-ignore */ vmName);
  let json: unknown; try { json = JSON.parse(input); } catch { /* not JSON */ }
  const box = { input, json, vars: { ...vars }, result: undefined as any };
  const ctx = vm.createContext(box, { codeGeneration: { strings: false, wasm: false } });
  vm.runInContext(`result = (function () { "use strict";\n${code}\n})();`, ctx, { timeout: timeoutMs });
  let out = await Promise.race([Promise.resolve(box.result), new Promise((_, rej) => setTimeout(() => rej(new Error('Code took too long')), timeoutMs))]);
  if (out === undefined) out = '';
  return { output: typeof out === 'string' ? out : JSON.stringify(out, null, 2), vars: stringify(box.vars) };
}
const stringify = (v: any) => Object.fromEntries(Object.entries(v || {}).map(([k, x]) => [k, typeof x === 'string' ? x : JSON.stringify(x)]));
