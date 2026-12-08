/**
 * A quiz pack: the questions of one school lesson, as data. Like a day-pack, every line Didi may say (the question, the right
 * answer, the hints) is written here in Devanagari, Roman Hindi and English, so a Hindi reader checks them once; the model is only
 * ever asked which of the written "key ideas" a child's answer supports, never to write the Hindi that is shown.
 *
 * Question kinds: open (a spoken or typed answer, matched to key ideas), tick (pick one of the options), talk (no right answer).
 */
import type { Trio } from './pack';

export type { Trio };
export type Section = 'oral' | 'written' | 'tick' | 'words' | 'talk';
export interface Idea {
  id: string;
  /** The idea in three forms, shown when she covered it or missed it. */
  say: Trio;
  /** Every group must have at least one alternative in her answer (Hindi, Roman or English wording). */
  groups: string[][];
}
interface Base { id: string; section: Section; ask: Trio }
export interface OpenQuestion extends Base {
  kind: 'open';
  /** The right answer, in three forms. */
  model: Trio;
  ideas: Idea[];
  /** How many ideas make it "got it" (default: all). */
  need?: number;
  /** Ideas that must be among them. */
  must?: string[];
  /** Shown on the one retry. Without it there is no retry. */
  hint?: Trio;
}
export interface TickQuestion extends Base {
  kind: 'tick';
  options: { say: Trio; groups: string[][] }[];
  correct: number;
  model: Trio;
}
export interface TalkQuestion extends Base { kind: 'talk' }
export type Question = OpenQuestion | TickQuestion | TalkQuestion;
export interface QuizPack {
  pack: { id: string; version: string; title: string; title_english: string; subject: string; source: string; summary: Trio };
  persona: { name: string };
  acks: { got: Trio[]; part: Trio[]; not_yet: Trio[]; talk: Trio[] };
  questions: Question[];
}

