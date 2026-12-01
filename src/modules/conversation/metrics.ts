/**
 * Speaking metrics, computed in code from the committed transcript (checklist
 * G6: arithmetic is never left to a model). The evaluator in phase 2 is bounded
 * by these numbers.
 *
 * Transcripts come from speech recognition, which adds no fillers and often
 * drops question marks, so nothing here depends on punctuation.
 */
import type { TopicBundle } from './contracts';

export interface MetricTurn {
  speaker: 'learner' | 'partner';
  text: string;
  disputed?: boolean;
  generation?: { subtopic_id?: string } | null;
}

export interface SpeakingMetrics {
  learner_turns: number;
  partner_turns: number;
  learner_words: number;
  partner_words: number;
  /** learner words / all words, 0 to 1, three decimals. */
  talk_share: number;
  words_per_turn: number;
  longest_turn_words: number;
  /** Learner turns of three words or fewer, as a share of learner turns. */
  short_turn_rate: number;
  turns_over_15_words: number;
  unique_words: number;
  questions_asked: number;
  linkers_used: number;
  topic_terms_used: string[];
  subtopics_covered: string[];
  non_english_turns: number;
  disputed_turns: number;
}

export const words = (text: string): string[] => text.toLowerCase().match(/[a-z0-9]+(?:'[a-z]+)?/g) ?? [];
export const wordCount = (text: string) => words(text).length;

/** True when most letters are outside the Latin alphabet (the learner spoke or typed another language). */
export function looksNonEnglish(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length < 4) return false;
  const latin = letters.filter((c) => /[A-Za-z]/.test(c)).length;
  return latin / letters.length < 0.6;
}

const QUESTION_START = /^(what|why|how|when|where|who|whom|which|whose|do|does|did|is|are|am|was|were|can|could|will|would|should|shall|have|has|had|may)\b/i;
export function isQuestion(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  // Any sentence that ends in "?" or starts like a question counts; recognisers often drop the mark.
  return t.split(/(?<=[.!?])\s+/).some((s) => /\?\s*$/.test(s) || QUESTION_START.test(s.trim()));
}

const LINKERS = [
  'because', 'so', 'but', 'however', 'although', 'though', 'while', 'whereas', 'since', 'therefore', 'also', 'then', 'firstly', 'secondly', 'finally',
  'for example', 'for instance', 'as a result', 'in addition', 'on the other hand', 'for this reason', 'in the end', 'after that', 'at first', 'in fact', 'besides', 'moreover',
];
const LINKER_RE = new RegExp(`\\b(${LINKERS.join('|')})\\b`, 'gi');

export function computeMetrics(turns: MetricTurn[], bundle?: Pick<TopicBundle, 'vocabulary'>): SpeakingMetrics {
  const learner = turns.filter((t) => t.speaker === 'learner');
  const partner = turns.filter((t) => t.speaker === 'partner');
  const lw = learner.map((t) => wordCount(t.text));
  const learnerWords = lw.reduce((a, b) => a + b, 0);
  const partnerWords = partner.reduce((a, t) => a + wordCount(t.text), 0);
  // A disputed turn still counts as speaking; it only leaves out of vocabulary and linker counts,
  // where a recognition error would be blamed on the learner.
  const reliable = learner.filter((t) => !t.disputed);
  const reliableText = reliable.map((t) => t.text).join(' ').toLowerCase();
  const terms = (bundle?.vocabulary ?? []).map((v) => v.term.toLowerCase()).filter((term) => new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(reliableText));
  const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;
  return {
    learner_turns: learner.length,
    partner_turns: partner.length,
    learner_words: learnerWords,
    partner_words: partnerWords,
    talk_share: learnerWords + partnerWords ? round(learnerWords / (learnerWords + partnerWords)) : 0,
    words_per_turn: learner.length ? round(learnerWords / learner.length, 1) : 0,
    longest_turn_words: lw.length ? Math.max(...lw) : 0,
    short_turn_rate: learner.length ? round(lw.filter((n) => n <= 3).length / learner.length) : 0,
    turns_over_15_words: lw.filter((n) => n > 15).length,
    unique_words: new Set(reliable.flatMap((t) => words(t.text))).size,
    questions_asked: learner.filter((t) => isQuestion(t.text)).length,
    linkers_used: (reliableText.match(LINKER_RE) ?? []).length,
    topic_terms_used: terms,
    subtopics_covered: [...new Set(partner.map((t) => t.generation?.subtopic_id).filter((x): x is string => !!x))],
    non_english_turns: learner.filter((t) => looksNonEnglish(t.text)).length,
    disputed_turns: learner.filter((t) => t.disputed).length,
  };
}
