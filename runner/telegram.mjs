// Telegram on the runner: when the GP drive vault lends the bot token, the runner listens for the owner's
// messages itself, so no browser tab needs to stay open. Same commands as the app: /today, /add, /idea, /ask,
// /help; plain text goes to the Inbox; voice notes are transcribed with Whisper. Replies go only to the owner's
// chat (the allow-list). The app hands over to the runner when this is on (both can't poll the same bot).
import { randomUUID } from 'node:crypto';
import { tgPoll, tgSend, tgDownload, parseAllowList, tgCheckToken, summarize, toText, routedChat, classifyAI, classifyRules, redact } from './dist/engine.mjs';

const HELP = 'GP Flow commands:\n/today: what is on today\n/add <text>: save to Inbox\n/idea <text>: save an idea\n/ask <question>: ask the local AI\nOr just send text or a voice note to save it.';

export function install(h) {
  let ac = null, state = 'off';
  h.telegram = { status: () => state, check: () => check() };
  const model = () => localStorage.getItem('rioflow.inboxModel') || localStorage.getItem('rioflow.lastModel') || 'qwen2.5:3b';
  const addToInbox = (text, source, kind) => {
    const now = new Date().toISOString();
    const item = { id: randomUUID(), text, source, created: now, updated: now, status: kind ? 'sorted' : 'new', ...(kind ? { kind, title: text.slice(0, 80), sortedBy: 'you', reviewed: false } : {}) };
    h.mergeInbox([item]);
    if (!kind) (async () => {
      let r, sortedBy = 'ai', error;
      try { r = await classifyAI(text, model()); } catch (e) { r = classifyRules(text); sortedBy = 'rules'; error = `AI unavailable, sorted by simple rules: ${e.message}`; }
      h.mergeInbox([{ ...item, ...r, status: 'sorted', sortedBy, reviewed: false, error, updated: new Date().toISOString() }]);
    })().catch(() => {});
  };
  const handle = async (m) => {
    const text = (m.text || m.caption || '').trim();
    if (!text && (m.voice || m.audio)) {
      try {
        const blob = await tgDownload((m.voice || m.audio).file_id);
        const t = (await h.transcribe(Buffer.from(await blob.arrayBuffer()))).text.trim();
        if (!t) return "I couldn't hear any words in that voice note.";
        addToInbox(t, 'voice'); return `🎙 "${t.slice(0, 300)}"\nSaved to Inbox ✓`;
      } catch (e) { return `Couldn't transcribe the voice note: ${String(e.message).split('\n')[0]}`; }
    }
    if (!text) return '';
    const cm = text.match(/^\/(\w+)(?:@\w+)?\s*([\s\S]*)$/); const cmd = cm ? cm[1].toLowerCase() : 'add'; const arg = (cm ? cm[2] : text).trim();
    switch (cmd) {
      case 'start': case 'help': return HELP;
      case 'today': return toText(summarize(h.readInbox()));
      case 'idea': if (!arg) return 'Send it like: /idea an app that…'; addToInbox(arg, 'telegram', 'idea'); return 'Idea saved ✓';
      case 'add': if (!arg) return 'Send it like: /add buy milk tomorrow'; addToInbox(arg, 'telegram'); return 'Saved to Inbox ✓';
      case 'ask': {
        if (!arg) return 'Send it like: /ask how many days until 1 March?';
        try { const a = await routedChat(model(), [{ role: 'system', content: 'You are GP, a brief, helpful personal assistant. Answer in a few lines.' }, { role: 'user', content: arg }], false);
          return `${(a.value || '(no answer)').slice(0, 3500)}\n\n${a.via === 'cloud' ? '☁️ cloud' : '💻 local'}${a.note ? ' · ' + a.note : ''}`; }
        catch (e) { return `The local AI could not answer: ${String(e.message).split('\n')[0]}`; }
      }
      case 'habit': case 'habits': return 'Habits are kept in the GP Flow app; open it to check in.';
      default: return `Unknown command /${cmd}.\n\n${HELP}`;
    }
  };
  const check = () => {
    const on = localStorage.getItem('gpflow.tgOnRunner') === '1';
    const allow = parseAllowList(localStorage.getItem('rioflow.tgOwnerChat') || '');
    let ready = false, why = 'off';
    if (!on) why = 'off';
    else if (h.isPaused()) why = 'paused';
    else if (!allow.size) why = 'no chat id';
    else { try { tgCheckToken(); ready = true; } catch { why = 'waiting for the GP drive vault'; } }
    if (ready && !ac) {
      ac = new AbortController(); state = 'listening';
      h.log('Telegram: listening on the runner.');
      tgPoll({
        allow, signal: ac.signal,
        onMessage: async (m) => { const reply = await handle(m); if (reply) { try { await tgSend(m.chat.id, reply); } catch { /* optional */ } } },
        onIgnored: () => h.log('Telegram: ignored a message from a chat that is not yours.'),
        onError: (msg) => h.log('Telegram: ' + redact(msg)),
      });
    } else if (!ready && ac) { ac.abort(); ac = null; h.log(`Telegram: stopped (${why}).`); }
    if (!ready) state = why;
  };
  check(); setInterval(check, 15_000);
}
