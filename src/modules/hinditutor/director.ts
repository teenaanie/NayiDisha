/**
 * The session director: pure code, no model. It runs the five-minute timeline and the support ladder, and records what the child did
 * on each step, so the progress labels in the report are measured, not guessed.
 *
 *   ladder (the document's order): ask -> repeat -> two choices -> sentence starter -> model the answer
 *   a relevant but short answer ("मैं ठीक") goes straight to the model rung: accept it, then model the full sentence
 *   asking for help ("फिर से बोलिए") repeats the line and counts as a strength, never a wrong answer
 *
 * The model is only asked for a friendly acknowledgement; every line that teaches comes from the pack.
 */
import { classify, isHelpRequest, norm, tokens, type Answer } from './text';
import type { DayPack, Step, Trio } from './pack';

export const SECOND = 1000;
/** When each kind of step should be over (flexible: a learner who needs time gets fewer exchanges, not a rush). */
export const WINDOW_END_MS: Record<Step['kind'], number> = { greet: 45 * SECOND, teach: 120 * SECOND, reuse: 210 * SECOND, invite: 270 * SECOND, close: 300 * SECOND };
export const CLOSE_AT_MS = 270 * SECOND;
export const HARD_STOP_MS = 7 * 60 * SECOND;
export const TARGET_END_MS = 5 * 60 * SECOND;
/** A learner who answers quickly is not sent home early: until this time the coach practises the lesson again (a new round). */
export const MIN_CLOSE_MS = 240 * SECOND;
export const MAX_ROUNDS = 6;

export type Rung = 'ask' | 'repeat' | 'choices' | 'starter' | 'model';
export const RUNGS: Rung[] = ['ask', 'repeat', 'choices', 'starter', 'model'];
export type Label = 'own' | 'hint' | 'model' | null;

export interface Observation {
  step_id: string; kind: Step['kind'];
  /** The best answer she gave on this step. */
  outcome: Answer;
  /** Which rung she was on when she answered. */
  rung: Rung | null;
  label: Label;
  /** Her words and the turn they were in (for quotes in the report). */
  text: string | null; sequence: number | null;
}
export interface DirectorState {
  version: number;           // counts coach moves, so two requests cannot both answer the same turn
  step: number;
  rung: number;              // index into RUNGS
  exchanges: number;         // child answers on this step
  obs: Observation[];
  help_asked: number;
  help_first: boolean;       // she asked for help before any help was offered
  over: boolean;
  /** The slot word she used in her last partial answer (filled into the model sentence). */
  slot: string | null;
  /** 0 for the first pass through the lesson; each extra practice round adds one (absent in older sessions). */
  round?: number;
}
export const initialState = (): DirectorState => ({ version: 0, step: 0, rung: 0, exchanges: 0, obs: [], help_asked: 0, help_first: false, over: false, slot: null, round: 0 });

export interface Move {
  /** The teaching line, in all three forms. */
  line: Trio;
  rung: Rung;
  step_id: string;
  /** Show the two choices as buttons (rung choices). */
  choices?: Trio[];
  /** An acknowledgement of her last answer is wanted before the line (not for the first turn, a repeat after help, or a retry). */
  acknowledge: boolean;
  /** Her last answer, in the words the acknowledgement may refer to. */
  over: boolean;
}

const sub = (t: Trio, name: string): Trio => ({ hindi: t.hindi.replaceAll('{name}', name), roman: t.roman.replaceAll('{name}', name), english: t.english.replaceAll('{name}', name) });
const lead = (hindi: string, roman: string, english: string, t: Trio): Trio => ({ hindi: `${hindi} ${t.hindi}`, roman: `${roman} ${t.roman}`, english: `${english} ${t.english}` });

