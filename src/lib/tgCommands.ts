// Telegram commands for the owner's own chat (the listener only passes allow-listed chats here).
//   /today          what's on today
//   /add <text>     capture to the Inbox (plain text without a command does the same)
//   /idea <text>    capture as an Idea
//   /ask <question> ask the local AI
//   /help           this list
import * as inbox from './inbox';
import { summarize, toText } from './today';
import { routedChat, badge } from './brain';
import * as habits from './habits';

export const HELP = 'GP Flow commands:\n/today: what is on today\n/add <text>: save to Inbox\n/idea <text>: save an idea\n/habit <name>: check in a habit for today\n/habits: your habits and streaks\n/ask <question>: ask the local AI\nOr just send any text to save it.';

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
    case 'habit': {
      if (!arg) return 'Send it like: /habit run';
      const h = habits.find(arg) || habits.add(arg);
      const fresh = habits.checkIn(h.id);
      const now = habits.all().find((x) => x.id === h.id) || h; // re-read after the check-in
      return `${fresh ? '✓' : 'Already done today:'} ${now.name}, ${habits.streak(now)}-day streak 🔥`;
    }
    case 'habits': {
      const list = habits.all();
      if (!list.length) return 'No habits yet. Start one with /habit <name>.';
      return list.map((h) => `${h.days.includes(habits.day()) ? '✅' : '⬜'} ${h.name}: ${habits.streak(h)}-day streak, ${habits.doneThisWeek(h)}/7 this week`).join('\n');
    }
    case 'ask': {
      if (!arg) return 'Send it like: /ask how many days until 1 March?';
      if (!model) return 'The local AI is not reachable right now.';
      // The question you typed is a general prompt: Smart hybrid may send it to the cloud (never in Private mode).
      try { const a = await routedChat(model, [{ role: 'system', content: 'You are GP, a brief, helpful personal assistant. Answer in a few lines.' }, { role: 'user', content: arg }], false);
        return `${(a.value || '(no answer)').slice(0, 3500)}\n\n${badge(a.via)}${a.note ? ' · ' + a.note : ''}`; }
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
