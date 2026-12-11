/**
 * The conversation director: plain code that decides what the partner should do
 * next. The model only phrases the reply (checklist G6), so pacing never drifts
 * and the same inputs always give the same direction.
 *
 * Time comes from the server clock (`elapsed_ms` on each turn), never from the
 * browser.
 */
import type { Level, Subtopic, TopicBundle } from './contracts';
import { wordCount } from './metrics';

const MIN = 60_000;
export const WARM_UP_END_MS = 2 * MIN;
/** The closing question is asked two minutes before the target end, the same moment the learner's screen shows its reminder. */
export const WRAP_UP_START_MS = 13 * MIN;
export const TARGET_END_MS = 15 * MIN;
/** The partner stops taking new turns this long after the target end. */
export const HARD_STOP_MS = 17 * MIN;
/** An answer of at least this many words moves the conversation forward. */
export const SUBSTANTIAL_WORDS = 8;
/** At most this many words counts as a very short answer. */
export const VERY_SHORT_WORDS = 4;

export type Phase = 'warm_up' | 'main' | 'wrap_up' | 'time_up';
export type Move = 'ask_subtopic' | 'follow_up' | 'invite_more' | 'simplify' | 'closing_question' | 'goodbye';

export interface LearnerTurnInfo { words: number; elapsed_ms: number }
/**
 * True when the learner's own words ask to stop ("I would like to close the call", "can we stop now", "I have to go", a bare "bye").
 * Deliberately narrow: a false alarm ends someone's practice, a miss only costs one more question.
 */
export function wantsToEnd(text: string): boolean {
  const t = text.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return false;
  const words = t.split(' ').length;
  const ask = '(?:i (?:would |d )?(?:like|want|wish|need) to|i (?:will|ll|am going to|am ready to|m ready to|m going to)|lets|let us|can we|could we|shall we|may i|can i|could i|please|ready to|time to)';
  const noun = '(?:call|conversation|chat|session|practice|talk)';
  const tail = `(?: now| here| there| it| up| for today| today| a day| the ${noun}| this ${noun}| our ${noun})*(?: sorry| thank you| thanks| thank| please| bye| goodbye| because| so| i)*$`;
  if (new RegExp(`\\b${ask} (?:end|close|stop|finish|conclude|wrap up|hang up|call it)${tail}`).test(t)) return true;
  if (new RegExp(`\\bi (?:have|need|got|must) to (?:go|leave|run)(?: now| soon| home| away)?(?: sorry| thank you| thanks| thank| please| bye| goodbye| because| so)*$`).test(t)) return true;
  if (new RegExp(`\\bi (?:really )?(?:have|need) to (?:end|stop|finish|close)${tail}`).test(t)) return true;
  // A short message that is only a farewell or "that is all".
  if (words <= 6 && /^(?:ok(?:ay)? )?(?:(?:good ?)?bye(?: bye)?|goodbye|see you(?: later)?|that is (?:all|it|enough)|thats (?:all|it|enough)|thank you(?: so much)? (?:bye|goodbye)|im done|i am done)(?: .*)?$/.test(t)) return true;
  return false;
}

export interface DirectorInput {
  bundle: Pick<TopicBundle, 'subtopics' | 'closing' | 'topic'>;
  /** Server time since the session started, now. */
  elapsed_ms: number;
  /** Every learner turn so far, including the one being answered. */
  learner_turns: LearnerTurnInfo[];
  /** What each earlier partner turn did, from its stored generation record (the opening counts as sub-topic 0). */
  partner_turns: { subtopic_index: number; move: Move }[];
  /** The learner's latest message asks to end the conversation (see `wantsToEnd`). */
  wants_to_end?: boolean;
}

export interface Direction {
  phase: Phase;
  move: Move;
  subtopic_index: number;
  subtopic_id: string;
  /** Which of the sub-topic's follow-ups to use next. */
  follow_up_index: number;
  /** A level the partner should speak at, from how the learner has been speaking. */
  level_hint: Level;
  note: string;
  /** True once the partner has said goodbye or time is up: the UI should offer "Finish". */
  conversation_over: boolean;
}

/** How simply the partner should talk, from the learner's average turn length. */
export function levelHint(turns: LearnerTurnInfo[], floor: Level = 'A2'): Level {
  if (!turns.length) return floor;
  const avg = turns.reduce((a, t) => a + t.words, 0) / turns.length;
  const spoken: Level = avg < 6 ? 'A2' : avg < 14 ? 'B1' : avg < 24 ? 'B2' : 'C1';
  const order: Level[] = ['A2', 'B1', 'B2', 'C1'];
  return order[Math.max(order.indexOf(spoken), order.indexOf(floor))];
}

