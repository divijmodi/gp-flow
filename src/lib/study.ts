// Study mode: flashcards and quizzes made by the local AI from a knowledge base, with simple spaced
// repetition (Leitner boxes: a card you know moves up a box and comes back later). Kept in this browser.
import * as rag from './rag';
import { chatJson } from './ollama';

export type Card = { id: string; q: string; a: string; source: string; box: number; due: string };
export type Quiz = { q: string; options: string[]; answer: number; why: string; source: string };
const KEY = (kb: string) => `gpflow.study.${kb}`;
const DAYS = [0, 1, 3, 7, 14, 30]; // box → days until next review
const day = (plus = 0) => { const d = new Date(); d.setDate(d.getDate() + plus); return d.toLocaleDateString('en-CA'); };

export const cards = (kb: string): Card[] => { try { return JSON.parse(localStorage.getItem(KEY(kb)) || '[]'); } catch { return []; } };
const save = (kb: string, c: Card[]) => localStorage.setItem(KEY(kb), JSON.stringify(c));
export const dueCards = (kb: string) => cards(kb).filter((c) => c.due <= day());
export function grade(kb: string, id: string, knew: boolean) {
  save(kb, cards(kb).map((c) => { if (c.id !== id) return c; const box = knew ? Math.min(c.box + 1, 5) : 0; return { ...c, box, due: day(DAYS[box]) }; }));
}
export const removeCard = (kb: string, id: string) => save(kb, cards(kb).filter((c) => c.id !== id));
export const clearCards = (kb: string) => localStorage.removeItem(KEY(kb));

async function sample(kbName: string, n: number) {
  const kb = await rag.getKb(kbName); if (!kb) throw new Error(`No knowledge base "${kbName}"`);
  const chunks = (await rag.getChunks(kb.id)).filter((c) => c.text.trim().length > 120);
  if (!chunks.length) throw new Error('This knowledge base has no text long enough to study from.');
  return [...chunks].sort(() => Math.random() - 0.5).slice(0, n);
}

/** Make up to `count` new flashcards from random passages (a few per passage). */
export async function makeCards(kbName: string, model: string, count = 6, signal?: AbortSignal): Promise<number> {
  const passages = await sample(kbName, Math.max(1, Math.ceil(count / 3)));
  const have = new Set(cards(kbName).map((c) => c.q.toLowerCase()));
  const fresh: Card[] = [];
  for (const p of passages) {
    const r = await chatJson<{ cards: { q: string; a: string }[] }>(model, [
      { role: 'system', content: 'Write study flashcards from the passage. Each question must be answerable from the passage alone; answers are short (under 25 words). Answer JSON only.' },
      { role: 'user', content: `Passage (from "${p.source}"):\n${p.text.slice(0, 2500)}\n\nWrite 3 flashcards.` }],
      { type: 'object', properties: { cards: { type: 'array', items: { type: 'object', properties: { q: { type: 'string' }, a: { type: 'string' } }, required: ['q', 'a'] } } }, required: ['cards'] }, signal);
    for (const c of r.cards || []) {
      if (!c.q?.trim() || !c.a?.trim() || have.has(c.q.trim().toLowerCase())) continue;
      have.add(c.q.trim().toLowerCase());
      fresh.push({ id: crypto.randomUUID(), q: c.q.trim(), a: c.a.trim(), source: p.source, box: 0, due: day() });
    }
    if (fresh.length >= count) break;
  }
  save(kbName, [...cards(kbName), ...fresh.slice(0, count)]);
  return Math.min(fresh.length, count);
}

/** A short multiple-choice quiz from random passages. */
export async function makeQuiz(kbName: string, model: string, count = 4, signal?: AbortSignal): Promise<Quiz[]> {
  const passages = await sample(kbName, count);
  const out: Quiz[] = [];
  for (const p of passages) {
    const r = await chatJson<{ q: string; options: string[]; answer: number; why: string }>(model, [
      { role: 'system', content: 'Write one multiple-choice question that the passage answers. 4 options, exactly one correct; "answer" is its index 0-3; "why" is one short sentence. Answer JSON only.' },
      { role: 'user', content: `Passage (from "${p.source}"):\n${p.text.slice(0, 2500)}` }],
      { type: 'object', properties: { q: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, answer: { type: 'integer' }, why: { type: 'string' } }, required: ['q', 'options', 'answer', 'why'] }, signal);
    if (r.q && Array.isArray(r.options) && r.options.length >= 2 && r.answer >= 0 && r.answer < r.options.length)
      out.push({ q: r.q, options: r.options.slice(0, 4), answer: r.answer, why: r.why || '', source: p.source });
  }
  if (!out.length) throw new Error('The local AI could not make quiz questions from this knowledge base. Try again or use a bigger model.');
  return out;
}
