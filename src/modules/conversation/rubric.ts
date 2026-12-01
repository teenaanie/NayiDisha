/**
 * The rubric: dimensions, anchors, metric caps, bands and evidence rules, all as
 * data (checklist G1) so the owner can change them without a deploy. Scoring is
 * done here in code (G6): the model only proposes a 1 to 5 score per dimension,
 * the metric caps can lower it, and the weighted percent and band come from
 * integer arithmetic.
 */
import type { SpeakingMetrics } from './metrics';

export interface RubricDimension {
  id: string;
  name: string;
  weight: number;
  measures: string;
  /** What a score of 1, 2, 3, 4 and 5 looks like. */
  anchors: Record<'1' | '2' | '3' | '4' | '5', string>;
}
export type CapOp = 'lt' | 'lte' | 'gt' | 'gte' | 'eq';
export interface RubricCap { id: string; dimension_id: string; metric: string; op: CapOp; value: number; max_score: number; reason: string }
export interface RubricBand { min_percent: number; max_percent: number; label: string; description: string }
export interface Rubric {
  rubric: { id: string; version: string; title: string };
  dimensions: RubricDimension[];
  caps: RubricCap[];
  bands: RubricBand[];
  evidence_rules: {
    /** Below this many learner turns, or learner words, there is too little to judge: no score is given. */
    min_learner_turns: number;
    min_learner_words: number;
    /** A grammar or vocabulary pattern needs this many examples from different turns. */
    min_pattern_examples: number;
    /** Longest quote the evaluator may cite, in words. */
    max_quote_words: number;
  };
  report: { max_strengths: number; max_improvements: number; max_vocabulary_suggestions: number };
}

export const SCALE_MIN = 1;
export const SCALE_MAX = 5;
const ID = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const OPS: CapOp[] = ['lt', 'lte', 'gt', 'gte', 'eq'];

/** Numbers a cap may test: the numeric speaking metrics, plus the sizes of two lists. */
export const METRIC_NAMES = [
  'learner_turns', 'learner_words', 'talk_share', 'words_per_turn', 'longest_turn_words', 'short_turn_rate', 'turns_over_15_words',
  'unique_words', 'questions_asked', 'linkers_used', 'non_english_turns', 'disputed_turns', 'topic_terms_count', 'subtopics_covered_count',
] as const;

export function metricValue(m: SpeakingMetrics, name: string): number {
  if (name === 'topic_terms_count') return m.topic_terms_used.length;
  if (name === 'subtopics_covered_count') return m.subtopics_covered.length;
  return Number((m as unknown as Record<string, unknown>)[name] ?? 0);
}

