'use server';
import { revalidatePath } from 'next/cache';
import { requireRole } from '@/lib/auth';
import { ApiError } from '@/modules/roleplay/service/context';
import { addStaff, changeStaff } from '@/modules/staff-access';

export type Result = { ok?: true; error?: string };
const fail = (e: unknown): Result => ({ error: e instanceof ApiError ? e.message : 'Something went wrong. Try again.' });

export async function addStaffAction(email: string, name: string, isSuper: boolean): Promise<Result> {
  try { await requireRole(['ADMIN']); await addStaff({ email, name, is_super: isSuper }); revalidatePath('/ops/staff'); return { ok: true }; } catch (e) { return fail(e); }
}
export async function changeStaffAction(email: string, action: 'deactivate' | 'activate' | 'remove'): Promise<Result> {
  try { await requireRole(['ADMIN']); await changeStaff(email, action); revalidatePath('/ops/staff'); return { ok: true }; } catch (e) { return fail(e); }
}
