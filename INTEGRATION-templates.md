# Integration: Templates gallery and Home dashboard (branch `templates-gallery`)

`INTEGRATION.md` already exists, so these notes live here. New files only:

- `templates/*.json`: 11 workflows in `gpflow-template/v1` (see `src/lib/templateCore.ts` for the shape)
- `src/lib/templateCore.ts`: `validateTemplate`, `instantiate` (new node/edge ids, offset positions), `nodeSummary`
- `src/lib/templates.ts`: loads `templates/*.json` with `import.meta.glob` (eager, bundled), skips invalid ones, `searchTemplates`
- `src/components/TemplatesView.tsx` + `templates.css`: gallery, category filter, search, node preview, "Use template"
- `src/components/DashboardView.tsx` + `dashboard.css`: Home (agenda, Inbox count, AI status, recent runs, quick capture)

## App.tsx edits (line numbers from commit a6662e4)

1. Imports (after line 14, `import { InboxView } from './InboxView';`):

```ts
import TemplatesView from './components/TemplatesView';
import DashboardView from './components/DashboardView';
```

2. View state (line 79): widen the union.

```ts
const [view, setView] = useState<'home' | 'flows' | 'templates' | 'inbox' | 'review'>(() => (localStorage.getItem('rioflow.view') as any) || 'flows');
```

3. Tabs (line 245, before the Flows button, and after it):

```tsx
<button className={view === 'home' ? 'on' : ''} onClick={() => setView('home')}>Home</button>
<button className={view === 'flows' ? 'on' : ''} onClick={() => setView('flows')}>Flows</button>
<button className={view === 'templates' ? 'on' : ''} onClick={() => setView('templates')}>Templates</button>
```

4. Body (line 289): replace `{view !== 'flows' ? (<InboxView … />) : (` with:

```tsx
{view === 'home' ? (
  <DashboardView onOpenInbox={() => setView('inbox')} onOpenTemplates={() => setView('templates')} />
) : view === 'templates' ? (
  <TemplatesView onUse={(d) => { open(d); setView('flows'); }} />
) : view !== 'flows' ? (
  <InboxView models={models} signedIn={signedIn} approve={approve} mode={view} />
) : (
```

`InboxView`'s `mode` prop is `'inbox' | 'review'`; after step 4 TypeScript narrows `view` to exactly that in the third branch, so no cast is needed.

`open(d)` is the existing importer (line 226); the document is `gpflow/v1` with a fresh `id`, so "Use template" behaves like importing a file (unsaved, replaces the canvas). If you want a confirm when the canvas has unsaved work, wrap it: `if (nodes.length <= 2 || confirm('Replace the current flow?')) …`.

No changes are needed in `types.tsx`, `run.ts` or the runner: templates use only existing node kinds.

## Notes
- Dashboard never opens Google's consent popup on its own: tasks/events load on "Load today" (a click). Signed out, no Client ID, or offline each show a short message instead.
- Recent runs come from the paired runner (`runner.runs()`); unpaired or offline shows a hint.
- Templates hold no secrets: Telegram uses `{{secret.telegram_bot_token}}`; the validator rejects credential-looking strings and secrets outside allowed fields.
- Study planner: edit the "Session time" Set node; adding attendees to Create event triggers the existing approval prompt. Email triage only creates drafts.
- Telegram templates need `chatId`/`ownerChatIds` filled in by the owner.
