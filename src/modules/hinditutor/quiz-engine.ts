/**
 * The quiz engine: pure code, no model and no database. Given the pack and where the child is, it says what the next question is
 * and what an answer earned. A model may only add key ideas it finds in her answer (see quiz-grader.ts); the status, the order, the
 * retry and the revisit round are decided here, so they are the same every time and easy to test.
 *
 *   per question (open): answer -> key ideas found -> got it / part of it / not yet
 *     part of it on the first try and a hint exists -> one retry with the hint; otherwise the right answer is shown and she moves on
 *   at the end, anything not "got it" comes round once more (the revisit round); the first attempt is always kept for the report
 */
import { classify, norm } from './text';
import type { Idea, OpenQuestion, Question, QuizPack, TickQuestion, Trio } from './quiz-pack';

export type Status = 'got' | 'part' | 'not_yet' | 'talked' | 'skipped';
export interface QResult {
  /** The latest result (the revisit round can improve it). */
  status: Status;
  /** Idea ids she covered (open questions). */
  covered: string[];
  /** The option she picked (tick questions). */
  picked: number | null;
  /** Her words on the last try. */
  text: string;
  /** The result of her first pass, never changed afterwards. */
  first: Status;
}
export interface QuizState {
  version: number;
  order: string[];
  index: number;
  /** 0 = the first pass; 1 = the revisit round. */
  round: 0 | 1;
  /** Tries so far on the current question (1 means the retry is on offer). */
  tries: number;
  results: Record<string, QResult>;
  over: boolean;
}
export const startQuiz = (pack: QuizPack): QuizState => ({ version: 0, order: pack.questions.map((q) => q.id), index: 0, round: 0, tries: 0, results: {}, over: false });

const RANK: Record<Status, number> = { got: 3, talked: 3, part: 2, not_yet: 1, skipped: 0 };
const missedStatus = (s: Status) => s === 'part' || s === 'not_yet' || s === 'skipped';
export const questionById = (pack: QuizPack, id: string): Question | undefined => pack.questions.find((q) => q.id === id);
export const currentQuestion = (pack: QuizPack, st: QuizState): Question | undefined => (st.over ? undefined : questionById(pack, st.order[st.index]));

/** The key ideas of an open question that her words contain (Hindi, Roman or English wording; whole words, spelling-forgiving). */
export function matchIdeas(text: string, q: OpenQuestion): string[] {
  if (!norm(text)) return [];
  return q.ideas.filter((d) => classify(text, { mode: 'phrase', groups: d.groups }) === 'full').map((d) => d.id);
}
/** Which option her words name, if exactly one. */
export function matchOption(text: string, q: TickQuestion): number | null {
  if (!norm(text)) return null;
  const hits = q.options.map((o, i) => (classify(text, { mode: 'phrase', groups: o.groups }) === 'full' ? i : -1)).filter((i) => i >= 0);
  return hits.length === 1 ? hits[0] : null;
}
export function gradeOpen(q: OpenQuestion, covered: string[]): Exclude<Status, 'talked' | 'skipped'> {
  const need = q.need ?? q.ideas.length;
  const has = new Set(covered);
  if (covered.length >= need && (q.must ?? []).every((m) => has.has(m))) return 'got';
  return covered.length ? 'part' : 'not_yet';
}

export interface ChildQuestion {
  id: string; n: number; of: number; round: 0 | 1; section: string; kind: 'open' | 'tick' | 'talk';
  ask: Trio; options?: Trio[];
  /** A retry is on offer: the hint and what she already covered. */
  retry: { hint: Trio; covered: Trio[] } | null;
}
/** What the child's screen may see of the current question: never the right answer, the ideas or the wordings. */
export function childView(pack: QuizPack, st: QuizState): ChildQuestion | null {
  const q = currentQuestion(pack, st);
  if (!q) return null;
  const view: ChildQuestion = { id: q.id, n: st.index + 1, of: st.order.length, round: st.round, section: q.section, kind: q.kind, ask: q.ask, retry: null };
  if (q.kind === 'tick') view.options = q.options.map((o) => o.say);
  if (q.kind === 'open' && st.tries > 0 && q.hint) {
    const r = st.results[q.id];
    view.retry = { hint: q.hint, covered: q.ideas.filter((d) => r?.covered.includes(d.id)).map((d) => d.say) };
  }
  return view;
}

export interface Feedback {
  question_id: string;
  kind: 'open' | 'tick' | 'talk';
  status: Status;
  ack: Trio;
  /** Key ideas she said, and the ones still missing (open questions). */
  covered: Trio[];
  missed: Trio[];
  /** For a tick question: the option she picked and the right one. */
  picked: number | null;
  correct: number | null;
  /** The right answer, once the question is finished. */
  model: Trio | null;
  /** The hint, when one retry is on offer. */
  hint: Trio | null;
  can_retry: boolean;
  final: boolean;
}

const pick = (list: Trio[], v: number) => list[v % list.length];
const ackFor = (pack: QuizPack, status: Status, v: number): Trio => pick(status === 'got' ? pack.acks.got : status === 'part' ? pack.acks.part : status === 'talked' ? pack.acks.talk : pack.acks.not_yet, v);

export interface AnswerInput {
  text: string;
  /** A tapped option (tick questions). */
  choice?: number | null;
  /** The model's extra key ids, already checked against the question; never removes anything the code found. */
  modelCovered?: string[];
  /** "I don't know, show me": finish the question as it stands. */
  skip?: boolean;
}

