/**
 * Hindi Tutor lesson quizzes: publish a quiz pack, take it as an attempt, answer question by question, and read the result.
 *
 * Authorisation is on the server for every call: a parent reaches only their own children's attempts (anything else is a 404), and
 * only the pack's own text can be read aloud. Audio is never stored; only the text of what was said, with the feedback shown.
 */
import { randomUUID } from 'node:crypto';
import { sql } from '@/lib/db';
import { canonicalJson, sha256 } from '../roleplay/config/compile';
import { ApiError, audit, conflict, notFound, requireRole, type Actor } from '../roleplay/service/context';
import { rateLimit, spendProviderBudget } from '../roleplay/service/guards';
import { assertNotPaused } from '../conversation/controls';
import type { ParentContext } from './access';
import { applyAnswer, childView, needsModel, startQuiz, summarise, type Feedback, type QuizState, type QuizSummary } from './quiz-engine';
import { modelCovered } from './quiz-grader';
import { validateQuizPack, type QuizPack } from './quiz-pack';
import { ownChild } from './service';
import { speakText, transcribeAudio } from './voice';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const parts = (v: string) => v.split('.').map(Number);
const newer = (a: string, b: string) => { const x = parts(a), y = parts(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
export const QUIZ_ENGINE_VERSION = 'hindi-quiz-1.0.0';
export const MAX_ANSWER_CHARS = 600;
const RESUME_WITHIN_MS = 12 * 3600_000;

// ---- quiz packs (draft, review, publish) -------------------------------------------------------------------------------

interface QuizRow { id: string; quiz_id: string; version: string; status: string; bundle: QuizPack; bundle_hash: string; created_by: string | null; submitted_by: string | null }

export async function createQuizDraft(actor: Actor, input: unknown) {
  requireRole(actor, 'author');
  const v = validateQuizPack(input);
  if (!v.ok) throw new ApiError(422, 'INVALID_QUIZ', 'The quiz does not validate.', false, { errors: v.errors });
  const b = v.pack;
  const [latest] = await sql<{ version: string }[]>`SELECT version FROM rp.ht_quiz_version WHERE tenant_id = ${actor.tenant_id} AND quiz_id = ${b.pack.id} AND status IN ('published','retired') ORDER BY published_at DESC NULLS LAST LIMIT 1`;
  if (latest && !newer(b.pack.version, latest.version)) throw conflict('VERSION_NOT_NEWER', `Version ${b.pack.version} is not newer than the published ${latest.version}; published versions are immutable.`);
  try {
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO rp.ht_quiz_version (tenant_id, quiz_id, version, status, bundle, bundle_hash, created_by)
      VALUES (${actor.tenant_id}, ${b.pack.id}, ${b.pack.version}, 'draft', ${sql.json(b as never)}, ${sha256(canonicalJson(b))}, ${actor.user_id}) RETURNING id`;
    await audit(actor, 'ht.quiz.draft_created', 'ht_quiz', row.id, { quiz_id: b.pack.id, version: b.pack.version });
    return { quiz_version_id: row.id, quiz_id: b.pack.id, version: b.pack.version };
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw conflict('DRAFT_EXISTS', 'This quiz already has an open draft or that version exists.');
    throw e;
  }
}
async function loadQuizRow(actor: Actor, id: string): Promise<QuizRow> {
  if (!UUID.test(id)) throw notFound('Quiz');
  const [r] = await sql<QuizRow[]>`SELECT * FROM rp.ht_quiz_version WHERE id = ${id} AND tenant_id = ${actor.tenant_id}`;
  if (!r) throw notFound('Quiz');
  return r;
}
export async function submitQuiz(actor: Actor, id: string) {
  requireRole(actor, 'author');
  const r = await loadQuizRow(actor, id);
  if (r.status !== 'draft') throw conflict('NOT_A_DRAFT', 'Only a draft can be submitted for review.');
  await sql`UPDATE rp.ht_quiz_version SET status = 'in_review', submitted_by = ${actor.user_id} WHERE id = ${id}`;
  await audit(actor, 'ht.quiz.submitted', 'ht_quiz', id, { quiz_id: r.quiz_id, version: r.version });
}
export async function publishQuiz(actor: Actor, id: string, note: string) {
  requireRole(actor, 'reviewer');
  const r = await loadQuizRow(actor, id);
  if (r.status !== 'in_review') throw conflict('NOT_IN_REVIEW', 'Only a quiz in review can be published.');
  const [t] = await sql<{ settings: { author_reviewer_combined?: boolean } }[]>`SELECT settings FROM rp.tenant WHERE id = ${actor.tenant_id}`;
  if (r.submitted_by === actor.user_id && !t?.settings?.author_reviewer_combined) throw new ApiError(403, 'SELF_REVIEW', 'The person who submitted a quiz cannot publish it.');
  await sql`UPDATE rp.ht_quiz_version SET status = 'published', published_by = ${actor.user_id}, published_at = now(), review_note = ${note.slice(0, 500)} WHERE id = ${id}`;
  await audit(actor, 'ht.quiz.published', 'ht_quiz', id, { quiz_id: r.quiz_id, version: r.version }, { after: r.bundle_hash });
}

export async function quizVersions(actor: Actor) {
  requireRole(actor, 'operator');
  return sql<{ id: string; quiz_id: string; version: string; status: string; title: string; questions: number; published_at: Date | null; review_note: string | null }[]>`
    SELECT id, quiz_id, version, status, bundle->'pack'->>'title' AS title, jsonb_array_length(bundle->'questions') AS questions, published_at, review_note
      FROM rp.ht_quiz_version WHERE tenant_id = ${actor.tenant_id} ORDER BY quiz_id, created_at DESC`;
}
/** One quiz version in full, so a Hindi reader can proofread every question and right answer. */
export async function getQuizVersion(actor: Actor, id: string) {
  requireRole(actor, 'operator');
  const r = await loadQuizRow(actor, id);
  const [m] = await sql<{ published_at: Date | null; review_note: string | null }[]>`SELECT published_at, review_note FROM rp.ht_quiz_version WHERE id = ${r.id}`;
  return { id: r.id, quiz_id: r.quiz_id, version: r.version, status: r.status, bundle: r.bundle, published_at: m.published_at, review_note: m.review_note };
}

export interface QuizListing { quiz_id: string; version: string; title: string; title_english: string; subject: string; questions: number; summary: QuizPack['pack']['summary'] }
/** The quizzes a parent can offer: the latest published version of each. */
export async function publishedQuizzes(tenantId: string): Promise<QuizListing[]> {
  const rows = await sql<{ bundle: QuizPack }[]>`SELECT DISTINCT ON (quiz_id) bundle FROM rp.ht_quiz_version WHERE tenant_id = ${tenantId} AND status = 'published' ORDER BY quiz_id, published_at DESC`;
  return rows.map((r) => ({ quiz_id: r.bundle.pack.id, version: r.bundle.pack.version, title: r.bundle.pack.title, title_english: r.bundle.pack.title_english, subject: r.bundle.pack.subject, questions: r.bundle.questions.length, summary: r.bundle.pack.summary }));
}

// ---- attempts ------------------------------------------------------------------------------------------------------------

interface AttemptRow { id: string; tenant_id: string; parent_id: string; child_id: string; quiz_version_id: string; state: 'active' | 'completed' | 'abandoned'; progress: QuizState; summary: QuizSummary | null; started_at: Date; last_activity_at: Date; completed_at: Date | null }
type Loaded = AttemptRow & { bundle: QuizPack; child_name: string };

async function loadAttempt(ctx: ParentContext, id: string): Promise<Loaded> {
  if (!UUID.test(id)) throw notFound('Quiz');
  const [a] = await sql<Loaded[]>`
    SELECT a.*, v.bundle, c.display_name AS child_name FROM rp.ht_quiz_attempt a JOIN rp.ht_quiz_version v ON v.id = a.quiz_version_id JOIN rp.ht_child c ON c.id = a.child_id
     WHERE a.id = ${id} AND a.tenant_id = ${ctx.actor.tenant_id} AND a.parent_id = ${ctx.parent_id}`;
  if (!a) throw notFound('Quiz');
  return a;
}
const counts = (st: QuizState) => ({ answered: Object.keys(st.results).length, in_this_round: st.order.length, position: Math.min(st.index + 1, st.order.length) });

function view(a: Loaded) {
  const pack = a.bundle;
  return {
    attempt_id: a.id, state: a.state, quiz: { id: pack.pack.id, title: pack.pack.title, title_english: pack.pack.title_english }, child_name: a.child_name, coach_name: pack.persona.name,
    started_at: a.started_at, completed_at: a.completed_at, over: a.progress.over, round: a.progress.round, total_questions: pack.questions.length, ...counts(a.progress),
    question: childView(pack, a.progress),
  };
}

export async function startQuizAttempt(ctx: ParentContext, input: { child_id?: unknown; quiz_id?: unknown }) {
  await assertNotPaused(ctx.actor.tenant_id);
  await rateLimit(ctx.actor, 'start');
  const child = await ownChild(ctx, String(input.child_id ?? ''));
  const quizId = String(input.quiz_id ?? '');
  const [qv] = await sql<{ id: string; bundle: QuizPack }[]>`SELECT id, bundle FROM rp.ht_quiz_version WHERE tenant_id = ${ctx.actor.tenant_id} AND quiz_id = ${quizId} AND status = 'published' ORDER BY published_at DESC LIMIT 1`;
  if (!qv) throw notFound('Quiz');
  const [open] = await sql<{ id: string; quiz_version_id: string; last_activity_at: Date }[]>`SELECT id, quiz_version_id, last_activity_at FROM rp.ht_quiz_attempt WHERE child_id = ${child.id} AND tenant_id = ${ctx.actor.tenant_id} AND state = 'active' AND quiz_version_id = ${qv.id} ORDER BY started_at DESC LIMIT 1`;
  if (open && Date.now() - new Date(open.last_activity_at).getTime() < RESUME_WITHIN_MS) return { resumed: true, attempt: view(await loadAttempt(ctx, open.id)) };
  await sql`UPDATE rp.ht_quiz_attempt SET state = 'abandoned' WHERE child_id = ${child.id} AND tenant_id = ${ctx.actor.tenant_id} AND state = 'active'`;
  const [row] = await sql<{ id: string }[]>`
    INSERT INTO rp.ht_quiz_attempt (tenant_id, parent_id, child_id, quiz_version_id, progress, engine_version)
    VALUES (${ctx.actor.tenant_id}, ${ctx.parent_id}, ${child.id}, ${qv.id}, ${sql.json(startQuiz(qv.bundle) as never)}, ${QUIZ_ENGINE_VERSION}) RETURNING id`;
  await audit(ctx.actor, 'ht.quiz.started', 'ht_quiz_attempt', row.id, { quiz_id: quizId });
  return { resumed: false, attempt: view(await loadAttempt(ctx, row.id)) };
}

export async function getQuizAttempt(ctx: ParentContext, id: string) { return view(await loadAttempt(ctx, id)); }

export interface AnswerInput { client_message_id?: unknown; text?: unknown; choice?: unknown; skip?: unknown; input_mode?: unknown; speech_provider?: unknown }
type StoredFeedback = Feedback & { answer_id: string };

/**
 * One answer (or a skip, or a tapped option) to the current question. Idempotent on client_message_id: the same message sent twice
 * saves one answer and shows the same feedback.
 */
export async function submitQuizAnswer(ctx: ParentContext, attemptId: string, input: AnswerInput): Promise<{ duplicate: boolean; feedback: StoredFeedback; question: ReturnType<typeof childView>; over: boolean; answered: number }> {
  const key = String(input.client_message_id ?? '');
  if (!/^[A-Za-z0-9_.:-]{8,80}$/.test(key)) throw new ApiError(400, 'BAD_MESSAGE_ID', 'client_message_id must be 8–80 letters, digits or . _ : -');
  const a = await loadAttempt(ctx, attemptId);
  const [dup] = await sql<{ feedback: StoredFeedback; id: string }[]>`SELECT id, feedback FROM rp.ht_quiz_answer WHERE attempt_id = ${a.id} AND client_message_id = ${key}`;
  if (dup) { const fresh = await loadAttempt(ctx, attemptId); return { duplicate: true, feedback: { ...dup.feedback, answer_id: dup.id }, question: childView(fresh.bundle, fresh.progress), over: fresh.progress.over, answered: counts(fresh.progress).answered }; }
  if (a.state !== 'active') throw new ApiError(409, 'QUIZ_NOT_ACTIVE', 'This quiz has ended.');
  if (a.progress.over) throw new ApiError(409, 'QUIZ_OVER', 'Every question has been answered. Finish to see the result.');
  await assertNotPaused(ctx.actor.tenant_id);
  await rateLimit(ctx.actor, 'turn');

  const skip = input.skip === true;
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (text.length > MAX_ANSWER_CHARS) throw new ApiError(422, 'TOO_LONG', `Keep an answer under ${MAX_ANSWER_CHARS} characters.`);
  const choice = Number.isInteger(input.choice) ? (input.choice as number) : null;
  if (!skip && !text && choice === null) throw new ApiError(422, 'EMPTY', 'Say, type or tap an answer first.');
  const mode = skip ? 'skip' : choice !== null ? 'choice' : input.input_mode === 'voice' ? 'voice' : 'text';

  // Code first; a model looks only when some key ideas are missing, and can only add ideas that exist.
  let modelCoveredIds: string[] | undefined; let modelUsed = false;
  const need = skip ? null : needsModel(a.bundle, a.progress, text);
  if (need) {
    let allowed = true; try { await spendProviderBudget(ctx.actor.tenant_id); } catch { allowed = false; }
    if (allowed) { const m = await modelCovered({ question: need.question, text, tenantId: ctx.actor.tenant_id, attemptId: a.id }); if (m) { modelCoveredIds = m; modelUsed = true; } }
  }
  const out = applyAnswer(a.bundle, a.progress, { text, choice, skip, modelCovered: modelCoveredIds });
  const answerId = randomUUID();
  const feedback: StoredFeedback = { ...out.feedback, answer_id: answerId };
  try {
    await sql.begin(async (tx) => {
      const [cur] = await tx<{ progress: QuizState; state: string }[]>`SELECT progress, state FROM rp.ht_quiz_attempt WHERE id = ${a.id} FOR UPDATE`;
      if (cur.state !== 'active') throw new ApiError(409, 'QUIZ_NOT_ACTIVE', 'This quiz has ended.');
      if (cur.progress.version !== a.progress.version) throw new ApiError(409, 'ANSWER_IN_PROGRESS', 'Another answer was just saved. Reload and try again.', true);
      const [{ n }] = await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM rp.ht_quiz_answer WHERE attempt_id = ${a.id}`;
      await tx`INSERT INTO rp.ht_quiz_answer (id, tenant_id, attempt_id, sequence, question_id, round, text, input_mode, speech_provider, status, feedback, model_used, client_message_id)
               VALUES (${answerId}, ${a.tenant_id}, ${a.id}, ${n + 1}, ${feedback.question_id}, ${a.progress.round}, ${text || (choice !== null ? `option ${choice + 1}` : '(skipped)')}, ${mode}, ${input.speech_provider ? String(input.speech_provider).slice(0, 60) : null}, ${feedback.status}, ${tx.json(feedback as never)}, ${modelUsed}, ${key})`;
      await tx`UPDATE rp.ht_quiz_attempt SET progress = ${tx.json(out.state as never)}, last_activity_at = now() WHERE id = ${a.id}`;
    });
  } catch (e) {
    if ((e as { code?: string }).code === '23505') return submitQuizAnswer(ctx, attemptId, input);   // the same message arrived twice at once
    throw e;
  }
  return { duplicate: false, feedback, question: childView(a.bundle, out.state), over: out.state.over, answered: counts(out.state).answered };
}

