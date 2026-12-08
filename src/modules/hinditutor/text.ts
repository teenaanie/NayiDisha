/**
 * Hindi-aware text handling. The English coach's checker keeps only a-z and 0-9, which would erase Devanagari, so the tutor has its own:
 * letters, vowel signs (matras) and digits in any script are kept; spelling variants a recogniser mixes up (chandrabindu and
 * anusvara, the dot under a letter) are folded together so "हूँ" and "हूं" match.
 */
export function norm(s: string): string {
  return s.normalize('NFC').toLowerCase()
    .replace(/़/g, '')            // nukta
    .replace(/ँ/g, 'ं')      // chandrabindu to anusvara
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ').trim();
}
export const tokens = (s: string) => norm(s).split(' ').filter(Boolean);
export const wordCount = (s: string) => tokens(s).length;

/** True when `part` appears in `text` as whole words, in order. */
export function hasRun(text: string, part: string): boolean {
  const t = ` ${norm(text)} `, p = norm(part);
  return !!p && t.includes(` ${p} `);
}

/** True when the quote is the child's own words from that turn, as a run of whole words. */
export const containsWords = hasRun;

export type Answer = 'none' | 'partial' | 'full';
export interface Expect { mode: 'any' | 'phrase'; /** Each group is alternatives (Devanagari, Roman or English). All groups present = a full answer. */ groups?: string[][]; /** Words that make an answer relevant even if the sentence is incomplete (a topic word, an English word). */ partial?: string[];
  /** A full answer is at least this many words. A shorter one that has every group is still relevant (partial), so the coach models the longer sentence. */
  min_words?: number }

export function classify(text: string, expect: Expect | undefined): Answer {
  const t = norm(text);
  if (!t) return 'none';
  if (!expect || expect.mode === 'any') return 'full';
  const groups = expect.groups ?? [];
  const hit = groups.filter((g) => g.some((a) => hasRun(t, a))).length;
  if (groups.length && hit === groups.length) return expect.min_words && wordCount(t) < expect.min_words ? 'partial' : 'full';
  if (hit > 0) return 'partial';
  if ((expect.partial ?? []).some((w) => hasRun(t, w))) return 'partial';
  return 'none';
}

const HELP = ['फिर से', 'phir se', 'fir se', 'धीरे', 'dheere', 'dhire', 'मतलब', 'matlab', 'दोहराइए', 'दोहराओ', 'बोलिए', 'boliye', 'repeat', 'say it again', 'slowly', 'what does this mean'];
/** Asking for help ("say it again", "slowly", "what does this mean") is a strength, not a wrong answer. */
export const isHelpRequest = (text: string) => HELP.some((h) => hasRun(text, h));

/** The first `n` words of a turn, exactly as written (keeps the original script and spacing). */
export function firstWords(text: string, n: number): string {
  const parts = text.trim().split(/\s+/);
  return parts.slice(0, n).join(' ').replace(/[.,;:!?।]+$/, '');
}
