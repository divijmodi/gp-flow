# GP Flow

<img src="public/logo.svg" width="72" alt="GP Flow logo">

A free, n8n-style visual builder for AI agents, running on local Ollama and saving to your own
Google Drive. See [PLAN.md](PLAN.md). This is **Phase 1**: canvas, Google sign-in, save/load in Drive,
and a GitHub Pages deploy.

## Run locally (from the E: drive)
```powershell
$env:Path = "E:\AI-Companion\node;$env:Path"
$env:npm_config_cache = "E:\AgentFlow\.npm-cache"
cd E:\AgentFlow
npm install
npm run dev
```
Open http://127.0.0.1:5173. The canvas, JSON import and export work without Google.

### Editing
- Drag a node from the left palette onto the canvas (click adds it too). Works with touch.
- Drag nodes to move them. Drag from a node's right dot to another node's left dot to connect;
  self-links, duplicates and loops are refused.
- Shift+drag (or **Edit → Box select**) to select several nodes; drag one to move them all;
  Delete key or **Delete selected** removes them.
- Drop a workflow `.json` file anywhere on the page to import it.

### AI brain: Local, Smart hybrid or Cloud
Click **🧠 AI** in the toolbar. **Local** runs everything on this computer. **Smart hybrid** (the default
once `nvidia_api_key` is in the vault) sends *general* prompts to NVIDIA's free API (`integrate.api.nvidia.com`,
model `nvidia/nemotron-3.5-lightning-30b-a3b` unless you pick another: *Show NVIDIA's current models*) for speed.
NVIDIA doesn't accept calls straight from a web page, so the app sends them through the paired **background
runner**, which forwards them only to that one address and never logs them. Without a paired runner, answers
are local (the app says so). NVIDIA retires models over time; if one is gone, GP Flow says so and answers locally. **Cloud** does that for every prompt that
isn't personal. In every mode, personal data stays local:
- email, calendar and task details, Inbox items, people notes, knowledge-base text and images;
- vault values;
- anything from a node marked **🔒 Private** (a checkbox on every node), and everything that uses its output later.

If an AI Agent's tool returns personal data (people notes, knowledge search), the rest of that answer stays
local. **🔒 Private mode** keeps everything local. If the cloud takes over 15 s, fails or hits the free
quota, GP Flow answers locally and says so. Each answer shows ☁️ cloud or 💻 local in the node output, run
history and agent trace. The key is read from the vault (or the GP drive vault on the runner) and is only ever
sent to NVIDIA. `npm run test:privacy` checks that personal data never reaches the cloud call.

### Weather
The AI Agent's `get_weather` tool (on by default for new Agent nodes) and the **Weather** node use
Open-Meteo: free, no key, no account. Only the city name and its coordinates are sent. Put `city = …` in a
variable set to make it the default. **Today overview** and the **Morning briefing** template then include
the weather too. Each city is looked up at most once every 15 minutes.

### Describe image
The **Describe image** node asks a local vision model about a picture: choose a file in its panel (under
4 MB, saved in the flow), give an image URL, or pass one in as `{{input}}`. No vision model ships with the
drive; to add one, run `ollama pull moondream` (about 1.7 GB) with the drive's engine. Live webcam
detection belongs to the GP voice app.

### Variable sets (Home, Office, …)
Pick a set in the Flows toolbar (*Vars: Home*). Its values are `{{vars.name}}` in every flow, and on the
runner once you send a flow there. *Edit variable sets…* takes one `name = value` per line; names that
look like passwords or tokens are refused, because those belong in the Vault.

### Debugging
- **⏯ Step**: turn it on, then ▶ Run. GP Flow pauses before each node and shows its input: *Next step*,
  *Continue to the end* or *Stop*.
- Click a node after a run to see its **input and output**. **↻ Run from here** reruns the flow from that
  node with the input it got last time (handy after fixing a prompt). Variables from earlier nodes are not replayed.
- **History → Versions of this flow**: the last 20 versions of each flow, saved when you save to Drive, send it to the runner
  or press *Save version* (kept in this browser and, when signed in, in Drive as `versions-<id>.json`).
  *Compare with now* lists added, removed and changed nodes; *Restore* saves the current flow first.
- **History → Run history**: the last 30 runs in this browser with every step's input and output (vault secrets are
  shown as `[secret:name]`). Click one to show it on the canvas.

### More building blocks
- **Loop (for each)**: connect its *each* handle to the steps to repeat (a JSON list or one item per line;
  `{{vars.item}}`, `{{vars.index}}`); *done* receives the list of results.