/** Finish: write the result once. An attempt with no answers is abandoned and has no result. Idempotent. */
export async function finishQuizAttempt(ctx: ParentContext, attemptId: string) {
  const a = await loadAttempt(ctx, attemptId);
  if (a.state === 'active') {
    const summary = summarise(a.bundle, a.progress);
    const answered = summary.asked > 0;
    await sql`UPDATE rp.ht_quiz_attempt SET state = ${answered ? 'completed' : 'abandoned'}, summary = ${answered ? sql.json(summary as never) : null}, completed_at = now() WHERE id = ${a.id} AND state = 'active'`;
    await audit(ctx.actor, 'ht.quiz.finished', 'ht_quiz_attempt', a.id, { answered: summary.asked });
  }
  return quizResult(ctx, attemptId);
}

/** The result page: counts (never a percentage) and every question with what she said, what she covered and the right answer. */
export async function quizResult(ctx: ParentContext, attemptId: string) {
  const a = await loadAttempt(ctx, attemptId);
  const summary = a.summary ?? summarise(a.bundle, a.progress);
  return { attempt_id: a.id, state: a.state, quiz: { id: a.bundle.pack.id, title: a.bundle.pack.title, title_english: a.bundle.pack.title_english }, child_name: a.child_name, coach_name: a.bundle.persona.name, started_at: a.started_at, completed_at: a.completed_at, summary };
}

