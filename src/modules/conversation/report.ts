/**
 * The report a learner, their manager and operations read. Built in code from
 * validated pieces only: the score comes from `scoreSession`, every quote was
 * checked against the transcript, and internal turn refs are removed (the
 * report never mentions turn numbers).
 */
import type { TopicBundle } from './contracts';
import type { Candidate } from './evaluator';
import { metricValue, type Rubric, type ScoreResult } from './rubric';
import type { SpeakingMetrics } from './metrics';

export interface Report {
  status: 'ready' | 'insufficient_evidence';
  topic_title: string;
  rubric: { id: string; version: string; title: string };
  duration_ms: number;
  message?: string;
  result?: { percent: number; band_label: string; band_description: string };
  dimensions?: { id: string; name: string; score: number; max: number; rationale: string; measures: string; capped_reason: string | null }[];
  strengths: { text: string; quote: string }[];
  improvements: { dimension: string; issue: string; quote: string; better: string }[];
  grammar_patterns: { pattern: string; explanation: string; examples: string[] }[];
  vocabulary: { used: string[]; to_try: { term: string; example: string }[] };
  next_goal?: string;
  metrics: Record<string, number>;
  notes: string[];
}

const PUBLIC_METRICS = ['learner_turns', 'learner_words', 'words_per_turn', 'longest_turn_words', 'talk_share', 'unique_words', 'questions_asked', 'linkers_used', 'turns_over_15_words', 'subtopics_covered_count'];

function common(rubric: Rubric, bundle: TopicBundle, metrics: SpeakingMetrics, durationMs: number) {
  const notes = [
    'This level is indicative practice feedback, not a test result or a certificate.',
    'Pronunciation is not assessed. This report is based on the words recognised from your speech.',
  ];
  if (metrics.disputed_turns > 0) notes.push(`${metrics.disputed_turns === 1 ? 'One line' : `${metrics.disputed_turns} lines`} you marked as "not what I said" ${metrics.disputed_turns === 1 ? 'was' : 'were'} left out of the grammar and vocabulary findings.`);
  if (metrics.non_english_turns > 0) notes.push('Some answers were not in English. They counted as speaking time but could not be assessed.');
  return {
    topic_title: bundle.topic.title,
    rubric: { id: rubric.rubric.id, version: rubric.rubric.version, title: rubric.rubric.title },
    duration_ms: durationMs,
    metrics: Object.fromEntries(PUBLIC_METRICS.map((k) => [k, metricValue(metrics, k)])),
    notes,
  };
}

/** Too little speech to judge fairly: show what was measured, give no score. */
export function insufficientReport(rubric: Rubric, bundle: TopicBundle, metrics: SpeakingMetrics, durationMs: number): Report {
  return {
    status: 'insufficient_evidence', ...common(rubric, bundle, metrics, durationMs),
    message: 'This conversation was too short to assess fairly. Try again and aim for at least a few full answers.',
    strengths: [], improvements: [], grammar_patterns: [],
    vocabulary: { used: metrics.topic_terms_used, to_try: bundle.vocabulary.slice(0, rubric.report.max_vocabulary_suggestions) },
  };
}

export function buildReport(rubric: Rubric, bundle: TopicBundle, metrics: SpeakingMetrics, durationMs: number, candidate: Candidate, score: ScoreResult): Report {
  const byId = new Map(rubric.dimensions.map((d) => [d.id, d]));
  const rationale = new Map(candidate.dimensions.map((d) => [d.id, d.rationale]));
  const used = new Set(metrics.topic_terms_used.map((t) => t.toLowerCase()));
  return {
    status: 'ready', ...common(rubric, bundle, metrics, durationMs),
    result: { percent: score.percent, band_label: score.band.label, band_description: score.band.description },
    dimensions: score.dimensions.map((d) => ({ id: d.id, name: d.name, score: d.score, max: d.max, rationale: rationale.get(d.id) ?? '', measures: byId.get(d.id)!.measures, capped_reason: d.capped_by?.reason ?? null })),
    strengths: candidate.strengths.map((s) => ({ text: s.text, quote: s.quote })),
    improvements: candidate.improvements.map((i) => ({ dimension: byId.get(i.dimension_id)!.name, issue: i.issue, quote: i.quote, better: i.better })),
    grammar_patterns: candidate.grammar_patterns.map((p) => ({ pattern: p.pattern, explanation: p.explanation, examples: p.examples.map((e) => e.quote) })),
    vocabulary: { used: metrics.topic_terms_used, to_try: bundle.vocabulary.filter((v) => !used.has(v.term.toLowerCase())).slice(0, rubric.report.max_vocabulary_suggestions) },
    next_goal: candidate.next_goal,
  };
}
