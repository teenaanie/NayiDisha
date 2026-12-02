/**
 * The report. Everything that is a fact is worked out in code from what the child did (which rung of the support ladder she
 * answered on, what she said): the progress labels, the quotes, the sentence notes. The Hindi in the notes is the pack's own model
 * sentence, written and reviewed by a person, with her own word filled in. The model may only polish a few sentences of English,
 * and its output is checked; if it fails the first version stands, so a report is never missing.
 *
 * No score: descriptive labels (on her own, with a hint, with a model, not observed) as the document asks.
 */
import { createHash } from 'node:crypto';
import { completeWithRetry } from '../roleplay/providers';
import { firstWords } from './text';
import { fillSlot, slotWord, type DirectorState, type Label, type Observation } from './director';
import type { DayPack, Trio } from './pack';
import { REPORT_PROMPT, REPORT_PROMPT_ID } from './prompts';

export const REPORT_PROMPT_VERSION = `${REPORT_PROMPT_ID}@${createHash('sha256').update(REPORT_PROMPT).digest('hex').slice(0, 12)}`;

export const LABEL_TEXT: Record<'own' | 'hint' | 'model', string> = { own: 'On her own', hint: 'With a hint', model: 'With a model' };
const labelText = (l: Label) => (l ? LABEL_TEXT[l] : 'Not observed today');
const order: Record<string, number> = { model: 0, hint: 1, own: 2 };
const weakest = (ls: Label[]): Label => { const seen = ls.filter((l): l is 'own' | 'hint' | 'model' => !!l); return seen.length ? seen.sort((a, b) => order[a] - order[b])[0] : null; };

export interface ChildTurnFact { sequence: number; text: string; step_id: string | null; outcome: string | null }
export interface TurnNote { sequence: number; state: 'good' | 'try'; quote?: string; better?: Trio; why?: string }
export interface HtReport {
  status: 'ready';
  day: number; title: string; child_name: string;
  today_i_can: string;
  did_well: { text: string; quote: string | null }[];
  next_step: { issue: string; quote: string | null; model: Trio | null };
  try_again: Trio;
  progress: { area: string; label: string; code: Label }[];
  help: { count: number; independent: boolean };
  parent: { summary: string; independent: string[]; needed_help: string[]; activity: string };
  turn_notes: TurnNote[];
  notes: string[];
  wording: 'program' | 'model';
}

const AREAS: { area: string; kinds: string[] }[] = [
  { area: 'Understanding familiar questions', kinds: ['greet', 'reuse'] },
  { area: 'Communicating my meaning', kinds: ['teach'] },
  { area: 'Using practised Hindi', kinds: ['reuse'] },
  { area: 'Taking part in the conversation', kinds: ['invite'] },
];
const DONE_WELL: Record<string, string> = {
  greet: 'You answered the greeting on your own.', teach: "You said today's sentence without a hint.", reuse: 'You changed a word to make the sentence yours.', invite: 'You asked a question of your own.',
};
const WHAT: Record<string, string> = { greet: 'answering the greeting', teach: "saying today's sentence", reuse: 'changing a word to make it hers', invite: 'asking a question' };

export function buildReport(pack: DayPack, childName: string, state: DirectorState, childTurns: ChildTurnFact[]): HtReport {
  const obsOf = (kinds: string[]) => state.obs.filter((o) => kinds.includes(o.kind) && o.outcome !== 'none');
  const progress = AREAS.map((a) => {
    let code = weakest(obsOf(a.kinds).map((o) => o.label));
    if (a.area.startsWith('Taking part') && !code && state.help_first) code = 'own';
    return { area: a.area, label: labelText(code), code };
  });

  const did_well: HtReport['did_well'] = [];
  for (const o of state.obs.filter((x) => x.label === 'own' && x.text).slice(0, 2)) did_well.push({ text: DONE_WELL[o.kind] ?? 'You answered on your own.', quote: firstWords(o.text!, 12) });
  if (did_well.length < 2) for (const o of state.obs.filter((x) => x.label === 'hint' && x.text).slice(0, 2 - did_well.length)) did_well.push({ text: 'You answered after a hint and kept going.', quote: firstWords(o.text!, 12) });
  if (did_well.length < 2 && state.help_asked > 0) {
    const h = childTurns.find((t) => t.outcome === 'help');
    did_well.push({ text: state.help_first ? 'You asked for help by yourself, and that is a real skill.' : 'You asked for help when you needed it, and that is a real skill.', quote: h ? firstWords(h.text, 12) : null });
  }
  if (!did_well.length) did_well.push({ text: 'You stayed in the conversation and gave it a try.', quote: null });

  const helped = state.obs.find((o) => (o.label === 'model' || o.outcome === 'partial') && o.text);
  let next_step: HtReport['next_step'];
  if (helped) {
    const step = pack.steps.find((s) => s.id === helped.step_id)!;
    next_step = { issue: 'Your meaning was clear. Here is the whole sentence to try:', quote: firstWords(helped.text!, 12), model: step.model ? fillSlot(step.model, slotWord(helped.text!, step), pack) : null };
  } else next_step = { issue: pack.report.next_default, quote: null, model: null };

  const independent = state.obs.filter((o) => o.label === 'own').map((o) => WHAT[o.kind]).filter(Boolean);
  const needed_help = state.obs.filter((o) => o.label === 'hint' || o.label === 'model' || (o.outcome === 'partial' && o.label === null)).map((o) => WHAT[o.kind]).filter(Boolean);
  const dedupe = (xs: string[]) => [...new Set(xs)];
  const ind = dedupe(independent), need = dedupe(needed_help);
  const sentence = (xs: string[]) => xs.join(', ').replace(/, ([^,]*)$/, ' and $1');
  const parentSummary = [
    ind.length ? `${childName} managed ${sentence(ind)} on her own.` : `${childName} took part, with support, today.`,
    need.length ? `She needed a hint or a model for ${sentence(need)}.` : 'She did not need extra help with the day\'s phrases.',
    state.help_asked > 0 ? `She asked for help ${state.help_asked === 1 ? 'once' : `${state.help_asked} times`}, which is a good habit.` : '',
  ].filter(Boolean).join(' ');

  // Sentence notes: the pack's own model sentence beside a short or partial answer; a tick for a full one.
  const turn_notes: TurnNote[] = [];
  for (const t of childTurns) {
    const step = pack.steps.find((s) => s.id === t.step_id);
    if (!step || t.outcome === 'none' || !t.outcome) continue;
    if (t.outcome === 'full') turn_notes.push({ sequence: t.sequence, state: 'good' });
    else if (t.outcome === 'help') turn_notes.push({ sequence: t.sequence, state: 'good', why: 'Asking for help is a real skill.' });
    else if (t.outcome === 'partial' && step.model) turn_notes.push({ sequence: t.sequence, state: 'try', quote: firstWords(t.text, 12), better: fillSlot(step.model, slotWord(t.text, step), pack), why: 'Your meaning was clear. This is the whole sentence.' });
  }

  return {
    status: 'ready', day: pack.pack.day, title: pack.pack.title, child_name: childName,
    today_i_can: pack.report.today_i_can, did_well: did_well.slice(0, 2), next_step, try_again: pack.report.try_again, progress,
    help: { count: state.help_asked, independent: state.help_first },
    parent: { summary: parentSummary, independent: ind, needed_help: need, activity: pack.report.parent_activity },
    turn_notes,
    notes: [
      'Pronunciation is not assessed. The words are what the speech recogniser heard, and it can tidy up a child\'s speech.',
      'This is practice feedback, not a test. The main question is whether she needs a little less help each day.',
    ],
    wording: 'program',
  };
}