export async function recentQuizAttempts(ctx: ParentContext, childId: string) {
  const c = await ownChild(ctx, childId);
  return sql<{ id: string; state: string; started_at: Date; title: string; summary: QuizSummary | null }[]>`
    SELECT a.id, a.state, a.started_at, v.bundle->'pack'->>'title' AS title, a.summary FROM rp.ht_quiz_attempt a JOIN rp.ht_quiz_version v ON v.id = a.quiz_version_id
     WHERE a.child_id = ${c.id} AND a.tenant_id = ${ctx.actor.tenant_id} AND a.state <> 'abandoned' ORDER BY a.started_at DESC LIMIT 5`;
}

// ---- voice ---------------------------------------------------------------------------------------------------------------

async function activeAttempt(ctx: ParentContext, id: string) {
  const a = await loadAttempt(ctx, id);
  if (a.state !== 'active') throw new ApiError(409, 'QUIZ_NOT_ACTIVE', 'This quiz has ended.');
  return a;
}
export async function quizTranscribe(ctx: ParentContext, attemptId: string, audio: Blob) {
  const a = await activeAttempt(ctx, attemptId);
  return transcribeAudio(ctx, { id: a.id, tenant_id: a.tenant_id }, audio);
}

/**
 * Read a line of the quiz aloud. Only text the pack itself holds can be spoken: a question ("q:<id>") or the feedback just shown
 * ("fb:<answer id>": the reaction, then the right answer or the hint). The audio is cached by text, the same for every learner.
 */
