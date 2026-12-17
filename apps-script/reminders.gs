/**
 * Rio Flow: reminders (Google Apps Script, standalone project).
 * Every 15 minutes: reminds you of calendar events starting soon and of Google Tasks due today
 * that are still open. Each reminder is sent once (remembered in Script Properties).
 *
 * Services: CalendarApp, GmailApp, Tasks (advanced service).
 * Script Properties (optional):
 *   REMINDER_MINUTES     how far ahead to remind about events (default 30)
 *   REMINDER_TO          email for reminders (default: the script owner)
 *   TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID   send on Telegram instead of email (set by you)
 * Nothing secret is written in this file.
 */
function checkReminders() {
  var p = PropertiesService.getScriptProperties();
  var ahead = parseInt(p.getProperty('REMINDER_MINUTES') || '30', 10);
  var now = new Date();
  var until = new Date(now.getTime() + ahead * 60000);
  var sent = JSON.parse(p.getProperty('REMINDERS_SENT') || '{}');
  var tz = Session.getScriptTimeZone();
  var msgs = [];

  CalendarApp.getDefaultCalendar().getEvents(now, until).forEach(function (e) {
    if (e.isAllDayEvent()) return;
    var key = 'ev:' + e.getId() + ':' + e.getStartTime().getTime();
    if (sent[key]) return;
    sent[key] = now.getTime();
    msgs.push('Soon (' + Utilities.formatDate(e.getStartTime(), tz, 'HH:mm') + '): ' + e.getTitle());
  });

  // Tasks due today: one reminder per task per day, after 09:00.
  if (now.getHours() >= 9) {
    var endOfDay = new Date(now); endOfDay.setHours(23, 59, 59, 999);
    var day = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
    (Tasks.Tasklists.list({ maxResults: 20 }).items || []).forEach(function (l) {
      (Tasks.Tasks.list(l.id, { showCompleted: false, dueMax: endOfDay.toISOString(), maxResults: 100 }).items || []).forEach(function (t) {
        var key = 'task:' + t.id + ':' + day;
        if (!t.due || sent[key]) return;
        sent[key] = now.getTime();
        msgs.push('Task due: ' + t.title);
      });
    });
  }

  // Forget entries older than 3 days so the property stays small.
  Object.keys(sent).forEach(function (k) { if (now.getTime() - sent[k] > 3 * 86400000) delete sent[k]; });
  p.setProperty('REMINDERS_SENT', JSON.stringify(sent));
  if (!msgs.length) return;

  var text = msgs.join('\n');
  if (p.getProperty('TELEGRAM_BOT_TOKEN') && p.getProperty('TELEGRAM_CHAT_ID')) {
    var res = UrlFetchApp.fetch('https://api.telegram.org/bot' + p.getProperty('TELEGRAM_BOT_TOKEN') + '/sendMessage', {
      method: 'post', payload: { chat_id: p.getProperty('TELEGRAM_CHAT_ID'), text: text }, muteHttpExceptions: true,
    });
    if (res.getResponseCode() === 200) return;
    console.warn('Telegram send failed: HTTP ' + res.getResponseCode() + '; falling back to email');
  }
  GmailApp.sendEmail(p.getProperty('REMINDER_TO') || Session.getEffectiveUser().getEmail(), 'Rio reminder', text);
}

/** Run once by hand: checks every 15 minutes. */
function installReminderTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'checkReminders') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('checkReminders').timeBased().everyMinutes(15).create();
}
