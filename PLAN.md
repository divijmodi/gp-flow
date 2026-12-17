# GP Flow: plan

(Formerly "Rio Flow", first "AgentFlow". Repo: divijmodi/gp-flow, site https://divijmodi.github.io/gp-flow/. The project folder is still `E:\AgentFlow`; it can be renamed later.)

A free, n8n-style visual builder for AI agents and automations. It is a helper project
to the portable offline assistant in `E:\AI-Companion` (a separate build).

## Hard rules (from the owner)
1. **Free only.** No paid AI APIs (no OpenAI, Gemini or Claude API keys or credits). The AI is local Ollama.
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
captured, sorted by the local AI and filed in the owner's Google account. All free; no Gemini, OpenAI
or Claude APIs; the AI is local Ollama.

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

## Phases
1. Repo, Pages deploy, canvas, Google sign-in, save and load in Drive (done)
2. In-browser execution: Chat, Agent and Logic nodes, plus Ollama (done: Chat, AI Agent with read-only tools and a tool-call trace, HTTP, If/else, Set, Notify)
3. Encrypted vault (AES-GCM, key from the master password) and approval prompts (needed by everything below) (done: PBKDF2-SHA-256 600k + AES-256-GCM vault in browser/Drive/file, {{secret.name}} in HTTP nodes with redaction, approval dialog)
4. Inbox model: capture box, local AI classifier, daily review screen (done: browser storage + Drive sync, AI sorting with JSON output and rule fallback, dates in words worked out in code)
5. Google integrations: Tasks and Calendar, then Gmail (read, summarize, draft, approved send), then Docs/Sheets filing (Tasks, Calendar and Gmail nodes built and wired; Docs/Sheets filing and Inbox filing to Tasks/Calendar/Ideas sheet/Notes doc built (untested until Google sign-in); Docs/Sheets nodes still to do)
6. Telegram bot: mobile capture and chat (polling from the runner or Apps Script; token in the vault) (built: browser polling works, Telegram trigger/send nodes, Inbox "Listen on Telegram")
7. Apps Script cloud runner: export flows (morning digest, triage labels, reminders) for the owner to deploy (templates in apps-script/ and "Export to Apps Script" for flows)
8. Portable runner: schedules, webhooks, run history (built: runner/ on 127.0.0.1:8800 with pairing, approval queue, run history, Schedule trigger; webhooks still to do)
9. MCP client: Tool node, stdio bridge, starter pack (built: MCP tool node, runner bridge, starter pack files/memory/thinking)
10. MCP server: flows as tools, Jarvis integration (built: /mcp on the runner with inbox_add, list_flows, run_flow, get_today, list_approvals, answer_approval)
11. Polish: templates, debugger, versions (built: templates gallery, dark mode, status panel, panic button, approval rules, setup guide; step debugger, run history and version history built)

## What the owner does
Create the GitHub repo, create the Google Cloud project (OAuth Client ID) in the project account,
and do all sign-ins and consents. The Client ID is public by design; any client secret is never used in the browser.
