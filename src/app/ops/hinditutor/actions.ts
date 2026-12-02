'use server';
import { revalidatePath } from 'next/cache';
import { requireRole } from '@/lib/auth';
import { requestActor } from '@/modules/roleplay/service/auth';
import { ApiError } from '@/modules/roleplay/service/context';
import { addParent, createPackDraft, discardPack, publishPack, setParentStatus, submitPack } from '@/modules/hinditutor';

/** Operations act as their practice-coach user, which carries the operator, author and reviewer roles. */
async function actor() {
  await requireRole(['ADMIN', 'OPERATIONS']);
  const a = await requestActor();
  if (!a) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in again.');
  return a;
}
export type Result = { ok?: true; error?: string; errors?: { path: string; message: string }[] };
const fail = (e: unknown): Result => e instanceof ApiError ? { error: e.message, errors: Array.isArray(e.details?.errors) ? e.details.errors as { path: string; message: string }[] : undefined } : { error: 'Something went wrong. Try again.' };
const done = (): Result => { revalidatePath('/ops/hinditutor'); return { ok: true }; };

export async function addParentAction(email: string, name: string): Promise<Result> { try { await addParent(await actor(), { email, name }); return done(); } catch (e) { return fail(e); } }
export async function setParentStatusAction(id: string, status: 'active' | 'disabled'): Promise<Result> { try { await setParentStatus(await actor(), id, status); return done(); } catch (e) { return fail(e); } }
export async function createPackAction(text: string): Promise<Result> {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return { error: 'That is not valid JSON. Paste the whole file.' }; }
  try { await createPackDraft(await actor(), parsed); return done(); } catch (e) { return fail(e); }
}
export async function submitPackAction(id: string): Promise<Result> { try { await submitPack(await actor(), id); return done(); } catch (e) { return fail(e); } }
export async function publishPackAction(id: string, note: string): Promise<Result> { try { await publishPack(await actor(), id, note || 'Published from the admin screen.'); return done(); } catch (e) { return fail(e); } }
export async function discardPackAction(id: string): Promise<Result> { try { await discardPack(await actor(), id); return done(); } catch (e) { return fail(e); } }