export interface RubricIssue { path: string; message: string }
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function validateRubric(input: unknown): { ok: true; rubric: Rubric } | { ok: false; errors: RubricIssue[] } {
  const errors: RubricIssue[] = [];
  const err = (path: string, message: string) => errors.push({ path, message });
  const str = (path: string, v: unknown, min: number, max: number) => { if (typeof v !== 'string' || v.trim().length < min || v.trim().length > max) { err(path, `must be text of ${min}–${max} characters`); return false; } return true; };
  const int = (path: string, v: unknown, min: number, max: number) => { if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) { err(path, `must be a whole number from ${min} to ${max}`); return false; } return true; };
  const noExtra = (path: string, o: Record<string, unknown>, allowed: string[]) => { for (const k of Object.keys(o)) if (!allowed.includes(k)) err(`${path}/${k}`, 'is not a known field'); };

  if (!isObj(input)) return { ok: false, errors: [{ path: '', message: 'must be an object' }] };
  if (JSON.stringify(input).length > 100_000) return { ok: false, errors: [{ path: '', message: 'is larger than 100000 bytes' }] };
  noExtra('', input, ['rubric', 'dimensions', 'caps', 'bands', 'evidence_rules', 'report']);

  const r = input.rubric;
  if (!isObj(r)) err('/rubric', 'must be an object');
  else {
    noExtra('/rubric', r, ['id', 'version', 'title']);
    if (typeof r.id !== 'string' || !ID.test(r.id)) err('/rubric/id', 'must start with a letter and use letters, digits, _ . -');
    if (typeof r.version !== 'string' || !SEMVER.test(r.version)) err('/rubric/version', 'must look like 1.0.0');
    str('/rubric/title', r.title, 3, 80);
  }

  const dimIds = new Set<string>();
  const dims = input.dimensions;
  if (!Array.isArray(dims) || dims.length < 2 || dims.length > 12) err('/dimensions', 'must be a list of 2 to 12 dimensions');
  else dims.forEach((d, i) => {
    const at = `/dimensions/${i}`;
    if (!isObj(d)) { err(at, 'must be an object'); return; }
    noExtra(at, d, ['id', 'name', 'weight', 'measures', 'anchors']);
    if (typeof d.id !== 'string' || !ID.test(d.id)) err(`${at}/id`, 'is not a valid id'); else if (dimIds.has(d.id)) err(`${at}/id`, `"${d.id}" is used twice`); else dimIds.add(d.id);
    str(`${at}/name`, d.name, 3, 60); str(`${at}/measures`, d.measures, 10, 300); int(`${at}/weight`, d.weight, 1, 100);
    if (!isObj(d.anchors)) err(`${at}/anchors`, 'must have an entry for each score 1 to 5');
    else { noExtra(`${at}/anchors`, d.anchors, ['1', '2', '3', '4', '5']); for (let s = SCALE_MIN; s <= SCALE_MAX; s++) str(`${at}/anchors/${s}`, d.anchors[String(s)], 8, 300); }
  });

  const caps = input.caps;
  if (!Array.isArray(caps) || caps.length > 40) err('/caps', 'must be a list of at most 40 caps');
  else {
    const capIds = new Set<string>();
    caps.forEach((c, i) => {
      const at = `/caps/${i}`;
      if (!isObj(c)) { err(at, 'must be an object'); return; }
      noExtra(at, c, ['id', 'dimension_id', 'metric', 'op', 'value', 'max_score', 'reason']);
      if (typeof c.id !== 'string' || !ID.test(c.id)) err(`${at}/id`, 'is not a valid id'); else if (capIds.has(c.id)) err(`${at}/id`, `"${c.id}" is used twice`); else capIds.add(c.id);
      if (typeof c.dimension_id !== 'string' || !dimIds.has(c.dimension_id)) err(`${at}/dimension_id`, 'must name a dimension in this rubric');
      if (typeof c.metric !== 'string' || !(METRIC_NAMES as readonly string[]).includes(c.metric)) err(`${at}/metric`, `must be one of ${METRIC_NAMES.join(', ')}`);
      if (!OPS.includes(c.op as CapOp)) err(`${at}/op`, `must be one of ${OPS.join(', ')}`);
      if (typeof c.value !== 'number' || !Number.isFinite(c.value)) err(`${at}/value`, 'must be a number');
      int(`${at}/max_score`, c.max_score, SCALE_MIN, SCALE_MAX - 1);
      str(`${at}/reason`, c.reason, 5, 200);
    });
  }

  const bands = input.bands;
  if (!Array.isArray(bands) || bands.length < 2 || bands.length > 10) err('/bands', 'must be a list of 2 to 10 bands');
  else {
    let next = 0;
    bands.forEach((b, i) => {
      const at = `/bands/${i}`;
      if (!isObj(b)) { err(at, 'must be an object'); return; }
      noExtra(at, b, ['min_percent', 'max_percent', 'label', 'description']);
      str(`${at}/label`, b.label, 2, 40); str(`${at}/description`, b.description, 10, 300);
      if (int(`${at}/min_percent`, b.min_percent, 0, 100) && int(`${at}/max_percent`, b.max_percent, 0, 100)) {
        if (b.min_percent !== next) err(`${at}/min_percent`, `must be ${next}: bands must run without a gap or overlap from 0`);
        if ((b.max_percent as number) < (b.min_percent as number)) err(`${at}/max_percent`, 'must not be below min_percent');
        next = (b.max_percent as number) + 1;
      }
    });
    if (next !== 101) err('/bands', 'must end at 100 percent');
  }

  const e = input.evidence_rules;
  if (!isObj(e)) err('/evidence_rules', 'must be an object');
  else {
    noExtra('/evidence_rules', e, ['min_learner_turns', 'min_learner_words', 'min_pattern_examples', 'max_quote_words']);
    int('/evidence_rules/min_learner_turns', e.min_learner_turns, 1, 50); int('/evidence_rules/min_learner_words', e.min_learner_words, 1, 2000);
    int('/evidence_rules/min_pattern_examples', e.min_pattern_examples, 1, 10); int('/evidence_rules/max_quote_words', e.max_quote_words, 5, 100);
  }
  const rep = input.report;
  if (!isObj(rep)) err('/report', 'must be an object');
  else { noExtra('/report', rep, ['max_strengths', 'max_improvements', 'max_vocabulary_suggestions']); int('/report/max_strengths', rep.max_strengths, 1, 10); int('/report/max_improvements', rep.max_improvements, 1, 10); int('/report/max_vocabulary_suggestions', rep.max_vocabulary_suggestions, 0, 20); }

  return errors.length ? { ok: false, errors } : { ok: true, rubric: input as unknown as Rubric };
}

