// Approval rules: answer some approval prompts automatically.
// A rule matches when its text appears in the prompt's title or detail (case-insensitive).
// "deny" rules work for everything. "allow" rules are refused for protected actions: sending email or
// Telegram messages, invitations, deleting, and sending vault secrets always ask you.
import * as activity from './activity';
import type { Approval } from './run';

export type Rule = { id: string; match: string; action: 'allow' | 'deny' };
const KEY = 'gpflow.approvalRules';
export const PROTECTED = /(e-?mail|invit|telegram|delete|remove|secret|undo|draft|guest)/i;

export const rules = (): Rule[] => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
export const saveRules = (r: Rule[]) => localStorage.setItem(KEY, JSON.stringify(r));

export function canAutoAllow(a: Approval) { return !PROTECTED.test(`${a.title}\n${a.detail}`); }

/** 'allow' | 'deny' if a rule decides, else null (ask the owner). */
export function decide(a: Approval): 'allow' | 'deny' | null {
  const text = `${a.title}\n${a.detail}`.toLowerCase();
  const hits = rules().filter((r) => r.match.trim() && text.includes(r.match.trim().toLowerCase()));
  const deny = hits.find((r) => r.action === 'deny');
  if (deny) { activity.log('Denied by your rule', `${a.title} (rule: "${deny.match}")`); return 'deny'; }
  const allow = hits.find((r) => r.action === 'allow');
  if (allow && canAutoAllow(a)) { activity.log('Allowed by your rule', `${a.title} (rule: "${allow.match}")`); return 'allow'; }
  return null;
}
