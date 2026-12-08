/**
 * Hindi Tutor service: day-packs, children, sessions, turns and reports.
 *
 * Authorisation is on the server for every read and write: a parent reaches only their own children and sessions, and anything
 * else is a 404, never a 403, so ids reveal nothing. Audio is never stored; only text.
 */
import { after } from 'next/server';
import { sql } from '@/lib/db';
import { canonicalJson, sha256 } from '../roleplay/config/compile';
import { ApiError, audit, conflict, metric, notFound, requireRole, type Actor } from '../roleplay/service/context';
import { rateLimit, spendProviderBudget } from '../roleplay/service/guards';
import { drain, enqueue, registerHandler, type Job } from '../roleplay/service/jobs';
import { assertNotPaused } from '../conversation/controls';
import { acknowledge, COACH_PROMPT_VERSION, ENGINE_VERSION } from './coach';
import { HARD_STOP_MS, initialState, opening, respond, RUNGS, TARGET_END_MS, type DirectorState, type Move } from './director';
import type { ParentContext } from './access';
import { validateDayPack, type DayPack, type Trio } from './pack';
import { buildReport, polish, type ChildTurnFact, type HtReport } from './report';
import { classify, isHelpRequest } from './text';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const parts = (v: string) => v.split('.').map(Number);
const newer = (a: string, b: string) => { const x = parts(a), y = parts(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
export const MAX_TURN_CHARS = 400;

// ---- day-packs (draft, review, publish) --------------------------------------------------------------------------

interface PackRow { id: string; pack_id: string; day: number; version: string; status: string; bundle: DayPack; bundle_hash: string; created_by: string | null; submitted_by: string | null }

export async function createPackDraft(actor: Actor, input: unknown) {
  requireRole(actor, 'author');
  const v = validateDayPack(input);
  if (!v.ok) throw new ApiError(422, 'INVALID_PACK', 'The lesson does not validate.', false, { errors: v.errors });
  const b = v.pack;
  const [latest] = await sql<{ version: string }[]>`SELECT version FROM rp.ht_pack_version WHERE tenant_id = ${actor.tenant_id} AND pack_id = ${b.pack.id} AND status IN ('published','retired') ORDER BY published_at DESC NULLS LAST LIMIT 1`;
  if (latest && !newer(b.pack.version, latest.version)) throw conflict('VERSION_NOT_NEWER', `Version ${b.pack.version} is not newer than the published ${latest.version}; published versions are immutable.`);
  try {
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO rp.ht_pack_version (tenant_id, pack_id, day, version, status, bundle, bundle_hash, created_by)
      VALUES (${actor.tenant_id}, ${b.pack.id}, ${b.pack.day}, ${b.pack.version}, 'draft', ${sql.json(b as never)}, ${sha256(canonicalJson(b))}, ${actor.user_id}) RETURNING id`;
    await audit(actor, 'ht.pack.draft_created', 'ht_pack', row.id, { pack_id: b.pack.id, version: b.pack.version });
    return { pack_version_id: row.id, pack_id: b.pack.id, version: b.pack.version };
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw conflict('DRAFT_EXISTS', 'This lesson already has an open draft or that version exists.');
    throw e;
  }
}
async function loadPackRow(actor: Actor, id: string): Promise<PackRow> {
  if (!UUID.test(id)) throw notFound('Lesson');
  const [r] = await sql<PackRow[]>`SELECT * FROM rp.ht_pack_version WHERE id = ${id} AND tenant_id = ${actor.tenant_id}`;
  if (!r) throw notFound('Lesson');
  return r;
}
export async function submitPack(actor: Actor, id: string) {
  requireRole(actor, 'author');
  const r = await loadPackRow(actor, id);
  if (r.status !== 'draft') throw conflict('NOT_A_DRAFT', 'Only a draft can be submitted for review.');
  await sql`UPDATE rp.ht_pack_version SET status = 'in_review', submitted_by = ${actor.user_id} WHERE id = ${id}`;
  await audit(actor, 'ht.pack.submitted', 'ht_pack', id, { pack_id: r.pack_id, version: r.version });
}
export async function publishPack(actor: Actor, id: string, note: string) {
  requireRole(actor, 'reviewer');
  const r = await loadPackRow(actor, id);
  if (r.status !== 'in_review') throw conflict('NOT_IN_REVIEW', 'Only a lesson in review can be published.');
  const [t] = await sql<{ settings: { author_reviewer_combined?: boolean } }[]>`SELECT settings FROM rp.tenant WHERE id = ${actor.tenant_id}`;
  if (r.submitted_by === actor.user_id && !t?.settings?.author_reviewer_combined) throw new ApiError(403, 'SELF_REVIEW', 'The person who submitted a lesson cannot publish it.');
  await sql`UPDATE rp.ht_pack_version SET status = 'published', published_by = ${actor.user_id}, published_at = now(), review_note = ${note.slice(0, 500)} WHERE id = ${id}`;
  await audit(actor, 'ht.pack.published', 'ht_pack', id, { pack_id: r.pack_id, version: r.version }, { after: r.bundle_hash });
}
export async function discardPack(actor: Actor, id: string) {
  requireRole(actor, 'author');
  const r = await loadPackRow(actor, id);
  if (!['draft', 'in_review'].includes(r.status)) throw conflict('NOT_A_DRAFT', 'Only a draft can be discarded.');
  await sql`DELETE FROM rp.ht_pack_version WHERE id = ${id}`;
}

/** One lesson version in full, for review by an operator (and so a Hindi speaker can proofread it). */
export async function getPackVersion(actor: Actor, id: string) {
  requireRole(actor, 'operator');
  const r = await loadPackRow(actor, id);
  const [m] = await sql<{ published_at: Date | null; review_note: string | null; created_at: Date }[]>`SELECT published_at, review_note, created_at FROM rp.ht_pack_version WHERE id = ${r.id}`;
  return { id: r.id, pack_id: r.pack_id, day: r.day, version: r.version, status: r.status, bundle: r.bundle, published_at: m.published_at, review_note: m.review_note };
}
/** The next patch version of a lesson, for a new draft started from it (1.0.0 becomes 1.0.1). */
export const nextVersion = (v: string) => { const [a, b, c] = v.split('.').map(Number); return `${a}.${b}.${(c || 0) + 1}`; };

/** The lessons a child would meet now: the latest published version of each day, in day order, in full. */
export async function publishedLessons(actor: Actor) {
  requireRole(actor, 'operator');
  return sql<{ id: string; version: string; published_at: Date | null; bundle: DayPack }[]>`
    SELECT DISTINCT ON (day) id, version, published_at, bundle FROM rp.ht_pack_version WHERE tenant_id = ${actor.tenant_id} AND status = 'published' ORDER BY day, published_at DESC`;
}

export interface CourseDay { day: number; pack_id: string; version: string; title: string; goal: string; situation: string; phrases: DayPack['phrases']; words: Trio[] }
/** The course: the latest published version of every pack, in day order. A new day is a new published pack with the next day number. */
export async function course(tenantId: string): Promise<CourseDay[]> {
  const rows = await sql<{ bundle: DayPack }[]>`
    SELECT DISTINCT ON (day) bundle FROM rp.ht_pack_version WHERE tenant_id = ${tenantId} AND status = 'published' ORDER BY day, published_at DESC`;
  return rows.map((r) => ({ day: r.bundle.pack.day, pack_id: r.bundle.pack.id, version: r.bundle.pack.version, title: r.bundle.pack.title, goal: r.bundle.pack.goal, situation: r.bundle.pack.situation, phrases: r.bundle.phrases, words: r.bundle.words ?? [] }));
}
export async function packVersions(actor: Actor) {
  requireRole(actor, 'operator');
  return sql<{ id: string; pack_id: string; day: number; version: string; status: string; title: string; published_at: Date | null; review_note: string | null }[]>`
    SELECT id, pack_id, day, version, status, bundle->'pack'->>'title' AS title, published_at, review_note FROM rp.ht_pack_version WHERE tenant_id = ${actor.tenant_id} ORDER BY day, created_at DESC`;
}
async function packForDay(tenantId: string, day: number): Promise<{ id: string; bundle: DayPack } | null> {
  const [r] = await sql<{ id: string; bundle: DayPack }[]>`SELECT id, bundle FROM rp.ht_pack_version WHERE tenant_id = ${tenantId} AND status = 'published' AND day = ${day} ORDER BY published_at DESC LIMIT 1`;
  return r ?? null;
}

// ---- children -----------------------------------------------------------------------------------------------------

export interface Child { id: string; display_name: string; interests: string | null; current_day: number; created_at: Date }
const clean = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);

export async function listChildren(ctx: ParentContext): Promise<Child[]> {
  return sql<Child[]>`SELECT id, display_name, interests, current_day, created_at FROM rp.ht_child WHERE tenant_id = ${ctx.actor.tenant_id} AND parent_id = ${ctx.parent_id} AND status = 'active' ORDER BY created_at`;
}
export async function addChild(ctx: ParentContext, input: { name?: unknown; interests?: unknown }): Promise<Child> {
  const name = clean(input.name, 40);
  if (name.length < 1) throw new ApiError(400, 'NAME_REQUIRED', 'Enter the name she likes to be called. It can be a made-up name.');
  const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int n FROM rp.ht_child WHERE parent_id = ${ctx.parent_id} AND status = 'active'`;
  if (n >= 5) throw new ApiError(409, 'TOO_MANY_CHILDREN', 'You can have up to five profiles. Remove one first.');
  const [c] = await sql<Child[]>`INSERT INTO rp.ht_child (tenant_id, parent_id, display_name, interests) VALUES (${ctx.actor.tenant_id}, ${ctx.parent_id}, ${name}, ${clean(input.interests, 200) || null}) RETURNING id, display_name, interests, current_day, created_at`;
  await audit(ctx.actor, 'ht.child.added', 'ht_child', c.id, {});
  return c;
}
export async function ownChild(ctx: ParentContext, id: string) {
  if (!UUID.test(id)) throw notFound('Profile');
  const [c] = await sql<Child[]>`SELECT id, display_name, interests, current_day, created_at FROM rp.ht_child WHERE id = ${id} AND tenant_id = ${ctx.actor.tenant_id} AND parent_id = ${ctx.parent_id} AND status = 'active'`;
  if (!c) throw notFound('Profile');
  return c;
}
export async function updateChild(ctx: ParentContext, id: string, input: { name?: unknown; interests?: unknown; day?: unknown }): Promise<Child> {
  const c = await ownChild(ctx, id);
  const name = input.name === undefined ? c.display_name : clean(input.name, 40);
  if (!name) throw new ApiError(400, 'NAME_REQUIRED', 'Enter the name she likes to be called.');
  const interests = input.interests === undefined ? c.interests : clean(input.interests, 200) || null;
  let day = c.current_day;
  if (input.day !== undefined) {
    const d = Number(input.day);
    if (!Number.isInteger(d) || d < 1 || !(await packForDay(ctx.actor.tenant_id, d))) throw new ApiError(400, 'NO_SUCH_DAY', 'That day is not available yet.');
    day = d;
  }
  const [u] = await sql<Child[]>`UPDATE rp.ht_child SET display_name = ${name}, interests = ${interests}, current_day = ${day} WHERE id = ${id} RETURNING id, display_name, interests, current_day, created_at`;
  return u;
}
/** Removes the profile and, with it, everything she said: transcripts and reports. */
export async function deleteChild(ctx: ParentContext, id: string) {
  const c = await ownChild(ctx, id);
  await sql.begin(async (tx) => {
    await tx`DELETE FROM rp.ht_session WHERE child_id = ${c.id} AND tenant_id = ${ctx.actor.tenant_id}`;
    await tx`DELETE FROM rp.ht_quiz_attempt WHERE child_id = ${c.id} AND tenant_id = ${ctx.actor.tenant_id}`;
    await tx`UPDATE rp.ht_child SET status = 'deleted', display_name = 'Deleted', interests = NULL WHERE id = ${c.id}`;
  });
  await audit(ctx.actor, 'ht.child.deleted', 'ht_child', c.id, {});
}

// ---- sessions ------------------------------------------------------------------------------------------------------

export interface HtSessionRow {
  id: string; tenant_id: string; parent_id: string; child_id: string; pack_version_id: string; day: number; state: 'active' | 'completed' | 'abandoned';
  director: DirectorState; prompt_version: string; engine_version: string; started_at: Date; last_activity_at: Date; completed_at: Date | null; elapsed_ms: string | number; pending_since: Date | null;
}
export interface HtTurnRow { id: string; sequence: number; speaker: 'coach' | 'child'; text: string; coach: (Trio & { choices?: Trio[] }) | null; input_mode: string; step_id: string | null; rung: string | null; outcome: string | null; elapsed_ms: string | number; created_at: Date }

async function loadSession(ctx: ParentContext, id: string): Promise<HtSessionRow> {
  if (!UUID.test(id)) throw notFound('Session');
  const [s] = await sql<HtSessionRow[]>`SELECT * FROM rp.ht_session WHERE id = ${id} AND tenant_id = ${ctx.actor.tenant_id} AND parent_id = ${ctx.parent_id}`;
  if (!s) throw notFound('Session');
  return s;
}
const turnsOf = (id: string) => sql<HtTurnRow[]>`SELECT id, sequence, speaker, text, coach, input_mode, step_id, rung, outcome, elapsed_ms, created_at FROM rp.ht_turn WHERE session_id = ${id} ORDER BY sequence`;
async function packOf(s: Pick<HtSessionRow, 'pack_version_id'>): Promise<DayPack> {
  const [r] = await sql<{ bundle: DayPack }[]>`SELECT bundle FROM rp.ht_pack_version WHERE id = ${s.pack_version_id}`;
  return r.bundle;
}
const childOf = async (id: string) => (await sql<{ display_name: string; interests: string | null }[]>`SELECT display_name, interests FROM rp.ht_child WHERE id = ${id}`)[0];

const publicTurn = (t: HtTurnRow) => ({ turn_id: t.id, sequence: t.sequence, speaker: t.speaker, text: t.text, coach: t.coach, input_mode: t.input_mode, rung: t.rung, elapsed_ms: Number(t.elapsed_ms) });

function view(s: HtSessionRow, pack: DayPack, childName: string, turns: HtTurnRow[]) {
  const elapsed = s.state === 'active' ? Date.now() - new Date(s.started_at).getTime() : Number(s.elapsed_ms);
  return {
    session_id: s.id, state: s.state, day: s.day, title: pack.pack.title, situation: pack.pack.situation, goal: pack.pack.goal,
    child_name: childName, coach_name: pack.persona.name, started_at: s.started_at, completed_at: s.completed_at, elapsed_ms: elapsed,
    target_ms: TARGET_END_MS, remaining_ms: Math.max(0, TARGET_END_MS - elapsed), over: s.director.over === true, turns: turns.map(publicTurn),
  };
}

function coachLine(move: Move, ack: Trio | null): Trio & { choices?: Trio[] } {
  const j = (a: string, b: string) => `${a} ${b}`.trim();
  const line = ack ? { hindi: j(ack.hindi, move.line.hindi), roman: j(ack.roman, move.line.roman), english: j(ack.english, move.line.english) } : move.line;
  return move.choices ? { ...line, choices: move.choices } : line;
}

export async function startSession(ctx: ParentContext, input: { child_id: unknown; day?: unknown }) {
  const { actor } = ctx;
  await assertNotPaused(actor.tenant_id);
  await rateLimit(actor, 'start');
  const child = await ownChild(ctx, String(input.child_id ?? ''));
  const day = input.day === undefined ? child.current_day : Number(input.day);
  if (!Number.isInteger(day) || day < 1) throw new ApiError(400, 'NO_SUCH_DAY', 'That day is not available.');
  const pk = await packForDay(actor.tenant_id, day);
  if (!pk) throw new ApiError(404, 'NO_SUCH_DAY', 'That day is not available yet.');
  const [open] = await sql<HtSessionRow[]>`SELECT * FROM rp.ht_session WHERE tenant_id = ${actor.tenant_id} AND child_id = ${child.id} AND state = 'active' ORDER BY started_at DESC LIMIT 1`;
  if (open && Date.now() - new Date(open.last_activity_at).getTime() < 10 * 60_000) return { resumed: true, session: view(open, await packOf(open), child.display_name, await turnsOf(open.id)) };
  if (open) await sql`UPDATE rp.ht_session SET state = 'abandoned', completed_at = now() WHERE id = ${open.id} AND state = 'active'`;
  const pack = pk.bundle;
  const move = opening(pack, child.display_name);
  const state = initialState();
  const s = await sql.begin(async (tx) => {
    const [row] = await tx<HtSessionRow[]>`
      INSERT INTO rp.ht_session (tenant_id, parent_id, child_id, pack_version_id, day, director, prompt_version, engine_version)
      VALUES (${actor.tenant_id}, ${ctx.parent_id}, ${child.id}, ${pk.id}, ${day}, ${tx.json(state as never)}, ${COACH_PROMPT_VERSION}, ${ENGINE_VERSION}) RETURNING *`;
    const line = coachLine(move, null);
    await tx`INSERT INTO rp.ht_turn (tenant_id, session_id, sequence, speaker, text, coach, input_mode, step_id, rung, elapsed_ms) VALUES (${actor.tenant_id}, ${row.id}, 1, 'coach', ${line.hindi}, ${tx.json(line as never)}, 'system', ${move.step_id}, ${move.rung}, 0)`;
    return row;
  });
  await audit(actor, 'ht.session.started', 'ht_session', s.id, { day });
  await metric('ht_session_started', 1, { day }, actor.tenant_id);
  return { resumed: false, session: view(s, pack, child.display_name, await turnsOf(s.id)) };
}

export async function getSession(ctx: ParentContext, id: string) {
  const s = await loadSession(ctx, id);
  const c = await childOf(s.child_id);
  return view(s, await packOf(s), c.display_name, await turnsOf(s.id));
}

export async function listSessions(ctx: ParentContext, childId: string) {
  await ownChild(ctx, childId);
  const rows = await sql<{ id: string; day: number; state: string; started_at: Date; elapsed_ms: string; title: string }[]>`
    SELECT s.id, s.day, s.state, s.started_at, s.elapsed_ms, v.bundle->'pack'->>'title' AS title
      FROM rp.ht_session s JOIN rp.ht_pack_version v ON v.id = s.pack_version_id
     WHERE s.tenant_id = ${ctx.actor.tenant_id} AND s.child_id = ${childId} AND s.state <> 'abandoned' ORDER BY s.started_at DESC LIMIT 50`;
  return rows.map((r) => ({ session_id: r.id, day: r.day, state: r.state, started_at: r.started_at, elapsed_ms: Number(r.elapsed_ms), title: r.title }));
}

export interface TurnInput { client_message_id: unknown; text: unknown; input_mode?: unknown; speech_provider?: unknown }

export async function submitTurn(ctx: ParentContext, sessionId: string, input: TurnInput) {
  const { actor } = ctx;
  const key = String(input.client_message_id ?? '').slice(0, 80);
  if (!/^[A-Za-z0-9_.:-]{8,80}$/.test(key)) throw new ApiError(400, 'BAD_MESSAGE_ID', 'Each answer needs a unique client_message_id of 8 to 80 characters.');
  const text = clean(input.text, MAX_TURN_CHARS);
  const mode = input.input_mode === 'voice' ? 'voice' : input.input_mode === 'choice' ? 'choice' : 'text';
  let s = await loadSession(ctx, sessionId);
  const [dup] = await sql<HtTurnRow[]>`SELECT id, sequence, speaker, text, coach, input_mode, step_id, rung, outcome, elapsed_ms, created_at FROM rp.ht_turn WHERE session_id = ${s.id} AND client_message_id = ${key}`;
  if (dup) {
    const all = await turnsOf(s.id);
    return { duplicate: true, child_turn: publicTurn(dup), coach_turn: publicTurn(all.find((t) => t.sequence === dup.sequence + 1)!), over: s.director.over === true };
  }
  if (s.state !== 'active') throw conflict('SESSION_NOT_ACTIVE', 'This session has ended.');
  if (Date.now() - new Date(s.started_at).getTime() > HARD_STOP_MS) throw new ApiError(409, 'TIME_UP', 'The time for this session is over. Finish to see the report.');
  await assertNotPaused(actor.tenant_id);
  await rateLimit(actor, 'turn');
  const pack = await packOf(s);
  const child = await childOf(s.child_id);
  const turns = await turnsOf(s.id);
  const seq = turns.length + 1;                        // her turn; the coach's reply is seq + 1
  const elapsed = Date.now() - new Date(s.started_at).getTime();
  const step = pack.steps[s.director.step];

  const out = respond(pack, s.director, text, seq, elapsed, child.display_name);
  const outcome = isHelpRequest(text) && classify(text, step.expect) !== 'full' ? 'help' : classify(text, step.expect);
  let ack: Trio | null = null;
  if (out.move.acknowledge && !out.move.over) {
    let useModel = true;
    try { await spendProviderBudget(actor.tenant_id); } catch { useModel = false; }
    ack = (await acknowledge({ pack, name: child.display_name, interests: child.interests, answerText: text, outcome, version: out.state.version, tenantId: actor.tenant_id, sessionId: s.id, useModel })).ack;
  }
  const line = coachLine(out.move, ack);

  try {
    await sql.begin(async (tx) => {
      const [cur] = await tx<{ director: DirectorState; state: string }[]>`SELECT director, state FROM rp.ht_session WHERE id = ${s.id} FOR UPDATE`;
      if (cur.state !== 'active') throw conflict('SESSION_NOT_ACTIVE', 'This session has ended.');
      if (cur.director.version !== s.director.version) throw conflict('TURN_IN_PROGRESS', 'Your last answer is still being handled. Please wait a moment.');
      await tx`INSERT INTO rp.ht_turn (tenant_id, session_id, sequence, speaker, text, input_mode, step_id, rung, outcome, client_message_id, speech_provider, elapsed_ms)
               VALUES (${actor.tenant_id}, ${s.id}, ${seq}, 'child', ${text}, ${mode}, ${step.id}, ${RUNGS[s.director.rung] ?? 'ask'}, ${outcome}, ${key}, ${input.speech_provider ? String(input.speech_provider).slice(0, 60) : null}, ${elapsed})`;
      await tx`INSERT INTO rp.ht_turn (tenant_id, session_id, sequence, speaker, text, coach, input_mode, step_id, rung, elapsed_ms)
               VALUES (${actor.tenant_id}, ${s.id}, ${seq + 1}, 'coach', ${line.hindi}, ${tx.json(line as never)}, 'system', ${out.move.step_id}, ${out.move.rung}, ${elapsed})`;
      await tx`UPDATE rp.ht_session SET director = ${tx.json(out.state as never)}, last_activity_at = now(), elapsed_ms = ${elapsed} WHERE id = ${s.id}`;
    });
  } catch (e) {
    if ((e as { code?: string }).code === '23505') { s = await loadSession(ctx, sessionId); return submitTurn(ctx, sessionId, input); }   // the same answer sent twice at once
    throw e;
  }
  const all = await turnsOf(s.id);
  return { duplicate: false, child_turn: publicTurn(all.find((t) => t.sequence === seq)!), coach_turn: publicTurn(all.find((t) => t.sequence === seq + 1)!), over: out.state.over, remaining_ms: Math.max(0, TARGET_END_MS - elapsed) };
}

export async function finishSession(ctx: ParentContext, sessionId: string) {
  const s = await loadSession(ctx, sessionId);
  const child = await childOf(s.child_id);
  const pack = await packOf(s);
  if (s.state === 'active') {
    const turns = await turnsOf(s.id);
    const elapsed = Date.now() - new Date(s.started_at).getTime();
    const childTurns = turns.filter((t) => t.speaker === 'child');
    if (!childTurns.length) {
      await sql`UPDATE rp.ht_session SET state = 'abandoned', completed_at = now(), elapsed_ms = ${elapsed} WHERE id = ${s.id} AND state = 'active'`;
      return view({ ...s, state: 'abandoned' }, pack, child.display_name, turns);
    }
    const draft = buildReport(pack, child.display_name, s.director, childTurns.map((t): ChildTurnFact => ({ sequence: t.sequence, text: t.text, step_id: t.step_id, outcome: t.outcome })));
    await sql.begin(async (tx) => {
      const [u] = await tx<{ id: string }[]>`UPDATE rp.ht_session SET state = 'completed', completed_at = now(), elapsed_ms = ${elapsed}, pending_since = NULL WHERE id = ${s.id} AND state = 'active' RETURNING id`;
      if (!u) return;
      await tx`INSERT INTO rp.ht_report (session_id, tenant_id, report) VALUES (${s.id}, ${s.tenant_id}, ${tx.json(draft as never)}) ON CONFLICT (session_id) DO NOTHING`;
      await enqueue(tx as never, s.tenant_id, 'ht_report', `ht_report:${s.id}`, { session_id: s.id }, 2);
      // She moves on to the next day once a day has been completed (the parent can choose another day).
      await tx`UPDATE rp.ht_child SET current_day = ${s.day + 1} WHERE id = ${s.child_id} AND current_day = ${s.day} AND EXISTS (SELECT 1 FROM rp.ht_pack_version WHERE tenant_id = ${s.tenant_id} AND status = 'published' AND day = ${s.day + 1})`;
    });
    await audit(ctx.actor, 'ht.session.finished', 'ht_session', s.id, { day: s.day });
    runReportsAfterResponse();
  }
  const fresh = await loadSession(ctx, sessionId);
  return view(fresh, pack, child.display_name, await turnsOf(s.id));
}

// ---- the report ----------------------------------------------------------------------------------------------------

export async function getReport(ctx: ParentContext, sessionId: string) {
  const s = await loadSession(ctx, sessionId);
  const [r] = await sql<{ report: HtReport; enriched: boolean }[]>`SELECT report, enriched FROM rp.ht_report WHERE session_id = ${s.id}`;
  const c = await childOf(s.child_id);
  const pack = await packOf(s);
  const turns = await turnsOf(s.id);
  if (!r) return { session_id: s.id, state: s.state, report_status: (s.state === 'active' ? 'not_finished' : 'none') as 'not_finished' | 'none', report: null, polishing: false, child_name: c.display_name, day: s.day, title: pack.pack.title, turns: turns.map(publicTurn) };
  // The first version is complete; the model's wording arrives a moment later, and the page can wait for it.
  const [job] = await sql<{ n: number }[]>`SELECT count(*)::int n FROM rp.job WHERE tenant_id = ${s.tenant_id} AND kind = 'ht_report' AND status IN ('queued','running') AND payload->>'session_id' = ${s.id}`;
  return { session_id: s.id, state: s.state, report_status: 'ready' as const, report: r.report, polishing: !r.enriched && job.n > 0, child_name: c.display_name, day: s.day, title: pack.pack.title, turns: turns.map(publicTurn) };
}

export async function processReport(job: Job) {
  const sessionId = String(job.payload.session_id);
  const [s] = await sql<HtSessionRow[]>`SELECT * FROM rp.ht_session WHERE id = ${sessionId} AND tenant_id = ${job.tenant_id}`;
  if (!s) return;
  const [r] = await sql<{ report: HtReport; enriched: boolean }[]>`SELECT report, enriched FROM rp.ht_report WHERE session_id = ${sessionId}`;
  if (!r || r.enriched) return;
  await assertNotPaused(job.tenant_id);
  await spendProviderBudget(job.tenant_id);
  const pack = await packOf(s);
  const child = await childOf(s.child_id);
  const better = await polish({ pack, draft: r.report, interests: child.interests, state: s.director, tenantId: s.tenant_id, sessionId: s.id });
  // Whether the model's wording passed its checks or not, the report is final: the first version is a complete report.
  await sql`UPDATE rp.ht_report SET report = ${sql.json((better ?? r.report) as never)}, enriched = true, updated_at = now() WHERE session_id = ${sessionId}`;
}

registerHandler('ht_report', processReport);

/** Inside a Next request, run the report job once the response has gone out; elsewhere the worker does it. */
export function runReportsAfterResponse() {
  try { after(() => drain({ kinds: ['ht_report'], budgetMs: 25_000 }).catch(() => {})); } catch { /* no request context (a script or a test) */ }
}

/** Operations: one conversation in full, live or finished, with how each step went. Reading it is recorded in the audit log. */
export async function operatorSession(actor: Actor, id: string) {
  requireRole(actor, 'operator');
  if (!UUID.test(id)) throw notFound('Session');
  const [s] = await sql<(HtSessionRow & { child: string; interests: string | null; parent_email: string; parent_name: string | null })[]>`
    SELECT s.*, c.display_name AS child, c.interests, p.email AS parent_email, p.name AS parent_name
      FROM rp.ht_session s JOIN rp.ht_child c ON c.id = s.child_id JOIN rp.ht_parent p ON p.id = s.parent_id WHERE s.id = ${id} AND s.tenant_id = ${actor.tenant_id}`;
  if (!s) throw notFound('Session');
  const pack = await packOf(s);
  const turns = await sql<(HtTurnRow & { speech_provider: string | null })[]>`SELECT id, sequence, speaker, text, coach, input_mode, step_id, rung, outcome, speech_provider, elapsed_ms, created_at FROM rp.ht_turn WHERE session_id = ${s.id} ORDER BY sequence`;
  const [r] = await sql<{ report: HtReport; enriched: boolean }[]>`SELECT report, enriched FROM rp.ht_report WHERE session_id = ${s.id}`;
  await audit(actor, 'ht.session.monitored', 'ht_session', s.id, { state: s.state });
  const elapsed = s.state === 'active' ? Date.now() - new Date(s.started_at).getTime() : Number(s.elapsed_ms);
  return {
    session_id: s.id, state: s.state, day: s.day, title: pack.pack.title, child: s.child, interests: s.interests, parent_email: s.parent_email, parent_name: s.parent_name,
    started_at: s.started_at, completed_at: s.completed_at, last_activity_at: s.last_activity_at, elapsed_ms: elapsed, prompt_version: s.prompt_version, engine_version: s.engine_version,
    steps: pack.steps.map((x) => ({ id: x.id, kind: x.kind })), director: { step: s.director.step, rung: s.director.rung, help_asked: s.director.help_asked, over: s.director.over },
    turns: turns.map((t) => ({ turn_id: t.id, sequence: t.sequence, speaker: t.speaker, text: t.text, coach: t.coach, input_mode: t.input_mode, step_id: t.step_id, rung: t.rung, outcome: t.outcome, speech_provider: t.speech_provider, elapsed_ms: Number(t.elapsed_ms) })),
    report: r?.report ?? null, wording_polished: r?.enriched ?? false,
  };
}

/** Operations: every session, newest first. */
export async function listAllSessions(actor: Actor, limit = 50) {
  requireRole(actor, 'operator');
  return sql<{ id: string; day: number; state: string; started_at: Date; elapsed_ms: string; child: string; parent_email: string; title: string; enriched: boolean | null }[]>`
    SELECT s.id, s.day, s.state, s.started_at, s.elapsed_ms, c.display_name AS child, p.email AS parent_email, v.bundle->'pack'->>'title' AS title, r.enriched
      FROM rp.ht_session s JOIN rp.ht_child c ON c.id = s.child_id JOIN rp.ht_parent p ON p.id = s.parent_id JOIN rp.ht_pack_version v ON v.id = s.pack_version_id
      LEFT JOIN rp.ht_report r ON r.session_id = s.id
     WHERE s.tenant_id = ${actor.tenant_id} ORDER BY s.started_at DESC LIMIT ${Math.min(Math.max(limit, 1), 200)}`;
}
