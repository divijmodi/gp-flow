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
  // Vite-only imports: "?url" (browser asset URLs, not used on the runner) and "?raw" (file text).
  plugins: [{
    name: 'vite-suffixes',
    setup(b) {
      b.onResolve({ filter: /\?url$/ }, (a) => ({ path: a.path, namespace: 'vite-url' }));
      b.onLoad({ filter: /.*/, namespace: 'vite-url' }, () => ({ contents: 'export default "";', loader: 'js' }));
      b.onResolve({ filter: /\?raw$/ }, (a) => ({ path: join(a.resolveDir, a.path.replace(/\?raw$/, '')), namespace: 'vite-raw' }));
      b.onLoad({ filter: /.*/, namespace: 'vite-raw' }, async (a) => ({ contents: (await import('node:fs')).readFileSync(a.path, 'utf8'), loader: 'text' }));
    },
  }],
  // Google sign-in is browser-only; the runner has no client ID.
  define: { 'import.meta.env': '{}' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
console.log('Engine built: runner/dist/engine.mjs');
