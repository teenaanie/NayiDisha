/**
 * The evaluator: one separate model call over the frozen transcript, then strict
 * validation in code. The model proposes scores and findings; nothing it says is
 * used unless it checks out.
 *
 *   transcript + rubric + metrics -> model -> validate (quotes verbatim, learner
 *   turns only, not disputed, patterns need repeats) -> one repair -> candidate
 *
 * The evaluator never sees who the learner is, and learner words reach it only as
 * JSON data (checklist A16).
 */
import { createHash } from 'node:crypto';
import type { UsagePurpose } from '@/modules/ai-usage';
import { completeWithRetry } from '../roleplay/providers';
import type { TopicBundle } from './contracts';
import type { SpeakingMetrics } from './metrics';
import { wordCount } from './metrics';
import { ASSESS_PROMPT, ASSESS_PROMPT_ID } from './prompt-assess-v3';
import { redactForProvider } from './redact';
import { SCALE_MAX, SCALE_MIN, type Rubric } from './rubric';

export const ASSESS_PROMPT_VERSION = `${ASSESS_PROMPT_ID}@${createHash('sha256').update(ASSESS_PROMPT).digest('hex').slice(0, 12)}`;

const QUOTE = { type: 'object', properties: { turn_ref: { type: 'string' }, quote: { type: 'string' } }, required: ['turn_ref', 'quote'], additionalProperties: false };
/** The shape the assessor must return. The server validates every part again; this only helps a live model get it right the first time. */
export const ASSESS_SCHEMA = {
  type: 'object',
  properties: {
    dimensions: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, score: { type: 'integer', minimum: 1, maximum: 5 }, rationale: { type: 'string' } }, required: ['id', 'score', 'rationale'], additionalProperties: false } },
    strengths: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, turn_ref: { type: 'string' }, quote: { type: 'string' } }, required: ['text', 'turn_ref', 'quote'], additionalProperties: false } },
    improvements: { type: 'array', items: { type: 'object', properties: { dimension_id: { type: 'string' }, issue: { type: 'string' }, turn_ref: { type: 'string' }, quote: { type: 'string' }, better: { type: 'string' } }, required: ['dimension_id', 'issue', 'turn_ref', 'quote', 'better'], additionalProperties: false } },
    grammar_patterns: { type: 'array', items: { type: 'object', properties: { pattern: { type: 'string' }, explanation: { type: 'string' }, examples: { type: 'array', items: QUOTE } }, required: ['pattern', 'explanation', 'examples'], additionalProperties: false } },
    next_goal: { type: 'string' },
  },
  required: ['dimensions', 'strengths', 'improvements', 'grammar_patterns', 'next_goal'],
  additionalProperties: false,
};

export interface EvalTurn { ref: string; speaker: 'learner' | 'partner'; text: string; disputed: boolean }

export interface Candidate {
  dimensions: { id: string; score: number; rationale: string }[];
  strengths: { text: string; turn_ref: string; quote: string }[];
  improvements: { dimension_id: string; issue: string; turn_ref: string; quote: string; better: string }[];
  grammar_patterns: { pattern: string; explanation: string; examples: { turn_ref: string; quote: string }[] }[];
  next_goal: string;
}

/** Lower case, letters and digits only, single spaces: tolerant of punctuation the recogniser adds or drops. */
export const normalise = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** True when the quote's words appear in the text as a run of whole words ("go to scho" is not in "go to school"). */
export function containsWords(text: string, quote: string): boolean {
  const h = normalise(text).split(' '), n = normalise(quote).split(' ');
  if (!n.length || n.length > h.length) return false;
  for (let i = 0; i + n.length <= h.length; i++) if (n.every((w, j) => h[i + j] === w)) return true;
  return false;
}

export interface Validation { ok: boolean; candidate?: Candidate; errors: string[]; dropped: string[] }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, min: number, max: number): v is string => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;

