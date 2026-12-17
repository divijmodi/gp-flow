// Schedules in plain words, turned into 5-field cron (minute hour day-of-month month day-of-week).
// Shared by the browser (preview) and the background runner (which actually runs them).
const DAYS: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

/** "every day at 08:00", "weekdays at 7:30", "mon, wed at 18:00", "every 15 minutes", "every 2 hours", "every hour", or cron. */
export function toCron(when: string): string {
  const w = when.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!w) throw new Error('Say when, e.g. "every day at 08:00"');
  if (/^[\d*/,-]+( [\d*/,-]+){4}$/.test(w)) return w; // already cron
  let m: RegExpMatchArray | null;
  if ((m = w.match(/^every (\d{1,2}) minutes?$/))) { const n = +m[1]; if (n < 1 || n > 59) throw new Error('Minutes: 1-59'); return `*/${n} * * * *`; }
  if (/^every minute$/.test(w)) return '* * * * *';
  if (/^every hour$|^hourly$/.test(w)) return '0 * * * *';
  if ((m = w.match(/^every (\d{1,2}) hours?$/))) { const n = +m[1]; if (n < 1 || n > 23) throw new Error('Hours: 1-23'); return `0 */${n} * * *`; }
  const at = w.match(/(?:^|\s)at (\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!at) throw new Error('Add a time, e.g. "every day at 08:00"');
  let h = +at[1]; const min = +(at[2] || 0);
  if (at[3]) { if (h < 1 || h > 12) throw new Error('Use 1-12 with am/pm'); h = (h % 12) + (at[3] === 'pm' ? 12 : 0); }
  if (h > 23 || min > 59) throw new Error('Time must be 00:00-23:59');
  const days = w.slice(0, at.index).trim().replace(/^every /, '').replace(/^on /, '');
  let dow = '*';
  if (!days || /^(day|daily|everyday)$/.test(days)) dow = '*';
  else if (/^weekdays?$/.test(days)) dow = '1-5';
  else if (/^weekends?$/.test(days)) dow = '0,6';
  else {
    const list = days.split(/[\s,]+|\band\b/).filter(Boolean).map((d) => DAYS[d.slice(0, 3)]);
    if (!list.length || list.some((d) => d === undefined)) throw new Error(`Unknown days "${days}". Use e.g. "weekdays", "mon, wed" or "every day"`);
    dow = [...new Set(list)].sort().join(',');
  }
  return `${min} ${h} * * ${dow}`;
}

function field(spec: string, lo: number, hi: number): Set<number> {
  const out = new Set<number>();
  for (const part of spec.split(',')) {
    const [range, stepS] = part.split('/');
    const step = stepS ? +stepS : 1;
    if (!(step >= 1)) throw new Error(`Bad step in "${spec}"`);
    let [a, b] = range === '*' ? [lo, hi] : range.split('-').map(Number) as [number, number?] as any;
    if (b === undefined) b = stepS ? hi : a;
    if (!(a >= lo && b <= hi && a <= b)) throw new Error(`"${spec}" is out of range ${lo}-${hi}`);
    for (let v = a; v <= b; v += step) out.add(v === 7 && hi === 7 ? 0 : v);
  }
  return out;
}

export type Cron = { min: Set<number>; hour: Set<number>; dom: Set<number>; mon: Set<number>; dow: Set<number>; domAny: boolean; dowAny: boolean };
export function parseCron(cron: string): Cron {
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5) throw new Error('Cron needs 5 fields: minute hour day month weekday');
  return { min: field(f[0], 0, 59), hour: field(f[1], 0, 23), dom: field(f[2], 1, 31), mon: field(f[3], 1, 12), dow: field(f[4], 0, 7),
    domAny: f[2] === '*', dowAny: f[4] === '*' };
}
export function matches(c: Cron, d: Date): boolean {
  if (!c.min.has(d.getMinutes()) || !c.hour.has(d.getHours()) || !c.mon.has(d.getMonth() + 1)) return false;
  const dom = c.dom.has(d.getDate()), dow = c.dow.has(d.getDay());
  return c.domAny || c.dowAny ? dom && dow : dom || dow; // standard cron rule
}
/** The next `n` times (local) the schedule fires, after `from`. Looks up to 400 days ahead. */
export function nextRuns(when: string, n = 3, from = new Date()): Date[] {
  const c = parseCron(toCron(when));
  const d = new Date(from); d.setSeconds(0, 0); d.setMinutes(d.getMinutes() + 1);
  const out: Date[] = [];
  for (let i = 0; i < 400 * 24 * 60 && out.length < n; i++, d.setMinutes(d.getMinutes() + 1)) if (matches(c, d)) out.push(new Date(d));
  return out;
}
/** Minute key, so a schedule fires once per matching minute. */
export const minuteKey = (d: Date) => `${d.toLocaleDateString('en-CA')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
