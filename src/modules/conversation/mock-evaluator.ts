/**
 * The offline evaluator. Deterministic and clearly not a language model: it
 * turns the speaking measurements into scores and quotes real words from the
 * transcript, so the whole pipeline (validation, scoring, report) can be tested
 * without credentials. Its quality says nothing about a live model's.
 */
import type { SpeakingMetrics } from './metrics';
import { wordCount } from './metrics';

interface MockData {
  rubric_json: { dimensions: { id: string }[] };
  transcript_json: { ref: string; speaker: string; text: string; unreliable?: boolean }[];
  metrics_json: SpeakingMetrics;
  vocabulary_json: string[];
}

const band = (v: number, cuts: number[]) => 1 + cuts.filter((c) => v >= c).length;   // cuts ascending; result 1..cuts.length+1

/** The first `n` words of a turn, exactly as written (keeps the original spacing and case). */
export function firstWords(text: string, n: number): string {
  const m = text.trim().match(new RegExp(`^(\\S+\\s+){0,${n - 1}}\\S+`));
  return (m ? m[0] : text).replace(/[.,;:!?]+$/, '');
}

export function mockEvaluator(d: MockData): string {
  const m = d.metrics_json;
  const by: Record<string, number> = {
    fluency: band(m.words_per_turn, [5, 8, 14, 22]),
    vocabulary: band(m.unique_words, [30, 50, 90, 140]),
    grammar: Math.min(4, Math.max(2, band(m.words_per_turn, [5, 8, 14, 22]))),
    coherence: band(m.linkers_used, [1, 3, 6, 10]),
    interaction: band(m.questions_asked, [1, 2, 3, 5]),
    depth: band(m.turns_over_15_words, [1, 2, 4, 7]),
  };
  const dimensions = d.rubric_json.dimensions.map((x) => ({ id: x.id, score: by[x.id] ?? 3, rationale: `Offline assessment from the speaking measurements for ${x.id}.` }));
  const usable = d.transcript_json.filter((t) => t.speaker === 'learner' && !t.unreliable && wordCount(t.text) >= 3);
  const longest = [...usable].sort((a, b) => wordCount(b.text) - wordCount(a.text))[0];
  const shortest = [...usable].sort((a, b) => wordCount(a.text) - wordCount(b.text))[0];
  const strengths = longest ? [{ text: 'You kept going and gave a full answer here.', turn_ref: longest.ref, quote: firstWords(longest.text, 8) }] : [];
  const improvements = shortest ? [{
    dimension_id: 'depth', issue: 'Add a reason or an example after your main point.', turn_ref: shortest.ref,
    quote: firstWords(shortest.text, 8), better: `${firstWords(shortest.text, 8)}, and I will explain why`,
  }] : [];
  return JSON.stringify({ dimensions, strengths, improvements, grammar_patterns: [], next_goal: 'Next time, give one example after each main point you make.' });
}

/** The offline tips step: one tip on the first long answer, built from its own words so it passes validation. Not a language model. */
export function mockTips(d: { transcript_json: { ref: string; speaker: string; text: string; unreliable?: boolean }[]; rules_json: { min_words_in_a_turn: number } }): string {
  const t = d.transcript_json.find((x) => x.speaker === 'learner' && !x.unreliable && wordCount(x.text) >= d.rules_json.min_words_in_a_turn);
  if (!t) return JSON.stringify({ tips: [] });
  const quote = firstWords(t.text, 8);
  return JSON.stringify({ tips: [{ turn_ref: t.ref, quote, better: `${quote}, for example`, reason: 'More detail', why: 'Add a short example after your main point.' }] });
}
