/**
 * What managers and operations can see about conversations: a list, a team summary
 * and, for operations only, the technical trace behind one conversation.
 *
 * Managers see learners on teams they manage; operations see every learner in the
 * tenant. Anyone else gets a 403 here and a 404 on a single conversation, so an id
 * reveals nothing. Individual transcripts and scores are visible to both roles by the
 * owner's decision (30 Nov 2026), so there is no small-group suppression.
 */
import { sql } from '@/lib/db';
import { forbidden, notFound, requireRole, type Actor } from '../roleplay/service/context';
import { loadSession } from './service';

export type ReportState = 'ready' | 'insufficient' | 'pending' | 'failed' | 'in_progress' | 'ended_early';

export interface ConversationRow {
  session_id: string; learner_id: string; learner_name: string; teams: string[];
  topic_id: string; topic_title: string; state: string; report_state: ReportState;
  started_at: Date; elapsed_ms: number; learner_turns: number;
  percent: number | null; band_label: string | null;
  flagged_lines: number;
  /** Partner replies that used the fallback line. Operations only. */
  fallback_replies: number | null;
}

export interface ListFilters { state?: string; topic_id?: string; q?: string; team_id?: string; from?: string; to?: string; limit?: number; offset?: number }

type Scope = { kind: 'ops' } | { kind: 'team'; team_ids: string[] };
function scopeOf(actor: Actor): Scope {
  if (actor.roles.includes('operator')) return { kind: 'ops' };
  if (actor.roles.includes('manager')) return { kind: 'team', team_ids: actor.managed_team_ids };
  throw forbidden();
}

