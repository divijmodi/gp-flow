# Wiring the Google nodes (phase 5)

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
