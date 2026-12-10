/**
 * Assessment: the rubric registry, the evaluation job, and report access.
 *
 *   finish -> job conv_evaluate -> frozen turns + rubric -> evaluator -> validate
 *          -> score (code) -> report -> session "reported"
 *
 * A conversation too short to judge gets a report with the measurements and no
 * score. If the evaluator cannot produce valid output after the job's retries the
 * session becomes `evaluation_failed`; operations can retry it. The learner is
 * never shown provider errors.
 */
import { sql } from '@/lib/db';
import { canonicalJson, sha256 } from '../roleplay/config/compile';
import { ApiError, audit, conflict, metric, notFound, requireRole, type Actor } from '../roleplay/service/context';
import { spendProviderBudget } from '../roleplay/service/guards';
import { enqueue, PermanentJobError, type Job } from '../roleplay/service/jobs';
import { assertNotPaused } from './controls';
import { evaluate, EvaluationRejected, ASSESS_PROMPT_VERSION, type EvalTurn } from './evaluator';
import { computeMetrics, wordCount } from './metrics';
import { queueTips } from './tips';
import { emailReportSummary } from './report-mail';
import { buildReport, insufficientReport, type Report } from './report';
import { scoreSession, validateRubric, type Rubric } from './rubric';
import { bundleOf, learnerName, loadSession, runAssessmentsAfterResponse, turnsOf, type SessionRow } from './service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const parts = (v: string) => v.split('.').map(Number);
const newer = (a: string, b: string) => { const x = parts(a), y = parts(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

// ---- rubric registry (same draft, review, publish path as topics) --------------------------

interface RubricRow { id: string; rubric_id: string; version: string; status: string; config: Rubric; config_hash: string; submitted_by: string | null }

export async function createRubricDraft(actor: Actor, input: unknown) {
  requireRole(actor, 'author');
  const v = validateRubric(input);
  if (!v.ok) throw new ApiError(422, 'INVALID_RUBRIC', 'The rubric does not validate.', false, { errors: v.errors });
  const r = v.rubric;
  const [latest] = await sql<{ version: string }[]>`SELECT version FROM rp.conv_rubric_version WHERE tenant_id = ${actor.tenant_id} AND rubric_id = ${r.rubric.id} AND status IN ('published','retired') ORDER BY published_at DESC NULLS LAST LIMIT 1`;
  if (latest && !newer(r.rubric.version, latest.version)) throw conflict('VERSION_NOT_NEWER', `Version ${r.rubric.version} is not newer than the published ${latest.version}; published versions are immutable.`);
  try {
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO rp.conv_rubric_version (tenant_id, rubric_id, version, status, config, config_hash, created_by)
      VALUES (${actor.tenant_id}, ${r.rubric.id}, ${r.rubric.version}, 'draft', ${sql.json(r as never)}, ${sha256(canonicalJson(r))}, ${actor.user_id}) RETURNING id`;
    await audit(actor, 'conv.rubric.draft_created', 'conv_rubric', row.id, { rubric_id: r.rubric.id, version: r.rubric.version });
    return { rubric_version_id: row.id, rubric_id: r.rubric.id, version: r.rubric.version };
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw conflict('DRAFT_EXISTS', 'This rubric already has an open draft or that version exists.');
    throw e;
  }
}

async function loadRubricRow(actor: Actor, id: string): Promise<RubricRow> {
  if (!UUID.test(id)) throw notFound('Rubric');
  const [r] = await sql<RubricRow[]>`SELECT * FROM rp.conv_rubric_version WHERE id = ${id} AND tenant_id = ${actor.tenant_id}`;
  if (!r) throw notFound('Rubric');
  return r;
}

export async function submitRubric(actor: Actor, id: string) {
  requireRole(actor, 'author');
  const r = await loadRubricRow(actor, id);
  if (r.status !== 'draft') throw conflict('NOT_A_DRAFT', 'Only a draft can be submitted for review.');
  await sql`UPDATE rp.conv_rubric_version SET status = 'in_review', submitted_by = ${actor.user_id} WHERE id = ${id}`;
  await audit(actor, 'conv.rubric.submitted', 'conv_rubric', id, { rubric_id: r.rubric_id, version: r.version });
}

export async function publishRubric(actor: Actor, id: string, note: string) {
  requireRole(actor, 'reviewer');
  const r = await loadRubricRow(actor, id);
  if (r.status !== 'in_review') throw conflict('NOT_IN_REVIEW', 'Only a rubric in review can be published.');
  const [t] = await sql<{ settings: { author_reviewer_combined?: boolean } }[]>`SELECT settings FROM rp.tenant WHERE id = ${actor.tenant_id}`;
  if (r.submitted_by === actor.user_id && !t?.settings?.author_reviewer_combined) throw new ApiError(403, 'SELF_REVIEW', 'The person who submitted a rubric cannot publish it.');
  await sql`UPDATE rp.conv_rubric_version SET status = 'published', published_by = ${actor.user_id}, published_at = now(), review_note = ${note.slice(0, 500)} WHERE id = ${id}`;
  await audit(actor, 'conv.rubric.published', 'conv_rubric', id, { rubric_id: r.rubric_id, version: r.version }, { after: r.config_hash });
}

// ---- the evaluation job -------------------------------------------------------------------

async function finalState(sessionId: string, state: 'reported' | 'evaluation_failed') {
  await sql`UPDATE rp.conv_session SET state = ${state} WHERE id = ${sessionId} AND state IN ('completed','evaluating','evaluation_failed','reported')`;
}

/** No assessment before this much talking time; env CV_MIN_ASSESS_SECONDS overrides it. */
/** A final answer shorter than this is treated as cut off. */
export const CUT_OFF_WORDS = 6;

export const minAssessMs = () => Number(process.env.CV_MIN_ASSESS_SECONDS ?? 180) * 1000;

export async function processEvaluate(job: Job) {
  const sessionId = String(job.payload.session_id);
  const attempt = Number(job.payload.attempt ?? 1);
  const [s] = await sql<SessionRow[]>`SELECT * FROM rp.conv_session WHERE id = ${sessionId} AND tenant_id = ${job.tenant_id}`;
  if (!s) throw new PermanentJobError('The conversation no longer exists.');
  if (s.state === 'abandoned' || s.state === 'active') throw new PermanentJobError(`The conversation is ${s.state}; nothing to assess.`);
  // Paused: the conversation waits, untouched. The job is retried every minute or so, and the try it just
  // used is given back, so a long pause never turns waiting conversations into failed ones.
  try { await assertNotPaused(job.tenant_id); await spendProviderBudget(job.tenant_id); } catch (e) { await sql`UPDATE rp.job SET max_attempts = max_attempts + 1 WHERE id = ${job.id}`; throw e; }   // the same holds when the day's call budget is used up

  const [done] = await sql<{ id: string }[]>`SELECT id FROM rp.conv_evaluation WHERE session_id = ${sessionId} AND attempt = ${attempt} AND status IN ('succeeded','insufficient')`;
  if (done) return;   // a re-delivered job changes nothing

  // The rubric this conversation was started under; a conversation from before rubrics existed uses the current one.
  let rubricRow: { id: string; version: string; config: Rubric } | undefined;
  if (s.rubric_version_id) [rubricRow] = await sql<{ id: string; version: string; config: Rubric }[]>`SELECT id, version, config FROM rp.conv_rubric_version WHERE id = ${s.rubric_version_id} AND tenant_id = ${s.tenant_id}`;
  else {
    const [t] = await sql<{ settings: { conv_rubric_id?: string } }[]>`SELECT settings FROM rp.tenant WHERE id = ${s.tenant_id}`;
    [rubricRow] = await sql<{ id: string; version: string; config: Rubric }[]>`SELECT id, version, config FROM rp.conv_rubric_version WHERE tenant_id = ${s.tenant_id} AND rubric_id = ${t?.settings?.conv_rubric_id ?? 'CONV_COMM'} AND status = 'published' ORDER BY published_at DESC LIMIT 1`;
    if (rubricRow) await sql`UPDATE rp.conv_session SET rubric_version_id = ${rubricRow.id}, rubric_version = ${rubricRow.version} WHERE id = ${s.id} AND rubric_version_id IS NULL`;
  }
  if (!rubricRow) throw new PermanentJobError('No rubric is published for this tenant. Publish one, then retry the assessment.');   // fail loudly, never score without a rubric (G4)
  const rubric = rubricRow.config;

  await sql`UPDATE rp.conv_session SET state = 'evaluating' WHERE id = ${s.id} AND state IN ('completed','evaluating','evaluation_failed')`;
  await sql`
    INSERT INTO rp.conv_evaluation (tenant_id, session_id, attempt, status, rubric_version, prompt_version)
    VALUES (${s.tenant_id}, ${s.id}, ${attempt}, 'running', ${`${rubric.rubric.id}@${rubric.rubric.version}`}, ${ASSESS_PROMPT_VERSION})
    ON CONFLICT (session_id, attempt) DO UPDATE SET status = 'running', error = NULL`;

  const bundle = await bundleOf(s);
  const turns = await turnsOf(s.id);
  const metrics = computeMetrics(turns, bundle);   // from the committed turns, including any "not what I said" flags
  const durationMs = Number(s.elapsed_ms) || 0;
  const rules = rubric.evidence_rules;

  // A conversation shorter than this cannot be judged fairly, however many words it holds (owner's rule: 3 minutes, 1 Dec 2026).
  const tooBrief = durationMs < minAssessMs();
  if (tooBrief || metrics.learner_turns < rules.min_learner_turns || metrics.learner_words < rules.min_learner_words) {
    const report = insufficientReport(rubric, bundle, metrics, durationMs);
    await sql`UPDATE rp.conv_evaluation SET status = 'insufficient', report = ${sql.json(report as never)}, completed_at = now() WHERE session_id = ${s.id} AND attempt = ${attempt} AND status = 'running'`;
    await finalState(s.id, 'reported');
    await metric('conv_report_insufficient', 1, { topic: s.topic_id }, s.tenant_id);
    return;
  }

  // A last answer that stops after a few words was cut off (the learner finished, or the line dropped): it is shown but not judged.
  const lastLearner = [...turns].reverse().find((t) => t.speaker === 'learner');
  const cutOff = !!lastLearner && !lastLearner.disputed && wordCount(lastLearner.text) < CUT_OFF_WORDS;
  const evalTurns: EvalTurn[] = turns.map((t) => ({ ref: `T${t.sequence}`, speaker: t.speaker, text: t.text, disputed: t.disputed || (cutOff && t === lastLearner) }));
  const started = Date.now();
  try {
    // A retry is labelled "rescore" so its cost is not mistaken for the conversation's own.
    const res = await evaluate({ rubric, bundle, turns: evalTurns, metrics, correlation: { tenant_id: s.tenant_id, session_id: s.id }, purpose: job.payload.purpose === 'rescore' ? 'rescore' : 'live' });
    const score = scoreSession(rubric, Object.fromEntries(res.candidate.dimensions.map((d) => [d.id, d.score])), metrics);
    const report = buildReport(rubric, bundle, metrics, durationMs, res.candidate, score);
    if (cutOff) report.notes.push('Your last answer stopped after a few words, so it was not used for the feedback.');
    await sql`
      UPDATE rp.conv_evaluation SET status = 'succeeded', provider = ${res.provider}, model = ${res.model}, attempts_log = ${sql.json(res.attempts as never)},
             candidate = ${sql.json(res.candidate as never)}, score = ${sql.json(score as never)}, report = ${sql.json(report as never)}, completed_at = now()
       WHERE session_id = ${s.id} AND attempt = ${attempt} AND status = 'running'`;   // the first run to finish wins; a duplicate run (after a lost lease) changes nothing
    await finalState(s.id, 'reported');
    await queueTips(s.tenant_id, s.id, attempt);
    await emailReportSummary(s, report);   // practice accounts only, once, and never able to fail the report
    await metric('conv_evaluation_ms', Date.now() - started, { provider: res.provider, attempts: res.attempts.length }, s.tenant_id);
    await metric('conv_report_percent', score.percent, { topic: s.topic_id }, s.tenant_id);
  } catch (e) {
    if (e instanceof EvaluationRejected) await sql`UPDATE rp.conv_evaluation SET attempts_log = ${sql.json(e.attempts as never)} WHERE session_id = ${s.id} AND attempt = ${attempt}`;
    throw e;   // the job retries with backoff; when it gives up, evaluationExhausted marks the failure
  }
}

/** The job gave up: record why (for operations) and let the learner see a calm message. */
export async function evaluationExhausted(job: Job, error: unknown) {
  const sessionId = String(job.payload.session_id);
  const attempt = Number(job.payload.attempt ?? 1);
  const msg = error instanceof Error ? error.message.slice(0, 500) : 'failed';
  // Never undo a report that did finish: a duplicate run that gave up later must not turn it into a failure.
  const [kept] = await sql<{ status: string }[]>`
    INSERT INTO rp.conv_evaluation (tenant_id, session_id, attempt, status, error, completed_at) VALUES (${job.tenant_id}, ${sessionId}, ${attempt}, 'failed', ${msg}, now())
    ON CONFLICT (session_id, attempt) DO UPDATE SET status = 'failed', error = ${msg}, completed_at = now() WHERE rp.conv_evaluation.status NOT IN ('succeeded', 'insufficient')
    RETURNING status`;
  if (!kept) return;
  await finalState(sessionId, 'evaluation_failed');
  await metric('conv_evaluation_failed', 1, {}, job.tenant_id);
}

/** Operations or a tenant admin asks for the assessment to be run again, as a new attempt. */
export async function retryEvaluation(actor: Actor, sessionId: string) {
  requireRole(actor, 'operator');
  const { s } = await loadSession(actor, sessionId, 'readers');
  if (s.state !== 'evaluation_failed') throw conflict('NOT_FAILED', 'Only a failed assessment can be retried.');
  const [{ attempt }] = await sql<{ attempt: number }[]>`SELECT COALESCE(MAX(attempt), 0) + 1 AS attempt FROM rp.conv_evaluation WHERE session_id = ${s.id}`;
  await sql.begin(async (tx) => {
    await tx`UPDATE rp.conv_session SET state = 'completed' WHERE id = ${s.id} AND state = 'evaluation_failed'`;
    await enqueue(tx as never, s.tenant_id, 'conv_evaluate', `conv_eval:${s.id}:${attempt}`, { session_id: s.id, attempt, purpose: 'rescore' }, 3);
    await audit(actor, 'conv.evaluation.retried', 'conv_session', s.id, { attempt }, {}, tx as never);
  });
  runAssessmentsAfterResponse();
  return { attempt };
}

// ---- reading a report -------------------------------------------------------------------------

export type ReportStatus = 'pending' | 'ready' | 'insufficient_evidence' | 'failed' | 'not_finished';

/** Owner, their manager or operations. Anyone else gets a 404. Provider errors are shown to operations only. */
export async function getReport(actor: Actor, sessionId: string) {
  const { s, viewer } = await loadSession(actor, sessionId, 'readers');
  const base = { session_id: s.id, viewer, state: s.state, learner_name: await learnerName(s, viewer) };
  if (s.state === 'active' || s.state === 'abandoned') return { ...base, report_status: 'not_finished' as ReportStatus, report: null, history: [] };
  const [ev] = await sql<{ status: string; report: Report | null; error: string | null }[]>`
    SELECT status, report, error FROM rp.conv_evaluation WHERE session_id = ${s.id} AND status IN ('succeeded','insufficient') ORDER BY attempt DESC LIMIT 1`;
  if (!ev) {
    const failed = s.state === 'evaluation_failed';
    const [last] = failed ? await sql<{ error: string | null }[]>`SELECT error FROM rp.conv_evaluation WHERE session_id = ${s.id} AND status = 'failed' ORDER BY attempt DESC LIMIT 1` : [];
    return { ...base, report_status: (failed ? 'failed' : 'pending') as ReportStatus, report: null, history: [], ...(viewer === 'operator' && last?.error ? { error: last.error } : {}) };
  }
  const report = ev.report!;
  const history = report.status === 'ready' ? await sql<{ session_id: string; date: Date; topic_title: string; percent: number; band_label: string }[]>`
    SELECT s2.id AS session_id, s2.completed_at AS date, e.report->>'topic_title' AS topic_title, (e.report->'result'->>'percent')::int AS percent, e.report->'result'->>'band_label' AS band_label
      FROM rp.conv_evaluation e JOIN rp.conv_session s2 ON s2.id = e.session_id AND s2.tenant_id = e.tenant_id
     WHERE e.tenant_id = ${s.tenant_id} AND s2.learner_id = ${s.learner_id} AND e.status = 'succeeded' AND s2.id <> ${s.id}
       AND e.report->'rubric'->>'id' = ${report.rubric.id} AND s2.completed_at < ${s.completed_at} ORDER BY s2.completed_at DESC LIMIT 5` : [];
  // Sentence tips come from a later step; say whether one is still on its way (so a page can wait for it, and older reports do not).
  const [tj] = report.status === 'ready' && !report.tips_state ? await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM rp.job WHERE tenant_id = ${s.tenant_id} AND kind = 'conv_evaluate' AND status IN ('queued','running') AND payload->>'tips_for' = ${s.id}` : [{ n: 0 }];
  return { ...base, report_status: (report.status === 'ready' ? 'ready' : 'insufficient_evidence') as ReportStatus, report, history, tips_pending: tj.n > 0 };
}