/** Her own word goes where the model sentence has ___ ; a word from the pack's list is shown in all three forms. */
export function fillSlot(model: Trio, slot: string | null, pack: DayPack): Trio {
  if (!model.hindi.includes('___')) return model;
  if (!slot) return { hindi: model.hindi.replace('___', '…'), roman: model.roman.replace('___', '…'), english: model.english.replace('___', '…') };
  const known = (pack.words ?? []).find((w) => norm(w.hindi) === norm(slot) || norm(w.roman) === norm(slot) || norm(w.english) === norm(slot));
  if (known) return { hindi: model.hindi.replace('___', known.hindi), roman: model.roman.replace('___', known.roman), english: model.english.replace('___', known.english) };
  return { hindi: model.hindi.replace('___', slot), roman: model.roman.replace('___', '…'), english: model.english.replace('___', '…') };
}

/** The word she used that the sentence pattern does not already contain (her chosen thing), or null. */
export function slotWord(text: string, step: Step): string | null {
  const known = new Set<string>();
  for (const g of step.expect?.groups ?? []) for (const a of g) for (const w of tokens(a)) known.add(w);
  // The ask is left out on purpose: it lists the example words (संगीत, क्रिकेट ...) that her answer is meant to contain.
  for (const t of [step.model, step.starter]) if (t) for (const w of tokens(t.hindi + ' ' + t.roman)) known.add(w);
  const extra = text.trim().split(/\s+/).filter((w) => w && !known.has(norm(w)) && norm(w));
  return extra.length ? extra[0].replace(/[.,;:!?।]+$/, '') : null;
}

function lineFor(step: Step, rung: Rung, name: string, state: DirectorState, pack: DayPack): { line: Trio; choices?: Trio[] } {
  const ask = sub(step.ask, name);
  switch (rung) {
    case 'ask': return { line: ask };
    case 'repeat': return { line: lead('फिर से सुनिए:', 'Phir se suniye:', 'Listen again:', ask) };
    case 'choices': {
      const c = step.choices;
      if (!c) return lineFor(step, 'starter', name, state, pack);
      return { line: { hindi: `आप कह सकती हैं: ${c[0].hindi} या ${c[1].hindi}`, roman: `Aap keh sakti hain: ${c[0].roman} ya ${c[1].roman}`, english: `You can say: ${c[0].english} or ${c[1].english}` }, choices: c };
    }
    case 'starter': return step.starter ? { line: lead('इस तरह शुरू कीजिए:', 'Is tarah shuru kijiye:', 'Start like this:', fillSlot(step.starter, state.slot, pack)) } : lineFor(step, 'model', name, state, pack);
    case 'model': return step.model ? { line: lead('अब आप कहिए:', 'Ab aap kahiye:', 'Now you try:', fillSlot(step.model, state.slot, pack)) } : { line: ask };
  }
}

const labelFor = (rung: number): Label => (rung <= 1 ? 'own' : rung <= 3 ? 'hint' : 'model');

/** The coach's first move: the greeting and a familiar question. */
export function opening(pack: DayPack, name: string): Move {
  const step = pack.steps[0];
  return { line: sub(step.ask, name), rung: 'ask', step_id: step.id, acknowledge: false, over: false };
}

function move(pack: DayPack, state: DirectorState, name: string, acknowledge: boolean): Move {
  const step = pack.steps[state.step];
  const rung = RUNGS[state.rung];
  let { line, choices } = lineFor(step, rung, name, state, pack);
  if ((state.round ?? 0) > 0 && rung === 'ask' && step.kind !== 'close') line = lead('एक बार और:', 'Ek baar aur:', 'Once more:', line);
  return { line, rung, step_id: step.id, choices, acknowledge, over: step.kind === 'close' };
}

const note = (state: DirectorState, step: Step, o: Partial<Observation>) => {
  if ((state.round ?? 0) > 0) return;   // extra practice rounds are not measured: the first honest attempt is what the report shows
  const prev = state.obs.find((x) => x.step_id === step.id);
  if (prev) Object.assign(prev, o); else state.obs.push({ step_id: step.id, kind: step.kind, outcome: 'none', rung: null, label: null, text: null, sequence: null, ...o });
};

