/**
 * Teachers' grades and the calibration report (the pilot's way of checking the AI's scores).
 *
 * A grader reads a finished conversation WITHOUT seeing the AI's scores (so they cannot be anchored by
 * them) and scores each rubric dimension 1 to 5. The calibration report then compares the AI with the
 * teachers, and teachers with each other, against targets that decide whether the level bands can be
 * shown to learners as they are. Graders are operations or people with the reviewer role; the report is
 * operations only, so a grader cannot see how the AI scored before they have graded.
 */
import { sql } from '@/lib/db';
import { ApiError, audit, conflict, notFound, type Actor } from '../roleplay/service/context';
import { csvCell } from './csv';
import type { Rubric } from './rubric';
import { scoreHuman, SCALE_MAX, SCALE_MIN } from './rubric';
import { loadSession } from './service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What "the AI agrees well enough with teachers" means. Proposed defaults; the owner can change them. */
export const CALIBRATION_TARGETS = { min_conversations: 20, min_double_graded: 6, band_agreement: 0.7, within_one: 0.85, max_mean_error: 0.3 };

function canGrade(actor: Actor) { return actor.roles.includes('operator') || actor.roles.includes('reviewer'); }
function needGrader(actor: Actor) { if (!canGrade(actor)) throw new ApiError(403, 'FORBIDDEN', 'You do not have permission for this action.'); }

interface SessionRow { id: string; tenant_id: string; learner_id: string; topic_id: string; topic_version_id: string; rubric_version_id: string | null; rubric_version: string | null; state: string }

async function gradable(actor: Actor, sessionId: string): Promise<{ s: SessionRow; rubric: Rubric }> {
  needGrader(actor);
  if (!UUID.test(sessionId)) throw notFound('Conversation');
  const [s] = await sql<SessionRow[]>`SELECT id, tenant_id, learner_id, topic_id, topic_version_id, rubric_version_id, rubric_version, state FROM rp.conv_session WHERE id = ${sessionId} AND tenant_id = ${actor.tenant_id}`;
  if (!s || s.learner_id === actor.user_id) throw notFound('Conversation');   // nobody grades their own conversation
  if (s.state !== 'reported') throw conflict('NOT_READY', 'Only a conversation with a finished report can be graded.');
  const [ev] = await sql<{ status: string }[]>`SELECT status FROM rp.conv_evaluation WHERE session_id = ${s.id} AND status = 'succeeded' LIMIT 1`;
  if (!ev || !s.rubric_version_id) throw conflict('NOT_SCORED', 'This conversation was too short to be scored, so there is nothing to compare.');
  const [r] = await sql<{ config: Rubric }[]>`SELECT config FROM rp.conv_rubric_version WHERE id = ${s.rubric_version_id} AND tenant_id = ${s.tenant_id}`;
  return { s, rubric: r.config };
}

export interface QueueItem { session_id: string; topic_title: string; started_at: Date; learner_turns: number; graded_by_me: boolean; grades: number }

/** Conversations with a scored report that this grader has not graded yet. The AI's scores are not included. */
export async function gradingQueue(actor: Actor): Promise<QueueItem[]> {
  needGrader(actor);
  const rows = await sql<{ id: string; topic_title: string; started_at: Date; learner_turn_count: number; mine: boolean; grades: number }[]>`
    SELECT s.id, v.bundle->'topic'->>'title' AS topic_title, s.started_at, s.learner_turn_count,
           EXISTS (SELECT 1 FROM rp.conv_human_grade g WHERE g.session_id = s.id AND g.grader_id = ${actor.user_id}) AS mine,
           (SELECT count(*)::int FROM rp.conv_human_grade g WHERE g.session_id = s.id) AS grades
      FROM rp.conv_session s JOIN rp.conv_topic_version v ON v.id = s.topic_version_id AND v.tenant_id = s.tenant_id
     WHERE s.tenant_id = ${actor.tenant_id} AND s.state = 'reported' AND s.learner_id <> ${actor.user_id}
       AND EXISTS (SELECT 1 FROM rp.conv_evaluation e WHERE e.session_id = s.id AND e.status = 'succeeded')
     ORDER BY mine, grades, s.started_at DESC LIMIT 100`;
  return rows.map((r) => ({ session_id: r.id, topic_title: r.topic_title, started_at: r.started_at, learner_turns: r.learner_turn_count, graded_by_me: r.mine, grades: r.grades }));
}

