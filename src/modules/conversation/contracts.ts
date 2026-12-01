/**
 * Topic bundle: the curated subject matter for one conversation topic
 * (docs/conversation, "Topic packs"). Content is data: a new topic is a JSON
 * file, a review and a publish, never a deploy.
 *
 * The validator is hand-written (no schema library) because the shape is small
 * and every message has to say which field is wrong and why.
 */

export type Level = 'A2' | 'B1' | 'B2' | 'C1';
export const LEVELS: readonly Level[] = ['A2', 'B1', 'B2', 'C1'];

export interface Subtopic {
  id: string;
  title: string;
  /** The question the partner asks when the conversation reaches this sub-topic. */
  ask: string;
  /** Easier or deeper follow-ups, used in order. */
  follow_ups: string[];
  /** Things the partner may say about the sub-topic. */
  talking_points?: string[];
}

export interface TopicBundle {
  topic: {
    id: string;
    version: string;
    title: string;
    category: string;
    level_min: Level;
    level_max: Level;
    summary: string;
    learner_brief: string;
    target_minutes: number;
  };
  persona: { name: string; style: string };
  /** The partner's first line. */
  opening: string;
  /** The question the partner asks when time is nearly up. */
  closing: string;
  subtopics: Subtopic[];
  /** Words and phrases the report suggests; the metrics count how many the learner used. */
  vocabulary: { term: string; example: string }[];
  guardrails: string[];
}

export interface BundleError { path: string; message: string }

const ID = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
export const MAX_BUNDLE_BYTES = 100_000;

const oneQuestion = (v: unknown) => typeof v === 'string' && (v.match(/\?/g) ?? []).length === 1;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function validateTopicBundle(input: unknown): { ok: true; bundle: TopicBundle } | { ok: false; errors: BundleError[] } {
  const errors: BundleError[] = [];
  const err = (path: string, message: string) => errors.push({ path, message });
  const str = (path: string, v: unknown, min: number, max: number): v is string => {
    if (typeof v !== 'string') { err(path, 'must be text'); return false; }
    const n = v.trim().length;
    if (n < min || n > max) { err(path, `must be ${min}–${max} characters (it is ${n})`); return false; }
    return true;
  };
  const noExtra = (path: string, o: Record<string, unknown>, allowed: string[]) => {
    for (const k of Object.keys(o)) if (!allowed.includes(k)) err(`${path}/${k}`, 'is not a known field');
  };

  if (!isObj(input)) return { ok: false, errors: [{ path: '', message: 'must be an object' }] };
  if (JSON.stringify(input).length > MAX_BUNDLE_BYTES) return { ok: false, errors: [{ path: '', message: `is larger than ${MAX_BUNDLE_BYTES} bytes` }] };
  noExtra('', input, ['topic', 'persona', 'opening', 'closing', 'subtopics', 'vocabulary', 'guardrails']);

  const t = input.topic;
  if (!isObj(t)) err('/topic', 'must be an object');
  else {
    noExtra('/topic', t, ['id', 'version', 'title', 'category', 'level_min', 'level_max', 'summary', 'learner_brief', 'target_minutes']);
    if (typeof t.id !== 'string' || !ID.test(t.id)) err('/topic/id', 'must start with a letter and use letters, digits, _ . - (max 64)');
    if (typeof t.version !== 'string' || !SEMVER.test(t.version)) err('/topic/version', 'must look like 1.0.0');
    str('/topic/title', t.title, 3, 80);
    str('/topic/category', t.category, 2, 40);
    str('/topic/summary', t.summary, 10, 240);
    str('/topic/learner_brief', t.learner_brief, 20, 600);
    const lo = LEVELS.indexOf(t.level_min as Level), hi = LEVELS.indexOf(t.level_max as Level);
    if (lo < 0) err('/topic/level_min', `must be one of ${LEVELS.join(', ')}`);
    if (hi < 0) err('/topic/level_max', `must be one of ${LEVELS.join(', ')}`);
    if (lo >= 0 && hi >= 0 && lo > hi) err('/topic/level_max', 'must not be lower than level_min');
    if (!Number.isInteger(t.target_minutes) || (t.target_minutes as number) < 5 || (t.target_minutes as number) > 30) err('/topic/target_minutes', 'must be a whole number from 5 to 30');
  }

  const p = input.persona;
  if (!isObj(p)) err('/persona', 'must be an object');
  else { noExtra('/persona', p, ['name', 'style']); str('/persona/name', p.name, 2, 30); str('/persona/style', p.style, 10, 300); }

  if (str('/opening', input.opening, 10, 300) && !input.opening.includes('?')) err('/opening', 'must end with a question so the learner knows what to answer');
  if (str('/closing', input.closing, 10, 300) && !oneQuestion(input.closing)) err('/closing', 'must be one question (exactly one question mark)');

  const subs = input.subtopics;
  if (!Array.isArray(subs) || subs.length < 3 || subs.length > 10) err('/subtopics', 'must be a list of 3 to 10 sub-topics');
  else {
    const seen = new Set<string>();
    subs.forEach((s, i) => {
      const at = `/subtopics/${i}`;
      if (!isObj(s)) { err(at, 'must be an object'); return; }
      noExtra(at, s, ['id', 'title', 'ask', 'follow_ups', 'talking_points']);
      if (typeof s.id !== 'string' || !ID.test(s.id)) err(`${at}/id`, 'is not a valid id');
      else if (seen.has(s.id)) err(`${at}/id`, `"${s.id}" is used twice`); else seen.add(s.id);
      str(`${at}/title`, s.title, 3, 80);
      if (str(`${at}/ask`, s.ask, 8, 240) && !oneQuestion(s.ask)) err(`${at}/ask`, 'must be one question (exactly one question mark)');
      if (!Array.isArray(s.follow_ups) || s.follow_ups.length < 1 || s.follow_ups.length > 6) err(`${at}/follow_ups`, 'must be a list of 1 to 6 questions');
      else s.follow_ups.forEach((q, j) => { if (str(`${at}/follow_ups/${j}`, q, 8, 240) && !oneQuestion(q)) err(`${at}/follow_ups/${j}`, 'must be one question (exactly one question mark)'); });
      if (s.talking_points !== undefined) {
        if (!Array.isArray(s.talking_points) || s.talking_points.length > 8) err(`${at}/talking_points`, 'must be a list of at most 8 points');
        else s.talking_points.forEach((q, j) => str(`${at}/talking_points/${j}`, q, 5, 240));
      }
    });
  }

  const vocab = input.vocabulary;
  if (!Array.isArray(vocab) || vocab.length < 5 || vocab.length > 40) err('/vocabulary', 'must be a list of 5 to 40 entries');
  else vocab.forEach((v, i) => {
    if (!isObj(v)) { err(`/vocabulary/${i}`, 'must be an object'); return; }
    noExtra(`/vocabulary/${i}`, v, ['term', 'example']);
    str(`/vocabulary/${i}/term`, v.term, 2, 40); str(`/vocabulary/${i}/example`, v.example, 8, 200);
  });

  const g = input.guardrails;
  if (!Array.isArray(g) || g.length < 1 || g.length > 20) err('/guardrails', 'must be a list of 1 to 20 rules');
  else g.forEach((x, i) => str(`/guardrails/${i}`, x, 5, 200));

  return errors.length ? { ok: false, errors } : { ok: true, bundle: input as unknown as TopicBundle };
}
