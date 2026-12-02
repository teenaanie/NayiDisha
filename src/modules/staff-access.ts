/**
 * Staff sign-in: an emailed code for people on a list an operator maintains.
 *
 *   ask for a code -> same answer for everyone; a code is sent only to a listed, active address
 *   enter the code -> the caller sets the administrator cookies (and `nd_staff`, which says who it was)
 *
 * The list is the table app.staff_access. Only a super admin changes it, nobody can remove or switch off themselves,
 * and the last active super admin can never be removed, so the list cannot lock everyone out.
 */
import { randomInt } from 'node:crypto';
import { sql } from '@/lib/db';
import { identity } from '@/lib/auth';
import { ApiError } from './roleplay/service/context';
import { mac, normaliseEmail, CODE_MINUTES, MAX_CODE_TRIES } from './conversation/public';
import { mailMode, sendMail } from './conversation/mail';

const MAX_CODES_PER_EMAIL_HOUR = 5;
const MAX_CODES_PER_IP_HOUR = 20;
const MIN_SECONDS_BETWEEN_CODES = 30;
export const STAFF_COOKIE = 'nd_staff';
const BAD = () => new ApiError(400, 'CODE_INVALID', 'That code is not right or has expired. Check it, or ask for a new one.');
const audit = (actor: string, action: string, entity: string | null, detail: object = {}) =>
  sql`INSERT INTO app.action_audit (actor, role, action, entity_id, detail) VALUES (${actor}, 'ADMIN', ${action}, ${entity}, ${sql.json(detail as never)})`;

export async function requestStaffCode(input: { email: unknown; ip?: string | null }) {
  const email = normaliseEmail(input.email);
  if (!email) throw new ApiError(400, 'INVALID_EMAIL', 'Enter a valid email address.');
  if (mailMode() === 'none') throw new ApiError(503, 'MAIL_NOT_CONFIGURED', 'Email sign-in is not available right now. Please try again later.', true);
  const eh = mac('staff-email', email);
  const ih = input.ip ? mac('ip', input.ip) : null;
  const [{ e, i, last }] = await sql<{ e: number; i: number; last: number | null }[]>`
    SELECT count(*) FILTER (WHERE email_hash = ${eh})::int e, count(*) FILTER (WHERE ${ih}::text IS NOT NULL AND ip_hash = ${ih})::int i,
           EXTRACT(EPOCH FROM (now() - max(created_at) FILTER (WHERE email_hash = ${eh})))::float last
      FROM app.staff_login_code WHERE created_at > now() - interval '1 hour'`;
  if (last !== null && last < MIN_SECONDS_BETWEEN_CODES) throw new ApiError(429, 'RATE_LIMITED', 'A code was just sent. Wait half a minute before asking for another.', true, { retry_after_seconds: Math.ceil(MIN_SECONDS_BETWEEN_CODES - last) });
  if (e >= MAX_CODES_PER_EMAIL_HOUR || i >= MAX_CODES_PER_IP_HOUR) throw new ApiError(429, 'RATE_LIMITED', 'Too many codes were asked for. Please try again in an hour.', true, { retry_after_seconds: 3600 });

  const [listed] = await sql<{ active: boolean }[]>`SELECT active FROM app.staff_access WHERE email = ${email}`;
  // The row is written for every address (so timing and limits look the same), but only a listed one is mailed a code that works.
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const ok = !!listed?.active;
  const [row] = await sql.begin(async (tx) => {
    if (ok) await tx`UPDATE app.staff_login_code SET used_at = now() WHERE email_hash = ${eh} AND used_at IS NULL`;
    return tx<{ id: string }[]>`INSERT INTO app.staff_login_code (email_hash, code_hash, ip_hash, expires_at, used_at)
      VALUES (${eh}, ${mac('staff-code', `${eh}:${code}`)}, ${ih}, now() + make_interval(mins => ${CODE_MINUTES}), ${ok ? null : sql`now()`}) RETURNING id`;
  });
  if (ok) {
    try {
      await sendMail({ to: email, subject: `Your NayiDisha staff sign-in code: ${code}`, text: `Your sign-in code is ${code}\n\nIt works once and expires in ${CODE_MINUTES} minutes. If you did not ask for it, ignore this email: nothing happens unless the code is entered.\n\nNayiDisha` });
    } catch { await sql`DELETE FROM app.staff_login_code WHERE id = ${row.id}`; /* the caller is not told: the answer is the same for everyone */ }
  } else await audit(`staff:${email.slice(0, 80)}`, 'STAFF_CODE_UNLISTED', null);
  return { sent: true };
}

