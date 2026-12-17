// Fires Schedule triggers of flows stored on the runner. Each matching minute fires once.
// Runs missed while the runner was off are skipped (not caught up), so nothing fires twice by surprise.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR, toCron, parseCron, matches, minuteKey } from './dist/engine.mjs';

const STATE = join(DATA_DIR, 'schedule-state.json');

export function install({ listFlows, findFlow, runStored, log, isPaused }) {
  let fired = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {};
  const bad = new Set();
  const tick = () => {
    if (isPaused()) return; // panic button: no schedules until resumed
    const now = new Date(); const key = minuteKey(now);
    for (const f of listFlows()) {
      for (const t of f.triggers.filter((x) => x.type === 'schedule' && x.config?.enabled !== 'no')) {
        const id = `${f.id}:${t.id}`;
        let cron;
        try { cron = parseCron(toCron(t.config?.when || '')); bad.delete(id); }
        catch (e) { if (!bad.has(id)) { bad.add(id); log(`Schedule in "${f.name}" is not valid: ${e.message}`); } continue; }
        if (!matches(cron, now) || fired[id] === key) continue;
        fired[id] = key; writeFileSync(STATE, JSON.stringify(fired));
        const flow = findFlow(f.id); if (!flow) continue;
        log(`Schedule fired: "${f.name}" (${t.config.when})`);
        runStored(flow, '', [t.id], 'schedule').then(
          (r) => log(`"${f.name}" finished: ${r.status}${r.errors.length ? ' — ' + r.errors.join('; ') : ''}`),
          (e) => log(`"${f.name}" failed: ${e.message}`));
      }
    }
  };
  setInterval(tick, 15_000); tick();
  log('Scheduler on (checks every 15 seconds).');
}
