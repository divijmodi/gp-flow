// Light / dark / auto (follows the system). Stored in this browser.
export type Theme = 'auto' | 'light' | 'dark';
const KEY = 'gpflow.theme';
export const getTheme = (): Theme => (localStorage.getItem(KEY) as Theme) || 'auto';
const mq = () => window.matchMedia('(prefers-color-scheme: dark)');
export function applyTheme(t: Theme = getTheme()) {
  const dark = t === 'dark' || (t === 'auto' && mq().matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#17171B' : '#E53935');
}
export function setTheme(t: Theme) { localStorage.setItem(KEY, t); applyTheme(t); }
export function initTheme() {
  applyTheme();
  mq().addEventListener('change', () => { if (getTheme() === 'auto') applyTheme(); });
}
