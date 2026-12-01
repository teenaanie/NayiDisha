/**
 * Reading and tidying the topic and rubric registries, for the people who author, review
 * and run them. Creating, submitting and publishing live in service.ts and assess.ts;
 * this adds what an admin screen needs around them: lists, one version in full, sending a
 * submission back, and discarding a draft that is in the way (a topic or rubric can only
 * have one open draft).
 */
import { sql } from '@/lib/db';
import { ApiError, audit, conflict, notFound, type Actor } from '../roleplay/service/context';

type Kind = 'topic' | 'rubric';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Authors and reviewers work with content; operations can read it. Learners and managers cannot. */
function canRead(actor: Actor) { return ['author', 'reviewer', 'operator'].some((r) => actor.roles.includes(r as never)); }
function needRead(actor: Actor) { if (!canRead(actor)) throw new ApiError(403, 'FORBIDDEN', 'You do not have permission for this action.'); }
function need(actor: Actor, role: 'author' | 'reviewer') { if (!actor.roles.includes(role)) throw new ApiError(403, 'FORBIDDEN', 'You do not have permission for this action.'); }

export interface VersionRow { id: string; item_id: string; version: string; status: string; title: string; created_by: string; submitted_by: string | null; published_by: string | null; review_note: string | null; created_at: Date; published_at: Date | null; mine: boolean }

export async function listTopicVersions(actor: Actor): Promise<VersionRow[]> {
  needRead(actor);
  const rows = await sql<(Omit<VersionRow, 'mine' | 'item_id'> & { topic_id: string; created_by_id: string })[]>`
    SELECT v.id, v.topic_id, v.version, v.status, v.bundle->'topic'->>'title' AS title, v.review_note, v.created_at, v.published_at, v.created_by AS created_by_id,
           (SELECT display_name FROM rp.app_user WHERE id = v.created_by) AS created_by,
           (SELECT display_name FROM rp.app_user WHERE id = v.submitted_by) AS submitted_by,
           (SELECT display_name FROM rp.app_user WHERE id = v.published_by) AS published_by
      FROM rp.conv_topic_version v WHERE v.tenant_id = ${actor.tenant_id} ORDER BY v.topic_id, v.created_at DESC`;
  return rows.map(({ topic_id, created_by_id, ...r }) => ({ ...r, item_id: topic_id, mine: created_by_id === actor.user_id }));
}

export async function listRubricVersions(actor: Actor): Promise<VersionRow[]> {
  needRead(actor);
  const rows = await sql<(Omit<VersionRow, 'mine' | 'item_id'> & { rubric_id: string; created_by_id: string })[]>`
    SELECT v.id, v.rubric_id, v.version, v.status, v.config->'rubric'->>'title' AS title, v.review_note, v.created_at, v.published_at, v.created_by AS created_by_id,
           (SELECT display_name FROM rp.app_user WHERE id = v.created_by) AS created_by,
           (SELECT display_name FROM rp.app_user WHERE id = v.submitted_by) AS submitted_by,
           (SELECT display_name FROM rp.app_user WHERE id = v.published_by) AS published_by
      FROM rp.conv_rubric_version v WHERE v.tenant_id = ${actor.tenant_id} ORDER BY v.rubric_id, v.created_at DESC`;
  return rows.map(({ rubric_id, created_by_id, ...r }) => ({ ...r, item_id: rubric_id, mine: created_by_id === actor.user_id }));
}

/** One version in full, as JSON. */
export async function getVersionJson(actor: Actor, kind: Kind, id: string): Promise<{ id: string; item_id: string; version: string; status: string; content: unknown }> {
  needRead(actor);
  if (!UUID.test(id)) throw notFound(kind === 'topic' ? 'Topic' : 'Rubric');
  const [r] = kind === 'topic'
    ? await sql<{ id: string; item_id: string; version: string; status: string; content: unknown }[]>`SELECT id, topic_id AS item_id, version, status, bundle AS content FROM rp.conv_topic_version WHERE id = ${id} AND tenant_id = ${actor.tenant_id}`
    : await sql<{ id: string; item_id: string; version: string; status: string; content: unknown }[]>`SELECT id, rubric_id AS item_id, version, status, config AS content FROM rp.conv_rubric_version WHERE id = ${id} AND tenant_id = ${actor.tenant_id}`;
  if (!r) throw notFound(kind === 'topic' ? 'Topic' : 'Rubric');
  return r;
}

async function load(kind: Kind, actor: Actor, id: string) {
  if (!UUID.test(id)) throw notFound(kind === 'topic' ? 'Topic' : 'Rubric');
  const [r] = kind === 'topic'
    ? await sql<{ id: string; item_id: string; version: string; status: string }[]>`SELECT id, topic_id AS item_id, version, status FROM rp.conv_topic_version WHERE id = ${id} AND tenant_id = ${actor.tenant_id}`
    : await sql<{ id: string; item_id: string; version: string; status: string }[]>`SELECT id, rubric_id AS item_id, version, status FROM rp.conv_rubric_version WHERE id = ${id} AND tenant_id = ${actor.tenant_id}`;
  if (!r) throw notFound(kind === 'topic' ? 'Topic' : 'Rubric');
  return r;
}

/** An author throws away a draft or a submission that is not wanted, which frees the topic or rubric for a new draft. Published versions are never deleted. */
export async function discardDraft(actor: Actor, kind: Kind, id: string) {
  need(actor, 'author');
  const r = await load(kind, actor, id);
  if (!['draft', 'in_review'].includes(r.status)) throw conflict('NOT_A_DRAFT', 'Only a draft or a submission in review can be discarded.');
  if (kind === 'topic') await sql`DELETE FROM rp.conv_topic_version WHERE id = ${id} AND status IN ('draft','in_review')`;
  else await sql`DELETE FROM rp.conv_rubric_version WHERE id = ${id} AND status IN ('draft','in_review')`;
  await audit(actor, `conv.${kind}.draft_discarded`, `conv_${kind}`, id, { item_id: r.item_id, version: r.version });
}

/** A reviewer sends a submission back to its author with a note, instead of publishing it. */
export async function sendBack(actor: Actor, kind: Kind, id: string, note: string) {
  need(actor, 'reviewer');
  const r = await load(kind, actor, id);
  if (r.status !== 'in_review') throw conflict('NOT_IN_REVIEW', 'Only a submission in review can be sent back.');
  const text = note.trim().slice(0, 500);
  if (!text) throw new ApiError(400, 'NOTE_REQUIRED', 'Say what needs to change.');
  if (kind === 'topic') await sql`UPDATE rp.conv_topic_version SET status = 'draft', submitted_by = NULL, review_note = ${text} WHERE id = ${id} AND status = 'in_review'`;
  else await sql`UPDATE rp.conv_rubric_version SET status = 'draft', submitted_by = NULL, review_note = ${text} WHERE id = ${id} AND status = 'in_review'`;
  await audit(actor, `conv.${kind}.sent_back`, `conv_${kind}`, id, { item_id: r.item_id, version: r.version });
}