const STATES = ['active', 'completed', 'evaluating', 'reported', 'evaluation_failed', 'abandoned'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

interface Raw {
  id: string; learner_id: string; learner_name: string; teams: string[] | null; topic_id: string; topic_title: string; state: string;
  started_at: Date; elapsed_ms: string; learner_turn_count: number; ev_status: string | null; report: { status?: string; result?: { percent: number; band_label: string } } | null;
  flagged: number; fallbacks: number;
}

function query(actor: Actor, scope: Scope, f: ListFilters, limit: number, offset: number) {
  const inTeams = (ids: string[] | null, one: string | null) => sql`EXISTS (
    SELECT 1 FROM rp.team_membership tm WHERE tm.tenant_id = s.tenant_id AND tm.user_id = s.learner_id AND tm.role = 'member'
       AND (tm.valid_to IS NULL OR tm.valid_to > now()) AND (${ids}::uuid[] IS NULL OR tm.team_id = ANY(${ids}::uuid[])) AND (${one}::uuid IS NULL OR tm.team_id = ${one}::uuid))`;
  const ids = scope.kind === 'team' ? scope.team_ids : null;
  const one = f.team_id && UUID.test(f.team_id) ? f.team_id : null;
  // A manager with no teams sees nothing, and a team filter can only narrow what the role already allows.
  const teamClause = scope.kind === 'team' || one ? inTeams(ids, one) : sql`TRUE`;
  const state = f.state && STATES.includes(f.state) ? f.state : null;
  const q = f.q ? f.q.trim().slice(0, 40).replace(/[\\%_]/g, (c) => '\\' + c) : '';
  const from = f.from && DATE.test(f.from) ? f.from : null;
  const to = f.to && DATE.test(f.to) ? f.to : null;
  return sql<Raw[]>`
    SELECT s.id, s.learner_id, u.display_name AS learner_name,
           (SELECT array_agg(t.name ORDER BY t.name) FROM rp.team_membership tm JOIN rp.team t ON t.id = tm.team_id AND t.tenant_id = tm.tenant_id
             WHERE tm.tenant_id = s.tenant_id AND tm.user_id = s.learner_id AND tm.role = 'member' AND (tm.valid_to IS NULL OR tm.valid_to > now())
               AND (${ids}::uuid[] IS NULL OR tm.team_id = ANY(${ids}::uuid[]))) AS teams,   -- a manager sees only the names of teams they manage
           s.topic_id, v.bundle->'topic'->>'title' AS topic_title, s.state, s.started_at, s.elapsed_ms, s.learner_turn_count,
           e.status AS ev_status, e.report,
           (SELECT count(*)::int FROM rp.conv_turn t WHERE t.session_id = s.id AND t.disputed) AS flagged,
           (SELECT count(*)::int FROM rp.conv_turn t WHERE t.session_id = s.id AND t.origin = 'fallback') AS fallbacks
      FROM rp.conv_session s
      JOIN rp.app_user u ON u.id = s.learner_id AND u.tenant_id = s.tenant_id
      JOIN rp.conv_topic_version v ON v.id = s.topic_version_id AND v.tenant_id = s.tenant_id
      LEFT JOIN LATERAL (SELECT status, report FROM rp.conv_evaluation WHERE session_id = s.id AND status IN ('succeeded','insufficient') ORDER BY attempt DESC LIMIT 1) e ON TRUE
     WHERE s.tenant_id = ${actor.tenant_id} AND ${teamClause}
       AND (${state}::text IS NULL OR s.state = ${state}::text)
       AND (${f.topic_id ?? null}::text IS NULL OR s.topic_id = ${f.topic_id ?? null}::text)
       AND (${q}::text = '' OR u.display_name ILIKE '%' || ${q}::text || '%')
       AND (${from}::date IS NULL OR (s.started_at AT TIME ZONE 'Asia/Kolkata')::date >= ${from}::date)
       AND (${to}::date IS NULL OR (s.started_at AT TIME ZONE 'Asia/Kolkata')::date <= ${to}::date)
     ORDER BY s.started_at DESC LIMIT ${limit} OFFSET ${offset}`;
}

function toRow(r: Raw, ops: boolean): ConversationRow {
  const report_state: ReportState = r.state === 'abandoned' ? 'ended_early' : r.state === 'active' ? 'in_progress' : r.state === 'evaluation_failed' ? 'failed'
    : r.ev_status === 'succeeded' ? 'ready' : r.ev_status === 'insufficient' ? 'insufficient' : 'pending';
  return {
    session_id: r.id, learner_id: r.learner_id, learner_name: r.learner_name, teams: r.teams ?? [], topic_id: r.topic_id, topic_title: r.topic_title, state: r.state, report_state,
    started_at: r.started_at, elapsed_ms: Number(r.elapsed_ms), learner_turns: r.learner_turn_count,
    percent: r.report?.result ? r.report.result.percent : null, band_label: r.report?.result ? r.report.result.band_label : null,
    flagged_lines: r.flagged, fallback_replies: ops ? r.fallbacks : null,
  };
}

export async function listConversations(actor: Actor, f: ListFilters = {}) {
  const scope = scopeOf(actor);
  const limit = Math.min(Math.max(Math.floor(f.limit ?? 50), 1), 200);
  const offset = Math.max(Math.floor(f.offset ?? 0), 0);
  if (scope.kind === 'team' && !scope.team_ids.length) return { items: [] as ConversationRow[], has_more: false };
  const rows = await query(actor, scope, f, limit + 1, offset);
  return { items: rows.slice(0, limit).map((r) => toRow(r, scope.kind === 'ops')), has_more: rows.length > limit };
}

/** The teams an actor can look at: a manager's own, or every team in the tenant for operations. */
export async function visibleTeams(actor: Actor) {
  const scope = scopeOf(actor);
  if (scope.kind === 'ops') return sql<{ id: string; name: string }[]>`SELECT id, name FROM rp.team WHERE tenant_id = ${actor.tenant_id} ORDER BY name`;
  return sql<{ id: string; name: string }[]>`SELECT id, name FROM rp.team WHERE tenant_id = ${actor.tenant_id} AND id = ANY(${scope.team_ids}) ORDER BY name`;
}

export interface TeamSummary {
  team: { id: string; name: string } | null; window_days: number; members: number; learners_active: number;
  started: number; reported: number; too_short: number; abandoned: number; waiting_or_failed: number;
  average_percent: number | null; band_counts: { label: string; count: number }[];
  dimension_averages: { id: string; name: string; average: number; count: number }[];
  flagged_lines: number;
  /** The rubric versions the scored conversations were assessed under. More than one means the averages mix versions. */
  rubric_versions: string[];
}

/** Counts and averages for one team (or, for operations, everyone) over the last N days. */
export async function teamSummary(actor: Actor, teamId: string | null, days = 30): Promise<TeamSummary> {
  const scope = scopeOf(actor);
  const window = Math.min(Math.max(Math.floor(days), 1), 365);
  const team = teamId && UUID.test(teamId) ? (await visibleTeams(actor)).find((t) => t.id === teamId) ?? null : null;
  if (teamId && !team) throw notFound('Team');
  const empty: TeamSummary = { team, window_days: window, members: 0, learners_active: 0, started: 0, reported: 0, too_short: 0, abandoned: 0, waiting_or_failed: 0, average_percent: null, band_counts: [], dimension_averages: [], flagged_lines: 0, rubric_versions: [] };
  if (scope.kind === 'team' && !scope.team_ids.length) return empty;

  const rows = await query(actor, scope, { team_id: team?.id }, 5000, 0);
  const inWindow = rows.filter((r) => new Date(r.started_at).getTime() >= Date.now() - window * 86_400_000);
  const ready = inWindow.filter((r) => r.ev_status === 'succeeded' && r.report?.result);
  const percents = ready.map((r) => r.report!.result!.percent);
  const bands = new Map<string, number>();
  for (const r of ready) bands.set(r.report!.result!.band_label, (bands.get(r.report!.result!.band_label) ?? 0) + 1);
  const dims = new Map<string, { name: string; sum: number; n: number }>();
  for (const r of ready) for (const d of (r.report as unknown as { dimensions?: { id: string; name: string; score: number }[] }).dimensions ?? []) {
    const x = dims.get(d.id) ?? { name: d.name, sum: 0, n: 0 }; x.sum += d.score; x.n++; dims.set(d.id, x);
  }
  const [{ members }] = await sql<{ members: number }[]>`
    SELECT count(DISTINCT tm.user_id)::int AS members FROM rp.team_membership tm
     WHERE tm.tenant_id = ${actor.tenant_id} AND tm.role = 'member' AND (tm.valid_to IS NULL OR tm.valid_to > now())
       AND (${team?.id ?? null}::uuid IS NULL OR tm.team_id = ${team?.id ?? null}::uuid)
       AND (${scope.kind === 'team' ? scope.team_ids : null}::uuid[] IS NULL OR tm.team_id = ANY(${scope.kind === 'team' ? scope.team_ids : null}::uuid[]))`;
  return {
    ...empty, members, learners_active: new Set(inWindow.map((r) => r.learner_id)).size, started: inWindow.length, reported: ready.length,
    too_short: inWindow.filter((r) => r.ev_status === 'insufficient').length, abandoned: inWindow.filter((r) => r.state === 'abandoned').length,
    waiting_or_failed: inWindow.filter((r) => ['completed', 'evaluating', 'evaluation_failed'].includes(r.state) && !r.ev_status).length,
    average_percent: percents.length ? Math.round((percents.reduce((a, b) => a + b, 0) / percents.length) * 10) / 10 : null,
    band_counts: [...bands.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count),
    dimension_averages: [...dims.entries()].map(([id, x]) => ({ id, name: x.name, average: Math.round((x.sum / x.n) * 10) / 10, count: x.n })),
    flagged_lines: inWindow.reduce((a, r) => a + r.flagged, 0),
    rubric_versions: [...new Set(ready.map((r) => `${(r.report as unknown as { rubric: { id: string; version: string } }).rubric.id}@${(r.report as unknown as { rubric: { id: string; version: string } }).rubric.version}`))].sort(),
  };
}

export interface Trace {
  turns: { sequence: number; speaker: string; origin: string; input_mode: string; speech_provider: string | null; disputed: boolean; phase: string | null; move: string | null; subtopic_id: string | null; provider: string | null; model: string | null; latency_ms: number | null; attempts: number | null }[];
  evaluations: { attempt: number; status: string; rubric_version: string | null; prompt_version: string | null; provider: string | null; model: string | null; error: string | null; model_attempts: number; dropped_findings: number; created_at: Date; completed_at: Date | null }[];
  prompt_version: string; engine_version: string; topic_version: string; rubric_version: string | null;
}

/** The technical record behind one conversation: how each partner reply was made, and every assessment attempt. Operations only. */
export async function operatorTrace(actor: Actor, sessionId: string): Promise<Trace> {
  requireRole(actor, 'operator');
  const { s } = await loadSession(actor, sessionId, 'readers');
  const turns = await sql<{ sequence: number; speaker: string; origin: string; input_mode: string; speech_provider: string | null; disputed: boolean; generation: { phase?: string; move?: string; subtopic_id?: string; attempts?: { provider?: string; model?: string }[]; latency_ms?: number } | null }[]>`
    SELECT sequence, speaker, origin, input_mode, speech_provider, disputed, generation FROM rp.conv_turn WHERE session_id = ${s.id} ORDER BY sequence`;
  const evals = await sql<{ attempt: number; status: string; rubric_version: string | null; prompt_version: string | null; provider: string | null; model: string | null; error: string | null; attempts_log: { dropped?: unknown[] }[]; created_at: Date; completed_at: Date | null }[]>`
    SELECT attempt, status, rubric_version, prompt_version, provider, model, error, attempts_log, created_at, completed_at FROM rp.conv_evaluation WHERE session_id = ${s.id} ORDER BY attempt`;
  return {
    prompt_version: s.prompt_version, engine_version: s.engine_version, topic_version: s.topic_version, rubric_version: s.rubric_version,
    turns: turns.map((t) => { const g = t.generation; const last = g?.attempts?.[g.attempts.length - 1]; return {
      sequence: t.sequence, speaker: t.speaker, origin: t.origin, input_mode: t.input_mode, speech_provider: t.speech_provider, disputed: t.disputed,
      phase: g?.phase ?? null, move: g?.move ?? null, subtopic_id: g?.subtopic_id ?? null, provider: last?.provider ?? null, model: last?.model ?? null, latency_ms: g?.latency_ms ?? null, attempts: g?.attempts?.length ?? null }; }),
    evaluations: evals.map((e) => ({ attempt: e.attempt, status: e.status, rubric_version: e.rubric_version, prompt_version: e.prompt_version, provider: e.provider, model: e.model, error: e.error,
      model_attempts: e.attempts_log?.length ?? 0, dropped_findings: (e.attempts_log ?? []).reduce((a, x) => a + (x.dropped?.length ?? 0), 0), created_at: e.created_at, completed_at: e.completed_at })),
  };
}
