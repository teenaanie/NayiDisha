/**
 * Parents for the Hindi Tutor: sign-in by emailed code, for addresses on a list an operator keeps.
 *
 *   ask for a code -> the same answer for everyone; a code is sent only to a listed, active address
 *   enter the code -> a signed cookie (rp_ht) names the parent; the parent is a platform user with the learner role only
 *
 * The cookie is read only by the Hindi Tutor's own pages and API, so a parent is nobody anywhere else in the app.
 */
import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { sql } from '@/lib/db';
import { ApiError, actorFor, audit, logError, notFound, requireRole, type Actor } from '../roleplay/service/context';
import { CODE_MINUTES, DEFAULT_TENANT_SLUG, MAX_CODE_TRIES, mac, normaliseEmail } from '../conversation/public';
import { mailMode, sendMail } from '../conversation/mail';

const MAX_CODES_PER_EMAIL_HOUR = 5;
const MAX_CODES_PER_IP_HOUR = 20;
const MIN_SECONDS_BETWEEN_CODES = 30;
export const HT_COOKIE = 'rp_ht';
const COOKIE_DAYS = 14;
export const HT_COOKIE_MAX_AGE = COOKIE_DAYS * 86_400;
const BAD = () => new ApiError(400, 'CODE_INVALID', 'That code is not right or has expired. Check it, or ask for a new one.');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function tenantId(slug = DEFAULT_TENANT_SLUG) {
  const [t] = await sql<{ id: string; status: string }[]>`SELECT id, status FROM rp.tenant WHERE slug = ${slug}`;
  if (!t || t.status !== 'active') throw new ApiError(503, 'NOT_CONFIGURED', 'Sign-in is not available right now. Please try again later.', true);
  return t.id;
}

export async function requestParentCode(input: { email: unknown; ip?: string | null }) {
  const email = normaliseEmail(input.email);
  if (!email) throw new ApiError(400, 'INVALID_EMAIL', 'Enter a valid email address.');
  if (mailMode() === 'none') throw new ApiError(503, 'MAIL_NOT_CONFIGURED', 'Email sign-in is not available right now. Please try again later.', true);
  const tid = await tenantId();
  const eh = mac('ht-email', email);
  const ih = input.ip ? mac('ip', input.ip) : null;
  const [{ e, i, last }] = await sql<{ e: number; i: number; last: number | null }[]>`
    SELECT count(*) FILTER (WHERE email_hash = ${eh})::int e, count(*) FILTER (WHERE ${ih}::text IS NOT NULL AND ip_hash = ${ih})::int i,
           EXTRACT(EPOCH FROM (now() - max(created_at) FILTER (WHERE email_hash = ${eh})))::float last
      FROM rp.ht_login_code WHERE tenant_id = ${tid} AND created_at > now() - interval '1 hour'`;
  if (last !== null && last < MIN_SECONDS_BETWEEN_CODES) throw new ApiError(429, 'RATE_LIMITED', 'A code was just sent. Wait half a minute before asking for another.', true, { retry_after_seconds: Math.ceil(MIN_SECONDS_BETWEEN_CODES - last) });
  if (e >= MAX_CODES_PER_EMAIL_HOUR || i >= MAX_CODES_PER_IP_HOUR) throw new ApiError(429, 'RATE_LIMITED', 'Too many codes were asked for. Please try again in an hour.', true, { retry_after_seconds: 3600 });

  const [listed] = await sql<{ status: string }[]>`SELECT status FROM rp.ht_parent WHERE tenant_id = ${tid} AND email = ${email}`;
  const ok = listed?.status === 'active';
  // A row is written for every address so timing and limits look the same; only a listed one is marked usable and mailed.
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const [row] = await sql.begin(async (tx) => {
    if (ok) await tx`UPDATE rp.ht_login_code SET used_at = now() WHERE tenant_id = ${tid} AND email_hash = ${eh} AND used_at IS NULL`;
    return tx<{ id: string }[]>`INSERT INTO rp.ht_login_code (tenant_id, email_hash, code_hash, ip_hash, expires_at, used_at)
      VALUES (${tid}, ${eh}, ${mac('ht-code', `${eh}:${code}`)}, ${ih}, now() + make_interval(mins => ${CODE_MINUTES}), ${ok ? null : sql`now()`}) RETURNING id`;
  });
  if (ok) {
    try {
      await sendMail({ to: email, subject: `Your Hindi Tutor sign-in code: ${code}`, text: `Your sign-in code is ${code}\n\nIt works once and expires in ${CODE_MINUTES} minutes. If you did not ask for it, ignore this email: nothing happens unless the code is entered.\n\nNayiDisha Hindi Tutor` });
    } catch (err) { await sql`DELETE FROM rp.ht_login_code WHERE id = ${row.id}`; logError('ht.mail', err); /* the caller is not told: the answer is the same for everyone */ }
  }
  return { sent: true };
}

