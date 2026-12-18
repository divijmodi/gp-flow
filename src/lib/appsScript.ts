// Export a flow as a standalone Google Apps Script (.gs) file the owner pastes and deploys themselves.
// The file holds the flow as JSON plus a small interpreter (appsScriptRuntime.gs.txt). No secrets are
// written into it: {{secret.name}} is read from Script properties at run time.
import runtime from './appsScriptRuntime.gs.txt?raw';
import { toCron } from './schedule';

const SUPPORTED = new Set(['manualTrigger', 'schedule', 'set', 'ifElse', 'jsonParse', 'notify', 'httpRequest', 'backupAge',
  'gTaskList', 'gTaskCreate', 'gEventList', 'gEventCreate', 'gMailSearch', 'gMailRead', 'gDraftCreate']);
const WHY: Record<string, string> = {
  chat: 'uses the local AI (Ollama), which Google cannot reach', agent: 'uses the local AI', ragAdd: 'uses your local knowledge base',
  ragAsk: 'uses your local knowledge base', today: 'reads the Inbox in your browser', mcpTool: 'uses MCP servers on your laptop',
  telegramTrigger: 'needs the app to listen for messages', telegramSend: 'use Notify with NOTIFY_VIA=telegram instead',
  gDraftSend: 'sending email is never automated in exports', httpRequest: '',
};
const DAYS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
const MINUTES = [1, 5, 10, 15, 30];

export type Export = { code: string; warnings: string[]; steps: string[]; fileName: string };

function triggerCode(fn: string, when: string, warnings: string[], label: string): string[] {
  let cron: string;
  try { cron = toCron(when); } catch (e: any) { warnings.push(`"${label}": ${e.message}; no trigger was made for it.`); return []; }
  const [mi, h, dom, mon, dow] = cron.split(' ');
  const out: string[] = [];
  let m: RegExpMatchArray | null;
  if ((m = mi.match(/^\*\/(\d+)$/)) && h === '*' && dom === '*' && mon === '*' && dow === '*') {
    let n = +m[1]; const best = MINUTES.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a));
    if (best !== n) warnings.push(`"${label}": Apps Script can only repeat every 1, 5, 10, 15 or 30 minutes, so it uses every ${best}.`);
    out.push(`ScriptApp.newTrigger('${fn}').timeBased().everyMinutes(${best}).create();`);
  } else if (mi === '*' && h === '*') {
    out.push(`ScriptApp.newTrigger('${fn}').timeBased().everyMinutes(1).create();`);
  } else if (/^\d+$/.test(mi) && (h === '*' || /^\*\/\d+$/.test(h)) && dom === '*' && mon === '*' && dow === '*') {
    const n = h === '*' ? 1 : +h.slice(2);
    if (![1, 2, 4, 6, 8, 12].includes(n)) warnings.push(`"${label}": every ${n} hours isn't possible in Apps Script; it uses every ${n < 3 ? 2 : n < 5 ? 4 : n < 7 ? 6 : n < 10 ? 8 : 12}.`);
    const ok = [1, 2, 4, 6, 8, 12].includes(n) ? n : n < 3 ? 2 : n < 5 ? 4 : n < 7 ? 6 : n < 10 ? 8 : 12;
    out.push(`ScriptApp.newTrigger('${fn}').timeBased().everyHours(${ok}).create();`);
  } else if (/^\d+$/.test(mi) && /^\d+$/.test(h) && dom === '*' && mon === '*') {
    if (dow === '*') out.push(`ScriptApp.newTrigger('${fn}').timeBased().atHour(${h}).nearMinute(${mi}).everyDays(1).create();`);
    else {
      const days = new Set<number>();
      for (const part of dow.split(',')) { const [a, b] = part.split('-').map(Number); for (let d = a; d <= (b ?? a); d++) days.add(d % 7); }
      for (const d of [...days].sort()) out.push(`ScriptApp.newTrigger('${fn}').timeBased().onWeekDay(ScriptApp.WeekDay.${DAYS[d]}).atHour(${h}).nearMinute(${mi}).create();`);
    }
  } else {
    warnings.push(`"${label}" (${cron}) can't be expressed as an Apps Script trigger; run it by hand or change the schedule.`);
  }
  if (out.length && /^\d+$/.test(mi) && +mi % 15 !== 0) warnings.push(`"${label}": Apps Script runs time triggers within about 15 minutes of the set time.`);
  return out;
}