- **Merge** combines branches (text, JSON list, or the first one). **Wait** pauses up to an hour.
- **Error handler**: a trigger that runs only when a node fails (`{{vars.error}}`, `{{vars.failed_node}}`).
- **Code (JavaScript)**: runs in a sandbox with no network or storage and a time limit (a Web Worker in the
  browser, a separate context on the runner). Use `input`, `json`, `vars`; return the output.
- **Python (on the runner)**: runs with the drive's portable Python, one isolated process per run, a time
  limit (up to 2 minutes) and a scratch folder in `runner/data`. Set `result = …` (or print); `input`,
  `json_input` and `vars` are there. Network is off unless you set `allowNetwork: yes`, which asks you first.
  The network block is a guard against accidents, not a security sandbox: only run code you trust.
- **Run another flow**: runs a flow stored on the runner by name and returns its output.
- **Webhook** trigger (runner only): `POST http://127.0.0.1:8800/hook/<flow id>/<node id>` with the pairing
  token; the body is the input and the reply is the flow's output. Only this computer can call it.

### Running flows (local AI)
Press **▶ Run**: the flow starts at the Manual trigger and runs each node in order. Click a node to see
its output. Chat nodes use Ollama on this computer (default `http://127.0.0.1:11500`, change it under
**AI** in the toolbar). Nothing goes to a cloud AI. Any HTTP request other than GET asks you first.
The **AI Agent** node lets the model use read-only tools (calculator, current time, web GET,
flow variables) and shows each tool call it made; it needs a model that supports tools (qwen2.5, llama3.1).

For the online site to reach Ollama, start Ollama with
`OLLAMA_ORIGINS=http://127.0.0.1:5173,http://localhost:5173,https://divijmodi.github.io`
(in the AI-Companion start script). Without it Ollama answers 403 to the site.
The drive's launcher (Start Rio.bat) already sets this.

On the online site, Chrome and Edge may block it from reaching the AI on your computer. If **AI** shows ⚠:
click the icon left of the address bar → Site settings → **Local network access** → Allow, then reload.
Ad blockers or Brave Shields can block it too. If the model list cannot load, you can still type a model
name (for example `qwen2.5:3b`); GP Flow remembers the last one you used.

If the graphics driver crashes Ollama, turn on **Force CPU (num_gpu=0)** under **AI**. GP Flow also
switches it on by itself the first time it sees a GPU crash. CPU mode is slower (a 3B model can take
about a minute for its first reply) but works on any laptop.

### Inbox and daily review
Open **Inbox** and type anything: a task, an idea, a note, an event or a message you must answer. The local
AI sorts it into Task, Idea, Note, Event or Reply needed, gives it a short title, and picks out the date,
time and people. Dates said in words ("tomorrow", "next Monday", "25 Dec") are worked out exactly in code.
If Ollama is off, simple keyword rules sort it instead, and it is re-sorted when you press **Re-sort**.
Sorting runs one item at a time, so it stays usable in CPU mode.

**Daily review** shows what you captured today, what the AI sorted that you have not checked yet,
what is due today or overdue, replies waiting, and today's ideas. Fix anything, then mark it checked.

Items are stored in this browser. When signed in, **Sync with Drive** merges them with
`GP Flow/inbox.rioflow.json` (newest change wins). Filing into Google Tasks and Calendar is the next phase.

### On your phone
GP Flow fits small screens: the tabs scroll, the node list becomes a strip above the canvas and the node
panel sits below it. On the online site you can **install** it (Chrome menu → *Install app* / *Add to Home
screen*). A small service worker keeps only the app's own files, so the editor opens fast and offline. It
never stores answers from Google, the local AI, the runner or Telegram. On a phone, the local AI and the
runner are on your laptop, so AI features work only on the laptop (or over your own network setup).

### Assistant tab
- **💡 Ideas**: every Inbox idea as a card. Add tags, *Group with AI* (the local AI sorts them into themes)
  and *Expand idea* (a short plan: why, first steps, one risk).
