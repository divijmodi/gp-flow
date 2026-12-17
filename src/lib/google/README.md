# Google integrations (phase 5)

Browser REST clients for Google Tasks, Calendar and Gmail. They reuse the OAuth client ID from
`src/lib/google.ts` and ask for each extra scope **only when a node first needs it** (incremental consent,
`include_granted_scopes`). Tokens stay in memory and are never stored or logged.

| File | Scope |
|---|---|
| `tasks.ts` | `tasks` |
| `calendar.ts` | `calendar.events` |
| `gmail.ts` | `gmail.readonly` (search, read), `gmail.compose` (drafts, send draft) |
| `auth.ts` | `getToken(scope)`, `gapi(scope, url, init)`, `forgetGoogleTokens()` |

Add these scopes to the OAuth consent screen of the project account (Google Cloud console → OAuth consent
screen → Data access) and enable the Tasks, Calendar and Gmail APIs. While the app is in "Testing", the
project account must be a test user.

## Sample calls

```ts
import * as tasks from './tasks';
import * as cal from './calendar';
import * as gmail from './gmail';

const list = await tasks.resolveTaskList('My Tasks');            // '' or '@default' → default list
await tasks.createTask(list, { title: 'Pay rent', due: '2026-12-31' });
const open = await tasks.listTasks(list, { max: 20 });

const week = await cal.listEvents({ timeMax: new Date(Date.now() + 7 * 864e5).toISOString() });
await cal.createEvent({ summary: 'Focus', start: '2026-12-19T10:00', end: '2026-12-19T11:30' });
await cal.createEvent({ summary: 'Holiday', start: '2026-12-25' });  // all-day
// Attendees + sendUpdates:'all' emails people: get approval first (the node does).

const unread = await gmail.searchMessages('is:unread newer_than:1d', 10);
const msg = await gmail.readMessage(unread[0].id);
const draft = await gmail.createDraft({ to: 'a@example.com', subject: 'Hi', body: 'Hello' });
await gmail.sendDraft(draft.id); // only after the owner approves
```

## Nodes (`src/nodes/googleNodes.tsx`)

List tasks · Create task · List events · Create event · Search email · Read email · Create draft · Send draft.
Outputs are JSON text (draft creation outputs the bare draft id, so it chains into Send draft).
**Send draft** and **Create event with attendees** always go through the approval dialog (`ctx.approve`).
