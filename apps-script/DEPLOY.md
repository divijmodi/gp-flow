# Deploying the Rio Flow Apps Scripts (you do every step yourself)

These scripts run 24/7 on Google's servers, free, inside your **project Google account**. They use only
built-in services (GmailApp, CalendarApp, the Tasks advanced service; UrlFetchApp only if you opt into
Telegram). No secret is written in any `.gs` file: anything private goes in **Script Properties**,
which only your account can read.

Do this once per script (or put all three files into one project; each has its own trigger installer).

1. Sign in to **https://script.google.com** with the *project* Google account (not a personal one).
2. **New project**. Rename it (top left), e.g. `Rio morning digest`.
3. Delete the sample code in `Code.gs` and paste the content of the `.gs` file from this folder
   (`morning-digest.gs`, `reminders.gs` or `inbox-labels.gs`). Save (Ctrl+S).
4. **Tasks API** (for `morning-digest.gs` and `reminders.gs`): left sidebar → **Services** (+) →
   *Google Tasks API* → **Add** (keep the identifier `Tasks`).
5. **Settings**: ⚙ **Project Settings**:
   - Set the **Time zone** to yours (e.g. `Asia/Kolkata`).
   - Under **Script Properties** → *Add script property*, add the ones you want (each script's header
     lists them). For Telegram (optional): `TELEGRAM_BOT_TOKEN` = the token from BotFather, typed or
     pasted by you; `TELEGRAM_CHAT_ID` = your own numeric chat ID. Never paste the token into code.
6. **Test once**: back in the Editor, pick the main function in the toolbar (`morningDigest`,
   `checkReminders` or `labelInbox`) → **Run**. Google shows a consent screen: **Review permissions**
   → choose the project account → read the scopes → **Allow**. (If it says "Google hasn't verified this
   app", it is your own script: *Advanced* → *Go to … (unsafe)*.) Check the email / Telegram / labels.
7. **Schedule it**: select `installMorningTrigger` / `installReminderTrigger` / `installLabelTrigger`
   → **Run** once. Check **Triggers** (⏰ in the sidebar): there should be exactly one per script.
8. **Logs**: **Executions** in the sidebar shows every run and any error. Scripts log only status codes,
   never the token.

## Stopping or changing
- Stop: Triggers → ⋮ → *Delete trigger*. Change the time: edit `atHour(7)` / `everyMinutes(...)` and re-run
  the installer (it removes the old trigger first).
- Rotate the Telegram token: BotFather → `/revoke`, then update the `TELEGRAM_BOT_TOKEN` property.
- Quotas (free consumer account): ~100 emails/day, 90 min total trigger runtime/day: these schedules
  stay well inside that.

## What each script does
| File | Runs | Does | Never does |
|---|---|---|---|
| `morning-digest.gs` | daily 07:00 | emails today's events, due/overdue tasks, unread important mail; optional Telegram copy | change anything |
| `reminders.gs` | every 15 min | reminds about events in the next 30 min and tasks due today, once each | change anything |
| `inbox-labels.gs` | every 10 min | adds `Rio/*` labels by keyword rules (`LABEL_RULES` to override) | delete, archive or reply |
