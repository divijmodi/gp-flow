// Secrets lent by the GP drive vault (see docs/vault-format.md, "Handing secrets to the GP Flow runner").
// GP gives the runner an address and a token in environment variables; the runner asks for the secrets its
// flows use (and the Telegram bot token) while GP is unlocked, keeps them in memory only, and forgets them all
// as soon as GP locks or stops answering. They never reach disk, logs or run history.
const URL_ = process.env.GPFLOW_DRIVE_VAULT_URL || '';
const TOKEN = process.env.GPFLOW_DRIVE_VAULT_TOKEN || '';
delete process.env.GPFLOW_DRIVE_VAULT_TOKEN; // keep it out of child processes (Python, MCP servers)

const lent = new Map();
globalThis.__gpExternalSecrets = lent;
let status = URL_ && TOKEN ? 'locked' : 'not set up';
export const driveVaultStatus = () => ({ status, secrets: [...lent.keys()] });

async function ask(path) {
  const r = await fetch(URL_.replace(/\/+$/, '') + path, { headers: { Authorization: `Bearer ${TOKEN}` }, signal: AbortSignal.timeout(5000) });
  if (r.status === 404) return null;
  if (r.status === 423) throw Object.assign(new Error('locked'), { locked: true });
  if (!r.ok) throw new Error(`GP vault answered ${r.status}`);
  return r.json();
}

export function install(h) {
  if (!URL_ || !TOKEN) { h.log('GP drive vault: not set up (start the runner from GP to use it).'); return; }
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(URL_ + '/')) { status = 'refused (not a local address)'; h.log('GP drive vault: refused, the address is not on this computer.'); return; }
  const wanted = () => {
    const names = new Set(['telegram_bot_token']);
    if ((localStorage.getItem('gpflow.aiBrain') || 'hybrid') !== 'local') names.add('nvidia_api_key');
    for (const f of h.listFlows()) {
      const flow = h.findFlow(f.id); if (!flow) continue;
      const text = JSON.stringify(flow.nodes);
      for (const m of text.matchAll(/\{\{\s*secret\.([\w.-]{1,64})\s*\}\}/g)) names.add(m[1]);
    }
    return names;
  };
  const forget = (why) => { if (lent.size) h.log(`GP drive vault: ${why}; forgot ${lent.size} secret(s).`); lent.clear(); };
  const refresh = async () => {
    try {
      const s = await ask('/status');
      if (!s?.unlocked) { status = 'locked'; forget('locked'); return; }
      const names = wanted();
      for (const n of [...lent.keys()]) if (!names.has(n)) lent.delete(n);
      for (const n of names) {
        try { const v = await ask(`/secrets/${encodeURIComponent(n)}`); if (typeof v?.value === 'string') lent.set(n, v.value); else lent.delete(n); }
        catch (e) { if (e.locked) throw e; }
      }
      if (status !== 'unlocked') h.log(`GP drive vault: unlocked; using ${lent.size} secret(s) (${[...lent.keys()].join(', ') || 'none'}).`);
      status = 'unlocked';
    } catch (e) { status = e.locked ? 'locked' : 'not reachable'; forget(status); }
  };
  refresh(); setInterval(refresh, 30_000);
  h.driveVault = { refresh, status: driveVaultStatus };
}
