/**
 * Rio Flow: morning digest (Google Apps Script, standalone project).
 * Emails you (the project account) a summary: today's calendar events, due/overdue Google Tasks,
 * and unread important mail. Optionally also sends it to your Telegram chat.
 *
 * Services: GmailApp, CalendarApp, Tasks (advanced service, enable it: Services > Tasks API).
 * Script Properties (Project Settings > Script properties), all optional:
 *   DIGEST_TO            email address to send to (default: the script owner)
 *   DIGEST_TIMEZONE      e.g. Asia/Kolkata (default: the script's time zone)
 *   TELEGRAM_BOT_TOKEN   only if you want the digest on Telegram too (set it yourself, never in code)
 *   TELEGRAM_CHAT_ID     your own chat ID
 * Nothing secret is written in this file.
 */
function morningDigest() {
  var p = PropertiesService.getScriptProperties();
  var tz = p.getProperty('DIGEST_TIMEZONE') || Session.getScriptTimeZone();
  var now = new Date();
  var start = new Date(now); start.setHours(0, 0, 0, 0);
  var end = new Date(start); end.setDate(end.getDate() + 1);
  var lines = ['Good morning! ' + Utilities.formatDate(now, tz, 'EEEE d MMMM'), ''];

  var events = CalendarApp.getDefaultCalendar().getEvents(start, end);
  lines.push('CALENDAR (' + events.length + ')');
  events.forEach(function (e) {
    var when = e.isAllDayEvent() ? 'all day' : Utilities.formatDate(e.getStartTime(), tz, 'HH:mm');
    lines.push('  ' + when + '  ' + e.getTitle());
  });
  if (!events.length) lines.push('  nothing scheduled');
  lines.push('');

  var tasks = dueTasks_(end);
  lines.push('TASKS DUE (' + tasks.length + ')');
  tasks.forEach(function (t) { lines.push('  ' + (t.overdue ? '[overdue] ' : '') + t.title); });
  if (!tasks.length) lines.push('  nothing due');
  lines.push('');

  var threads = GmailApp.search('is:unread is:important newer_than:2d', 0, 10);
  lines.push('UNREAD IMPORTANT MAIL (' + threads.length + ')');
  threads.forEach(function (th) {
    lines.push('  ' + th.getMessages()[0].getFrom().replace(/<.*>/, '').trim() + ': ' + th.getFirstMessageSubject());
  });

  var body = lines.join('\n');
  var to = p.getProperty('DIGEST_TO') || Session.getEffectiveUser().getEmail();
  GmailApp.sendEmail(to, 'Rio morning digest', body);
  sendTelegram_(body);
}

/** Tasks due before `before` across all task lists (needs the Tasks advanced service). */
function dueTasks_(before) {
  var out = [];
  var today = new Date(); today.setHours(0, 0, 0, 0);
  var lists = Tasks.Tasklists.list({ maxResults: 20 }).items || [];
  lists.forEach(function (l) {
    var items = Tasks.Tasks.list(l.id, { showCompleted: false, dueMax: before.toISOString(), maxResults: 100 }).items || [];
    items.forEach(function (t) {
      if (t.due) out.push({ title: t.title, overdue: new Date(t.due) < today });
    });
  });
  return out;
}

/** Optional: send text to your Telegram chat. Does nothing if the properties are not set. */
function sendTelegram_(text) {
  var p = PropertiesService.getScriptProperties();
  var token = p.getProperty('TELEGRAM_BOT_TOKEN'), chat = p.getProperty('TELEGRAM_CHAT_ID');
  if (!token || !chat) return;
  var res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
    method: 'post', payload: { chat_id: chat, text: text.slice(0, 4096) }, muteHttpExceptions: true,
  });
  // Log only the status, never the URL (it contains the token).
  if (res.getResponseCode() !== 200) console.warn('Telegram send failed: HTTP ' + res.getResponseCode());
}

/** Run once by hand: creates a daily trigger at 07:00 (script time zone). */
function installMorningTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'morningDigest') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('morningDigest').timeBased().everyDays(1).atHour(7).create();
}