export interface BlindView {
  session_id: string; topic_title: string; partner_name: string;
  transcript: { sequence: number; speaker: string; text: string; elapsed_ms: number; input_mode: string; disputed: boolean }[];
  rubric: { id: string; version: string; dimensions: { id: string; name: string; measures: string; anchors: Record<string, string> }[] };
  mine: { scores: Record<string, number>; note: string | null } | null;
}

/** The transcript and the rubric, nothing the AI said about the learner. The learner's name is left out too. */
export async function blindView(actor: Actor, sessionId: string): Promise<BlindView> {
  const { s, rubric } = await gradable(actor, sessionId);
  const [b] = await sql<{ bundle: { topic: { title: string }; persona: { name: string } } }[]>`SELECT bundle FROM rp.conv_topic_version WHERE id = ${s.topic_version_id} AND tenant_id = ${s.tenant_id}`;
  const turns = await sql<{ sequence: number; speaker: string; text: string; elapsed_ms: string; input_mode: string; disputed: boolean }[]>`SELECT sequence, speaker, text, elapsed_ms, input_mode, disputed FROM rp.conv_turn WHERE session_id = ${s.id} ORDER BY sequence`;
  const [mine] = await sql<{ scores: Record<string, number>; note: string | null }[]>`SELECT scores, note FROM rp.conv_human_grade WHERE session_id = ${s.id} AND grader_id = ${actor.user_id}`;
  return {
    session_id: s.id, topic_title: b.bundle.topic.title, partner_name: b.bundle.persona.name,
    transcript: turns.map((t) => ({ sequence: t.sequence, speaker: t.speaker, text: t.text, elapsed_ms: Number(t.elapsed_ms), input_mode: t.input_mode, disputed: t.disputed })),
    rubric: { id: rubric.rubric.id, version: rubric.rubric.version, dimensions: rubric.dimensions.map((d) => ({ id: d.id, name: d.name, measures: d.measures, anchors: d.anchors })) },
    mine: mine ?? null,
  };
}

/** Record (or revise) this grader's scores. Percent and band are worked out here, in code. */
export async function saveGrade(actor: Actor, sessionId: string, input: { scores: Record<string, unknown>; note?: string }) {
  const { s, rubric } = await gradable(actor, sessionId);
  const scores: Record<string, number> = {};
  for (const d of rubric.dimensions) {
    const v = Number(input.scores?.[d.id]);
    if (!Number.isInteger(v) || v < SCALE_MIN || v > SCALE_MAX) throw new ApiError(400, 'INVALID_SCORE', `Give "${d.name}" a whole-number score from ${SCALE_MIN} to ${SCALE_MAX}.`);
    scores[d.id] = v;
  }
  const { percent, band } = scoreHuman(rubric, scores);
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, 1000) : '';
  const version = `${rubric.rubric.id}@${rubric.rubric.version}`;
  await sql`
    INSERT INTO rp.conv_human_grade (tenant_id, session_id, grader_id, rubric_version, scores, percent, band_label, note)
    VALUES (${s.tenant_id}, ${s.id}, ${actor.user_id}, ${version}, ${sql.json(scores as never)}, ${percent}, ${band.label}, ${note || null})
    ON CONFLICT (session_id, grader_id) DO UPDATE SET scores = EXCLUDED.scores, percent = EXCLUDED.percent, band_label = EXCLUDED.band_label, note = EXCLUDED.note, rubric_version = EXCLUDED.rubric_version, updated_at = now()`;
  await audit(actor, 'conv.graded', 'conv_session', s.id, { rubric_version: version, percent });
  return { percent, band_label: band.label };
}

export interface GradeLine { grader: string; scores: Record<string, number>; percent: number; band_label: string; note: string | null }

