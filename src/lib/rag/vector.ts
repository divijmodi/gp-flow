// Vector maths. Pure functions.
export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0, na = 0, nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

/** Best k items by cosine similarity to `q`. */
export function topK<T extends { vector: ArrayLike<number> }>(q: ArrayLike<number>, items: Iterable<T>, k: number, minScore = -1): (T & { score: number })[] {
  const scored: (T & { score: number })[] = [];
  for (const it of items) { const score = cosine(q, it.vector); if (score >= minScore) scored.push({ ...it, score }); }
  return scored.sort((x, y) => y.score - x.score).slice(0, Math.max(1, k));
}
