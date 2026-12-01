/**
 * Operator controls for the conversation coach: a pause switch (checklist A19) and an honest
 * statement of which AI is running.
 *
 * Pausing stops new conversations and new turns with a calm message; what has already been said is
 * kept, and a finished conversation is assessed once the coach is resumed. It is a tenant setting, so
 * it takes effect at once, with no deploy, and every change is audited.
 */
import { sql } from '@/lib/db';
import { ApiError, audit, requireRole, type Actor } from '../roleplay/service/context';

export interface PauseState { paused: boolean; note: string | null; since: string | null }

export async function pauseState(tenantId: string): Promise<PauseState> {
  const [t] = await sql<{ settings: { conv_paused?: boolean; conv_paused_note?: string; conv_paused_at?: string } }[]>`SELECT settings FROM rp.tenant WHERE id = ${tenantId}`;
  const s = t?.settings ?? {};
  return { paused: s.conv_paused === true, note: s.conv_paused_note ?? null, since: s.conv_paused_at ?? null };
}

export const PAUSED_MESSAGE = 'Conversation practice is paused for a short while. Your work so far is saved. Please try again later.';

/** Throws a calm 503 when the coach is paused. */
export async function assertNotPaused(tenantId: string) {
  if ((await pauseState(tenantId)).paused) throw new ApiError(503, 'PAUSED', PAUSED_MESSAGE, true);
}

export async function setPaused(actor: Actor, paused: boolean, note = ''): Promise<PauseState> {
  requireRole(actor, 'operator');
  const text = note.trim().slice(0, 200);
  if (paused) {
    await sql`UPDATE rp.tenant SET settings = settings || ${sql.json({ conv_paused: true, conv_paused_note: text, conv_paused_at: new Date().toISOString() } as never)} WHERE id = ${actor.tenant_id}`;
  } else {
    await sql`UPDATE rp.tenant SET settings = settings - 'conv_paused' - 'conv_paused_note' - 'conv_paused_at' WHERE id = ${actor.tenant_id}`;
  }
  await audit(actor, paused ? 'conv.paused' : 'conv.resumed', 'tenant', actor.tenant_id, { note: text });
  return pauseState(actor.tenant_id);
}

export interface AiMode { mock: boolean; provider: string; partner_model: string | null; evaluator_model: string | null }

/** Which AI the partner and the assessor really use. Never includes a key. */
export function aiMode(): AiMode {
  const provider = process.env.RP_PROVIDER ?? 'mock';
  if (provider === 'mock') return { mock: true, provider, partner_model: null, evaluator_model: null };
  return { mock: false, provider, partner_model: process.env.RP_LLM_MODEL_CONVERSE ?? process.env.RP_LLM_MODEL ?? null, evaluator_model: process.env.RP_LLM_MODEL_ASSESS_CONV ?? process.env.RP_LLM_MODEL_EVALUATOR ?? process.env.RP_LLM_MODEL ?? null };
}
