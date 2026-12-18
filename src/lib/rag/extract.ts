// Text from PDFs (pdf.js, text layer only: no OCR of scanned pages) and from images (Tesseract OCR,
// English, fully offline: engine and language data are served from this app's own /ocr/ folder).
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

export async function pdfText(file: File, onProgress?: (page: number, pages: number) => void): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    let line = '', out = '';
    for (const it of tc.items as any[]) { line += it.str; if (it.hasEOL) { out += line + '\n'; line = ''; } else if (it.str && !line.endsWith(' ')) line += ' '; }
    pages.push(`## Page ${i}\n${(out + line).replace(/[ \t]+\n/g, '\n').trim()}`);
    onProgress?.(i, doc.numPages);
  }
  await task.destroy();
  const text = pages.join('\n\n');
  if (text.replace(/## Page \d+/g, '').trim().length < 20) throw new Error(`${file.name}: no text found. It may be a scanned PDF; save the pages as images (PNG/JPG) and add those instead, so they are read with OCR.`);
  return text;
}

let ocrWorker: Promise<any> | null = null;
export async function imageText(file: File | Blob, onProgress?: (p: number) => void): Promise<string> {
  const base = `${import.meta.env.BASE_URL}ocr/`;
  if (!ocrWorker) ocrWorker = (async () => {
    const { createWorker } = await import('tesseract.js');
    return createWorker('eng', 1, {
      workerPath: `${base}worker.min.js`, corePath: base, langPath: base, gzip: true,
      cacheMethod: 'none', // the data is local already; don't copy it into browser storage
      logger: (m: any) => { if (m.status === 'recognizing text') onProgress?.(m.progress); },
    });
  })().catch((e) => { ocrWorker = null; throw new Error(`OCR could not start: ${e?.message || e}`); });
  const w = await ocrWorker;
  const { data } = await w.recognize(file);
  const text = String(data.text || '').trim();
  if (!text) throw new Error('No readable text found in the image.');
  return text;
}