- **👤 People**: notes about people (birthday, kids' names, what they like). Names found in your Inbox are
  suggested. The AI Agent can look someone up with the `recall_person` tool.
- **🔥 Habits**: daily check-ins with streaks and the last 14 days. On Telegram: `/habit <name>`, `/habits`.
- **⏰ Reminders**: at a time (once or every day), or **when you're at a place**: they fire when you pick
  that variable set (Home, Office…) or open GP Flow with it already picked. A reminder can be tied to one
  laptop: name it in the same screen. They pop up while GP Flow is open.
- **📚 Study**: pick a knowledge base and the local AI writes flashcards or a short multiple-choice quiz
  from it. Flashcards use spaced repetition: ones you know come back after 1, 3, 7, 14 and 30 days.
  On this laptop it takes about a minute per few cards.
- **🗓 Weekly review**: the last 7 days (captured, finished, ideas, overdue, habits) and the next 7, plus a
  short AI-written review.
- **🔎 Search**: one box over the Inbox, people, habits, runner flows and every knowledge base.

### Home, Templates and Knowledge
- **Home** (the start page): quick capture, today's agenda (Google loads only when you press "Load today"),
  Inbox counts, local-AI status and recent runner runs.
- **Templates**: 12 ready-made flows (briefings, email triage that only writes drafts, idea catcher,
  meeting notes → tasks, study planner, Telegram habit check-in, and more). "Use template" puts one on the
  canvas; each lists the setup it needs.
- **Knowledge**: add text or Markdown documents to a knowledge base. They are split and embedded by
  `nomic-embed-text` on your local AI and kept in this browser (IndexedDB). The **Ask knowledge base**
  node and the agent's `search_knowledge` tool answer from them. **PDFs** are read from their text layer
  (pdf.js); for a scanned PDF, add the pages as images. **Images** (PNG, JPG, WebP…) are read with offline OCR
  (Tesseract, English). The OCR engine and language data (~15 MB) come from `node_modules` into `public/ocr/`
  at build time and are served by GP Flow itself, so no CDN or internet is needed.

### Backup check
GP Flow notes each save to Drive. 🩺 Status shows the last one, and the app reminds you once a day if
nothing has been saved for 7 days. The **Backup check** template (Templates → Daily) runs the same check
every evening with the **Last Drive backup** node. Export it to Apps Script to run it on Google even with
the laptop off; there it reads the GP Flow Drive folder directly and emails only you.

### Filing, templates, Telegram commands and the activity log
- **Filing to Google** (after you sign in): each sorted Inbox item gets a button. Tasks go to Google
  Tasks, events with a date go to Google Calendar (no guests, so nobody is invited), ideas become rows in
  a **GP Flow Ideas** sheet, and notes are added to a **GP Flow Notes** doc, both in the GP Flow Drive
  folder. Tick **Auto-file to Google** to file new items as soon as they are sorted. Replies stay in the
  Inbox. Enable the Google Sheets API and Google Docs API too.
- The **Today overview** node (used by the briefing templates) which reads your Inbox (and Google Tasks/Calendar if you set `google: yes`
  while signed in).
- **Telegram commands** in your own chat: `/today`, `/add <text>`, `/idea <text>`, `/ask <question>`,
  `/help`. Plain text is saved to the Inbox. **Voice notes** are downloaded by the app, transcribed
  offline on the background runner with the drive's Whisper model (`whisper-small`, CPU, about a minute
  each), then saved to the Inbox and sorted. The bot replies with what it heard. This needs the runner on and paired.
- **Activity** (bottom of Daily review): what GP Flow filed or deleted, with **Undo**. Undoing a Google
  task or event deletes it again and asks you first; Ideas sheet rows and Notes doc text are removed by hand.

