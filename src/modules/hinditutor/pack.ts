/**
 * A day-pack: one Hindi lesson, as data. A new day is a JSON file, a review and a publish, never a deploy.
 * Every line the coach may say about the lesson is written here (Devanagari, Roman Hindi, English), so a Hindi speaker can
 * check them once; the model only adds a short friendly acknowledgement around them.
 */
export interface Trio { hindi: string; roman: string; english: string }
export type StepKind = 'greet' | 'teach' | 'reuse' | 'invite' | 'close';
export interface Step {
  id: string;
  kind: StepKind;
  /** What the coach says to start this step. `{name}` becomes the child's name. */
  ask: Trio;
  /** What counts as an answer. Absent for the goodbye. */
  expect?: { mode: 'any' | 'phrase'; groups?: string[][]; partial?: string[]; min_words?: number };
  /** Two answers she can pick from (second rung of the hint ladder). */
  choices?: [Trio, Trio];
  /** A sentence starter (third rung). */
  starter?: Trio;
  /** The full sentence to model (last rung). May hold ___ where her own word goes. */
  model?: Trio;
}
export interface DayPack {
  pack: { id: string; version: string; day: number; title: string; goal: string; situation: string; evidence: string };
  persona: { name: string; style: string };
  phrases: { id: string; hindi: string; roman: string; english: string }[];
  /** Words to choose from before the session (Days 3 and 5), shown with all three forms. */
  words?: Trio[];
  /** Short acknowledgements, used when the model is not asked or fails. */
  acks: Trio[];
  steps: Step[];
  report: { today_i_can: string; try_again: Trio; parent_activity: string; next_default: string };
  guardrails: string[];
}

export interface PackError { path: string; message: string }
const ID = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
export const MAX_PACK_BYTES = 80_000;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const DEVANAGARI = /[ऀ-ॿ]/;