export function validateCandidate(raw: unknown, rubric: Rubric, turns: EvalTurn[]): Validation {
  const errors: string[] = [], dropped: string[] = [];
  if (!isObj(raw)) return { ok: false, errors: ['The output must be one JSON object.'], dropped };

  const dimIds = rubric.dimensions.map((d) => d.id);
  const learner = new Map(turns.filter((t) => t.speaker === 'learner' && !t.disputed).map((t) => [t.ref, normalise(t.text)]));
  const maxWords = rubric.evidence_rules.max_quote_words;

  // A quote must be the learner's own words, from one reliable turn, as written.
  const badQuote = (ref: unknown, quote: unknown): string | null => {
    if (typeof ref !== 'string' || !learner.has(ref)) return `turn_ref "${String(ref)}" is not a reliable learner turn`;
    if (typeof quote !== 'string') return 'quote is missing';
    const n = wordCount(quote);
    if (n < 3 || n > maxWords) return `quote "${quote.slice(0, 40)}" must be 3 to ${maxWords} words`;
    if (!containsWords(learner.get(ref)!, quote)) return `quote "${quote.slice(0, 60)}" is not in ${ref} word for word`;
    return null;
  };

  // ---- dimensions: every one, exactly once, in range (fatal) -------------------------
  const seen = new Set<string>();
  const dimensions: Candidate['dimensions'] = [];
  if (!Array.isArray(raw.dimensions)) errors.push('dimensions must be a list.');
  else for (const d of raw.dimensions) {
    if (!isObj(d) || typeof d.id !== 'string' || !dimIds.includes(d.id)) { errors.push(`A dimension has an unknown id (${isObj(d) ? String(d.id).slice(0, 30) : 'not an object'}).`); continue; }
    if (seen.has(d.id)) { errors.push(`Dimension ${d.id} appears twice.`); continue; }
    seen.add(d.id);
    if (!Number.isInteger(d.score) || (d.score as number) < SCALE_MIN || (d.score as number) > SCALE_MAX) { errors.push(`Dimension ${d.id} needs a whole-number score from ${SCALE_MIN} to ${SCALE_MAX}.`); continue; }
    if (!text(d.rationale, 5, 500)) { errors.push(`Dimension ${d.id} needs a rationale of one or two sentences.`); continue; }
    dimensions.push({ id: d.id, score: d.score as number, rationale: d.rationale.trim() });
  }
  for (const id of dimIds) if (!seen.has(id)) errors.push(`Dimension ${id} is missing.`);

  // ---- findings: bad ones are dropped; having none left is fatal ---------------------
  const strengths: Candidate['strengths'] = [];
  for (const [i, s] of (Array.isArray(raw.strengths) ? raw.strengths : []).entries()) {
    const why = !isObj(s) ? 'not an object' : !text(s.text, 5, 300) ? 'text must be a sentence' : badQuote(s.turn_ref, s.quote);
    if (why) dropped.push(`strength ${i + 1}: ${why}`); else { const o = s as Record<string, string>; strengths.push({ text: o.text.trim(), turn_ref: o.turn_ref, quote: o.quote.trim() }); }
  }
  const improvements: Candidate['improvements'] = [];
  for (const [i, s] of (Array.isArray(raw.improvements) ? raw.improvements : []).entries()) {
    const why = !isObj(s) ? 'not an object' : typeof s.dimension_id !== 'string' || !dimIds.includes(s.dimension_id) ? 'unknown dimension_id'
      : !text(s.issue, 5, 300) ? 'issue must be a sentence' : !text(s.better, 3, 400) ? 'better must be an improved version'
      : normalise(String(s.better)) === normalise(String(s.quote)) ? 'better must differ from the quote'
      : /\?\s*$/.test(String(s.better).trim()) && !/\?\s*$/.test(String(s.quote).trim()) ? 'better must not turn a statement into a question' : badQuote(s.turn_ref, s.quote);
    if (why) dropped.push(`improvement ${i + 1}: ${why}`); else { const o = s as Record<string, string>; improvements.push({ dimension_id: o.dimension_id, issue: o.issue.trim(), turn_ref: o.turn_ref, quote: o.quote.trim(), better: o.better.trim() }); }
  }
  const patterns: Candidate['grammar_patterns'] = [];
  for (const [i, p] of (Array.isArray(raw.grammar_patterns) ? raw.grammar_patterns : []).entries()) {
    if (!isObj(p) || !text(p.pattern, 3, 80) || !text(p.explanation, 5, 300) || !Array.isArray(p.examples)) { dropped.push(`pattern ${i + 1}: needs pattern, explanation and examples`); continue; }
    const good = p.examples.filter((e) => isObj(e) && badQuote(e.turn_ref, e.quote) === null) as { turn_ref: string; quote: string }[];
    const distinct = new Set(good.map((e) => e.turn_ref)).size;
    if (distinct < rubric.evidence_rules.min_pattern_examples) { dropped.push(`pattern ${i + 1}: needs ${rubric.evidence_rules.min_pattern_examples} verified examples from different turns (has ${distinct})`); continue; }
    patterns.push({ pattern: p.pattern.trim(), explanation: p.explanation.trim(), examples: good.map((e) => ({ turn_ref: e.turn_ref, quote: e.quote.trim() })) });
  }
  if (!strengths.length) errors.push('Give at least one strength with a quote copied word for word from a reliable learner turn.');
  if (!improvements.length) errors.push('Give at least one improvement with a quote copied word for word from a reliable learner turn and a better version.');
  if (!text(raw.next_goal, 5, 300)) errors.push('next_goal must be one concrete sentence.');

  if (errors.length) return { ok: false, errors, dropped };
  return {
    ok: true, errors, dropped,
    candidate: {
      dimensions, next_goal: String(raw.next_goal).trim(),
      strengths: strengths.slice(0, rubric.report.max_strengths),
      improvements: improvements.slice(0, rubric.report.max_improvements),
      grammar_patterns: patterns.slice(0, 3),
    },
  };
}