### GP drive vault (secrets for the runner)
When GP (the drive's assistant) is running and unlocked, it can lend secrets to the background runner, so
schedules and Telegram work with no browser tab open. GP starts the runner with an address and a one-time token;
the runner asks only for the secrets its flows use (plus `telegram_bot_token`), keeps them in memory, and
forgets them when GP locks. The Vault panel says *Using the GP drive vault* when this is on. In the Inbox,
**Let the runner listen** moves Telegram to the runner. The file format and the hand-over are in
[docs/vault-format.md](docs/vault-format.md).

### Status, panic button and approval rules (🩺 Status)
- **Status** checks every part: local AI, runner (paused? running flows, waiting approvals), Google, vault,
  Inbox, the offline app shell and storage.
- **STOP EVERYTHING** stops the flow running in the tab and Telegram listening, signs out of Google, locks
  the vault, and tells the runner to stop its flows, deny waiting approvals and pause schedules and MCP runs.
  Every approval is denied until you press **Resume GP Flow**.
- **Approval rules** answer some prompts for you when their text appears in the prompt (a site like
  `api.example.com`, a tool like `write_file`). Email, Telegram, invitations, deleting and secrets always ask
  you; a rule can only deny them. Rule decisions show in the Activity log.
- **Theme**: the 🌓 button switches Auto (follows Windows) → Light → Dark.
- **Setup guide**: shown on the first visit (local AI check, runner pairing, vault, Google, first steps);
  reopen it from 🩺 Status → "Open the setup guide".

### Vault (tokens and keys)
Click **🔒 Vault** and choose a master password (12+ characters; it cannot be recovered). Add secrets by
name, e.g. `telegram_bot`. They are encrypted with AES-256-GCM using a key derived from your password
(PBKDF2-SHA-256, 600,000 rounds). Only the encrypted file is stored: in this browser, and if you choose,
in Drive as `GP Flow/vault.rioflow.json` or as a downloaded file. The vault locks after 15 idle minutes.

Use a secret in an HTTP request field as `{{secret.name}}`. GP Flow asks before sending it, names the
destination, and shows `[secret:name]` instead of the value in every output.

### Approvals
Anything that changes something outside the browser (POST/PUT/PATCH/DELETE requests), sends a secret, or
deletes from the vault opens an **Approval needed** dialog. Nothing happens until you click **Allow once**;
Enter or Esc denies.

### Background runner (runs flows with the tab closed)
Double-click **`E:\Start-GPFlow-Runner.bat`** (or `runner\start-runner.bat`). It uses the portable Node on
the drive and listens on `http://127.0.0.1:8800`, which only this computer can reach. Its window shows a
6-digit **pairing code**. In GP Flow click **⚙ Runner**, enter the code, then **Send this flow to the
runner**. Only a hash of the pairing token is kept (`runner/data/auth.json`); flows, the Inbox copy and run
history live in `runner/data/` on the drive (not in git). Only GP Flow's own sites may call it from a
browser, and the runner refuses any other Host or Origin.

Anything a runner flow wants to send, delete or invite waits in the runner's approval queue. The ⚙ Runner
button shows a red count, and nothing happens until you click **Allow once**; requests expire after 15
minutes. The vault stays in your browser, so runner flows can't use `{{secret.*}}` yet, and Google nodes
need the browser sign-in.

### MCP server (for the GP voice app, Flowise, AnythingLLM)
The runner is also an MCP server: **Streamable HTTP at `http://127.0.0.1:8800/mcp`**, built with the official
MCP TypeScript SDK. Like the rest of the runner it only answers this computer and needs the pairing token
as `Authorization: Bearer <token>`. To get a token for another app, start the runner and POST the pairing
code from its window to `/pair` (`{"code":"123456","label":"voice app"}`); the reply holds the token.
Keep it in that app's own secret storage.

| Tool | What it does |
|---|---|
| `inbox_add(text, source)` | Adds a capture (`voice`, `typed`, `telegram` or `email`); the local AI sorts it |
| `list_flows()` | Flows stored on the runner |
| `run_flow(name_or_id, input?)` | Runs a flow and returns its text output |
| `get_today()` | Today's events, tasks, overdue items, replies waiting and Inbox counts (local data; Google only in the app) |
| `list_approvals()` | Actions waiting for your OK |
| `answer_approval(id, allow)` | Approve or deny one, **only after you said yes or no out loud** |

Anything a flow wants to send, delete or invite waits for approval, in GP Flow (⚙ Runner) or by voice.
The app and the runner keep their Inbox copies in sync every 30 seconds while the Inbox is open.

### MCP Tool node and MCP servers
The **MCP tool** node calls a tool on an MCP server. The background runner ships three official,
open-source servers, run from `node_modules`: `runner:files` (read, list, search and write files, **only
inside `E:\GPFlow-files`**), `runner:memory` (a knowledge graph kept in `runner/data`) and
`runner:thinking` (step-by-step reasoning). **⚙ Runner → MCP servers** lists more official servers:
Time, Fetch web pages and Git (Python, installed with the drive's Python into `runner/data/mcp-python`,
about 65 MB the first time; it took 8 minutes on this drive) and Everything (a test server). Install asks
you first and shows the package, source and size. Each server can be turned on or off.
The node's panel lists their tools; click one to fill in the tool name and example arguments (JSON;
`{{input}}` works inside strings). Tools marked read-only run straight away; anything else asks you first.
A remote server works too: put its `https://…/mcp` address as the server (it must allow this site).

