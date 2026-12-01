'use server';
import { revalidatePath } from 'next/cache';
import { requestActor } from '@/modules/roleplay/service/auth';
import { ApiError } from '@/modules/roleplay/service/context';
import { saveGrade } from '@/modules/conversation';

/** Saving a grade needs only a signed-in grader; the service checks the role (operator or reviewer) and that it is not their own conversation. */
export async function saveGradeAction(sessionId: string, scores: Record<string, number>, note: string): Promise<{ ok?: true; error?: string; percent?: number; band?: string }> {
  try {
    const actor = await requestActor();
    if (!actor) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in again.');
    const r = await saveGrade(actor, sessionId, { scores, note });
    revalidatePath('/converse/grade'); revalidatePath('/ops/conversations/calibration');
    return { ok: true, percent: r.percent, band: r.band_label };
  } catch (e) { return { error: e instanceof ApiError ? e.message : 'Something went wrong. Try again.' }; }
}
