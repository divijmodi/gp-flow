# GP Flow: plan

(Formerly "Rio Flow", first "AgentFlow". Repo: divijmodi/gp-flow, site https://divijmodi.github.io/gp-flow/. The project folder is still `E:\AgentFlow`; it can be renamed later.)

A free, n8n-style visual builder for AI agents and automations. It is a helper project
to the portable offline assistant in `E:\AI-Companion` (a separate build).

## Hard rules (from the owner)
1. **Free only.** No paid AI APIs (no OpenAI, Gemini or Claude API keys or credits). The AI is local Ollama by
   default. *Changed 18 Dec 2026 by the owner:* an optional **Smart hybrid** mode may send general prompts to
   NVIDIA's free API tier (build.nvidia.com) for speed. Personal data never goes there (email, calendar, tasks,
   Inbox, people, knowledge base, images, vault values, nodes marked private), 🔒 Private mode and the Local
   setting keep everything on the computer, and `npm run test:privacy` checks this.
2. **Secrets belong to the owner alone.** Never commit, log, print, upload or send credentials, tokens,
   passwords, OAuth secrets or API keys anywhere: not to GitHub, not in chat, not to any third-party
   service. Secrets live only (a) encrypted on E:, or (b) encrypted (AES-GCM, key from the
   owner's master password) in the project Google Drive. The owner types every password and
   approves every Google or GitHub consent screen themselves.
3. **No laptop dependency.** Nothing installed on, or written to, C: or D: of any laptop. Code,
   tools, caches and temp files stay on E:; data syncs to the dedicated project Google account's Drive.
4. **Local only by default.** Services bind to 127.0.0.1. The public repo holds only code.

## Architecture
- **Editor:** a static web app on GitHub Pages (React + React Flow, Vite, TypeScript), deployed by GitHub Actions.
- **Sign-in and storage:** Google Identity Services and the Drive API, `drive.file` scope, using the
  dedicated project account. Stores workflows, versions, run logs and the encrypted credentials vault.
- **Runner** (`E:\AgentFlow\runner`, portable Node.js on E:): runs flows, schedules (node-cron) and
  webhooks, and hosts an MCP bridge (stdio ⇄ HTTP). Listens on 127.0.0.1:8800 and accepts only the
  owner's GitHub Pages origin plus a pairing code.
- **AI:** Ollama from `E:\AI-Companion` at 127.0.0.1:11500. Set OLLAMA_ORIGINS to the Pages origin.

## MCP
- **Client:** an "MCP Tool" node; remote servers over Streamable HTTP; local stdio servers through the runner bridge.
  Starter pack of free, open-source servers: filesystem (limited to allowed folders on E:), fetch, memory,
  Playwright browser, SQLite, git/GitHub, Google Drive, time, sequential-thinking.
- **Server:** publish any workflow as an MCP tool so Jarvis, Flowise and AnythingLLM can call it.

## Node types
- **Triggers:** Manual, Schedule, Webhook, File changed, Voice command (Jarvis), Drive new file
- **AI:** Chat, AI Agent (tools + memory), Summarize, Classify, Extract JSON, Embeddings, Document Q&A
- **Tools:** MCP Tool, HTTP request, Code (sandboxed JS), Run Python (runner)
- **Logic:** If/Switch, Loop, Merge, Wait, Set, Error handler
- **Data:** Google Drive, Google Sheets, CSV/JSON, SQLite, Templates
- **Output:** Speak (Piper), Notify, Write file, Send to Jarvis

## Features
Live debugging (per-node input and output, rerun from a node), agent chat panel with a tool-call trace,
templates, an encrypted credentials vault, version history and run history in Drive, JSON import and export,
and approval prompts before any action that changes something (file writes, code, browser clicks).

## Personal assistant hub
GP Flow is also the owner's personal assistant: everything from a message to a task to an idea is
captured, sorted by the AI and filed in the owner's Google account. All free. The AI is local Ollama, plus
NVIDIA's free API in Smart hybrid for general (never personal) prompts. Never OpenAI, Google Gemini/Gemma or
Anthropic APIs or models, not even as options or fallbacks (the runner's proxy refuses them).

- **Google integrations** (project Google account, OAuth in the browser, minimal scopes, each added only
  when its feature is built): Gmail (read, summarize, draft; sending always needs approval), Calendar,
  Google Tasks, Drive/Docs/Sheets.
- **Cloud runner on Google Apps Script** (free, runs 24/7 even when the laptop is off): scheduled jobs such
  as a morning digest, inbox triage labels and reminders. GP Flow exports simple flows as Apps Script code;
  the owner pastes and deploys it in their own account.
- **Telegram bot** as the mobile chat with the assistant: text, voice notes, ideas, tasks. The owner creates
  the bot with BotFather; the bot token lives only in the encrypted vault. WhatsApp is **not** automated
  through unofficial methods (against WhatsApp's terms).
- **Inbox model:** every capture (Telegram, the GP voice app, email) is classified by the local AI as Task,
  Idea, Note, Event or Reply-needed, then filed to Google Tasks, Calendar, or an Ideas/Notes Sheet or Doc
  in Drive. A **daily review** screen shows what was filed and lets the owner fix or approve items.
- **Safety:** approval prompts before sending any message, deleting anything, or creating calendar invites
  that include other people. All tokens live in the encrypted vault, never in the repo or logs.

## Status (checked 18 Dec 2026)

### Done and tested
- **Editor**: canvas with drag and drop (touch too), grouped and searchable node list, File/Edit/History menus,
  dark mode, phone layout, installable app shell, lazy-loaded screens (main bundle about 440 KB).
- **Running flows**: in the browser and on the background runner (127.0.0.1:8800, pairing, approval queue,
  run history). Nodes: Manual, Schedule, Webhook, Error handler and Telegram triggers; Chat, AI Agent (tools:
  calculator, time, weather, web GET, variables, knowledge search, recall_person), Describe image;
  HTTP, MCP tool, Code (JS sandbox), Python (runner), Run another flow; Parse JSON, Today overview, Weather,
  Last Drive backup; Loop, Merge, Wait, If/else, Set; Notify; Google Tasks/Calendar/Gmail; Telegram send;
  knowledge base add/ask.
- **Debugging**: step mode, node inputs and outputs, rerun from a node, run history, version history.
- **Safety**: encrypted vault (PBKDF2 + AES-GCM), approval dialog, approval rules (protected actions always
  ask), panic button, secret redaction, runner limited to this computer and GP Flow's own sites.
- **Assistant**: Inbox with local AI sorting and daily review; Ideas, People, Habits, Reminders (time, place,
  laptop), Study (flashcards, quizzes), Weekly review, search everything; Telegram commands and voice notes
  (Whisper on the runner).
- **Knowledge**: text, PDF (text layer) and image (offline OCR) documents; local embeddings.
- **MCP**: server at /mcp (inbox_add, list_flows, run_flow, get_today, approvals); client with built-in
  servers and a small catalog (Time installed; Fetch, Git, Everything on request).
- **Elsewhere**: Export to Apps Script, 13 templates, variable sets, weather (Open-Meteo), setup guide.
- **AI brain**: Local / Smart hybrid / Cloud with NVIDIA's API, personal-data routing, Private mode, local fallback (routing tested with mocks).

### Built but not yet tried with real accounts
- Everything that needs Google sign-in: Drive save/load and sync, Tasks/Calendar/Gmail nodes, Inbox filing,
  Docs/Sheets filing, Load today. Needs the owner's sign-in (and the Tasks, Calendar, Gmail, Sheets and Docs
  APIs turned on in Google Cloud).
- Telegram (bot, commands, voice notes): needs a BotFather token in the vault and the owner's chat ID.
- Apps Script exports: tested against stand-ins only; the owner deploys them.
- The offline app shell (service worker): the built-in test browser blocks service workers; check in Chrome.
- Describe image: no vision model installed yet (the drive session handles moondream).
- The NVIDIA cloud with a real key (owner adds `nvidia_api_key` to the vault): speed and tool calling of the default
  model `nvidia/nemotron-3.5-lightning-30b-a3b` (the proxy, routing and errors are tested with a fake key and mocks).
  Streaming answers are not built yet.

### Known limits
- Everything AI runs on CPU on this laptop: about 30-90 s per AI step, and minutes to load a model the first time.
- The runner can't use vault secrets or Google (both live in the browser), so flows that need them run in the app
  or as Apps Script.
- Schedules run only while the runner is on; missed runs are skipped. Reminders pop up only while the app is open.
- Code and Python nodes are guarded (time limit, no network by default) but are not security sandboxes.
- Knowledge bases, people, habits, history and versions live in this browser (only the Inbox, versions and
  vault sync to Drive). Clearing the browser's site data removes them.
- English only for OCR; PDFs without a text layer need to be added as images.
- The dev server is slow on this drive (minutes for the first page); test with `vite build` + `vite preview`.

### Next (suggested, not started)
1. Owner setup: Google sign-in and APIs, Telegram bot, then try every "not yet tried" item above.
2. Sync the browser-only data (knowledge bases, people, habits, reminders) to Drive, encrypted where personal.
3. Let the runner hold a copy of chosen secrets, unlocked with the master password, so scheduled flows can use them.
4. A small automated test script for the engine (the checks used in this pass), run before each release.

## What the owner does
Create the GitHub repo, create the Google Cloud project (OAuth Client ID) in the project account,
and do all sign-ins and consents. The Client ID is public by design; any client secret is never used in the browser.
