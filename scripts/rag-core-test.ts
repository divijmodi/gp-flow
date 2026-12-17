// Core RAG test against local Ollama (num_gpu=0). Run: esbuild scripts/rag-core-test.ts --bundle --platform=node --format=esm --outfile=<E:\temp>/t.mjs && node <E:\temp>/t.mjs
(globalThis as any).localStorage = { m: new Map([['rioflow.forceCpu', '1']]), getItem(k: string) { return this.m.get(k) ?? null; }, setItem(k: string, v: string) { this.m.set(k, v); } };
(globalThis as any).location = { hostname: '127.0.0.1', origin: 'http://127.0.0.1' };
import { chunkMarkdown, chunkText } from '../src/lib/rag/chunk';
import { embedDocuments, embedQuery } from '../src/lib/rag/embed';
import { topK } from '../src/lib/rag/vector';
const md = `# Garden\n## Tomatoes\nWater tomatoes every morning and give them full sun. Tie the stems to stakes.\n## Basil\nBasil hates cold; keep it indoors below 10°C.\n# Car\n## Service\nThe car needs an oil change every 10,000 km. Last service was in March at Patel Motors.\n# Wifi\nThe guest wifi password is written on the fridge note.`;
const chunks = chunkMarkdown(md, { size: 200 });
const long = chunkText('Sentence number one is here. '.repeat(200), { size: 500, overlap: 100 });
if (long.length < 10 || long.some((c) => c.text.length > 500)) throw new Error('chunkText sizes wrong');
console.log('chunks:', chunks.map((c) => c.heading + ' | ' + c.text.slice(0, 30)));
const vecs = await embedDocuments(chunks.map((c) => (c.heading ? c.heading + '\n' : '') + c.text));
console.log('dims', vecs[0].length);
const items = chunks.map((c, i) => ({ ...c, vector: vecs[i] }));
const cases: [string, string][] = [['when should I change the oil?', 'Service'], ['how often do I water the tomato plants', 'Tomatoes'], ['is basil ok in the cold?', 'Basil']];
let fail = 0;
for (const [q, want] of cases) {
  const hit = topK(await embedQuery(q), items, 2)[0];
  const ok = !!hit.heading?.endsWith(want); if (!ok) fail++;
  console.log(ok ? 'PASS' : 'FAIL', q, '->', hit.heading, hit.score.toFixed(3));
}
if (fail) process.exit(1);
