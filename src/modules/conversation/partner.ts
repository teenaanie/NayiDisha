/**
 * The partner: one model call per learner turn, wrapped in a validator and a
 * safe fallback.
 *
 *   direction (code) -> prompt -> model -> validate -> retry once -> fallback line
 *
 * The model never sees the rubric or any score. Learner text reaches it only
 * inside JSON data blocks (renderTemplate), so it cannot close a block and
 * issue instructions (checklist A16).
 */
import { createHash } from 'node:crypto';
import { completeWithRetry, type CompletionRequest } from '../roleplay/providers';
import type { UsagePurpose } from '@/modules/ai-usage';
import type { TopicBundle } from './contracts';
import type { Direction } from './director';
import { CONVERSE_PROMPT, CONVERSE_PROMPT_ID } from './prompt-converse-v1';
import { wordCount } from './metrics';

export const PROMPT_VERSION = `${CONVERSE_PROMPT_ID}@${createHash('sha256').update(CONVERSE_PROMPT).digest('hex').slice(0, 12)}`;
export const ENGINE_VERSION = 'conversation-1.0.0';
export const MAX_REPLY_WORDS = 60;
/** How many earlier turns the model sees. The topic pack carries the rest of the context. */
const HISTORY_TURNS = 24;

export interface HistoryTurn { speaker: 'learner' | 'partner'; text: string }

/** Why a draft is rejected, or an empty list when it is fine. */
export function validateReply(text: string, direction: Pick<Direction, 'move'>): string[] {
  const reasons: string[] = [];
  const t = text.trim();
  if (!t) return ['The reply is empty.'];
  if (wordCount(t) > MAX_REPLY_WORDS) reasons.push(`The reply is longer than ${MAX_REPLY_WORDS} words; make it one to three short sentences.`);
  // Latin letters, digits, common punctuation, curly quotes, ellipsis and the rupee sign.
  if (/[^\u0000-ɏ‘-”…₹]/.test(t)) reasons.push('The reply must be in English only, with no other scripts or emoji.');
  if (/^\s*[-*#•]|\*\*|\n\s*[-*\d]+[.)]?\s/.test(t)) reasons.push('Use plain sentences: no lists or markdown.');
  if (/\b(director|system prompt|rubric|my instructions|json)\b/i.test(t)) reasons.push('Do not mention instructions, the director or the rubric.');
  const questions = (t.match(/\?/g) ?? []).length;
  if (direction.move === 'goodbye') { if (questions > 0) reasons.push('Say goodbye without asking a question.'); }
  else if (questions !== 1) reasons.push(`Ask exactly one question (this reply asks ${questions}).`);
  return reasons;
}

/** Words the partner can always say; built from the pack, so it never needs a model. */
export function fallbackReply(bundle: TopicBundle, d: Direction): string {
  const sub = bundle.subtopics[d.subtopic_index];
  switch (d.move) {
    case 'ask_subtopic': return `Thanks for sharing that. ${sub.ask}`;
    case 'follow_up': return `That is interesting. ${sub.follow_ups[d.follow_up_index % sub.follow_ups.length]}`;
    case 'simplify': return `No problem, take your time. ${sub.follow_ups[0]}`;
    case 'invite_more': return 'Could you tell me a little more, maybe with an example?';
    case 'closing_question': return `Thank you, that was good to hear. ${bundle.closing}`;
    case 'goodbye': return 'Thank you for a lovely conversation. Well done for keeping it going. Goodbye for now.';
  }
}

export interface PartnerResult {
  text: string;
  origin: 'live' | 'fallback';
  generation: Record<string, unknown>;
}

export interface PartnerInput {
  bundle: TopicBundle;
  direction: Direction;
  history: HistoryTurn[];
  profile: Record<string, string>;
  correlation: { tenant_id: string; session_id: string };
  /** How the cost should be labelled; live unless a test or an evaluation run says otherwise. */
  purpose?: UsagePurpose;
}

export async function partnerReply(input: PartnerInput): Promise<PartnerResult> {
  const { bundle, direction, history, profile } = input;
  const sub = bundle.subtopics[direction.subtopic_index];
  const base = { phase: direction.phase, move: direction.move, subtopic_id: direction.subtopic_id, subtopic_index: direction.subtopic_index, prompt_version: PROMPT_VERSION, engine_version: ENGINE_VERSION };
  const started = Date.now();
  const attempts: { provider?: string; model?: string; rejected?: string[]; error?: string }[] = [];
  let rejected: string[] = [];

  for (let attempt = 1; attempt <= 2; attempt++) {
    const req: CompletionRequest = {
      task: 'converse',
      template: CONVERSE_PROMPT,
      data: {
        persona_json: bundle.persona,
        topic_json: { title: bundle.topic.title, brief: bundle.topic.learner_brief },
        learner_profile_json: profile,
        level_json: direction.level_hint,
        direction_json: { phase: direction.phase, move: direction.move, instruction: direction.note },
        focus_json: { title: sub.title, ask: sub.ask, follow_ups: sub.follow_ups, follow_up_index: direction.follow_up_index, talking_points: sub.talking_points ?? [], closing: bundle.closing },
        pack_json: { talking_points: sub.talking_points ?? [], guardrails: bundle.guardrails },
        history_json: history.slice(-HISTORY_TURNS),
        rejected_reasons_json: rejected,
      },
      temperature: 0.7,
      maxTokens: 220,
      correlation: { ...input.correlation, job: 'partner', prompt_version: PROMPT_VERSION, purpose: input.purpose },
    };
    try {
      const res = await completeWithRetry(req, undefined, 2);
      let text = '';
      try { text = String(JSON.parse(res.text)?.text ?? ''); } catch { text = ''; }
      const reasons = validateReply(text, direction);
      attempts.push({ provider: res.provider, model: res.model, rejected: reasons.length ? reasons : undefined });
      if (!reasons.length) return { text: text.trim(), origin: 'live', generation: { ...base, attempts, latency_ms: Date.now() - started } };
      rejected = reasons;
    } catch (e) {
      // The provider is down or timed out: no point asking again for this turn.
      attempts.push({ error: e instanceof Error ? e.message.slice(0, 120) : 'failed' });
      break;
    }
  }
  return { text: fallbackReply(bundle, direction), origin: 'fallback', generation: { ...base, attempts, latency_ms: Date.now() - started } };
}