export function exportToAppsScript(doc: { name: string; nodes: any[]; edges: any[] }): Export {
  const warnings: string[] = [];
  const nodes = doc.nodes.map(({ id, type, data }) => ({ id, type, data: { label: data?.label, config: data?.config || {} } }));
  for (const n of nodes) {
    if (!SUPPORTED.has(n.type)) warnings.push(`"${n.data.label}" can't run in Apps Script: ${WHY[n.type] || 'this node type is not supported there'}. It will be skipped with an error.`);
    if (n.type === 'httpRequest' && String(n.data.config.method || 'GET').toUpperCase() !== 'GET') warnings.push(`"${n.data.label}" is a ${n.data.config.method} request; exports only run GET requests.`);
    if (n.type === 'gEventCreate' && String(n.data.config.attendees || '').trim()) warnings.push(`"${n.data.label}" has guests; exports never send invitations, so it will stop with an error.`);
  }
  const manual = nodes.filter((n) => n.type === 'manualTrigger');
  const scheds = nodes.filter((n) => n.type === 'schedule' && n.data.config.enabled !== 'no');
  if (!manual.length && !scheds.length) warnings.push('The flow has no Manual or Schedule trigger, so nothing starts it.');

  const fns: string[] = [];
  const triggers: string[] = [];
  fns.push(`/** Run now (Manual trigger${manual.length > 1 ? 's' : ''}). Select "runNow" above and press Run. */\nfunction runNow() { gpRunFlow_(${JSON.stringify(manual.map((n) => n.id))}.length ? ${JSON.stringify(manual.map((n) => n.id))} : null); }`);
  scheds.forEach((n, i) => {
    const fn = `gpSchedule${i + 1}`;
    fns.push(`/** Schedule "${String(n.data.label).replace(/\*\//g, '')}": ${String(n.data.config.when || '').replace(/\*\//g, '')} */\nfunction ${fn}() { gpRunFlow_(${JSON.stringify([n.id])}); }`);
    triggers.push(...triggerCode(fn, n.data.config.when || '', warnings, n.data.label));
  });
  const handlers = scheds.map((_, i) => `gpSchedule${i + 1}`);
  fns.push(`/** Run once to turn the schedules on (and again after changing them). Removes this file's old triggers first. */
function setupTriggers() {
  var mine = ${JSON.stringify(handlers)};
  ScriptApp.getProjectTriggers().forEach(function (t) { if (mine.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t); });
  ${triggers.join('\n  ') || '// No schedules in this flow.'}
}
/** Run to turn the schedules off. */
function removeTriggers() {
  var mine = ${JSON.stringify(handlers)};
  ScriptApp.getProjectTriggers().forEach(function (t) { if (mine.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t); });
}`);

  const secrets = new Set<string>();
  const json = JSON.stringify({ name: doc.name, nodes, edges: doc.edges.map(({ id, source, target, sourceHandle }: any) => ({ id, source, target, sourceHandle })) }, null, 1);
  for (const m of json.matchAll(/\{\{\s*secret\.([\w.-]+)\s*\}\}/g)) secrets.add(m[1]);
  const usesTasks = nodes.some((n) => /^gTask/.test(n.type));
  const notifies = nodes.some((n) => n.type === 'notify');

  const steps = [
    'Go to script.google.com while signed in to the project Google account → New project. Give it a name, e.g. "GP Flow – ' + doc.name + '".',
    'Delete the sample code, paste this whole file, and save (Ctrl+S).',
    ...(usesTasks ? ['Left sidebar → Services (+) → add "Google Tasks API" (identifier: Tasks).'] : []),
    ...(notifies ? ['Project Settings → Script properties: optionally set NOTIFY_VIA (email, telegram or log). Email goes only to you.'] : []),
    ...[...secrets].map((s) => `Project Settings → Script properties → add "${s}" and paste its value yourself (it is never in this file).`),
    'Select "runNow" in the toolbar and press Run once. Google asks you to approve the permissions: check them, then allow.',
    ...(scheds.length ? ['Then select "setupTriggers" and press Run to turn the schedule on. "removeTriggers" turns it off.'] : []),
    'See each run under Executions (left sidebar).',
  ];

  const code = [
    `// GP Flow export: "${doc.name.replace(/[\r\n]/g, ' ')}", ${new Date().toLocaleDateString('en-CA')}. Paste into a new Apps Script project.`,
    '// This file contains no passwords or tokens. Secrets come only from Script properties.',
    '',
    `var FLOW = ${json};`,
    '',
    fns.join('\n\n'),
    '',
    runtime,
  ].join('\n');
  const fileName = (doc.name || 'flow').replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').toLowerCase() + '.gs';
  return { code, warnings, steps, fileName };
}