// ---- scoring (code, never a model) ------------------------------------------------

const test = (op: CapOp, a: number, b: number) => op === 'lt' ? a < b : op === 'lte' ? a <= b : op === 'gt' ? a > b : op === 'gte' ? a >= b : a === b;

export interface DimensionScore {
  id: string; name: string; model_score: number; score: number; max: number; weight: number;
  /** The cap that lowered the score, if any (the strictest one). */
  capped_by: { cap_id: string; reason: string; max_score: number } | null;
}
export interface ScoreResult { dimensions: DimensionScore[]; percent: number; band: { label: string; description: string } }

/**
 * Weighted percent: each dimension counts (score - 1) / 4 of its weight, so all 1s is 0% and all 5s is 100%.
 * Integer arithmetic, rounded half up, so the same input always gives the same number.
 */
export function scoreSession(rubric: Rubric, modelScores: Record<string, number>, metrics: SpeakingMetrics): ScoreResult {
  const dimensions: DimensionScore[] = rubric.dimensions.map((d) => {
    const model = modelScores[d.id];
    if (!Number.isInteger(model) || model < SCALE_MIN || model > SCALE_MAX) throw new Error(`Missing or invalid score for ${d.id}.`);
    const hit = rubric.caps.filter((c) => c.dimension_id === d.id && test(c.op, metricValue(metrics, c.metric), c.value)).sort((a, b) => a.max_score - b.max_score)[0];
    const score = hit ? Math.min(model, hit.max_score) : model;
    return { id: d.id, name: d.name, model_score: model, score, max: SCALE_MAX, weight: d.weight, capped_by: hit && score < model ? { cap_id: hit.id, reason: hit.reason, max_score: hit.max_score } : null };
  });
  return { dimensions, ...compose(rubric, dimensions) };
}

/** Weighted percent and band from final dimension scores. Integer arithmetic, rounded half up. */
function compose(rubric: Rubric, dimensions: Pick<DimensionScore, 'score' | 'weight'>[]): { percent: number; band: { label: string; description: string } } {
  const totalWeight = dimensions.reduce((a, d) => a + d.weight, 0);
  const num = 100 * dimensions.reduce((a, d) => a + d.weight * (d.score - SCALE_MIN), 0);
  const den = (SCALE_MAX - SCALE_MIN) * totalWeight;
  const percent = Math.floor((2 * num + den) / (2 * den));
  const band = rubric.bands.find((b) => percent >= b.min_percent && percent <= b.max_percent)!;
  return { percent, band: { label: band.label, description: band.description } };
}

/** A person's scores, composed the same way but with no metric caps (a measurement does not cap human judgement). */
export function scoreHuman(rubric: Rubric, scores: Record<string, number>): { percent: number; band: { label: string; description: string } } {
  const dims = rubric.dimensions.map((d) => {
    const v = scores[d.id];
    if (!Number.isInteger(v) || v < SCALE_MIN || v > SCALE_MAX) throw new Error(`Missing or invalid score for ${d.id}.`);
    return { score: v, weight: d.weight };
  });
  return compose(rubric, dims);
}
