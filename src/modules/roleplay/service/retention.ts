import { sql } from '@/lib/db';
import { audit, requireRole, type Actor } from './context';

/**
 * Retention (spec §17, §23; AT25).
 *
 * Sessions older than the tenant's retention period are deleted with
 * everything derived from them: turns, analysis, disclosure ledger, snapshot,
 * evaluation runs and their evidence, scores, findings, reports, retry plans,
 * operations and analytics facts. Audit rows keep IDs and hashes only and are
 * governed by a separate policy (open decision).
 *
 * Backups: deleted rows persist in database backups until those expire.
 * Restoring an old backup brings them back; the purge must be re-run after any
 * restore before the database serves traffic (docs/roleplay/RUNBOOK.md).
 */
type Tx = typeof sql;

/**
 * Delete practice-coach sessions and conversation-coach sessions with everything derived from them.
 * Used by the retention purge and by learner erasure, so the two can never drift apart.
 */
export async function deleteRoleplayData(tx: Tx, ids: { practice?: string[]; conversations?: string[] }) {
  const conv = ids.conversations ?? [], practice = ids.practice ?? [];
  if (conv.length) {
    await tx`DELETE FROM rp.conv_human_grade WHERE session_id = ANY(${conv})`;
    await tx`DELETE FROM rp.conv_evaluation WHERE session_id = ANY(${conv})`;
    await tx`DELETE FROM rp.job WHERE payload->>'session_id' = ANY(${conv})`;
    await tx`DELETE FROM rp.conv_turn WHERE session_id = ANY(${conv})`;
    await tx`DELETE FROM rp.conv_session WHERE id = ANY(${conv})`;
  }
  if (practice.length) {
    // Children first; parent_session_id links are cleared so a retry chain can be purged in any order.
    await tx`UPDATE rp.session SET parent_session_id = NULL WHERE parent_session_id = ANY(${practice})`;
    await tx`DELETE FROM rp.analytics_fact WHERE session_id = ANY(${practice})`;
    await tx`DELETE FROM rp.retry_plan WHERE session_id = ANY(${practice})`;
    await tx`DELETE FROM rp.evaluation_run WHERE session_id = ANY(${practice})`;   // cascades evidence, scores, findings, reports
    await tx`DELETE FROM rp.transcript_snapshot WHERE session_id = ANY(${practice})`;
    await tx`DELETE FROM rp.disclosure_event WHERE session_id = ANY(${practice})`;
    await tx`DELETE FROM rp.turn_analysis WHERE session_id = ANY(${practice})`;
    await tx`DELETE FROM rp.operation WHERE session_id = ANY(${practice})`;
    await tx`DELETE FROM rp.job WHERE payload->>'session_id' = ANY(${practice})`;
    await tx`DELETE FROM rp.turn_input WHERE session_id = ANY(${practice})`;
    await tx`DELETE FROM rp.turn WHERE session_id = ANY(${practice})`;
    await tx`DELETE FROM rp.session WHERE id = ANY(${practice})`;
  }
}

export async function purgeExpired(actor: Actor | null, tenantId: string, opts: { olderThanDays?: number; sessionIds?: string[] } = {}) {
  if (actor) requireRole(actor, 'tenant_admin');
  const [t] = await sql<{ retention_days: number }[]>`SELECT retention_days FROM rp.tenant WHERE id = ${tenantId}`;
  const days = opts.olderThanDays ?? t.retention_days;
  // Conversation-coach sessions follow the same retention period; their turns go with them.
  const convIds = opts.sessionIds ? [] : (await sql<{ id: string }[]>`SELECT id FROM rp.conv_session WHERE tenant_id = ${tenantId} AND started_at < now() - make_interval(days => ${days})`).map((r) => r.id);
  if (convIds.length) {
    await sql.begin(async (tx) => {
      await deleteRoleplayData(tx as never, { conversations: convIds });
      await audit(actor, 'retention.purged', 'tenant', tenantId, { conversations: convIds.length, older_than_days: days }, {}, tx as never);
    });
  }
  const ids = opts.sessionIds ?? (await sql<{ id: string }[]>`SELECT id FROM rp.session WHERE tenant_id = ${tenantId} AND started_at < now() - make_interval(days => ${days})`).map((r) => r.id);
  if (!ids.length) return { purged: 0, conversations_purged: convIds.length };
  await sql.begin(async (tx) => {
    await deleteRoleplayData(tx as never, { practice: ids });
    await audit(actor, 'retention.purged', 'tenant', tenantId, { sessions: ids.length, older_than_days: days }, {}, tx as never);
  });
  return { purged: ids.length, conversations_purged: convIds.length };
}

/**
 * A learner's erasure request (app.data_request, kind ERASURE): remove everything the practice coach and the
 * conversation coach hold about them, and anonymise their account. Runs inside the caller's transaction so it
 * is all or nothing with the rest of the erasure. `subject` is the identity the learner signs in as
 * (nd:candidate:<candidate id>); a person who never used either coach simply has nothing to remove.
 * Audit rows keep ids only, as for retention.
 */
export async function eraseLearner(tx: Tx, subject: string) {
  const users = await tx<{ id: string; tenant_id: string }[]>`SELECT id, tenant_id FROM rp.app_user WHERE subject = ${subject}`;
  let practice = 0, conversations = 0;
  for (const u of users) {
    const p = (await tx<{ id: string }[]>`SELECT id FROM rp.session WHERE learner_id = ${u.id} AND tenant_id = ${u.tenant_id}`).map((r) => r.id);
    const c = (await tx<{ id: string }[]>`SELECT id FROM rp.conv_session WHERE learner_id = ${u.id} AND tenant_id = ${u.tenant_id}`).map((r) => r.id);
    await deleteRoleplayData(tx, { practice: p, conversations: c });
    await tx`DELETE FROM rp.voice_consent WHERE user_id = ${u.id}`;
    await tx`UPDATE rp.app_user SET display_name = 'Deleted learner', status = 'deleted' WHERE id = ${u.id}`;
    await audit(null, 'learner.erased', 'app_user', u.id, { practice_sessions: p.length, conversations: c.length }, {}, tx);
    practice += p.length; conversations += c.length;
  }
  return { practice_sessions: practice, conversations };
}
