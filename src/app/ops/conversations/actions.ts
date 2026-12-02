'use server';
import { revalidatePath } from 'next/cache';
import { requireRole } from '@/lib/auth';
import { requestActor } from '@/modules/roleplay/service/auth';
import { ApiError } from '@/modules/roleplay/service/context';
import { createRubricDraft, createTopicDraft, discardDraft, getVersionJson, publishRubric, publishTopic, erasePracticePerson, grantPractice, generateTips, retryEvaluation, saveGrade, setPracticeLimit, setPracticeSettings, setPracticeStatus, sendBack, setPaused, submitRubric, submitTopic } from '@/modules/conversation';

/** Operations act as their practice-coach user, which carries the author, reviewer and operator roles. */
async function actor() {
  await requireRole(['ADMIN', 'OPERATIONS']);
  const a = await requestActor();
  if (!a) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in again.');
  return a;
}
export type Result = { ok?: true; error?: string; errors?: { path: string; message: string }[]; json?: string };
const fail = (e: unknown): Result => e instanceof ApiError ? { error: e.message, errors: Array.isArray(e.details?.errors) ? e.details.errors as { path: string; message: string }[] : undefined } : { error: 'Something went wrong. Try again.' };
const done = (): Result => { revalidatePath('/ops/conversations/content'); return { ok: true }; };

export async function createDraftAction(kind: 'topic' | 'rubric', text: string): Promise<Result> {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return { error: 'That is not valid JSON. Paste the whole file.' }; }
  try { const a = await actor(); if (kind === 'topic') await createTopicDraft(a, parsed); else await createRubricDraft(a, parsed); return done(); } catch (e) { return fail(e); }
}
export async function submitAction(kind: 'topic' | 'rubric', id: string): Promise<Result> {
  try { const a = await actor(); if (kind === 'topic') await submitTopic(a, id); else await submitRubric(a, id); return done(); } catch (e) { return fail(e); }
}
export async function publishAction(kind: 'topic' | 'rubric', id: string, note: string): Promise<Result> {
  try { const a = await actor(); if (kind === 'topic') await publishTopic(a, id, note || 'Published from the admin screen.'); else await publishRubric(a, id, note || 'Published from the admin screen.'); return done(); } catch (e) { return fail(e); }
}
export async function sendBackAction(kind: 'topic' | 'rubric', id: string, note: string): Promise<Result> {
  try { await sendBack(await actor(), kind, id, note); return done(); } catch (e) { return fail(e); }
}
export async function discardAction(kind: 'topic' | 'rubric', id: string): Promise<Result> {
  try { await discardDraft(await actor(), kind, id); return done(); } catch (e) { return fail(e); }
}
export async function viewAction(kind: 'topic' | 'rubric', id: string): Promise<Result> {
  try { const v = await getVersionJson(await actor(), kind, id); return { ok: true, json: JSON.stringify(v.content, null, 2) }; } catch (e) { return fail(e); }
}
export async function retryAssessmentAction(sessionId: string): Promise<Result> {
  try { await retryEvaluation(await actor(), sessionId); revalidatePath(`/ops/conversations/${sessionId}`); return { ok: true }; } catch (e) { return fail(e); }
}
export async function generateTipsAction(sessionId: string): Promise<Result> {
  try { await generateTips(await actor(), sessionId); revalidatePath(`/ops/conversations/${sessionId}`); return { ok: true }; } catch (e) { return fail(e); }
}
export async function setPausedAction(paused: boolean, note: string): Promise<Result> {
  try { await setPaused(await actor(), paused, note); revalidatePath('/ops/conversations'); revalidatePath('/converse'); return { ok: true }; } catch (e) { return fail(e); }
}
export async function saveGradeAction(sessionId: string, scores: Record<string, number>, note: string): Promise<Result & { percent?: number; band?: string }> {
  try { const r = await saveGrade(await actor(), sessionId, { scores, note }); revalidatePath('/ops/conversations/calibration'); return { ok: true, percent: r.percent, band: r.band_label }; } catch (e) { return fail(e); }
}

const peopleDone = (): Result => { revalidatePath('/ops/conversations/people'); return { ok: true }; };
export async function grantPracticeAction(userId: string, extra: number): Promise<Result> {
  try { await grantPractice(await actor(), userId, extra); return peopleDone(); } catch (e) { return fail(e); }
}
export async function setPracticeLimitAction(userId: string, limit: number | null): Promise<Result> {
  try { await setPracticeLimit(await actor(), userId, limit); return peopleDone(); } catch (e) { return fail(e); }
}
export async function setPracticeStatusAction(userId: string, status: 'active' | 'disabled'): Promise<Result> {
  try { await setPracticeStatus(await actor(), userId, status); return peopleDone(); } catch (e) { return fail(e); }
}
export async function setPracticeSettingsAction(input: { default_limit?: number; signups_per_day?: number; open?: boolean }): Promise<Result> {
  try { await setPracticeSettings(await actor(), input); return peopleDone(); } catch (e) { return fail(e); }
}
export async function erasePersonAction(userId: string): Promise<Result> {
  try { await erasePracticePerson(await actor(), userId); return peopleDone(); } catch (e) { return fail(e); }
}