export interface EvaluateInput {
  rubric: Rubric;
  bundle: TopicBundle;
  turns: EvalTurn[];
  metrics: SpeakingMetrics;
  correlation: { tenant_id: string; session_id: string };
  /** live (default), rescore for a retry, eval for the evaluation set. */
  purpose?: UsagePurpose;
}
export interface EvaluateResult { candidate: Candidate; provider: string; model: string; attempts: { provider: string; model: string; errors: string[]; dropped: string[]; raw: string }[] }

export class EvaluationRejected extends Error {
  constructor(readonly attempts: EvaluateResult['attempts'], message: string) { super(message); }
}

/** Two tries: the second is told exactly what was wrong. A provider failure is thrown for the job to retry. */
export async function evaluate(input: EvaluateInput): Promise<EvaluateResult> {
  const { rubric, bundle, turns, metrics } = input;
  const attempts: EvaluateResult['attempts'] = [];
  let rejected: string[] = [];
  for (let n = 1; n <= 2; n++) {
    const res = await completeWithRetry({
      task: 'assess_conv', template: ASSESS_PROMPT,
      data: {
        topic_json: { title: bundle.topic.title, summary: bundle.topic.summary },
        rubric_json: { dimensions: rubric.dimensions.map((d) => ({ id: d.id, name: d.name, measures: d.measures, anchors: d.anchors })), scale: { min: SCALE_MIN, max: SCALE_MAX } },
        transcript_json: turns.map((t) => ({ ref: t.ref, speaker: t.speaker, text: redactForProvider(t.text), ...(t.disputed ? { unreliable: true } : {}) })),
        metrics_json: metrics,
        vocabulary_json: bundle.vocabulary.map((v) => v.term),
        rules_json: { min_pattern_examples: rubric.evidence_rules.min_pattern_examples, max_quote_words: rubric.evidence_rules.max_quote_words, max_strengths: rubric.report.max_strengths, max_improvements: rubric.report.max_improvements },
        rejected_reasons_json: rejected,
      },
      schema: ASSESS_SCHEMA, temperature: 0.2, maxTokens: 3500, correlation: { ...input.correlation, job: 'evaluate', prompt_version: ASSESS_PROMPT_VERSION, purpose: input.purpose },
    });
    let parsed: unknown = null;
    try { parsed = JSON.parse(res.text); } catch { /* validated below */ }
    const v = validateCandidate(parsed, rubric, turns);
    attempts.push({ provider: res.provider, model: res.model, errors: v.errors, dropped: v.dropped, raw: res.text.slice(0, 20_000) });
    if (v.ok) return { candidate: v.candidate!, provider: res.provider, model: res.model, attempts };
    rejected = parsed === null ? ['The output was not valid JSON.'] : v.errors;
  }
  throw new EvaluationRejected(attempts, `The evaluator output was rejected twice: ${rejected.join(' | ').slice(0, 300)}`);
}