export interface ParentIdentity { parent_id: string; tenant_slug: string }

export async function verifyParentCode(input: { email: unknown; code: unknown }): Promise<ParentIdentity> {
  const email = normaliseEmail(input.email);
  const code = String(input.code ?? '').replace(/\s/g, '');
  if (!email || !/^\d{6}$/.test(code)) throw BAD();
  const tid = await tenantId();
  const eh = mac('ht-email', email);
  const [row] = await sql<{ id: string; code_hash: string; attempts: number }[]>`
    SELECT id, code_hash, attempts FROM rp.ht_login_code WHERE tenant_id = ${tid} AND email_hash = ${eh} AND used_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`;
  if (!row) throw BAD();
  if (row.attempts >= MAX_CODE_TRIES) throw new ApiError(429, 'CODE_LOCKED', 'Too many wrong tries for this code. Ask for a new one.');
  if (!same(row.code_hash, mac('ht-code', `${eh}:${code}`))) { await sql`UPDATE rp.ht_login_code SET attempts = attempts + 1 WHERE id = ${row.id}`; throw BAD(); }
  const [used] = await sql<{ id: string }[]>`UPDATE rp.ht_login_code SET used_at = now() WHERE id = ${row.id} AND used_at IS NULL RETURNING id`;
  if (!used) throw BAD();
  const [p] = await sql<{ id: string; status: string; user_id: string | null; name: string | null; email_hash: string }[]>`SELECT id, status, user_id, name, email_hash FROM rp.ht_parent WHERE tenant_id = ${tid} AND email = ${email}`;
  if (!p || p.status !== 'active') throw BAD();
  if (!p.user_id) {
    const display = p.name || email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 40) || 'Parent';
    await sql.begin(async (tx) => {
      const [u] = await tx<{ id: string }[]>`INSERT INTO rp.app_user (tenant_id, subject, display_name) VALUES (${tid}, ${`ht:${p.email_hash}`}, ${display}) ON CONFLICT (tenant_id, subject) DO UPDATE SET display_name = rp.app_user.display_name RETURNING id`;
      await tx`INSERT INTO rp.membership (tenant_id, user_id, role) VALUES (${tid}, ${u.id}, 'learner') ON CONFLICT DO NOTHING`;
      await tx`UPDATE rp.ht_parent SET user_id = ${u.id} WHERE id = ${p.id}`;
    });
  }
  await sql`UPDATE rp.ht_parent SET last_sign_in_at = now() WHERE id = ${p.id}`;
  await audit(null, 'ht.parent.sign_in', 'ht_parent', p.id, {});
  return { parent_id: p.id, tenant_slug: DEFAULT_TENANT_SLUG };
}

// ---- the signed cookie ------------------------------------------------------------------------------------------

export function parentCookieValue(v: ParentIdentity): string {
  const body = Buffer.from(JSON.stringify({ p: v.parent_id, t: v.tenant_slug, e: Date.now() + COOKIE_DAYS * 86_400_000 })).toString('base64url');
  return `${body}.${mac('ht-cookie', body)}`;
}
export function readParentCookie(raw: string | undefined): ParentIdentity | null {
  if (!raw) return null;
  const [body, sig] = raw.split('.');
  try {
    if (!body || !sig || !same(sig, mac('ht-cookie', body))) return null;
    const v = JSON.parse(Buffer.from(body, 'base64url').toString()) as { p: string; t: string; e: number };
    return v.e > Date.now() && typeof v.p === 'string' ? { parent_id: v.p, tenant_slug: v.t } : null;
  } catch { return null; }
}