export async function quizSpeak(ctx: ParentContext, attemptId: string, key: string) {
  const a = await activeAttempt(ctx, attemptId);
  let text: string | null = null;
  if (key.startsWith('q:')) text = a.bundle.questions.find((q) => q.id === key.slice(2))?.ask.hindi ?? null;
  else if (key.startsWith('fb:') && UUID.test(key.slice(3))) {
    const [r] = await sql<{ feedback: Feedback }[]>`SELECT feedback FROM rp.ht_quiz_answer WHERE id = ${key.slice(3)} AND attempt_id = ${a.id}`;
    if (r) text = [r.feedback.ack.hindi, r.feedback.final ? r.feedback.model?.hindi : r.feedback.hint?.hindi].filter(Boolean).join(' ');
  }
  if (!text) throw notFound('Line');
  await assertNotPaused(ctx.actor.tenant_id);
  await rateLimit(ctx.actor, 'turn');
  return speakText(ctx, { id: a.id, tenant_id: a.tenant_id }, text.replace(/[‘’“”]/g, ''), true);
}

// ---- operations ------------------------------------------------------------------------------------------------------------

export async function listAllQuizAttempts(actor: Actor, limit = 50) {
  requireRole(actor, 'operator');
  return sql<{ id: string; state: string; started_at: Date; completed_at: Date | null; child: string; parent_email: string; title: string; summary: QuizSummary | null; answers: number }[]>`
    SELECT a.id, a.state, a.started_at, a.completed_at, c.display_name AS child, p.email AS parent_email, v.bundle->'pack'->>'title' AS title, a.summary,
           (SELECT count(*)::int FROM rp.ht_quiz_answer x WHERE x.attempt_id = a.id) AS answers
      FROM rp.ht_quiz_attempt a JOIN rp.ht_child c ON c.id = a.child_id JOIN rp.ht_parent p ON p.id = a.parent_id JOIN rp.ht_quiz_version v ON v.id = a.quiz_version_id
     WHERE a.tenant_id = ${actor.tenant_id} ORDER BY a.started_at DESC LIMIT ${Math.min(Math.max(limit, 1), 200)}`;
}
/** Any attempt, for an operator to read (every read is audited). */
export async function operatorQuizAttempt(actor: Actor, id: string) {
  requireRole(actor, 'operator');
  if (!UUID.test(id)) throw notFound('Quiz');
  const [a] = await sql<(AttemptRow & { bundle: QuizPack; child: string; parent_email: string })[]>`
    SELECT a.*, v.bundle, c.display_name AS child, p.email AS parent_email FROM rp.ht_quiz_attempt a JOIN rp.ht_quiz_version v ON v.id = a.quiz_version_id
      JOIN rp.ht_child c ON c.id = a.child_id JOIN rp.ht_parent p ON p.id = a.parent_id WHERE a.id = ${id} AND a.tenant_id = ${actor.tenant_id}`;
  if (!a) throw notFound('Quiz');
  const answers = await sql<{ sequence: number; question_id: string; round: number; text: string; input_mode: string; speech_provider: string | null; status: string; model_used: boolean; created_at: Date }[]>`
    SELECT sequence, question_id, round, text, input_mode, speech_provider, status, model_used, created_at FROM rp.ht_quiz_answer WHERE attempt_id = ${a.id} ORDER BY sequence`;
  await audit(actor, 'ht.quiz.monitored', 'ht_quiz_attempt', a.id, { state: a.state });
  return { attempt_id: a.id, state: a.state, title: a.bundle.pack.title, child: a.child, parent_email: a.parent_email, started_at: a.started_at, completed_at: a.completed_at, last_activity_at: a.last_activity_at, engine_version: QUIZ_ENGINE_VERSION,
    summary: a.summary ?? summarise(a.bundle, a.progress), questions: a.bundle.questions.map((q) => ({ id: q.id, ask: q.ask })), answers };
}
