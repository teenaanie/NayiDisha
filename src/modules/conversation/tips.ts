/**
 * Sentence tips: for answers that have a real problem, the learner's own words beside a better way to say them.
 *
 *   report ready -> job (kind conv_evaluate, payload tips_for) -> transcript -> model -> validate in code -> stored in the report
 *
 * It runs after the report, in its own job, so the report is never slower for it and a failure here changes nothing
 * else. Nothing the model says is kept unless it checks out: the quote is the learner's exact words from a turn that is
 * reliable and long enough, and the better version keeps the meaning (same length, same content words).
 */
import { createHash } from 'node:crypto';
import { sql } from '@/lib/db';
import { completeWithRetry } from '../roleplay/providers';
import { audit, notFound, requireRole, type Actor } from '../roleplay/service/context';
import { enqueue, PermanentJobError, type Job } from '../roleplay/service/jobs';
import { containsWords, normalise } from './evaluator';
import { wordCount } from './metrics';
import { redactForProvider } from './redact';
import { TIPS_PROMPT, TIPS_PROMPT_ID } from './prompt-tips-v1';
import type { Report, TurnTip } from './report';
import type { Rubric } from './rubric';
import { bundleOf, loadSession, runAssessmentsAfterResponse, turnsOf, type SessionRow } from './service';

export const TIPS_PROMPT_VERSION = `${TIPS_PROMPT_ID}@${createHash('sha256').update(TIPS_PROMPT).digest('hex').slice(0, 12)}`;
export const TIP_REASONS = ['Grammar', 'Word choice', 'Clearer', 'More natural', 'More detail'] as const;
export const TIPS_MIN_TURN_WORDS = 8;
export const TIPS_PER_TURN = 2;
export const TIPS_PER_SESSION = 10;

export const TIPS_SCHEMA = {
  type: 'object',
  properties: { tips: { type: 'array', items: { type: 'object', properties: { turn_ref: { type: 'string' }, quote: { type: 'string' }, better: { type: 'string' }, reason: { type: 'string', enum: [...TIP_REASONS] }, why: { type: 'string' } }, required: ['turn_ref', 'quote', 'better', 'reason', 'why'], additionalProperties: false } } },
  required: ['tips'], additionalProperties: false,
};

export interface TipTurn { ref: string; speaker: 'learner' | 'partner'; text: string; disputed: boolean }
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const contentWords = (s: string) => normalise(s).split(' ').filter((w) => w.length >= 4);

/** Tips that pass every check, and why the others were dropped. A model that returns nothing usable is not an error: it means no tips. */
export function validateTips(raw: unknown, turns: TipTurn[], maxQuoteWords: number): { tips: (TurnTip & { turn_ref: string })[]; dropped: string[]; errors: string[] } {
  const dropped: string[] = [];
  if (!isObj(raw) || !Array.isArray(raw.tips)) return { tips: [], dropped, errors: ['The output must be {"tips":[...]}.'] };
  const learner = new Map(turns.filter((t) => t.speaker === 'learner' && !t.disputed && wordCount(t.text) >= TIPS_MIN_TURN_WORDS).map((t) => [t.ref, t.text]));
  const perTurn = new Map<string, number>();
  const tips: (TurnTip & { turn_ref: string })[] = [];
  for (const [i, t] of raw.tips.entries()) {
    const why = ((): string | null => {
      if (!isObj(t)) return 'not an object';
      if (typeof t.turn_ref !== 'string' || !learner.has(t.turn_ref)) return `turn_ref "${String(t.turn_ref).slice(0, 12)}" is not a reliable learner turn of ${TIPS_MIN_TURN_WORDS} or more words`;
      if (typeof t.quote !== 'string' || typeof t.better !== 'string') return 'quote and better must be text';
      const n = wordCount(t.quote);
      if (n < 3 || n > maxQuoteWords) return `quote must be 3 to ${maxQuoteWords} words`;
      if (!containsWords(learner.get(t.turn_ref)!, t.quote)) return 'quote is not in the turn word for word';
      if (normalise(t.better) === normalise(t.quote)) return 'better must differ from the quote';
      if (/\?\s*$/.test(t.better.trim()) && !/\?\s*$/.test(t.quote.trim())) return 'better must not turn a statement into a question';
      if (wordCount(t.better) > Math.ceil(n * 1.5) + 6 || wordCount(t.better) < Math.floor(n / 2)) return 'better must be about as long as the quote';
      const keep = contentWords(t.quote);
      const better = new Set(contentWords(t.better));
      if (keep.length >= 2 && keep.filter((w) => better.has(w)).length / keep.length < 0.5) return 'better must keep the learner\'s own words and meaning';
      if (!TIP_REASONS.includes(t.reason as never)) return 'reason is not one of the allowed labels';
      if (typeof t.why !== 'string' || t.why.trim().length < 5 || t.why.trim().length > 200) return 'why must be one short sentence';
      if ((perTurn.get(t.turn_ref) ?? 0) >= TIPS_PER_TURN) return `more than ${TIPS_PER_TURN} tips for one answer`;
      return null;
    })();
    if (why) { dropped.push(`tip ${i + 1}: ${why}`); continue; }
    const o = t as Record<string, string>;
    perTurn.set(o.turn_ref, (perTurn.get(o.turn_ref) ?? 0) + 1);
    tips.push({ turn_ref: o.turn_ref, sequence: Number(o.turn_ref.slice(1)), quote: o.quote.trim(), better: o.better.trim(), reason: o.reason as TurnTip['reason'], why: o.why.trim() });
  }
  tips.sort((a, b) => a.sequence - b.sequence);
  return { tips: tips.slice(0, TIPS_PER_SESSION), dropped, errors: [] };
}

