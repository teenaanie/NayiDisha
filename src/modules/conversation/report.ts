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
  /** Fillers, repeats, pauses and pace: measured in code, never written by the model. Absent on reports made before this existed. */
  habits?: Habit[];
  notes: string[];
  /** Sentence tips, made by a separate step after the report (absent until then, and for reports made before tips existed). */
  turn_tips?: TurnTip[];
  tips_state?: 'ready' | 'failed';
  tips_prompt?: string;
}
/** A better way to say part of one learner answer. `sequence` is the turn it belongs to. */
export interface TurnTip { sequence: number; quote: string; better: string; reason: 'Grammar' | 'Word choice' | 'Clearer' | 'More natural' | 'More detail'; why: string }
export interface Habit { title: string; detail: string; tip: string; good?: boolean }

const PUBLIC_METRICS = ['learner_turns', 'learner_words', 'words_per_turn', 'longest_turn_words', 'talk_share', 'unique_words', 'questions_asked', 'linkers_used', 'turns_over_15_words', 'subtopics_covered_count',
  'filler_per_100_words', 'repeated_words', 'timed_turns', 'avg_delay_s', 'long_pauses', 'words_per_minute'];

const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** What the learner can work on beyond grammar and vocabulary. Every number is measured in code from the saved turns. */
export function speakingHabits(m: SpeakingMetrics): { habits: Habit[]; notes: string[] } {
  const habits: Habit[] = [];
  const notes: string[] = [];
  const fillers = m.hesitation_sounds + m.filler_phrases;
  if (m.learner_words >= 40) {
    if (fillers >= 3 && m.filler_per_100_words >= 2) {
      const top = m.filler_detail.slice(0, 3).map((f) => `"${f.term}" (${f.count} times)`);
      habits.push({ title: 'Filler words', detail: `About ${m.filler_per_100_words} in every 100 words were fillers${top.length ? `, mostly ${list(top)}` : ''}.`, tip: 'When you need a moment to think, stay quiet for a second instead. A short pause sounds calm and sure.' });
    } else habits.push({ title: 'Filler words', detail: 'You used very few filler words.', tip: 'Keep it up.', good: true });
  }
  if (m.repeated_words >= 2) habits.push({ title: 'Repeating a word', detail: `You said the same word twice in a row ${m.repeated_words} times${m.repeat_examples.length ? `, for example "${m.repeat_examples[0]}"` : ''}.`, tip: 'Say it once, then go on. Repeating a word is a habit you can notice and drop.' });
  if (m.opener_repeats >= 3 && m.top_opener) habits.push({ title: 'Starting every answer the same way', detail: `${m.opener_repeats} of your answers began with "${m.top_opener}".`, tip: 'Start with the answer itself. For example, say what you think, then give your reason.' });
  if (m.timed_turns >= 3) {
    if (m.avg_delay_s >= 4) habits.push({ title: 'Time before you answer', detail: `On average you waited ${m.avg_delay_s} seconds before your first word${m.long_pauses ? `, and ${m.long_pauses} answer${m.long_pauses === 1 ? '' : 's'} started after more than 5 seconds` : ''}.`, tip: 'It is fine to think. To buy time, start with a short phrase such as "Let me think" or "That is a good question".' });
    else habits.push({ title: 'Time before you answer', detail: `On average you started speaking ${m.avg_delay_s} seconds after your partner finished.`, tip: 'A quick start like this keeps the conversation flowing.', good: true });
    if (m.words_per_minute > 0) {
      const slow = m.words_per_minute < 90, fast = m.words_per_minute > 170;
      habits.push({ title: 'Pace', detail: `You spoke at about ${m.words_per_minute} words a minute. Natural conversation is roughly 110 to 160.`,
        tip: slow ? 'Try to keep going once you start a sentence. A steady rhythm matters more than speed.' : fast ? 'Slow down a little and pause between ideas so the listener can follow.' : 'This is a comfortable pace.', good: !slow && !fast });
    }
  } else notes.push('Pauses and pace were not measured, because there were too few spoken answers with timing. They are measured when you speak into the microphone.');
  if (m.learner_words >= 40) notes.push('Speech recognition often leaves out "um" and "uh", so your real number of filler sounds may be higher than shown.');
  return { habits, notes };
}

function common(rubric: Rubric, bundle: TopicBundle, metrics: SpeakingMetrics, durationMs: number) {
  const notes = [
    'This level is indicative practice feedback, not a test result or a certificate.',
    'Pronunciation is not assessed. This report is based on the words recognised from your speech.',
  ];
  if (metrics.disputed_turns > 0) notes.push(`${metrics.disputed_turns === 1 ? 'One line' : `${metrics.disputed_turns} lines`} you marked as "not what I said" ${metrics.disputed_turns === 1 ? 'was' : 'were'} left out of the grammar and vocabulary findings.`);
  if (metrics.non_english_turns > 0) notes.push('Some answers were not in English. They counted as speaking time but could not be assessed.');
  const h = speakingHabits(metrics);
  notes.push(...h.notes);
  return {
    habits: h.habits,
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
    message: 'This conversation was too short to assess fairly. Practise for at least 3 minutes and aim for a few full answers.',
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
