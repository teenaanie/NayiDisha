/**
 * Conversation coach service: topic registry, sessions, turns.
 *
 * Reuses the roleplay platform's tenants, roles, teams, audit, metrics and
 * rate limits. Authorisation is on the server for every read and write; an
 * object the actor may not see is a 404, never a 403, so IDs reveal nothing.
 */
import { after } from 'next/server';
import { sql } from '@/lib/db';
import { canonicalJson, sha256 } from '../roleplay/config/compile';
import { ApiError, audit, conflict, metric, notFound, requireRole, type Actor } from '../roleplay/service/context';
import { rateLimit, spendProviderBudget } from '../roleplay/service/guards';
import { drain, enqueue, registerHandler } from '../roleplay/service/jobs';
import { validateTopicBundle, type TopicBundle } from './contracts';
import { direct, wantsToEnd, learnerTurnInfo, HARD_STOP_MS, TARGET_END_MS, type Move } from './director';
import { computeMetrics, type SpeakingMetrics } from './metrics';
import { assertNotPaused } from './controls';
import { assertPracticeLeft } from './public';
import { ENGINE_VERSION, PROMPT_VERSION, partnerReply } from './partner';

export const IDLE_EXPIRY_MS = 10 * 60_000;
/** A reply claim older than this is a crashed request. It is longer than the slowest a reply can be (a model call can take 30 s, with retries). */
export const PENDING_STALE_SECONDS = 150;
export const MAX_TURN_CHARS = 1200;

