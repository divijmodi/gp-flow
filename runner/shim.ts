// Browser globals the shared flow engine expects, provided in Node.
// Must be imported before anything from ../src.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const DATA_DIR = process.env.GPFLOW_DATA || join(process.cwd(), 'runner', 'data');
mkdirSync(DATA_DIR, { recursive: true });
const SETTINGS = join(DATA_DIR, 'settings.json');

// localStorage backed by runner/data/settings.json (only non-secret settings such as the Ollama URL).
let store: Record<string, string> = existsSync(SETTINGS) ? JSON.parse(readFileSync(SETTINGS, 'utf8')) : {};
const persist = () => writeFileSync(SETTINGS, JSON.stringify(store, null, 2));
const ls = {
  getItem: (k: string) => (k in store ? store[k] : null),
  setItem: (k: string, v: string) => { store[k] = String(v); persist(); },
  removeItem: (k: string) => { delete store[k]; persist(); },
  clear: () => { store = {}; persist(); },
  key: (i: number) => Object.keys(store)[i] ?? null,
  get length() { return Object.keys(store).length; },
};
const g = globalThis as any;
g.localStorage = ls;
g.window = g;
g.location = { hostname: '127.0.0.1', origin: 'http://127.0.0.1:8800', href: 'http://127.0.0.1:8800/' };
g.window.setTimeout = setTimeout; g.window.clearTimeout = clearTimeout;
