# Integration notes

## Google Tasks, Calendar and Gmail (from google-integrations)


New files only: `src/lib/google/{auth,tasks,calendar,gmail}.ts`, `src/lib/google/README.md`,
`src/nodes/googleNodes.tsx`. Three small edits register them.

## 1. `src/nodes/types.tsx`: palette + views

```ts
import { GOOGLE_NODE_KINDS, googleNodeTypes } from './googleNodes';

export const NODE_KINDS = {
  // ...existing kinds...
  ...GOOGLE_NODE_KINDS,
} as const;

export const nodeTypes = {
  ...Object.fromEntries((Object.keys(NODE_KINDS) as NodeKind[]).filter((k) => !(k in GOOGLE_NODE_KINDS)).map((k) => [k, makeNode(k)])),
  ...googleNodeTypes,
};
```

(Or skip the filter: `makeNode` already renders Google kinds correctly since they all have one input and one output.
Then only the spread into `NODE_KINDS` is needed.)

## 2. `src/lib/run.ts`: run them

```ts
import { isGoogleNode, runGoogleNode } from '../nodes/googleNodes';

// in runNode(), before `switch (node.type)`:
  if (isGoogleNode(node.type)) return runGoogleNode(node.type, cfg, T, ctx);
```

`T` is the existing `template(s, input, vars)` wrapper, so `{{secret.*}}` stays forbidden in Google nodes.

## 3. `src/App.tsx`

Nothing if the palette and inspector are driven by `NODE_KINDS` (they appear under the group "Google").
On sign-out, also call `forgetGoogleTokens()` from `src/lib/google/auth.ts`.

## Google Cloud setup (owner, once)

Enable Tasks API, Google Calendar API and Gmail API; add the scopes `tasks`, `calendar.events`,
`gmail.readonly` and `gmail.compose` to the OAuth consent screen. No client secret is needed (token model).

## Telegram and Apps Script (from telegram-appscript)


New files only: `src/lib/telegram.ts`, `src/nodes/telegramNodes.tsx`, `apps-script/*`. The owner of the
shared UI files applies these lines.

## CORS finding
Checked 2026-12-18 against `api.telegram.org` with `Origin: https://divijmodi.github.io`:
- GET/POST responses send `Access-Control-Allow-Origin: *`, so the browser can read them.
- The CORS **preflight (OPTIONS) returns 501**, so JSON POSTs fail in the browser.
- So `telegram.ts` uses only *simple* requests (form-encoded POST, no custom headers) and **long polling
  from the browser works**: no runner needed for Phase 6. (The Phase 8 Node runner can reuse the same
  API calls for 24/7 polling while the tab is closed.)

Note: polling needs the tab open and the vault unlocked. For 24/7 phone replies without the laptop, use
the Apps Script digest/reminders (one-way) now, and the portable runner later.

## 1. `src/nodes/types.tsx`
```ts
import { TELEGRAM_KINDS, telegramNodeTypes } from './telegramNodes';
// in NODE_KINDS add:
  ...TELEGRAM_KINDS,
// nodeTypes: merge
export const nodeTypes = { ...Object.fromEntries(/* existing */), ...telegramNodeTypes };
```
(If `NODE_KINDS` stays `as const` with only `manualTrigger` built by `makeNode`, simply exclude the two
Telegram keys from the `makeNode` map and spread `telegramNodeTypes` after it.)

## 2. `src/lib/run.ts`
```ts
import { runTelegramNode } from '../nodes/telegramNodes';
const isTrigger = (t?: string) => t === 'manualTrigger' || t === 'telegramTrigger';
```
- Replace the three `n.type === 'manualTrigger'` / `node.type === 'manualTrigger'` checks in `runFlow`
  with `isTrigger(...)` (start set, "skipped" check, start input).
- At the top of `runNode`: 
  ```ts
  const tgr = await runTelegramNode(node, cfg, input, vars, ctx); if (tgr) return tgr;
  ```
- Update the error text to "Add a Manual or Telegram trigger node".

`template()` does **not** resolve `{{secret.…}}` for these nodes: the `token` field is only a *name*
reference, read by `telegram.ts` straight from the vault, and every error is redacted.

## 3. `src/App.tsx`
- Palette groups come from `NODE_KINDS`, so the nodes appear once step 1 is done.
- Config panel hint: `import { TELEGRAM_HINTS, isTelegramKind } from './nodes/telegramNodes';` and render
  `{isTelegramKind(selected.type) && <p className="af-hint">{TELEGRAM_HINTS[selected.type]}</p>}`.