### Schedules
Add a **Schedule** trigger and say when in plain words: `every day at 08:00`, `weekdays at 7:30`,
`mon, wed at 6pm`, `every 15 minutes`, `every 2 hours`, or a cron line like `0 8 * * 1-5`. The panel
previews the next three runs. Schedules run only on the background runner: send the flow there with
**⚙ Runner** and keep the runner on. Runs missed while the runner was off are skipped, not caught up.
In the editor, **▶ Run** treats a Schedule trigger like a manual one, so you can test the flow.

### Google, Telegram and Apps Script
- **Google nodes** (List/Create task, List/Create event, Search/Read email, Create/Send draft) ask for
  Google sign-in the first time and only the permission each needs. Sending a draft and creating an event
  with guests always open an approval first. Enable the Tasks, Calendar and Gmail APIs in your Google Cloud
  project (plus Sheets and Docs for Inbox filing) and add the scopes `drive.file`, `tasks`, `calendar.events`,
  `gmail.readonly` and `gmail.compose` to the consent screen. No client secret is needed.
- **Telegram:** create a bot with @BotFather, then add its token to the **Vault** as `telegram_bot_token`
  (you paste it yourself). In **Inbox**, enter your own chat ID (from @userinfobot) and press
  **Listen on Telegram**: messages you send the bot land in the Inbox, get sorted, and the bot answers
  "Saved to Inbox ✓" only in your chat. This needs the tab open and the vault unlocked.
- **Apps Script** (free, runs on Google even when the laptop is off): see `apps-script/DEPLOY.md`.
- **Export to Apps Script** (Flows toolbar) turns the flow on the canvas into one `.gs` file you paste into
  script.google.com yourself. It supports Manual and Schedule triggers, Set, If/else, Parse JSON, Notify
  (emails only you, or posts to your Telegram chat), HTTP GET, Google Tasks, Calendar (no guests) and Gmail
  drafts. Schedules become Apps Script time triggers (`setupTriggers`). It lists anything that can't run
  there (local AI, knowledge base, MCP, sending email) and the exact deploy steps. Secrets are never in the
  file: put them in the project's Script properties.

## Owner setup (you do these yourself)

### 1. Google Cloud OAuth client (in the dedicated project Google account)
1. https://console.cloud.google.com → create a project (e.g. `gp-flow`).
2. **APIs & Services → Library** → enable **Google Drive API**.
3. **OAuth consent screen**: External, add the `.../auth/drive.file` scope, add the project account
   as a test user. (Testing mode is fine; tokens last 1 hour.)
4. **Credentials → Create credentials → OAuth client ID → Web application**.
   **Authorized JavaScript origins**:
   - `http://127.0.0.1:5173`
   - `http://localhost:5173`
   - `https://divijmodi.github.io` (the live site is https://divijmodi.github.io/gp-flow/)

   No redirect URIs are needed. Ignore the client secret: it is never used.
5. Copy `.env.example` to `.env.local` (gitignored) and set `VITE_GOOGLE_CLIENT_ID`. Restart `npm run dev`.

Workflows are saved as JSON in a Drive folder named `GP Flow`. The `drive.file` scope only lets the app
see files it created. The access token lives in browser memory only.

### 2. GitHub repo and Pages
1. Create an empty repo on GitHub (e.g. `gp-flow`). Then:
   ```powershell
   git remote add origin https://github.com/divijmodi/gp-flow.git
   git push -u origin main
   ```
2. Repo **Settings → Pages → Source: GitHub Actions**.
3. Repo **Settings → Secrets and variables → Actions → Variables** → add `GOOGLE_CLIENT_ID`
   (it is public by design, so a variable is fine).
4. Each push to `main` deploys to `https://divijmodi.github.io/gp-flow/`.
   (The build uses the repo name as the base path, so name the repo `gp-flow`.)

## Name
The app is called **GP Flow** (earlier "Rio Flow", first "AgentFlow"). The repo is `divijmodi/gp-flow`
and the site is https://divijmodi.github.io/gp-flow/. Saved data carries over: old workflow files
(`rioflow/v1`, `agentflow/v1`) still import, the old Drive folder "Rio Flow" is still read, and this
browser's settings, vault and inbox keep working.

## Folder name
The project folder is still `E:\AgentFlow` (the old name). It is safe to rename it to `E:\GPFlow`
later, when no session or dev server is using it; then update the paths in this README.

## Secrets
Never commit `.env.local`, `rclone.conf` or any vault file; `.gitignore` covers them. Run
`git diff --cached` before each commit.