// ---- optional polish by the model, checked --------------------------------------------------------------------------

const REPORT_SCHEMA = {
  type: 'object',
  properties: { did_well: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false } }, next_issue: { type: 'string' }, parent_summary: { type: 'string' } },
  required: ['did_well', 'next_issue', 'parent_summary'], additionalProperties: false,
};
const BAD = /(turn\s*\d+|\bT\d+\b|score|percent|%|\bgrammar\b|\bverb\b|\bnoun\b|\btense\b)/i;

/** The polished wording, or null if anything about it is off. Only text fields are taken; quotes, labels and Hindi never change. */
export function validPolish(raw: unknown, draft: HtReport): { did_well: string[]; next_issue: string; parent_summary: string } | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as { did_well?: unknown; next_issue?: unknown; parent_summary?: unknown };
  if (!Array.isArray(o.did_well) || o.did_well.length !== draft.did_well.length) return null;
  const ok = (s: unknown, min: number, max: number): s is string => typeof s === 'string' && s.trim().length >= min && s.trim().length <= max && !BAD.test(s);
  const dw = o.did_well.map((x) => (x && typeof x === 'object' ? (x as { text?: unknown }).text : null));
  if (!dw.every((s) => ok(s, 5, 220))) return null;
  if (!ok(o.next_issue, 5, 220) || !ok(o.parent_summary, 20, 500)) return null;
  return { did_well: (dw as string[]).map((s) => s.trim()), next_issue: (o.next_issue as string).trim(), parent_summary: (o.parent_summary as string).trim() };
}

export async function polish(args: { pack: DayPack; draft: HtReport; interests: string | null; state: DirectorState; tenantId: string; sessionId: string }): Promise<HtReport | null> {
  const { pack, draft } = args;
  try {
    const res = await completeWithRetry({
      task: 'hindi_report', template: REPORT_PROMPT,
      data: {
        child_json: { name: draft.child_name, interests: args.interests ?? '' },
        lesson_json: { title: pack.pack.title, goal: pack.pack.goal },
        observations_json: { progress: draft.progress, help: draft.help, independent: draft.parent.independent, needed_help: draft.parent.needed_help },
        draft_json: { did_well: draft.did_well.map((d) => ({ text: d.text, quote: d.quote })), next_issue: draft.next_step.issue, parent_summary: draft.parent.summary },
        rules_json: { audience: 'a child in Class 6 and her parent', length: 'short, kind, specific' },
      },
      schema: REPORT_SCHEMA, temperature: 0.3, maxTokens: 800,
      correlation: { tenant_id: args.tenantId, session_id: args.sessionId, job: 'hindi_report', prompt_version: REPORT_PROMPT_VERSION },
    });
    let parsed: unknown = null; try { parsed = JSON.parse(res.text); } catch { /* checked below */ }
    const v = validPolish(parsed, draft);
    if (!v) return null;
    return { ...draft, did_well: draft.did_well.map((d, i) => ({ ...d, text: v.did_well[i] })), next_step: { ...draft.next_step, issue: v.next_issue }, parent: { ...draft.parent, summary: v.parent_summary }, wording: 'model' };
  } catch { return null; }
}
export type { Observation };
