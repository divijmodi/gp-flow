// Bundles the shared flow engine for Node. Uses the esbuild that ships with Vite (no extra download).
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const here = dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [join(here, 'engine-entry.ts')],
  outfile: join(here, 'dist', 'engine.mjs'),
  bundle: true, platform: 'node', format: 'esm', target: 'node20',
  jsx: 'automatic', logLevel: 'warning',
  // Google sign-in is browser-only; the runner has no client ID.
  define: { 'import.meta.env': '{}' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
console.log('Engine built: runner/dist/engine.mjs');