/** Move to the next step and start at the first rung. */
function nextStep(state: DirectorState, pack: DayPack) {
  const step = pack.steps[state.step];
  if (step.kind !== 'close' && !state.obs.find((x) => x.step_id === step.id)) note(state, step, { outcome: 'none' });
  state.step = Math.min(state.step + 1, pack.steps.length - 1);
  state.rung = 0; state.exchanges = 0; state.slot = null;
}

/**
 * Take the child's answer and decide the coach's next move. `sequence` is the number of her turn (kept for quotes).
 * Returns the new state and the move. Pure: the same inputs give the same output.
 */
export function respond(pack: DayPack, prev: DirectorState, text: string, sequence: number, elapsedMs: number, name: string): { state: DirectorState; move: Move } {
  const state: DirectorState = JSON.parse(JSON.stringify(prev));
  state.version += 1;
  const step = pack.steps[state.step];
  if (step.kind === 'close') { state.over = true; return { state, move: move(pack, state, name, false) }; }
  state.exchanges += 1;

  // Asking for help: repeat the line, calmly. It counts as a strength and does not use up a rung.
  if (isHelpRequest(text) && classify(text, step.expect) !== 'full') {
    state.help_asked += 1;
    if (state.rung === 0 && state.exchanges === 1) state.help_first = true;
    return { state, move: move(pack, { ...state, rung: RUNGS.indexOf('repeat') }, name, false) };
  }

  const answer = classify(text, step.expect);
  const timeUp = elapsedMs >= CLOSE_AT_MS;
  if (answer === 'full') {
    note(state, step, { outcome: 'full', rung: RUNGS[state.rung], label: labelFor(state.rung), text, sequence });
    nextStep(state, pack);
  } else if (answer === 'partial') {
    state.slot = slotWord(text, step) ?? state.slot;
    if (state.rung >= RUNGS.indexOf('model')) {
      // She has now said it after hearing the model.
      note(state, step, { outcome: 'partial', rung: 'model', label: 'model', text, sequence });
      nextStep(state, pack);
    } else {
      note(state, step, { outcome: 'partial', rung: RUNGS[state.rung], label: null, text, sequence });
      state.rung = RUNGS.indexOf('model');
    }
  } else if (state.rung >= RUNGS.indexOf('model')) {
    // Not even after the model: move on kindly; nothing is marked as wrong.
    note(state, step, { outcome: state.obs.find((x) => x.step_id === step.id)?.outcome ?? 'none' });
    nextStep(state, pack);
  } else {
    state.rung += 1;
    if (RUNGS[state.rung] === 'choices' && !step.choices) state.rung += 1;
    if (RUNGS[state.rung] === 'starter' && !step.starter) state.rung += 1;
  }

  // Finished the lesson early? Practise it again instead of ending after a couple of minutes.
  if (pack.steps[state.step].kind === 'close' && elapsedMs < MIN_CLOSE_MS && (state.round ?? 0) < MAX_ROUNDS) {
    const back = pack.steps.findIndex((x) => (x.kind === 'teach' || x.kind === 'reuse' || x.kind === 'invite') && WINDOW_END_MS[x.kind] > elapsedMs);
    if (back >= 0) { state.round = (state.round ?? 0) + 1; state.step = back; state.rung = 0; state.exchanges = 0; state.slot = null; }
  }

  // Time: leave the step when its window is over (once she has had at least one go), and close when five minutes are nearly up.
  const cur = pack.steps[state.step];
  if (cur.kind !== 'close' && (timeUp || (elapsedMs >= WINDOW_END_MS[cur.kind] && state.exchanges >= 1))) {
    while (pack.steps[state.step].kind !== 'close' && (timeUp || elapsedMs >= WINDOW_END_MS[pack.steps[state.step].kind])) nextStep(state, pack);
  }
  const m = move(pack, state, name, (answer !== 'none' && state.rung === 0) || answer === 'partial');
  if (m.over) state.over = true;
  return { state, move: m };
}

/** A step is "observed" when she responded to it at all. */
export const observed = (state: DirectorState, kind: Step['kind']) => state.obs.filter((o) => o.kind === kind && o.outcome !== 'none');
