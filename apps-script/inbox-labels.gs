/**
 * Rio Flow: inbox labels (Google Apps Script, standalone project).
 * Every 10 minutes, sorts new inbox mail into Rio/* labels with simple, editable rules (no AI, no
 * external calls). It only ADDS labels; it never deletes, archives or replies.
 *
 * Services: GmailApp only.
 * Script Properties (optional):
 *   LABEL_RULES   JSON to override RULES below, e.g. {"Rio/Bills":["invoice","receipt"]}
 */
var RULES = {
  'Rio/Reply needed': ['?', 'please reply', 'let me know', 'can you', 'could you', 'rsvp'],
  'Rio/Events':       ['invitation:', 'meeting', 'webinar', 'calendar', 'appointment'],
  'Rio/Bills':        ['invoice', 'receipt', 'payment', 'bill', 'order confirmation'],
  'Rio/Newsletters':  ['unsubscribe', 'newsletter', 'digest', 'weekly update'],
};

function labelInbox() {
  var p = PropertiesService.getScriptProperties();
  var rules = RULES;
  try { if (p.getProperty('LABEL_RULES')) rules = JSON.parse(p.getProperty('LABEL_RULES')); } catch (e) { console.warn('LABEL_RULES is not valid JSON; using defaults'); }
  var done = GmailApp.getUserLabelByName('Rio/Sorted') || GmailApp.createLabel('Rio/Sorted');
  var labels = {};
  Object.keys(rules).forEach(function (name) { labels[name] = GmailApp.getUserLabelByName(name) || GmailApp.createLabel(name); });

  var threads = GmailApp.search('in:inbox -label:rio-sorted newer_than:7d', 0, 50);
  threads.forEach(function (th) {
    var m = th.getMessages()[th.getMessageCount() - 1];
    var hay = (m.getSubject() + '\n' + m.getPlainBody().slice(0, 2000)).toLowerCase();
    Object.keys(rules).forEach(function (name) {
      if (rules[name].some(function (w) { return hay.indexOf(String(w).toLowerCase()) !== -1; })) th.addLabel(labels[name]);
    });
    th.addLabel(done);
  });
}

/** Run once by hand: sorts every 10 minutes. */
function installLabelTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'labelInbox') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('labelInbox').timeBased().everyMinutes(10).create();
}