/** Every teacher's grade on one conversation (operations only: this is where the AI's scores are first set beside them). */
export async function gradesFor(actor: Actor, sessionId: string): Promise<GradeLine[]> {
  const { s } = await loadSession(actor, sessionId, 'readers');
  if (!actor.roles.includes('operator')) throw new ApiError(403, 'FORBIDDEN', 'You do not have permission for this action.');
  const rows = await sql<{ grader: string; scores: Record<string, number>; percent: number; band_label: string; note: string | null }[]>`
    SELECT u.display_name AS grader, g.scores, g.percent, g.band_label, g.note FROM rp.conv_human_grade g JOIN rp.app_user u ON u.id = g.grader_id AND u.tenant_id = g.tenant_id
     WHERE g.session_id = ${s.id} ORDER BY g.created_at`;
  return rows;
}

export interface DimensionStat { id: string; name: string; n: number; mean_error: number; mean_abs_error: number; within_one: number; grader_within_one: number | null }
export interface CalibrationRow { session_id: string; learner: string; topic: string; ai_percent: number; ai_band: string; human_percent: number; human_band: string; graders: number; difference: number; band_match: boolean }
export interface CalibrationGroup {
  rubric_version: string; conversations: number; double_graded: number; graders: number; band_agreement: number | null; mean_percent_error: number | null;
  dimensions: DimensionStat[]; grader_band_agreement: number | null; rows: CalibrationRow[];
  verdict: { ready: boolean; reasons: string[] };
}
export interface Calibration { targets: typeof CALIBRATION_TARGETS; groups: CalibrationGroup[] }

const r2 = (n: number) => Math.round(n * 100) / 100;
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

