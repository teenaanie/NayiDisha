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
  /** Spoken learner turns: milliseconds before the first word, and from first word to last. Measured in the browser. */
  timing?: { delay_ms: number; speak_ms: number | null } | null;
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
  /** "um", "uh", "er", "hmm" the recogniser kept. Many recognisers drop them, so this can undercount. */
  hesitation_sounds: number;
  /** Stock phrases ("you know", "basically", "I mean", ...) used, all kinds together. */
  filler_phrases: number;
  /** hesitation sounds + filler phrases per 100 learner words, one decimal. */
  filler_per_100_words: number;
  /** The same word said twice in a row ("sure sure", "very very"), apart from real repeats like "had had". */
  repeated_words: number;
  /** The most turns that began with the same stock opener ("sure", "okay", "yeah", ...). */
  opener_repeats: number;
  /** The opener behind `opener_repeats` ('' when none repeats). */
  top_opener: string;
  /** What was found, most used first; only items used at least twice are listed. */
  filler_detail: { term: string; count: number }[];
  repeat_examples: string[];
  /** Spoken turns that came with timing. 0 means pace and pauses were not measured (typed answers, or a device that gave none). */
  timed_turns: number;
  /** Mean wait before the first word of a spoken answer, in seconds, one decimal (0 when not measured). */
  avg_delay_s: number;
  /** Spoken answers that started more than 5 seconds after the partner finished. */
  long_pauses: number;
  /** Words per minute over spoken answers long enough to measure (0 when not measured). */
  words_per_minute: number;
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

/** Sounds of hesitation a recogniser sometimes keeps. */
const HESITATION = new Set(['um', 'umm', 'uh', 'uhh', 'er', 'erm', 'hmm', 'hm', 'mmm', 'ah', 'ahh', 'eh']);
/** Phrases that fill a gap. Counted as whole phrases, never as parts of other words. "like" is left out on purpose:
 *  as a verb ("I like cricket") it is correct, and telling the two apart from a transcript is guesswork. */
const FILLER_PHRASES = ['you know', 'i mean', 'kind of', 'sort of', 'basically', 'actually', 'literally', 'honestly', 'obviously', 'you see', 'or something', 'and all', 'and stuff', 'whatever'];
const FILLER_RE = new RegExp(`\\b(${FILLER_PHRASES.join('|')})\\b`, 'gi');
const OPENERS = new Set(['sure', 'okay', 'ok', 'yeah', 'yes', 'so', 'well', 'right', 'actually', 'basically']);
/** Two in a row that are real English. */
const REAL_REPEATS = new Set(['had', 'that', 'is', 'do', 'was']);
const LONG_PAUSE_MS = 5000;

function habits(learner: MetricTurn[], reliable: MetricTurn[], learnerWords: number) {
  const counts = new Map<string, number>();
  const add = (t: string, n = 1) => counts.set(t, (counts.get(t) ?? 0) + n);
  let hesitation = 0, phrases = 0, repeated = 0;
  const examples: string[] = [];
  const openers = new Map<string, number>();
  for (const t of reliable) {
    const w = words(t.text);
    for (const x of w) if (HESITATION.has(x)) { hesitation++; add(x); }
    for (const m of t.text.toLowerCase().matchAll(FILLER_RE)) { phrases++; add(m[1]); }
    for (let i = 1; i < w.length; i++) {
      if (w[i] === w[i - 1] && !HESITATION.has(w[i]) && !REAL_REPEATS.has(w[i]) && /^[a-z']+$/.test(w[i])) {
        repeated++;
        if (examples.length < 3 && !examples.includes(`${w[i]} ${w[i]}`)) examples.push(`${w[i]} ${w[i]}`);
      }
    }
    if (w.length && OPENERS.has(w[0])) openers.set(w[0], (openers.get(w[0]) ?? 0) + 1);
  }
  const detail = [...counts.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([term, count]) => ({ term, count }));
  return {
    hesitation_sounds: hesitation, filler_phrases: phrases, repeated_words: repeated, repeat_examples: examples, filler_detail: detail,
    filler_per_100_words: learnerWords ? Math.round(((hesitation + phrases) / learnerWords) * 1000) / 10 : 0,
    opener_repeats: openers.size ? Math.max(...openers.values()) : 0,
    top_opener: openers.size ? [...openers.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0] : '',
  };
}

/** Pace and pauses from the browser's timing of spoken answers. Everything is 0 when nothing was timed. */
function pacing(learner: MetricTurn[]) {
  const timed = learner.filter((t) => t.timing && Number.isFinite(t.timing.delay_ms));
  const delays = timed.map((t) => t.timing!.delay_ms);
  // Words per minute only from answers long enough to time fairly: at least 2 seconds and 5 words.
  const measurable = timed.filter((t) => (t.timing!.speak_ms ?? 0) >= 2000 && wordCount(t.text) >= 5);
  const ms = measurable.reduce((a, t) => a + t.timing!.speak_ms!, 0);
  const w = measurable.reduce((a, t) => a + wordCount(t.text), 0);
  return {
    timed_turns: timed.length,
    avg_delay_s: delays.length ? Math.round((delays.reduce((a, b) => a + b, 0) / delays.length) / 100) / 10 : 0,
    long_pauses: delays.filter((d) => d > LONG_PAUSE_MS).length,
    words_per_minute: ms ? Math.round((w / ms) * 60_000) : 0,
  };
}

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
  const terms = (bundle?.vocabulary ?? []).filter((v) => new RegExp(`\\b${v.term.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(reliableText)).map((v) => v.term);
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
    ...habits(learner, reliable, reliable.reduce((a, t) => a + wordCount(t.text), 0)),
    ...pacing(learner),
  };
}