## 4. Inbox receiving Telegram captures (`Source` already includes `'telegram'`)
Add a "Listen on Telegram" toggle to `InboxView.tsx`:
```ts
import * as tg from './lib/telegram';
import * as inbox from './lib/inbox';
const ac = new AbortController();               // keep in a ref; abort on toggle off / unmount / vault lock
tg.poll({
  allow: tg.parseAllowList(ownerChatIds),       // the owner's chat ID, stored in settings (not secret)
  signal: ac.signal,
  onMessage: async (m) => {
    const text = m.text || m.caption; if (!text) return;
    const item = inbox.add(text, 'telegram');
    inbox.sort(item.id, model);                 // local Ollama sorting, as for typed captures
    await tg.sendMessage(m.chat.id, `Saved to Inbox ✓`); // reply to the owner's own chat only
  },
  onError: (msg) => setStatus(msg),             // already redacted
});
```
Only allow-listed chats reach `onMessage`; others are acknowledged and dropped. The confirmation reply
goes only to the allow-listed owner chat, so it needs no approval dialog.

## 5. Setup steps for the owner
1. Telegram → @BotFather → `/newbot` → copy the token.
2. GP Flow → Vault → add secret `telegram_bot_token`, paste the token yourself.
3. Send any message to your bot; get your chat ID from @userinfobot. Put it in `ownerChatIds`.
4. Apps Script: follow `apps-script/DEPLOY.md`.

## Document Q&A / local RAG (from docs-rag)

New files: `src/lib/rag/{chunk,vector,embed,store,index}.ts`, `src/nodes/ragNodes.tsx`,
`src/components/KnowledgeView.tsx`, `scripts/rag-core-test.ts`. No new dependencies.
Embeddings: Ollama `/api/embed` with `nomic-embed-text` (URL and Force-CPU from `src/lib/ollama.ts`).
Storage: IndexedDB database `gpflow-rag` (stores `kbs`, `docs`, `chunks`). PDF is **not** supported yet
(pdf.js is not a dependency); PDF files get a clear "save as .txt/.md" error. Adding `pdfjs-dist` later
only needs a branch in `readFileText()` in `src/lib/rag/index.ts`.

### src/nodes/types.tsx
```ts
import { RAG_KINDS, ragNodeTypes } from './ragNodes';
export const NODE_KINDS = { ...BASE_KINDS, ...TELEGRAM_KINDS, ...GOOGLE_NODE_KINDS, ...RAG_KINDS };
export const nodeTypes = { /* existing */ ...ragNodeTypes };
```

### src/lib/run.ts — in `runNode`, next to the Google/Telegram dispatch
```ts
import { runRagNode } from '../nodes/ragNodes';
// ...
const rr = await runRagNode(node.type, cfg, T, ctx);
if (rr) return rr;
```

### Agent tool `search_knowledge(query, knowledge_base?)` — src/lib/tools.ts
`tools.ts` must not import `ragNodes.tsx` at module top if that creates a cycle (ragNodes imports only
*types* from tools/run, so a normal import is fine):
```ts
import { SEARCH_KNOWLEDGE_TOOL } from '../nodes/ragNodes';
export const TOOLS = { /* existing */, search_knowledge: SEARCH_KNOWLEDGE_TOOL };
```
The knowledge base used is the tool argument, else flow variable `knowledge_base` (Set node), else "My notes".
Optionally add `search_knowledge` to the agent's default `tools` string in types.tsx.

### src/App.tsx
- View switch: add a `'knowledge'` view and a "Knowledge" button next to Inbox:
  ```tsx
  import { KnowledgeView } from './components/KnowledgeView';
  {view === 'knowledge' && <KnowledgeView models={models} signedIn={signedIn} />}
  ```
- Config panel: field labels from `RAG_LABELS` (merge into the label map at ~line 432), hint from
  `RAG_HINTS[node.type]` when `isRagKind(node.type)`, and for `ragAdd` render
  `<RagFilePicker onPick={(patch) => updateConfig(patch)} />` (sets `name` and `text`).
  `ragAsk.model` should use the same model dropdown as Chat/Agent.
- Drive "Open from Drive" list: `listWorkflows()` will also return knowledge-base exports
  (`kb-*.json`, format `gpflow-kb/v1`). Filter `f.name.startsWith('kb-')` out of the workflow list
  (or add it to the exclusion list in `google.ts`).

### Test
`scripts/rag-core-test.ts` (chunk → embed → cosine search against 127.0.0.1:11500, Force-CPU on)
passed: 3/3 queries returned the right section (scores 0.74–0.84). IndexedDB code is typechecked
but only exercised in the browser.