/** How the AI compares with the teachers. Positive error means the AI scored higher than the teachers (leniency). */
export async function calibrationReport(actor: Actor): Promise<Calibration> {
  if (!actor.roles.includes('operator')) throw new ApiError(403, 'FORBIDDEN', 'You do not have permission for this action.');
  interface GradeRow { session_id: string; learner: string; topic: string; rubric_version: string; ai: { dimensions: { id: string; name: string; score: number }[]; percent: number; band: { label: string } }; grader_id: string; scores: Record<string, number>; percent: number; band_label: string; config: Rubric }
  const rows: GradeRow[] = await sql<GradeRow[]>`
    SELECT g.session_id, u.display_name AS learner, v.bundle->'topic'->>'title' AS topic, g.rubric_version, e.score AS ai, g.grader_id, g.scores, g.percent, g.band_label, rv.config
      FROM rp.conv_human_grade g
      JOIN rp.conv_session s ON s.id = g.session_id AND s.tenant_id = g.tenant_id
      JOIN rp.app_user u ON u.id = s.learner_id AND u.tenant_id = s.tenant_id
      JOIN rp.conv_topic_version v ON v.id = s.topic_version_id AND v.tenant_id = s.tenant_id
      JOIN rp.conv_rubric_version rv ON rv.id = s.rubric_version_id AND rv.tenant_id = s.tenant_id
      JOIN LATERAL (SELECT score FROM rp.conv_evaluation WHERE session_id = s.id AND status = 'succeeded' ORDER BY attempt DESC LIMIT 1) e ON TRUE
     WHERE g.tenant_id = ${actor.tenant_id} ORDER BY g.created_at`;
  const byVersion = new Map<string, GradeRow[]>();
  for (const r of rows) byVersion.set(r.rubric_version, [...(byVersion.get(r.rubric_version) ?? []), r]);
  const groups: CalibrationGroup[] = [];
  for (const [version, rs] of byVersion) {
    const bySession = new Map<string, GradeRow[]>();
    for (const r of rs) bySession.set(r.session_id, [...(bySession.get(r.session_id) ?? []), r]);
    const config = rs[0].config;
    const dimStats = new Map<string, { name: string; errs: number[]; gw1: number[] }>();
    const out: CalibrationRow[] = [];
    let bandHits = 0; const pctErrs: number[] = []; let double = 0; const pairBands: number[] = [];
    for (const [sid, gs] of bySession) {
      const ai = gs[0].ai;
      const humanPct = mean(gs.map((g) => g.percent));
      const humanBand = config.bands.find((b) => Math.round(humanPct) >= b.min_percent && Math.round(humanPct) <= b.max_percent)?.label ?? gs[0].band_label;
      const match = humanBand === ai.band.label;
      if (match) bandHits++;
      pctErrs.push(ai.percent - humanPct);
      out.push({ session_id: sid, learner: gs[0].learner, topic: gs[0].topic, ai_percent: ai.percent, ai_band: ai.band.label, human_percent: r2(humanPct), human_band: humanBand, graders: gs.length, difference: r2(ai.percent - humanPct), band_match: match });
      for (const d of ai.dimensions) {
        const humans = gs.map((g) => g.scores[d.id]).filter((v) => typeof v === 'number');
        if (!humans.length) continue;
        const x = dimStats.get(d.id) ?? { name: d.name, errs: [], gw1: [] };
        x.errs.push(d.score - mean(humans));
        if (humans.length >= 2) for (let i = 0; i < humans.length; i++) for (let j = i + 1; j < humans.length; j++) x.gw1.push(Math.abs(humans[i] - humans[j]) <= 1 ? 1 : 0);
        dimStats.set(d.id, x);
      }
      if (gs.length >= 2) { double++; for (let i = 0; i < gs.length; i++) for (let j = i + 1; j < gs.length; j++) pairBands.push(gs[i].band_label === gs[j].band_label ? 1 : 0); }
    }
    const dimensions: DimensionStat[] = config.dimensions.filter((d) => dimStats.has(d.id)).map((d) => {
      const x = dimStats.get(d.id)!;
      return { id: d.id, name: d.name, n: x.errs.length, mean_error: r2(mean(x.errs)), mean_abs_error: r2(mean(x.errs.map(Math.abs))), within_one: r2(mean(x.errs.map((e) => (Math.abs(e) <= 1 ? 1 : 0)))), grader_within_one: x.gw1.length ? r2(mean(x.gw1)) : null };
    });
    const n = bySession.size, t = CALIBRATION_TARGETS;
    const graderCount = new Set(rs.map((r) => r.grader_id)).size;
    const bandAgreement = n ? r2(bandHits / n) : null, meanPct = pctErrs.length ? r2(mean(pctErrs)) : null;
    const reasons: string[] = [];
    if (n < t.min_conversations) reasons.push(`Only ${n} conversation${n === 1 ? '' : 's'} graded; at least ${t.min_conversations} are needed.`);
    if (t.min_double_graded > 0 && graderCount < 2) reasons.push(`Only one grader account has graded. Teacher agreement cannot be measured until each teacher grades under their own login (a shared login counts as one teacher).`);
    if (double < t.min_double_graded) reasons.push(`Only ${double} graded by two or more teachers; at least ${t.min_double_graded} are needed to know how much teachers agree with each other.`);
    if (bandAgreement !== null && bandAgreement < t.band_agreement) reasons.push(`The AI's band matches the teachers' band on ${Math.round(bandAgreement * 100)}% of conversations; the target is ${Math.round(t.band_agreement * 100)}%.`);
    for (const d of dimensions) {
      if (d.within_one < t.within_one) reasons.push(`${d.name}: the AI is within one point of the teachers on ${Math.round(d.within_one * 100)}%; the target is ${Math.round(t.within_one * 100)}%.`);
      if (Math.abs(d.mean_error) > t.max_mean_error) reasons.push(`${d.name}: the AI scores on average ${Math.abs(d.mean_error)} points ${d.mean_error > 0 ? 'higher' : 'lower'} than the teachers; the limit is ${t.max_mean_error}.`);
    }
    groups.push({ rubric_version: version, conversations: n, double_graded: double, graders: graderCount, band_agreement: bandAgreement, mean_percent_error: meanPct, dimensions, grader_band_agreement: pairBands.length ? r2(mean(pairBands)) : null, rows: out, verdict: { ready: reasons.length === 0, reasons } });
  }
  return { targets: CALIBRATION_TARGETS, groups };
}


/** The comparison as a spreadsheet, for teachers and the owner to review together. */
export function calibrationCsv(c: Calibration): string {
  const head = ['rubric_version', 'learner', 'topic', 'ai_percent', 'ai_band', 'teacher_percent', 'teacher_band', 'teachers', 'difference_points', 'band_match'];
  const lines = c.groups.flatMap((g) => g.rows.map((r) => [g.rubric_version, r.learner, r.topic, r.ai_percent, r.ai_band, r.human_percent, r.human_band, r.graders, r.difference, r.band_match].map(csvCell).join(',')));
  return [head.join(','), ...lines].join('\r\n') + '\r\n';
}