type Tx = typeof sql;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const semverParts = (v: string) => v.split('.').map(Number);
const semverGreater = (a: string, b: string) => { const x = semverParts(a), y = semverParts(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

// ---- topic registry --------------------------------------------------------------

interface TopicRow { id: string; topic_id: string; version: string; status: string; bundle: TopicBundle; bundle_hash: string; created_by: string; submitted_by: string | null }

export async function createTopicDraft(actor: Actor, input: unknown) {
  requireRole(actor, 'author');
  const v = validateTopicBundle(input);
  if (!v.ok) throw new ApiError(422, 'INVALID_TOPIC', 'The topic does not validate.', false, { errors: v.errors });
  const b = v.bundle;
  const [latest] = await sql<{ version: string }[]>`SELECT version FROM rp.conv_topic_version WHERE tenant_id = ${actor.tenant_id} AND topic_id = ${b.topic.id} AND status IN ('published','retired') ORDER BY published_at DESC NULLS LAST LIMIT 1`;
  if (latest && !semverGreater(b.topic.version, latest.version)) throw conflict('VERSION_NOT_NEWER', `Version ${b.topic.version} is not newer than the published ${latest.version}; published versions are immutable.`);
  try {
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO rp.conv_topic_version (tenant_id, topic_id, version, status, bundle, bundle_hash, created_by)
      VALUES (${actor.tenant_id}, ${b.topic.id}, ${b.topic.version}, 'draft', ${sql.json(b as never)}, ${sha256(canonicalJson(b))}, ${actor.user_id}) RETURNING id`;
    await audit(actor, 'conv.topic.draft_created', 'conv_topic', row.id, { topic_id: b.topic.id, version: b.topic.version });
    return { topic_version_id: row.id, topic_id: b.topic.id, version: b.topic.version };
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw conflict('DRAFT_EXISTS', 'This topic already has an open draft or that version exists.');
    throw e;
  }
}

async function loadTopicRow(actor: Actor, id: string): Promise<TopicRow> {
  if (!UUID.test(id)) throw notFound('Topic');
  const [r] = await sql<TopicRow[]>`SELECT * FROM rp.conv_topic_version WHERE id = ${id} AND tenant_id = ${actor.tenant_id}`;
  if (!r) throw notFound('Topic');
  return r;
}

export async function submitTopic(actor: Actor, id: string) {
  requireRole(actor, 'author');
  const r = await loadTopicRow(actor, id);
  if (r.status !== 'draft') throw conflict('NOT_A_DRAFT', 'Only a draft can be submitted for review.');
  await sql`UPDATE rp.conv_topic_version SET status = 'in_review', submitted_by = ${actor.user_id} WHERE id = ${id}`;
  await audit(actor, 'conv.topic.submitted', 'conv_topic', id, { topic_id: r.topic_id, version: r.version });
}

export async function publishTopic(actor: Actor, id: string, note: string) {
  requireRole(actor, 'reviewer');
  const r = await loadTopicRow(actor, id);
  if (r.status !== 'in_review') throw conflict('NOT_IN_REVIEW', 'Only a topic in review can be published.');
  const [t] = await sql<{ settings: { author_reviewer_combined?: boolean } }[]>`SELECT settings FROM rp.tenant WHERE id = ${actor.tenant_id}`;
  if (r.submitted_by === actor.user_id && !t?.settings?.author_reviewer_combined) throw new ApiError(403, 'SELF_REVIEW', 'The person who submitted a topic cannot publish it.');
  await sql`UPDATE rp.conv_topic_version SET status = 'published', published_by = ${actor.user_id}, published_at = now(), review_note = ${note.slice(0, 500)} WHERE id = ${id}`;
  await audit(actor, 'conv.topic.published', 'conv_topic', id, { topic_id: r.topic_id, version: r.version }, { after: r.bundle_hash });
}

export interface TopicCard {
  topic_id: string; version: string; title: string; category: string; level_min: string; level_max: string;
  summary: string; learner_brief: string; target_minutes: number;
}
const card = (b: TopicBundle): TopicCard => ({ topic_id: b.topic.id, version: b.topic.version, title: b.topic.title, category: b.topic.category, level_min: b.topic.level_min, level_max: b.topic.level_max, summary: b.topic.summary, learner_brief: b.topic.learner_brief, target_minutes: b.topic.target_minutes });

/** The latest published version of every topic. Learners get cards only: never the pack. */
export async function listTopics(actor: Actor): Promise<TopicCard[]> {
  const rows = await sql<{ bundle: TopicBundle }[]>`
    SELECT DISTINCT ON (topic_id) bundle FROM rp.conv_topic_version
     WHERE tenant_id = ${actor.tenant_id} AND status = 'published' ORDER BY topic_id, published_at DESC`;
  return rows.map((r) => card(r.bundle)).sort((a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title));
}

// ---- sessions ---------------------------------------------------------------------

export interface SessionRow {
  id: string; tenant_id: string; learner_id: string; topic_version_id: string; topic_id: string; topic_version: string; bundle_hash: string;
  prompt_version: string; engine_version: string; state: 'active' | 'completed' | 'abandoned' | 'evaluating' | 'reported' | 'evaluation_failed'; profile: Record<string, string>;
  rubric_version_id: string | null; rubric_version: string | null;
  started_at: Date; last_activity_at: Date; completed_at: Date | null; elapsed_ms: string | number; learner_turn_count: number;
  pending_since: Date | null; metrics: SpeakingMetrics | null;
}
export interface TurnRow {
  id: string; sequence: number; speaker: 'learner' | 'partner'; text: string; created_at: Date; elapsed_ms: string | number; client_message_id: string | null;
  input_mode: string; disputed: boolean; origin: string; generation: { subtopic_index?: number; subtopic_id?: string; move?: Move } | null;
  timing: { delay_ms: number; speak_ms: number | null } | null;
}

const PROFILE_KEYS = ['degree', 'year', 'job_interest'] as const;
function cleanProfile(p: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (p && typeof p === 'object') for (const k of PROFILE_KEYS) {
    const v = (p as Record<string, unknown>)[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80);
  }
  return out;
}

export type Viewer = 'owner' | 'manager' | 'operator';

/** Owner; or, when `access` allows, a manager of the learner's team or an operator. Anything else: 404. */
export async function loadSession(actor: Actor, id: string, access: 'owner' | 'readers' = 'owner', conn: Tx = sql): Promise<{ s: SessionRow; viewer: Viewer }> {
  if (!UUID.test(id)) throw notFound('Conversation');
  const [s] = await conn<SessionRow[]>`SELECT * FROM rp.conv_session WHERE id = ${id} AND tenant_id = ${actor.tenant_id}`;
  if (!s) throw notFound('Conversation');
  if (s.learner_id === actor.user_id) return { s, viewer: 'owner' };
  if (access === 'readers') {
    if (actor.roles.includes('operator')) return { s, viewer: 'operator' };
    if (actor.roles.includes('manager') && actor.managed_team_ids.length) {
      const [m] = await conn`SELECT 1 FROM rp.team_membership WHERE user_id = ${s.learner_id} AND tenant_id = ${actor.tenant_id} AND role = 'member' AND team_id = ANY(${actor.managed_team_ids}) AND (valid_to IS NULL OR valid_to > now())`;
      // A manager reads a conversation once it is finished, never while the learner is still talking.
      if (m && s.state !== 'active') return { s, viewer: 'manager' };
    }
  }
  throw notFound('Conversation');
}

export async function turnsOf(sessionId: string, conn: Tx = sql) {
  return conn<TurnRow[]>`SELECT id, sequence, speaker, text, created_at, elapsed_ms, client_message_id, input_mode, disputed, origin, generation, timing FROM rp.conv_turn WHERE session_id = ${sessionId} ORDER BY sequence`;
}

const publicTurn = (t: TurnRow) => ({ turn_id: t.id, sequence: t.sequence, speaker: t.speaker, text: t.text, created_at: t.created_at, elapsed_ms: Number(t.elapsed_ms), input_mode: t.input_mode, disputed: t.disputed });

export async function bundleOf(s: SessionRow, conn: Tx = sql): Promise<TopicBundle> {
  const [r] = await conn<{ bundle: TopicBundle }[]>`SELECT bundle FROM rp.conv_topic_version WHERE id = ${s.topic_version_id} AND tenant_id = ${s.tenant_id}`;
  return r.bundle;
}

function view(s: SessionRow, b: TopicBundle, turns: TurnRow[], viewer: Viewer) {
  const elapsed = s.state === 'active' ? Date.now() - new Date(s.started_at).getTime() : Number(s.elapsed_ms);
  const lastPartner = [...turns].reverse().find((t) => t.speaker === 'partner');
  return {
    session_id: s.id, viewer, topic_id: s.topic_id, topic_title: b.topic.title, topic_version: s.topic_version, state: s.state,
    started_at: s.started_at, completed_at: s.completed_at, elapsed_ms: elapsed,
    target_ms: b.topic.target_minutes * 60_000, remaining_ms: Math.max(0, TARGET_END_MS - elapsed),
    learner_turn_count: s.learner_turn_count,
    partner_name: b.persona.name,
    conversation_over: lastPartner?.generation?.move === 'goodbye',
    transcript: turns.map(publicTurn),
    metrics: s.metrics ? { ...s.metrics, subtopics_covered: undefined, subtopics_covered_count: s.metrics.subtopics_covered.length } : null,
  };
}

async function markAbandoned(id: string) {
  await sql`UPDATE rp.conv_session SET state = 'abandoned', completed_at = now(), pending_since = NULL WHERE id = ${id} AND state = 'active'`;
}

/** The tenant's current rubric: the latest published version of the configured rubric id (default CONV_COMM). */
export async function latestRubric(tenantId: string): Promise<{ id: string; version: string } | null> {
  const [t] = await sql<{ settings: { conv_rubric_id?: string } }[]>`SELECT settings FROM rp.tenant WHERE id = ${tenantId}`;
  const [r] = await sql<{ id: string; version: string }[]>`
    SELECT id, version FROM rp.conv_rubric_version WHERE tenant_id = ${tenantId} AND rubric_id = ${t?.settings?.conv_rubric_id ?? 'CONV_COMM'} AND status = 'published' ORDER BY published_at DESC LIMIT 1`;
  return r ?? null;
}

export async function startSession(actor: Actor, input: { topic_id: string; profile?: unknown }) {
  requireRole(actor, 'learner');
  await assertNotPaused(actor.tenant_id);
  await rateLimit(actor, 'start');
  const [tv] = await sql<{ id: string; version: string; bundle: TopicBundle; bundle_hash: string }[]>`
    SELECT id, version, bundle, bundle_hash FROM rp.conv_topic_version
     WHERE tenant_id = ${actor.tenant_id} AND topic_id = ${String(input.topic_id).slice(0, 64)} AND status = 'published' ORDER BY published_at DESC LIMIT 1`;
  if (!tv) throw notFound('Topic');

  // Starting again resumes an unexpired conversation on the same topic; an idle one is closed first.
  const [open] = await sql<SessionRow[]>`SELECT * FROM rp.conv_session WHERE tenant_id = ${actor.tenant_id} AND learner_id = ${actor.user_id} AND topic_id = ${tv.bundle.topic.id} AND state = 'active'`;
  if (open) {
    if (Date.now() - new Date(open.last_activity_at).getTime() < IDLE_EXPIRY_MS) return { resumed: true, session: view(open, await bundleOf(open), await turnsOf(open.id), 'owner') };
    await markAbandoned(open.id);
  }

  await assertPracticeLeft(actor);   // practice accounts only: a resumed conversation above is never blocked
  const b = tv.bundle;
  const rubric = await latestRubric(actor.tenant_id);   // the rubric in force now stays with this conversation
  try {
    const id = await sql.begin(async (tx) => {
      const [s] = await tx<{ id: string }[]>`
        INSERT INTO rp.conv_session (tenant_id, learner_id, topic_version_id, topic_id, topic_version, bundle_hash, prompt_version, engine_version, state, profile, rubric_version_id, rubric_version)
        VALUES (${actor.tenant_id}, ${actor.user_id}, ${tv.id}, ${b.topic.id}, ${tv.version}, ${tv.bundle_hash}, ${PROMPT_VERSION}, ${ENGINE_VERSION}, 'active', ${tx.json(cleanProfile(input.profile) as never)}, ${rubric?.id ?? null}, ${rubric?.version ?? null})
        RETURNING id`;
      await tx`
        INSERT INTO rp.conv_turn (tenant_id, session_id, sequence, speaker, text, elapsed_ms, input_mode, origin, generation)
        VALUES (${actor.tenant_id}, ${s.id}, 0, 'partner', ${b.opening}, 0, 'system', 'opening',
                ${tx.json({ phase: 'warm_up', move: 'ask_subtopic', subtopic_index: 0, subtopic_id: b.subtopics[0].id, prompt_version: PROMPT_VERSION } as never)})`;
      return s.id;
    });
    await metric('conv_session_started', 1, { topic: b.topic.id }, actor.tenant_id);
    const { s, viewer } = await loadSession(actor, id);
    return { resumed: false, session: view(s, b, await turnsOf(id), viewer) };
  } catch (e) {
    // Two taps on "Start" at once: the unique index lets one through; the other gets the same conversation.
    if ((e as { code?: string }).code === '23505') {
      const [again] = await sql<SessionRow[]>`SELECT * FROM rp.conv_session WHERE tenant_id = ${actor.tenant_id} AND learner_id = ${actor.user_id} AND topic_id = ${b.topic.id} AND state = 'active'`;
      if (again) return { resumed: true, session: view(again, b, await turnsOf(again.id), 'owner') };
    }
    throw e;
  }
}

/** The learner's name, for a manager or operations looking at someone else's conversation. */
export async function learnerName(s: Pick<SessionRow, 'learner_id' | 'tenant_id'>, viewer: Viewer): Promise<string | null> {
  if (viewer === 'owner') return null;
  const [u] = await sql<{ display_name: string }[]>`SELECT display_name FROM rp.app_user WHERE id = ${s.learner_id} AND tenant_id = ${s.tenant_id}`;
  return u?.display_name ?? null;
}

export async function getSession(actor: Actor, id: string) {
  const { s, viewer } = await loadSession(actor, id, 'readers');
  return { ...view(s, await bundleOf(s), await turnsOf(s.id), viewer), learner_name: await learnerName(s, viewer) };
}

/** The learner's own conversations, newest first. `limit`/`offset` page through them (the API default stays 50, the screens ask for a page). */
export async function listMySessions(actor: Actor, page: { limit?: number; offset?: number } = {}) {
  const limit = Math.min(Math.max(Math.trunc(page.limit ?? 50), 1), 100), offset = Math.max(Math.trunc(page.offset ?? 0), 0);
  const rows = await sql<{ id: string; topic_id: string; title: string; state: string; started_at: Date; elapsed_ms: string; learner_turn_count: number; ev_status: string | null }[]>`
    SELECT s.id, s.topic_id, v.bundle->'topic'->>'title' AS title, s.state, s.started_at, s.elapsed_ms, s.learner_turn_count, e.status AS ev_status
      FROM rp.conv_session s JOIN rp.conv_topic_version v ON v.id = s.topic_version_id AND v.tenant_id = s.tenant_id
      LEFT JOIN LATERAL (SELECT status FROM rp.conv_evaluation WHERE session_id = s.id AND status IN ('succeeded','insufficient') ORDER BY attempt DESC LIMIT 1) e ON TRUE
     WHERE s.tenant_id = ${actor.tenant_id} AND s.learner_id = ${actor.user_id} ORDER BY s.started_at DESC, s.id LIMIT ${limit} OFFSET ${offset}`;
  return rows.map((r) => ({ session_id: r.id, topic_id: r.topic_id, topic_title: r.title, state: r.state, started_at: r.started_at, elapsed_ms: Number(r.elapsed_ms), learner_turn_count: r.learner_turn_count, report_state: r.state === 'reported' && r.ev_status === 'insufficient' ? 'insufficient' as const : null }));
}

export async function countMySessions(actor: Actor): Promise<number> {
  const [r] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM rp.conv_session WHERE tenant_id = ${actor.tenant_id} AND learner_id = ${actor.user_id}`;
  return r?.n ?? 0;
}

export interface TurnInput { client_message_id: string; text: string; input_mode?: 'voice' | 'text'; speech_provider?: string; timing?: { delay_ms?: unknown; speak_ms?: unknown } }

const MAX_TIMING_MS = 10 * 60_000;
/** The browser's timing of a spoken answer. Anything out of range or not a whole number is dropped, never trusted or fixed. */
export function cleanTiming(t: unknown): { delay_ms: number; speak_ms: number | null } | null {
  if (!t || typeof t !== 'object') return null;
  const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_TIMING_MS;
  const { delay_ms, speak_ms } = t as Record<string, unknown>;
  if (!ok(delay_ms)) return null;
  return { delay_ms: Math.round(delay_ms), speak_ms: ok(speak_ms) ? Math.round(speak_ms) : null };
}

export async function submitTurn(actor: Actor, sessionId: string, input: TurnInput) {
  requireRole(actor, 'learner');
  const cid = String(input.client_message_id ?? '');
  if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(cid)) throw new ApiError(400, 'INVALID_MESSAGE_ID', 'client_message_id is required (letters, digits and _ . : -, up to 80).');
  const text = String(input.text ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
  if (!text) throw new ApiError(400, 'EMPTY_MESSAGE', 'There is nothing to send yet.');
  if (text.length > MAX_TURN_CHARS) throw new ApiError(400, 'MESSAGE_TOO_LONG', `Please keep one answer under ${MAX_TURN_CHARS} characters.`);
  const mode = input.input_mode === 'voice' ? 'voice' : 'text';
  const recogniser = mode === 'voice' && typeof input.speech_provider === 'string' && /^[a-z0-9_.:-]{1,40}$/i.test(input.speech_provider) ? input.speech_provider : null;
  const timing = mode === 'voice' ? cleanTiming(input.timing) : null;   // typed answers have no speaking time
  await rateLimit(actor, 'turn');
  await assertNotPaused(actor.tenant_id);

  const { s } = await loadSession(actor, sessionId);

  // A repeat of the same message returns the stored reply; it never creates a second turn.
  const [dup] = await sql<TurnRow[]>`SELECT * FROM rp.conv_turn WHERE session_id = ${s.id} AND client_message_id = ${cid}`;
  if (dup) {
    const [reply] = await sql<TurnRow[]>`SELECT * FROM rp.conv_turn WHERE session_id = ${s.id} AND sequence = ${dup.sequence + 1}`;
    if (reply) return { duplicate: true, learner_turn: publicTurn(dup), partner_turn: publicTurn(reply), conversation_over: reply.generation?.move === 'goodbye' };
    // The line was saved but its reply never was (the request died in between). Make the reply now, once.
    if (s.state !== 'active') return { duplicate: true, learner_turn: publicTurn(dup), partner_turn: null, conversation_over: false };
  } else {
    if (s.state !== 'active') throw conflict('SESSION_NOT_ACTIVE', 'This conversation has ended.');
    if (Date.now() - new Date(s.last_activity_at).getTime() > IDLE_EXPIRY_MS) { await markAbandoned(s.id); throw conflict('SESSION_EXPIRED', 'This conversation timed out after a long pause. Start a new one when you are ready.'); }
    if (Date.now() - new Date(s.started_at).getTime() > HARD_STOP_MS) throw conflict('TIME_UP', 'The conversation time is over. Finish to see your results.');
  }

  // One reply in flight per conversation. The claim is stamped (to the millisecond) so only its owner can release it,
  // and a claim older than PENDING_STALE_SECONDS is a crashed request that can be taken over.
  const [claimed] = await sql<{ pending_since: Date }[]>`
    UPDATE rp.conv_session SET pending_since = date_trunc('milliseconds', clock_timestamp()), last_activity_at = now()
     WHERE id = ${s.id} AND state = 'active' AND (pending_since IS NULL OR pending_since < now() - make_interval(secs => ${PENDING_STALE_SECONDS})) RETURNING pending_since`;
  if (!claimed) throw new ApiError(409, 'REPLY_PENDING', 'Your partner is still replying. One moment.', true);

  const started = Date.now();
  try {
    const b = await bundleOf(s);
    let learnerRow: TurnRow;
    if (dup) learnerRow = dup;
    else {
      try {
        [learnerRow] = await sql<TurnRow[]>`
          INSERT INTO rp.conv_turn (tenant_id, session_id, sequence, speaker, text, elapsed_ms, client_message_id, input_mode, speech_provider, origin, timing)
          VALUES (${s.tenant_id}, ${s.id}, (SELECT COALESCE(MAX(sequence), -1) + 1 FROM rp.conv_turn WHERE session_id = ${s.id}), 'learner', ${text},
                  (EXTRACT(EPOCH FROM (clock_timestamp() - ${s.started_at})) * 1000)::bigint, ${cid}, ${mode}, ${recogniser}, 'live', ${timing ? sql.json(timing as never) : null})
          RETURNING id, sequence, speaker, text, created_at, elapsed_ms, client_message_id, input_mode, disputed, origin, generation, timing`;
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new ApiError(409, 'REPLY_PENDING', 'That message is already being handled.', true);
        throw e;
      }
    }

    const turns = await turnsOf(s.id);
    const direction = direct({
      bundle: b,
      elapsed_ms: Number(learnerRow.elapsed_ms),
      learner_turns: turns.filter((t) => t.speaker === 'learner' && t.sequence <= learnerRow.sequence).map(learnerTurnInfo),
      wants_to_end: wantsToEnd(learnerRow.text),
      partner_turns: turns.filter((t) => t.speaker === 'partner' && t.generation?.subtopic_index !== undefined).map((t) => ({ subtopic_index: t.generation!.subtopic_index!, move: (t.generation!.move ?? 'ask_subtopic') as Move })),
    });
    // The tenant's daily call budget (the practice coach honours the same one). When it is used up the learner still gets a reply:
    // the pack's own question, with no model call.
    let skipModel: string | undefined;
    try { await spendProviderBudget(s.tenant_id); } catch (e) { if (e instanceof ApiError && e.code === 'BUDGET_EXHAUSTED') skipModel = 'daily budget used'; else throw e; }
    const result = await partnerReply({
      bundle: b, direction, profile: s.profile, skipModel,
      history: turns.filter((t) => t.sequence <= learnerRow.sequence).map((t) => ({ speaker: t.speaker, text: t.text })),
      correlation: { tenant_id: s.tenant_id, session_id: s.id },
    });
    if (skipModel) await metric('conv_budget_exhausted', 1, { move: direction.move }, s.tenant_id);
    const [partnerRow] = await sql<TurnRow[]>`
      INSERT INTO rp.conv_turn (tenant_id, session_id, sequence, speaker, text, elapsed_ms, input_mode, origin, generation)
      VALUES (${s.tenant_id}, ${s.id}, ${learnerRow.sequence + 1}, 'partner', ${result.text}, (EXTRACT(EPOCH FROM (clock_timestamp() - ${s.started_at})) * 1000)::bigint,
              'system', ${result.origin}, ${sql.json(result.generation as never)})
      RETURNING id, sequence, speaker, text, created_at, elapsed_ms, client_message_id, input_mode, disputed, origin, generation, timing`;
    await sql`UPDATE rp.conv_session SET learner_turn_count = learner_turn_count + ${dup ? 0 : 1}, last_activity_at = now() WHERE id = ${s.id}`;
    await metric('conv_turn_ms', Date.now() - started, { origin: result.origin, move: direction.move, mode }, s.tenant_id);
    if (result.origin === 'fallback') await metric('conv_partner_fallback', 1, { move: direction.move }, s.tenant_id);
    return { duplicate: !!dup, learner_turn: publicTurn(learnerRow), partner_turn: publicTurn(partnerRow), conversation_over: direction.conversation_over, remaining_ms: Math.max(0, TARGET_END_MS - Number(partnerRow.elapsed_ms)) };
  } finally {
    // Release only our own claim: a later request may have taken over a stale one.
    await sql`UPDATE rp.conv_session SET pending_since = NULL WHERE id = ${s.id} AND pending_since = ${claimed.pending_since}`;
  }
}

/** The learner says a transcript line is not what they said. Kept for ops; left out of vocabulary and grammar findings. */
export async function flagTurn(actor: Actor, sessionId: string, turnId: string) {
  const { s } = await loadSession(actor, sessionId);
  if (!UUID.test(turnId)) throw notFound('Turn');
  const [t] = await sql<{ id: string }[]>`UPDATE rp.conv_turn SET disputed = TRUE WHERE id = ${turnId} AND session_id = ${s.id} AND speaker = 'learner' RETURNING id`;
  if (!t) throw notFound('Turn');
  return { turn_id: t.id, disputed: true };
}

export async function finishSession(actor: Actor, sessionId: string) {
  requireRole(actor, 'learner');
  await rateLimit(actor, 'finish');
  const { s } = await loadSession(actor, sessionId);
  const b = await bundleOf(s);
  if (s.state !== 'active') return view(s, b, await turnsOf(s.id), 'owner');   // finishing twice changes nothing
  if (s.pending_since && Date.now() - new Date(s.pending_since).getTime() < PENDING_STALE_SECONDS * 1000) throw new ApiError(409, 'REPLY_PENDING', 'Your partner is still replying. One moment.', true);
  const turns = await turnsOf(s.id);
  const metrics = computeMetrics(turns, b);
  await sql.begin(async (tx) => {
    await tx`
      UPDATE rp.conv_session SET state = 'completed', completed_at = now(), pending_since = NULL, metrics = ${tx.json(metrics as never)},
             elapsed_ms = (EXTRACT(EPOCH FROM (clock_timestamp() - started_at)) * 1000)::bigint
       WHERE id = ${s.id} AND state = 'active'`;
    // The assessment runs as a job: it survives a crash and is retried with backoff. The key makes queueing it twice a no-op.
    await enqueue(tx as never, s.tenant_id, 'conv_evaluate', `conv_eval:${s.id}:1`, { session_id: s.id, attempt: 1 }, 3);
  });
  runAssessmentsAfterResponse();
  await metric('conv_session_finished', metrics.learner_turns, { topic: s.topic_id }, s.tenant_id);
  const { s: done } = await loadSession(actor, sessionId);
  return view(done, b, turns, 'owner');
}

/** Inside a Next request, drain the assessment job once the response has been sent; elsewhere the worker does it. */
export function runAssessmentsAfterResponse() {
  try { after(() => drain({ kinds: ['conv_evaluate'], budgetMs: 25_000 }).catch(() => {})); } catch { /* no request context (a script or a test): the worker or the caller drains */ }
}

// The handler lives in assess.ts, loaded on first use so this file never imports it at load time.
// Sentence tips ride on the same job kind (the database only allows the kinds it knows) and are told apart by `tips_for`.
registerHandler('conv_evaluate',
  async (job) => job.payload.tips_for ? (await import('./tips')).processTips(job) : (await import('./assess')).processEvaluate(job),
  async (job, error) => job.payload.tips_for ? (await import('./tips')).tipsExhausted(job) : (await import('./assess')).evaluationExhausted(job, error));
/** A queued assessment waits for something to run it. Opening a list is such a moment: if one is waiting (or its lease ran out), run it now. */
export async function nudgeWaitingAssessments(tenantId: string) {
  const [w] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM rp.job WHERE tenant_id = ${tenantId} AND kind = 'conv_evaluate' AND ((status = 'queued' AND run_after <= now()) OR (status = 'running' AND lease_until < now()))`;
  if (w?.n) runAssessmentsAfterResponse();
}