export async function verifyStaffCode(input: { email: unknown; code: unknown }): Promise<{ email: string; name: string | null }> {
  const email = normaliseEmail(input.email);
  const code = String(input.code ?? '').replace(/\s/g, '');
  if (!email || !/^\d{6}$/.test(code)) throw BAD();
  const eh = mac('staff-email', email);
  const [row] = await sql<{ id: string; code_hash: string; attempts: number }[]>`
    SELECT id, code_hash, attempts FROM app.staff_login_code WHERE email_hash = ${eh} AND used_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`;
  if (!row) throw BAD();
  if (row.attempts >= MAX_CODE_TRIES) throw new ApiError(429, 'CODE_LOCKED', 'Too many wrong tries for this code. Ask for a new one.');
  if (row.code_hash !== mac('staff-code', `${eh}:${code}`)) {
    await sql`UPDATE app.staff_login_code SET attempts = attempts + 1 WHERE id = ${row.id}`;
    await audit(`staff:${email}`, 'STAFF_SIGN_IN_FAILED', null);
    throw BAD();
  }
  const [used] = await sql<{ id: string }[]>`UPDATE app.staff_login_code SET used_at = now() WHERE id = ${row.id} AND used_at IS NULL RETURNING id`;
  if (!used) throw BAD();
  const [who] = await sql<{ name: string | null; active: boolean }[]>`SELECT name, active FROM app.staff_access WHERE email = ${email}`;
  if (!who?.active) throw BAD();
  await sql`UPDATE app.staff_access SET last_sign_in_at = now() WHERE email = ${email}`;
  await audit(`staff:${email}`, 'STAFF_SIGN_IN', null);
  return { email, name: who.name };
}

// ---- the list ----------------------------------------------------------------------------------------------------

export interface StaffRow { email: string; name: string | null; is_super: boolean; active: boolean; added_by: string | null; created_at: Date; last_sign_in_at: Date | null }

export async function listStaff(): Promise<StaffRow[]> {
  return sql<StaffRow[]>`SELECT email, name, is_super, active, added_by, created_at, last_sign_in_at FROM app.staff_access ORDER BY is_super DESC, created_at`;
}

/** Who is signed in as staff right now (null for the old demo sign-in or anyone else), and whether they may change the list. */
export async function currentStaff(): Promise<{ email: string; is_super: boolean } | null> {
  const who = await identity(STAFF_COOKIE);
  if (!who || who.role !== 'ADMIN') return null;
  const [r] = await sql<{ email: string; is_super: boolean }[]>`SELECT email, is_super FROM app.staff_access WHERE email = ${who.id} AND active`;
  return r ?? null;
}

async function requireSuper() {
  const me = await currentStaff();
  if (!me?.is_super) throw new ApiError(403, 'FORBIDDEN', 'Only a super admin can change the list.');
  return me;
}

export async function addStaff(input: { email: unknown; name?: unknown; is_super?: unknown }) {
  const me = await requireSuper();
  const email = normaliseEmail(input.email);
  if (!email) throw new ApiError(400, 'INVALID_EMAIL', 'Enter a valid email address.');
  const name = String(input.name ?? '').trim().slice(0, 80) || null;
  const [r] = await sql<{ email: string }[]>`
    INSERT INTO app.staff_access (email, name, is_super, added_by) VALUES (${email}, ${name}, ${input.is_super === true}, ${me.email})
    ON CONFLICT (email) DO UPDATE SET active = true, name = COALESCE(${name}, app.staff_access.name), is_super = app.staff_access.is_super OR ${input.is_super === true} RETURNING email`;
  await audit(`staff:${me.email}`, 'STAFF_ADDED', r.email, { is_super: input.is_super === true });
}

/** Switch a person off or on, or take them off the list. Never yourself, never the last active super admin. */
export async function changeStaff(emailIn: unknown, action: 'deactivate' | 'activate' | 'remove') {
  const me = await requireSuper();
  const email = normaliseEmail(emailIn);
  if (!email) throw new ApiError(400, 'INVALID_EMAIL', 'Enter a valid email address.');
  if (email === me.email && action !== 'activate') throw new ApiError(409, 'SELF', 'You cannot switch off or remove yourself. Ask another super admin.');
  await sql.begin(async (tx) => {
    const [t] = await tx<{ is_super: boolean; active: boolean }[]>`SELECT is_super, active FROM app.staff_access WHERE email = ${email} FOR UPDATE`;
    if (!t) throw new ApiError(404, 'NOT_FOUND', 'That address is not on the list.');
    if (action !== 'activate' && t.is_super && t.active) {
      const [{ n }] = await tx<{ n: number }[]>`SELECT count(*)::int n FROM app.staff_access WHERE is_super AND active AND email <> ${email}`;
      if (n < 1) throw new ApiError(409, 'LAST_SUPER', 'This is the last active super admin. Add another one first.');
    }
    if (action === 'remove') await tx`DELETE FROM app.staff_access WHERE email = ${email}`;
    else await tx`UPDATE app.staff_access SET active = ${action === 'activate'} WHERE email = ${email}`;
  });
  await audit(`staff:${me.email}`, `STAFF_${action.toUpperCase()}`, email);
}
