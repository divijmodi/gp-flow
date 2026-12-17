// Telegram commands for the owner's own chat (the listener only passes allow-listed chats here).
//   /today          what's on today
//   /add <text>     capture to the Inbox (plain text without a command does the same)
//   /idea <text>    capture as an Idea
//   /ask <question> ask the local AI
//   /help           this list
import * as inbox from './inbox';
import { summarize, toText } from './today';
import { chat } from './ollama';

export const HELP = 'GP Flow commands:\n/today: what is on today\n/add <text>: save to Inbox\n/idea <text>: save an idea\n/ask <question>: ask the local AI\nOr just send any text to save it.';

export async function handle(text: string, model: string | null): Promise<string> {
  const m = text.trim().match(/^\/(\w+)(?:@\w+)?\s*([\s\S]*)$/);
  const cmd = m ? m[1].toLowerCase() : 'add';
  const arg = (m ? m[2] : text).trim();
  switch (cmd) {
    case 'start': case 'help': return HELP;
    case 'today': return toText(summarize(inbox.all()));
    case 'idea': {
      if (!arg) return 'Send it like: /idea an app that…';
      const it = inbox.add(arg, 'telegram');
      inbox.update(it.id, { status: 'sorted', kind: 'idea', title: arg.slice(0, 80), sortedBy: 'you', reviewed: false });
      return 'Idea saved ✓';
    }
    case 'ask': {
      if (!arg) return 'Send it like: /ask how many days until 1 March?';
      if (!model) return 'The local AI is not reachable right now.';
      try { return (await chat(model, [{ role: 'system', content: 'You are GP, a brief, helpful personal assistant. Answer in a few lines.' }, { role: 'user', content: arg }])).slice(0, 3500) || '(no answer)'; }
      catch (e: any) { return `The local AI could not answer: ${(e?.message || e).toString().split('\n')[0]}`; }
    }
    case 'add': {
      if (!arg) return 'Send it like: /add buy milk tomorrow';
      const it = inbox.add(arg, 'telegram');
      inbox.sort(it.id, model);
      return 'Saved to Inbox ✓';
    }
    default: return `Unknown command /${cmd}.\n\n${HELP}`;
  }
}
