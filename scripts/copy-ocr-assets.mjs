// Copies the offline OCR files (Tesseract worker, engine, English data) from node_modules into
// public/ocr/, so image text recognition works with no internet and no CDN. Runs before dev and build.
// public/ocr/ is not in git (~14.5 MB); it is rebuilt from node_modules each time.
import { mkdirSync, copyFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
const NM = 'node_modules', OUT = join('public', 'ocr');
const files = [
  [join(NM, 'tesseract.js', 'dist', 'worker.min.js'), 'worker.min.js'],
  ...['tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm'].map((n) => [join(NM, 'tesseract.js-core', `${n}.wasm.js`), `${n}.wasm.js`]),
  [join(NM, '@tesseract.js-data', 'eng', '4.0.0_best_int', 'eng.traineddata.gz'), 'eng.traineddata.gz'],
];
mkdirSync(OUT, { recursive: true });
let total = 0;
for (const [src, name] of files) {
  if (!existsSync(src)) { console.warn(`OCR file missing (run npm install): ${src}`); continue; }
  const dst = join(OUT, name);
  if (!existsSync(dst) || statSync(dst).size !== statSync(src).size) copyFileSync(src, dst);
  total += statSync(dst).size;
}
console.log(`OCR files ready in public/ocr (${(total / 1e6).toFixed(1)} MB)`);