export interface QuizPackError { path: string; message: string }
const ID = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const DEVANAGARI = /[ऀ-ॿ]/;
export const MAX_QUIZ_BYTES = 120_000;
export const MAX_QUESTIONS = 60;
const SECTIONS: Section[] = ['oral', 'written', 'tick', 'words', 'talk'];
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function validateQuizPack(input: unknown): { ok: true; pack: QuizPack } | { ok: false; errors: QuizPackError[] } {
  const errors: QuizPackError[] = [];
  const err = (path: string, message: string) => errors.push({ path, message });
  const str = (path: string, v: unknown, min: number, max: number): v is string => {
    if (typeof v !== 'string') { err(path, 'must be text'); return false; }
    const n = v.trim().length;
    if (n < min || n > max) { err(path, `must be ${min}–${max} characters (it is ${n})`); return false; }
    return true;
  };
  const trio = (path: string, v: unknown, max = 700) => {
    if (!isObj(v)) { err(path, 'must have hindi, roman and english'); return; }
    if (str(`${path}/hindi`, v.hindi, 1, max) && !DEVANAGARI.test(v.hindi as string)) err(`${path}/hindi`, 'must be written in Devanagari');
    str(`${path}/roman`, v.roman, 1, max); str(`${path}/english`, v.english, 1, max);
  };
  const groups = (path: string, v: unknown) => {
    if (!Array.isArray(v) || v.length < 1 || v.length > 4) { err(path, 'must be 1–4 groups of accepted wordings'); return; }
    v.forEach((g, i) => {
      if (!Array.isArray(g) || g.length < 1 || g.length > 60) { err(`${path}/${i}`, 'must be 1–60 accepted wordings'); return; }
      g.forEach((w, j) => str(`${path}/${i}/${j}`, w, 1, 60));
    });
  };
  const noExtra = (path: string, o: Record<string, unknown>, allowed: string[]) => { for (const k of Object.keys(o)) if (!allowed.includes(k)) err(`${path}/${k}`, 'is not a known field'); };

  if (!isObj(input)) return { ok: false, errors: [{ path: '', message: 'must be an object' }] };
  if (JSON.stringify(input).length > MAX_QUIZ_BYTES) return { ok: false, errors: [{ path: '', message: `is larger than ${MAX_QUIZ_BYTES} bytes` }] };
  noExtra('', input, ['pack', 'persona', 'acks', 'questions']);

  const p = input.pack;
  if (!isObj(p)) err('/pack', 'is required');
  else {
    noExtra('/pack', p, ['id', 'version', 'title', 'title_english', 'subject', 'source', 'summary']);
    if (!ID.test(String(p.id ?? ''))) err('/pack/id', 'must start with a letter and use only letters, digits, . _ -');
    if (!SEMVER.test(String(p.version ?? ''))) err('/pack/version', 'must look like 1.0.0');
    if (str('/pack/title', p.title, 1, 120) && !DEVANAGARI.test(p.title as string)) err('/pack/title', 'must be written in Devanagari');
    str('/pack/title_english', p.title_english, 1, 120); str('/pack/subject', p.subject, 1, 60); str('/pack/source', p.source, 1, 500);
    trio('/pack/summary', p.summary);
  }
  if (!isObj(input.persona) || !str('/persona/name', input.persona.name, 1, 40)) err('/persona/name', 'is required');
  const a = input.acks;
  if (!isObj(a)) err('/acks', 'is required');
  else {
    noExtra('/acks', a, ['got', 'part', 'not_yet', 'talk']);
    for (const k of ['got', 'part', 'not_yet', 'talk'] as const) {
      const list = a[k];
      if (!Array.isArray(list) || list.length < 1 || list.length > 10) err(`/acks/${k}`, 'must be 1–10 short lines');
      else list.forEach((t, i) => trio(`/acks/${k}/${i}`, t, 160));
    }
  }

  const qs = input.questions;
  if (!Array.isArray(qs) || qs.length < 1 || qs.length > MAX_QUESTIONS) err('/questions', `must be 1–${MAX_QUESTIONS} questions`);
  else {
    const seen = new Set<string>();
    qs.forEach((q, i) => {
      const at = `/questions/${i}`;
      if (!isObj(q)) { err(at, 'must be an object'); return; }
      if (!ID.test(String(q.id ?? ''))) err(`${at}/id`, 'must start with a letter and use only letters, digits, . _ -');
      else if (seen.has(q.id as string)) err(`${at}/id`, 'is used twice'); else seen.add(q.id as string);
      if (!SECTIONS.includes(q.section as Section)) err(`${at}/section`, `must be one of ${SECTIONS.join(', ')}`);
      trio(`${at}/ask`, q.ask, 300);
      if (q.kind === 'open') {
        noExtra(at, q, ['id', 'kind', 'section', 'ask', 'model', 'ideas', 'need', 'must', 'hint']);
        trio(`${at}/model`, q.model);
        if (q.hint !== undefined) trio(`${at}/hint`, q.hint, 300);
        const ideas = q.ideas;
        if (!Array.isArray(ideas) || ideas.length < 1 || ideas.length > 8) err(`${at}/ideas`, 'must be 1–8 key ideas');
        else {
          const ids = new Set<string>();
          ideas.forEach((d, j) => {
            const dp = `${at}/ideas/${j}`;
            if (!isObj(d)) { err(dp, 'must be an object'); return; }
            noExtra(dp, d, ['id', 'say', 'groups']);
            if (!ID.test(String(d.id ?? ''))) err(`${dp}/id`, 'must start with a letter and use only letters, digits, . _ -');
            else if (ids.has(d.id as string)) err(`${dp}/id`, 'is used twice'); else ids.add(d.id as string);
            trio(`${dp}/say`, d.say, 240); groups(`${dp}/groups`, d.groups);
          });
          if (q.need !== undefined && (!Number.isInteger(q.need) || (q.need as number) < 1 || (q.need as number) > ideas.length)) err(`${at}/need`, 'must be a whole number from 1 to the number of ideas');
          if (q.must !== undefined) {
            if (!Array.isArray(q.must) || (q.must as unknown[]).some((m) => !ids.has(String(m)))) err(`${at}/must`, 'must list ids of this question\'s ideas');
          }
        }
      } else if (q.kind === 'tick') {
        noExtra(at, q, ['id', 'kind', 'section', 'ask', 'options', 'correct', 'model']);
        trio(`${at}/model`, q.model);
        const o = q.options;
        if (!Array.isArray(o) || o.length < 2 || o.length > 5) err(`${at}/options`, 'must be 2–5 options');
        else {
          o.forEach((x, j) => { if (!isObj(x)) { err(`${at}/options/${j}`, 'must be an object'); return; } noExtra(`${at}/options/${j}`, x, ['say', 'groups']); trio(`${at}/options/${j}/say`, x.say, 160); groups(`${at}/options/${j}/groups`, x.groups); });
          if (!Number.isInteger(q.correct) || (q.correct as number) < 0 || (q.correct as number) >= o.length) err(`${at}/correct`, 'must be the number of the right option');
        }
      } else if (q.kind === 'talk') {
        noExtra(at, q, ['id', 'kind', 'section', 'ask']);
      } else err(`${at}/kind`, 'must be open, tick or talk');
    });
  }
  return errors.length ? { ok: false, errors } : { ok: true, pack: input as unknown as QuizPack };
}