/** Does this answer need a model's second look? Only an open question that code alone did not grade "got it". */
export function needsModel(pack: QuizPack, st: QuizState, text: string): { question: OpenQuestion; codeCovered: string[] } | null {
  const q = currentQuestion(pack, st);
  if (!q || q.kind !== 'open' || !norm(text)) return null;
  const covered = unionCovered(st.results[q.id]?.covered ?? [], matchIdeas(text, q));
  return gradeOpen(q, covered) === 'got' ? null : { question: q, codeCovered: covered };
}
const unionCovered = (a: string[], b: string[]) => [...new Set([...a, ...b])];

function advance(pack: QuizPack, st: QuizState) {
  st.tries = 0; st.index += 1;
  if (st.index < st.order.length) return;
  if (st.round === 0) {
    const missed = st.order.filter((id) => { const r = st.results[id]; return r && missedStatus(r.status); });
    if (missed.length) { st.order = missed; st.index = 0; st.round = 1; return; }
  }
  st.over = true;
}

/** Take one answer (or a skip) to the current question. Pure: returns the new state and the feedback to show. */
export function applyAnswer(pack: QuizPack, prev: QuizState, a: AnswerInput): { state: QuizState; feedback: Feedback } {
  const st: QuizState = JSON.parse(JSON.stringify(prev));
  st.version += 1;
  const q = currentQuestion(pack, st);
  if (!q) throw new Error('The quiz is over.');
  const before = st.results[q.id];
  const keep = (r: QResult) => {
    // In the revisit round a result only ever improves; the first pass is kept as it was.
    if (st.round === 1 && before && RANK[r.status] < RANK[before.status]) return before;
    return { ...r, first: st.round === 0 ? r.status : (before?.first ?? r.first) };
  };
  const base = { question_id: q.id, kind: q.kind, covered: [] as Trio[], missed: [] as Trio[], picked: null as number | null, correct: null as number | null, model: null as Trio | null, hint: null as Trio | null, can_retry: false, final: true };

  if (q.kind === 'talk') {
    const status: Status = a.skip ? 'skipped' : 'talked';
    st.results[q.id] = keep({ status, covered: [], picked: null, text: a.text.slice(0, 500), first: status });
    advance(pack, st);
    return { state: st, feedback: { ...base, status, ack: ackFor(pack, 'talked', st.version) } };
  }

  if (q.kind === 'tick') {
    const picked = a.skip ? null : (a.choice ?? matchOption(a.text, q));
    const status: Status = picked === q.correct ? 'got' : picked === null && (a.skip || !norm(a.text)) ? 'skipped' : 'not_yet';
    st.results[q.id] = keep({ status, covered: [], picked, text: a.text.slice(0, 500), first: status });
    advance(pack, st);
    return { state: st, feedback: { ...base, status, ack: ackFor(pack, status, st.version), picked, correct: q.correct, model: q.model } };
  }

  const covered = unionCovered(before?.covered ?? [], unionCovered(matchIdeas(a.text, q), (a.modelCovered ?? []).filter((id) => q.ideas.some((d) => d.id === id))));
  let status: Status = a.skip && !covered.length ? 'skipped' : gradeOpen(q, covered);
  const sayOf = (ids: string[], inList: boolean): Trio[] => q.ideas.filter((d: Idea) => ids.includes(d.id) === inList).map((d) => d.say);
  const text = a.text.slice(0, 500) || before?.text || '';
  // One retry with the hint, only after a first answer that was not "got it".
  const retry = !a.skip && status !== 'got' && st.tries === 0 && !!q.hint && !!norm(a.text);
  if (retry) {
    st.tries = 1;
    st.results[q.id] = { status, covered, picked: null, text, first: before?.first ?? status };
    return { state: st, feedback: { ...base, status, ack: ackFor(pack, status, st.version), covered: sayOf(covered, true), missed: sayOf(covered, false), hint: q.hint ?? null, can_retry: true, final: false } };
  }
  st.results[q.id] = keep({ status, covered, picked: null, text, first: before?.first ?? status });
  status = st.results[q.id].status;
  advance(pack, st);
  return { state: st, feedback: { ...base, status, ack: ackFor(pack, status, st.version), covered: sayOf(st.results[q.id].covered, true), missed: sayOf(st.results[q.id].covered, false), model: q.model } };
}

export interface ResultRow { question_id: string; section: string; ask: Trio; kind: Question['kind']; status: Status; first: Status; covered: Trio[]; missed: Trio[]; model: Trio | null; text: string }
export interface QuizSummary {
  asked: number;
  first_pass: { got: number; part: number; not_yet: number; talked: number };
  final: { got: number; part: number; not_yet: number; talked: number };
  to_revisit: string[];
  rows: ResultRow[];
}
const bucket = (s: Status): 'got' | 'part' | 'not_yet' | 'talked' => (s === 'skipped' ? 'not_yet' : s);

/** The whole quiz as a report: counts (never a percentage), and every question with what she said, covered and missed. */
export function summarise(pack: QuizPack, st: QuizState): QuizSummary {
  const rows: ResultRow[] = [];
  const first = { got: 0, part: 0, not_yet: 0, talked: 0 }, final = { got: 0, part: 0, not_yet: 0, talked: 0 };
  for (const q of pack.questions) {
    const r = st.results[q.id];
    if (!r) continue;
    first[bucket(r.first)] += 1; final[bucket(r.status)] += 1;
    const ideas = q.kind === 'open' ? q.ideas : [];
    rows.push({ question_id: q.id, section: q.section, ask: q.ask, kind: q.kind, status: r.status, first: r.first, covered: ideas.filter((d) => r.covered.includes(d.id)).map((d) => d.say), missed: ideas.filter((d) => !r.covered.includes(d.id)).map((d) => d.say), model: q.kind === 'talk' ? null : q.model, text: r.text });
  }
  return { asked: rows.length, first_pass: first, final, to_revisit: rows.filter((r) => missedStatus(r.status)).map((r) => r.question_id), rows };
}