export function validateDayPack(input: unknown): { ok: true; pack: DayPack } | { ok: false; errors: PackError[] } {
  const errors: PackError[] = [];
  const err = (path: string, message: string) => errors.push({ path, message });
  const str = (path: string, v: unknown, min: number, max: number): v is string => {
    if (typeof v !== 'string') { err(path, 'must be text'); return false; }
    const n = v.trim().length;
    if (n < min || n > max) { err(path, `must be ${min}–${max} characters (it is ${n})`); return false; }
    return true;
  };
  const trio = (path: string, v: unknown, needHindi = true) => {
    if (!isObj(v)) { err(path, 'must have hindi, roman and english'); return; }
    if (str(`${path}/hindi`, v.hindi, 1, 240) && needHindi && !DEVANAGARI.test(v.hindi as string)) err(`${path}/hindi`, 'must be written in Devanagari');
    str(`${path}/roman`, v.roman, 1, 240); str(`${path}/english`, v.english, 1, 240);
  };
  const noExtra = (path: string, o: Record<string, unknown>, allowed: string[]) => { for (const k of Object.keys(o)) if (!allowed.includes(k)) err(`${path}/${k}`, 'is not a known field'); };

  if (!isObj(input)) return { ok: false, errors: [{ path: '', message: 'must be an object' }] };
  if (JSON.stringify(input).length > MAX_PACK_BYTES) return { ok: false, errors: [{ path: '', message: `is larger than ${MAX_PACK_BYTES} bytes` }] };
  noExtra('', input, ['pack', 'persona', 'phrases', 'words', 'acks', 'steps', 'report', 'guardrails']);

  const p = input.pack;
  if (!isObj(p)) err('/pack', 'must be an object');
  else {
    noExtra('/pack', p, ['id', 'version', 'day', 'title', 'goal', 'situation', 'evidence']);
    if (typeof p.id !== 'string' || !ID.test(p.id)) err('/pack/id', 'must start with a letter and use letters, digits, _ . - (max 64)');
    if (typeof p.version !== 'string' || !SEMVER.test(p.version)) err('/pack/version', 'must look like 1.0.0');
    if (!Number.isInteger(p.day) || (p.day as number) < 1 || (p.day as number) > 365) err('/pack/day', 'must be a whole number from 1 to 365');
    str('/pack/title', p.title, 3, 80); str('/pack/goal', p.goal, 10, 300); str('/pack/situation', p.situation, 5, 300); str('/pack/evidence', p.evidence, 10, 400);
  }
  const per = input.persona;
  if (!isObj(per)) err('/persona', 'must be an object'); else { noExtra('/persona', per, ['name', 'style']); str('/persona/name', per.name, 2, 30); str('/persona/style', per.style, 10, 300); }

  const phrases = input.phrases;
  const phraseIds = new Set<string>();
  if (!Array.isArray(phrases) || phrases.length < 1 || phrases.length > 8) err('/phrases', 'must be a list of 1 to 8 phrases');
  else phrases.forEach((x, i) => {
    const at = `/phrases/${i}`;
    if (!isObj(x)) { err(at, 'must be an object'); return; }
    noExtra(at, x, ['id', 'hindi', 'roman', 'english']);
    if (typeof x.id !== 'string' || !ID.test(x.id)) err(`${at}/id`, 'is not a valid id'); else if (phraseIds.has(x.id)) err(`${at}/id`, `"${x.id}" is used twice`); else phraseIds.add(x.id);
    trio(at, x);
  });
  if (input.words !== undefined) {
    if (!Array.isArray(input.words) || input.words.length > 6) err('/words', 'must be a list of at most 6 words');
    else input.words.forEach((w, i) => trio(`/words/${i}`, w));
  }
  if (!Array.isArray(input.acks) || input.acks.length < 2 || input.acks.length > 8) err('/acks', 'must be a list of 2 to 8 short acknowledgements');
  else input.acks.forEach((a, i) => { trio(`/acks/${i}`, a); if (isObj(a) && typeof a.hindi === 'string' && a.hindi.includes('?')) err(`/acks/${i}/hindi`, 'must not ask a question'); });

  const steps = input.steps;
  if (!Array.isArray(steps) || steps.length < 4 || steps.length > 8) err('/steps', 'must be a list of 4 to 8 steps');
  else {
    const seen = new Set<string>();
    steps.forEach((s, i) => {
      const at = `/steps/${i}`;
      if (!isObj(s)) { err(at, 'must be an object'); return; }
      noExtra(at, s, ['id', 'kind', 'ask', 'expect', 'choices', 'starter', 'model']);
      if (typeof s.id !== 'string' || !ID.test(s.id)) err(`${at}/id`, 'is not a valid id'); else if (seen.has(s.id)) err(`${at}/id`, `"${s.id}" is used twice`); else seen.add(s.id);
      if (!['greet', 'teach', 'reuse', 'invite', 'close'].includes(String(s.kind))) err(`${at}/kind`, 'must be greet, teach, reuse, invite or close');
      trio(`${at}/ask`, s.ask);
      if (s.kind === 'close') { if (i !== steps.length - 1) err(`${at}/kind`, 'the goodbye must be the last step'); return; }
      const e = s.expect;
      if (!isObj(e)) err(`${at}/expect`, 'must say what counts as an answer'); else {
        noExtra(`${at}/expect`, e, ['mode', 'groups', 'partial', 'min_words']);
        if (e.min_words !== undefined && !(typeof e.min_words === 'number' && Number.isInteger(e.min_words) && e.min_words >= 2 && e.min_words <= 20)) err(`${at}/expect/min_words`, 'must be a whole number from 2 to 20');
        if (e.mode !== 'any' && e.mode !== 'phrase') err(`${at}/expect/mode`, 'must be any or phrase');
        if (e.mode === 'phrase') {
          if (!Array.isArray(e.groups) || e.groups.length < 1 || !e.groups.every((g) => Array.isArray(g) && g.length >= 1 && g.every((a) => typeof a === 'string' && a.trim()))) err(`${at}/expect/groups`, 'phrase answers need groups of words (each group is alternatives)');
        }
      }
      if (s.kind !== 'greet') {
        if (s.model === undefined) err(`${at}/model`, 'needs the full sentence to model');
        if (s.starter === undefined) err(`${at}/starter`, 'needs a sentence starter');
      }
      if (s.model !== undefined) trio(`${at}/model`, s.model);
      if (s.starter !== undefined) trio(`${at}/starter`, s.starter);
      if (s.choices !== undefined) { if (!Array.isArray(s.choices) || s.choices.length !== 2) err(`${at}/choices`, 'must be exactly two choices'); else s.choices.forEach((c, j) => trio(`${at}/choices/${j}`, c)); }
    });
    if (isObj(steps[steps.length - 1]) && (steps[steps.length - 1] as Record<string, unknown>).kind !== 'close') err(`/steps/${steps.length - 1}`, 'the last step must be the goodbye (kind close)');
  }
  const r = input.report;
  if (!isObj(r)) err('/report', 'must be an object');
  else { noExtra('/report', r, ['today_i_can', 'try_again', 'parent_activity', 'next_default']); str('/report/today_i_can', r.today_i_can, 10, 200); trio('/report/try_again', r.try_again); str('/report/parent_activity', r.parent_activity, 10, 300); str('/report/next_default', r.next_default, 10, 300); }
  const g = input.guardrails;
  if (!Array.isArray(g) || g.length < 1 || g.length > 12) err('/guardrails', 'must be a list of 1 to 12 rules'); else g.forEach((x, i) => str(`/guardrails/${i}`, x, 5, 200));

  return errors.length ? { ok: false, errors } : { ok: true, pack: input as unknown as DayPack };
}