export interface ParentContext { actor: Actor; parent_id: string; email: string; name: string | null }

/** The parent behind an id, if they are active and have signed in at least once. Anyone else is nobody. */
export async function contextForParent(parentId: string, tenantSlug = DEFAULT_TENANT_SLUG): Promise<ParentContext | null> {
  const [t] = await sql<{ id: string }[]>`SELECT id FROM rp.tenant WHERE slug = ${tenantSlug}`;
  if (!t) return null;
  const [p] = await sql<{ id: string; email: string; name: string | null; status: string; user_id: string | null; email_hash: string }[]>`SELECT id, email, name, status, user_id, email_hash FROM rp.ht_parent WHERE id = ${parentId} AND tenant_id = ${t.id}`;
  if (!p || p.status !== 'active' || !p.user_id) return null;
  const actor = await actorFor(t.id, `ht:${p.email_hash}`, randomUUID());
  if (!actor) return null;
  actor.roles = actor.roles.filter((r) => r === 'learner');   // whatever else a membership says, a parent is a learner here
  actor.managed_team_ids = [];
  return { actor, parent_id: p.id, email: p.email, name: p.name };
}

/** Who this request is: a signed-in, active parent on the list. Anyone else is nobody. */
export async function parentContext(): Promise<ParentContext | null> {
  const who = readParentCookie((await cookies()).get(HT_COOKIE)?.value);
  return who ? contextForParent(who.parent_id, who.tenant_slug) : null;
}

// ---- the list (operations) --------------------------------------------------------------------------------------

export interface ParentRow { id: string; email: string; name: string | null; status: 'active' | 'disabled'; created_at: Date; last_sign_in_at: Date | null; children: number; sessions: number }

export async function listParents(actor: Actor): Promise<ParentRow[]> {
  requireRole(actor, 'operator');
  return sql<ParentRow[]>`
    SELECT p.id, p.email, p.name, p.status, p.created_at, p.last_sign_in_at,
           (SELECT count(*)::int FROM rp.ht_child c WHERE c.parent_id = p.id AND c.status = 'active') AS children,
           (SELECT count(*)::int FROM rp.ht_session s WHERE s.parent_id = p.id) AS sessions
      FROM rp.ht_parent p WHERE p.tenant_id = ${actor.tenant_id} ORDER BY p.created_at`;
}

export async function addParent(actor: Actor, input: { email: unknown; name?: unknown }) {
  requireRole(actor, 'operator');
  const email = normaliseEmail(input.email);
  if (!email) throw new ApiError(400, 'INVALID_EMAIL', 'Enter a valid email address.');
  const name = String(input.name ?? '').trim().slice(0, 80) || null;
  const [r] = await sql<{ id: string }[]>`
    INSERT INTO rp.ht_parent (tenant_id, email, email_hash, name, added_by) VALUES (${actor.tenant_id}, ${email}, ${mac('ht-email', email)}, ${name}, ${actor.display_name})
    ON CONFLICT (tenant_id, email) DO UPDATE SET status = 'active', name = COALESCE(${name}, rp.ht_parent.name) RETURNING id`;
  await audit(actor, 'ht.parent.added', 'ht_parent', r.id, {});
}

export async function setParentStatus(actor: Actor, id: string, status: 'active' | 'disabled') {
  requireRole(actor, 'operator');
  const [r] = await sql<{ id: string }[]>`UPDATE rp.ht_parent SET status = ${status} WHERE id = ${id} AND tenant_id = ${actor.tenant_id} RETURNING id`;
  if (!r) throw notFound('Parent');
  await audit(actor, `ht.parent.${status === 'active' ? 'enabled' : 'disabled'}`, 'ht_parent', id, {});
}
