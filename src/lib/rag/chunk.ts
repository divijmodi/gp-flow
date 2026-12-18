// Splitting documents into overlapping chunks for retrieval. Pure functions, no browser APIs.
export type Chunk = { text: string; index: number; heading?: string };
export type ChunkOpts = { size?: number; overlap?: number };

/** Which splitter fits a file name or MIME type. PDFs and images are turned into text first (see extract.ts). */
export function docKind(name: string, mime = ''): 'markdown' | 'text' | 'pdf' | 'unsupported' {
  const n = name.toLowerCase();
  if (n.endsWith('.pdf') || mime === 'application/pdf') return 'pdf';
  if (/\.(md|markdown|mdx)$/.test(n) || mime === 'text/markdown') return 'markdown';
  if (/\.(txt|text|csv|tsv|json|log|html?|xml|ya?ml|ini|cfg|ts|tsx|js|py|rst)$/.test(n) || mime.startsWith('text/') || !/\.[a-z0-9]+$/.test(n)) return 'text';
  return 'unsupported';
}

/** Plain text: paragraphs packed up to `size` characters, `overlap` characters carried between chunks. */
export function chunkText(text: string, opts: ChunkOpts = {}, heading?: string, start = 0): Chunk[] {
  const size = Math.max(200, opts.size ?? 1000);
  const overlap = Math.min(Math.max(0, opts.overlap ?? 150), Math.floor(size / 2));
  const clean = text.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!clean) return [];
  // Pieces no larger than size: paragraphs, then sentences, then hard cuts.
  const pieces: string[] = [];
  for (const para of clean.split(/\n\s*\n/)) {
    if (para.length <= size) { pieces.push(para); continue; }
    for (const sent of para.split(/(?<=[.!?])\s+/)) {
      for (let i = 0; i < sent.length; i += size) pieces.push(sent.slice(i, i + size));
    }
  }
  const out: Chunk[] = [];
  let cur = '', fresh = false; // fresh: cur holds text not yet in any chunk
  const flush = () => {
    if (!cur.trim() || !fresh) return;
    fresh = false;
    out.push({ text: cur.trim(), index: start + out.length, ...(heading ? { heading } : {}) });
    cur = overlap ? cur.slice(-overlap).replace(/^\S*\s/, '') : '';
  };
  for (const p of pieces) {
    if (cur && cur.length + p.length + 2 > size) flush();
    cur = cur ? `${cur}\n\n${p}` : p;
    fresh = true;
  }
  flush();
  return out;
}

/** Markdown: split by headings first, keep the heading path with each chunk. */
export function chunkMarkdown(md: string, opts: ChunkOpts = {}): Chunk[] {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const path: string[] = [];
  const sections: { heading?: string; body: string[] }[] = [{ body: [] }];
  let fence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const h = !fence && line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) {
      path.length = h[1].length - 1; path[h[1].length - 1] = h[2];
      sections.push({ heading: path.filter(Boolean).join(' › '), body: [] });
    } else sections[sections.length - 1].body.push(line);
  }
  const out: Chunk[] = [];
  for (const s of sections) {
    const body = s.body.join('\n');
    out.push(...chunkText(body, opts, s.heading, out.length));
  }
  return out;
}

export function chunkDocument(text: string, name: string, opts: ChunkOpts = {}): Chunk[] {
  const k = docKind(name);
  if (k === 'pdf') throw new Error('PDF files are not supported yet: copy the text out of the PDF, or save it as .txt or .md.');
  return k === 'markdown' ? chunkMarkdown(text, opts) : chunkText(text, opts);
}