async function latestReady(s: SessionRow) {
  const [ev] = await sql<{ id: string; attempt: number; report: Report; rubric: string }[]>`
    SELECT id, attempt, report, rubric_version AS rubric FROM rp.conv_evaluation WHERE session_id = ${s.id} AND status = 'succeeded' ORDER BY attempt DESC LIMIT 1`;
  return ev && ev.report?.status === 'ready' ? ev : null;
}

export async function processTips(job: Job) {
  const sessionId = String(job.payload.tips_for);
  const [s] = await sql<SessionRow[]>`SELECT * FROM rp.conv_session WHERE id = ${sessionId} AND tenant_id = ${job.tenant_id}`;
  if (!s) throw new PermanentJobError('The conversation no longer exists.');
  const ev = await latestReady(s);
  if (!ev) throw new PermanentJobError('There is no finished report to add tips to.');
  if (ev.report.tips_state === 'ready' && !job.payload.force) return;   // a re-delivered job changes nothing
  const [r] = await sql<{ config: Rubric }[]>`SELECT config FROM rp.conv_rubric_version WHERE id = ${s.rubric_version_id}`;
  const maxQuote = r?.config.evidence_rules.max_quote_words ?? 40;
  const bundle = await bundleOf(s);
  const turns = (await turnsOf(s.id)).map((t) => ({ ref: `T${t.sequence}`, speaker: t.speaker, text: t.text, disputed: t.disputed }));
  let rejected: string[] = [];
  let result: ReturnType<typeof validateTips> | null = null;
  for (let n = 1; n <= 2; n++) {
    const res = await completeWithRetry({
      task: 'assess_conv', template: TIPS_PROMPT,
      data: {
        topic_json: { title: bundle.topic.title },
        transcript_json: turns.map((t) => ({ ref: t.ref, speaker: t.speaker, text: redactForProvider(t.text), ...(t.disputed ? { unreliable: true } : {}) })),
        rules_json: { min_words_in_a_turn: TIPS_MIN_TURN_WORDS, max_quote_words: maxQuote, max_tips_per_turn: TIPS_PER_TURN, max_tips_in_total: TIPS_PER_SESSION },
        rejected_reasons_json: rejected,
      },
      schema: TIPS_SCHEMA, temperature: 0.2, maxTokens: 3000,
      correlation: { tenant_id: s.tenant_id, session_id: s.id, job: 'tips', prompt_version: TIPS_PROMPT_VERSION, purpose: job.payload.force ? 'rescore' : 'live' },
    });
    let parsed: unknown = null;
    try { parsed = JSON.parse(res.text); } catch { /* validated below */ }
    const v = validateTips(parsed, turns, maxQuote);
    if (!v.errors.length) { result = v; break; }
    rejected = parsed === null ? ['The output was not valid JSON.'] : v.errors;
  }
  if (!result) throw new Error(`The tips output was rejected twice: ${rejected.join(' | ').slice(0, 200)}`);
  const stored = result.tips.map(({ turn_ref: _t, ...tip }) => tip);
  await sql`UPDATE rp.conv_evaluation SET report = report || ${sql.json({ turn_tips: stored, tips_state: 'ready', tips_prompt: TIPS_PROMPT_VERSION } as never)} WHERE id = ${ev.id} AND status = 'succeeded'`;
}

/** The job gave up: say so in the report so nobody waits for tips that will not come. The report itself is untouched. */
export async function tipsExhausted(job: Job) {
  const sessionId = String(job.payload.tips_for);
  await sql`UPDATE rp.conv_evaluation SET report = report || ${sql.json({ tips_state: 'failed' } as never)}
             WHERE session_id = ${sessionId} AND tenant_id = ${job.tenant_id} AND status = 'succeeded' AND NOT (report ? 'turn_tips')`;
}

/** Queue the tips for a finished report. Never throws: a report must not fail because tips could not be queued. */
export async function queueTips(tenantId: string, sessionId: string, attempt: number, force = false) {
  try { await enqueue(sql as never, tenantId, 'conv_evaluate', `conv_tips:${sessionId}:${attempt}${force ? `:${Date.now()}` : ''}`, { tips_for: sessionId, attempt, ...(force ? { force: true } : {}) }, 2); } catch { /* tips are optional */ }
}

/** Operations asks for the tips of a report that has none (a report made before tips existed, or tips that failed). */
export async function generateTips(actor: Actor, sessionId: string) {
  requireRole(actor, 'operator');
  const { s } = await loadSession(actor, sessionId, 'readers');
  const ev = await latestReady(s);
  if (!ev) throw notFound('Report');
  await queueTips(s.tenant_id, s.id, ev.attempt, true);
  await audit(actor, 'conv.tips.requested', 'conv_session', s.id, { attempt: ev.attempt });
  runAssessmentsAfterResponse();
}