export function direct(input: DirectorInput): Direction {
  const { bundle, elapsed_ms, learner_turns } = input;
  const subs: Subtopic[] = bundle.subtopics;
  const n = subs.length;
  const level_hint = levelHint(learner_turns, bundle.topic.level_min);
  const base = { level_hint };
  const pick = (i: number) => ({ subtopic_index: i, subtopic_id: subs[i].id });

  // ---- the end of the conversation ------------------------------------------------
  // The learner asked to stop: thank them and say goodbye at once, whatever the clock says. Never talk someone out of ending.
  if (input.wants_to_end) {
    return { ...base, phase: 'wrap_up', move: 'goodbye', ...pick(n - 1), follow_up_index: 0, conversation_over: true,
      note: 'The learner has asked to end the conversation. Do not ask any question and do not try to continue. Thank them warmly in one or two sentences, name one thing they did well, and say goodbye.' };
  }
  // The learner turn being answered is already in `learner_turns`, so the first answer after
  // twelve minutes is wrapTurns = 1 (reply with the closing question) and the next is 2 (goodbye).
  const wrapTurns = learner_turns.filter((t) => t.elapsed_ms >= WRAP_UP_START_MS).length;
  if (elapsed_ms >= TARGET_END_MS || wrapTurns >= 2) {
    return { ...base, phase: elapsed_ms >= TARGET_END_MS ? 'time_up' : 'wrap_up', move: 'goodbye', ...pick(n - 1), follow_up_index: 0, conversation_over: true,
      note: 'The conversation is over. Thank the learner warmly in one or two sentences, name one thing they did well in their last answer, and say goodbye. Ask no question.' };
  }
  if (elapsed_ms >= WRAP_UP_START_MS) {
    return { ...base, phase: 'wrap_up', move: 'closing_question', ...pick(n - 1), follow_up_index: 0, conversation_over: false,
      note: `Time is nearly up. React briefly to what the learner just said, then ask this closing question in your own words: "${bundle.closing}"` };
  }

  // ---- where in the topic are we -------------------------------------------------
  const phase: Phase = elapsed_ms < WARM_UP_END_MS ? 'warm_up' : 'main';
  const substantial = learner_turns.filter((t) => t.words >= SUBSTANTIAL_WORDS).length;
  // Two real answers per sub-topic; time also moves things on so a slow learner still sees every part of the topic.
  const byTurns = Math.floor(substantial / 2);
  const byTime = phase === 'warm_up' ? 0 : Math.floor(elapsed_ms / (WRAP_UP_START_MS / n));
  const wanted = Math.min(n - 1, Math.max(byTurns, byTime));
  // Warm-up stays on the first two sub-topics, whatever the learner says.
  const target = phase === 'warm_up' ? Math.min(wanted, 1) : wanted;
  const lastPartner = input.partner_turns[input.partner_turns.length - 1];
  const current = lastPartner ? lastPartner.subtopic_index : 0;

  // ---- the learner's last answers ------------------------------------------------
  const last = learner_turns[learner_turns.length - 1];
  const prev = learner_turns[learner_turns.length - 2];
  if (last && last.words <= VERY_SHORT_WORDS && prev && prev.words <= VERY_SHORT_WORDS) {
    return { ...base, phase, move: 'simplify', ...pick(current), follow_up_index: 0, conversation_over: false,
      note: 'The learner has given two very short answers in a row. Be encouraging. Ask one easy, concrete question (who, what or where) or offer a choice of two options, using very simple words.' };
  }
  if (last && last.words <= VERY_SHORT_WORDS) {
    return { ...base, phase, move: 'invite_more', ...pick(current), follow_up_index: 0, conversation_over: false,
      note: 'The learner gave a very short answer. Show interest and ask for a little more: an example, a reason or a story.' };
  }
  if (target > current) {
    return { ...base, phase, move: 'ask_subtopic', ...pick(target), follow_up_index: 0, conversation_over: false,
      note: `Link briefly to what the learner just said, then move to the next sub-topic "${subs[target].title}" and ask: "${subs[target].ask}" (in your own words, at the learner's level).` };
  }
  const used = input.partner_turns.filter((t) => t.subtopic_index === current && t.move === 'follow_up').length;
  const followUps = subs[current].follow_ups;
  return { ...base, phase, move: 'follow_up', ...pick(current), follow_up_index: used % followUps.length, conversation_over: false,
    note: `Stay on "${subs[current].title}". React to one specific thing the learner said, then ask a follow-up question in the spirit of: "${followUps[used % followUps.length]}" (in your own words).` };
}

export const learnerTurnInfo = (t: { text: string; elapsed_ms: number | string }): LearnerTurnInfo => ({ words: wordCount(t.text), elapsed_ms: Number(t.elapsed_ms) });
