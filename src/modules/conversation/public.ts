/**
 * Practice accounts: sign-in by emailed code, learner-only, with a limit on conversations.
 *
 *   request a code -> 6 digits by email, valid 10 minutes, used once, locked after 5 wrong tries
 *   verify the code -> the account is created on first use (learner role, no team), and a signed cookie is set by the caller
 *
 * The limit counts conversations that were really taken: every one except an abandoned one with fewer than 4
 * answers, so a dropped connection or a false start does not cost a try, and an unfinished one counts (so it cannot
 * be used to get unlimited AI replies). Operations set a default for the tenant and can change it per person.
 * Only these accounts are limited; learners from the candidate journey are unaffected.
 */
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { sql } from '@/lib/db';
import { costUsd, USD_INR } from '../ai-usage/prices';
import { ApiError, audit, notFound, requireRole, type Actor } from '../roleplay/service/context';
import { eraseLearner } from '../roleplay/service/retention';
import { sendMail } from './mail';

export const DEFAULT_TENANT_SLUG = 'nayidisha';
export const CODE_MINUTES = 10;
export const MAX_CODE_TRIES = 5;
const MAX_CODES_PER_EMAIL_HOUR = 5;
const MAX_CODES_PER_IP_HOUR = 20;
const MIN_SECONDS_BETWEEN_CODES = 30;
/** A conversation with fewer answers than this, and abandoned, was a false start. */
export const REAL_CONVERSATION_ANSWERS = 4;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function secret() {
  const k = process.env.PRACTICE_SECRET || process.env.DEMO_SESSION_SECRET || process.env.DEMO_PASSWORD || (process.env.NODE_ENV !== 'production' ? 'local-demo-only-secret' : '');
  if (!k) throw new ApiError(503, 'NOT_CONFIGURED', 'Sign-in is not available right now. Please try again later.', true);
  return k;
}
export const mac = (label: string, value: string) => createHmac('sha256', secret()).update(`${label}:${value}`).digest('base64url');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function normaliseEmail(input: unknown): string | null {
  const e = String(input ?? '').trim().toLowerCase();
  if (e.length > 254 || !/^[^\s@,;<>()"]{1,64}@[^\s@,;<>()"]{1,189}\.[a-z]{2,24}$/.test(e)) return null;
  return e;
}

export interface PracticeSettings { default_limit: number; signups_per_day: number; open: boolean }
export async function practiceSettings(tenantId: string): Promise<PracticeSettings> {
  const [t] = await sql<{ settings: { pub_default_limit?: number; pub_signups_per_day?: number; pub_open?: boolean } }[]>`SELECT settings FROM rp.tenant WHERE id = ${tenantId}`;
  const s = t?.settings ?? {};
  return { default_limit: Number.isInteger(s.pub_default_limit) ? s.pub_default_limit! : 3, signups_per_day: Number.isInteger(s.pub_signups_per_day) ? s.pub_signups_per_day! : 200, open: s.pub_open !== false };
}

async function tenantBySlug(slug: string) {
  const [t] = await sql<{ id: string; status: string }[]>`SELECT id, status FROM rp.tenant WHERE slug = ${slug}`;
  if (!t || t.status !== 'active') throw new ApiError(503, 'NOT_CONFIGURED', 'Sign-in is not available right now. Please try again later.', true);
  return t.id;
}

const BAD_CODE = () => new ApiError(400, 'CODE_INVALID', 'That code is not right or has expired. Check it, or ask for a new one.');
const newAccountsToday = async (tid: string) => (await sql<{ n: number }[]>`SELECT count(*)::int n FROM rp.pub_account WHERE tenant_id = ${tid} AND created_at > now() - interval '24 hours'`)[0].n;

/** Send a sign-in code. The answer is the same whether or not the address already has an account. */
export async function requestCode(input: { email: unknown; ip?: string | null; tenant_slug?: string }) {
  const email = normaliseEmail(input.email);
  if (!email) throw new ApiError(400, 'INVALID_EMAIL', 'Enter a valid email address.');
  const tid = await tenantBySlug(input.tenant_slug ?? DEFAULT_TENANT_SLUG);
  const eh = mac('email', email);
  const ih = input.ip ? mac('ip', input.ip) : null;
  const settings = await practiceSettings(tid);
  const [acct] = await sql<{ status: string }[]>`SELECT status FROM rp.pub_account WHERE tenant_id = ${tid} AND email_hash = ${eh}`;
  if (!acct) {
    if (!settings.open) throw new ApiError(403, 'SIGNUPS_CLOSED', 'New sign-ups are closed for now. Please try again later.');
    if ((await newAccountsToday(tid)) >= settings.signups_per_day) throw new ApiError(403, 'SIGNUPS_FULL', 'Too many people signed up today. Please try again tomorrow.');
  }
  const [{ e, i, last }] = await sql<{ e: number; i: number; last: number | null }[]>`
    SELECT count(*) FILTER (WHERE email_hash = ${eh})::int e, count(*) FILTER (WHERE ${ih}::text IS NOT NULL AND ip_hash = ${ih})::int i,
           EXTRACT(EPOCH FROM (now() - max(created_at) FILTER (WHERE email_hash = ${eh})))::float last
      FROM rp.pub_login_code WHERE tenant_id = ${tid} AND created_at > now() - interval '1 hour'`;
  if (last !== null && last < MIN_SECONDS_BETWEEN_CODES) throw new ApiError(429, 'RATE_LIMITED', 'A code was just sent. Wait half a minute before asking for another.', true, { retry_after_seconds: Math.ceil(MIN_SECONDS_BETWEEN_CODES - last) });
  if (e >= MAX_CODES_PER_EMAIL_HOUR || i >= MAX_CODES_PER_IP_HOUR) throw new ApiError(429, 'RATE_LIMITED', 'Too many codes were asked for. Please try again in an hour.', true, { retry_after_seconds: 3600 });
  if (acct?.status === 'disabled') return { sent: true };   // nothing is sent, and nothing tells the caller why

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const [row] = await sql.begin(async (tx) => {
    await tx`UPDATE rp.pub_login_code SET used_at = now() WHERE tenant_id = ${tid} AND email_hash = ${eh} AND used_at IS NULL`;
    return tx<{ id: string }[]>`
      INSERT INTO rp.pub_login_code (tenant_id, email_hash, code_hash, ip_hash, expires_at)
      VALUES (${tid}, ${eh}, ${mac('code', `${eh}:${code}`)}, ${ih}, now() + make_interval(mins => ${CODE_MINUTES})) RETURNING id`;
  });
  try {
    await sendMail({ to: email, subject: `Your practice sign-in code: ${code}`,
      text: `Your sign-in code is ${code}\n\nIt works once and expires in ${CODE_MINUTES} minutes. If you did not ask for it, ignore this email: nothing happens unless the code is entered.\n\nNayiDisha spoken English practice` });
  } catch (err) { await sql`DELETE FROM rp.pub_login_code WHERE id = ${row.id}`; throw err; }
  return { sent: true };
}

export interface Verified { user_id: string; subject: string; tenant_slug: string; created: boolean }

/** Check the code and, if it is right, return the account (created on first sign-in). */
export async function verifyCode(input: { email: unknown; code: unknown; tenant_slug?: string }): Promise<Verified> {
  const email = normaliseEmail(input.email);
  const code = String(input.code ?? '').replace(/\s/g, '');
  if (!email || !/^\d{6}$/.test(code)) throw BAD_CODE();
  const slug = input.tenant_slug ?? DEFAULT_TENANT_SLUG;
  const tid = await tenantBySlug(slug);
  const eh = mac('email', email);
  const [row] = await sql<{ id: string; code_hash: string; attempts: number }[]>`
    SELECT id, code_hash, attempts FROM rp.pub_login_code
     WHERE tenant_id = ${tid} AND email_hash = ${eh} AND used_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`;
  if (!row) throw BAD_CODE();
  if (row.attempts >= MAX_CODE_TRIES) throw new ApiError(429, 'CODE_LOCKED', 'Too many wrong tries for this code. Ask for a new one.');
  if (!same(row.code_hash, mac('code', `${eh}:${code}`))) {
    await sql`UPDATE rp.pub_login_code SET attempts = attempts + 1 WHERE id = ${row.id}`;
    throw BAD_CODE();
  }
  const [used] = await sql<{ id: string }[]>`UPDATE rp.pub_login_code SET used_at = now() WHERE id = ${row.id} AND used_at IS NULL RETURNING id`;
  if (!used) throw BAD_CODE();   // a second request with the same code, at the same moment

  const [acct] = await sql<{ user_id: string; status: string }[]>`SELECT user_id, status FROM rp.pub_account WHERE tenant_id = ${tid} AND email_hash = ${eh}`;
  if (acct) {
    if (acct.status === 'disabled') throw new ApiError(403, 'ACCOUNT_DISABLED', 'This account is switched off. Please contact the practice team.');
    await sql`UPDATE rp.pub_account SET last_sign_in_at = now() WHERE user_id = ${acct.user_id}`;
    return { user_id: acct.user_id, subject: `pub:${eh}`, tenant_slug: slug, created: false };
  }
  const settings = await practiceSettings(tid);
  if (!settings.open) throw new ApiError(403, 'SIGNUPS_CLOSED', 'New sign-ups are closed for now. Please try again later.');
  if ((await newAccountsToday(tid)) >= settings.signups_per_day) throw new ApiError(403, 'SIGNUPS_FULL', 'Too many people signed up today. Please try again tomorrow.');
  const name = email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 40) || 'Learner';
  const userId = await sql.begin(async (tx) => {
    const [u] = await tx<{ id: string }[]>`INSERT INTO rp.app_user (tenant_id, subject, display_name) VALUES (${tid}, ${`pub:${eh}`}, ${name}) ON CONFLICT (tenant_id, subject) DO UPDATE SET display_name = rp.app_user.display_name RETURNING id`;
    await tx`INSERT INTO rp.membership (tenant_id, user_id, role) VALUES (${tid}, ${u.id}, 'learner') ON CONFLICT DO NOTHING`;
    await tx`INSERT INTO rp.pub_account (user_id, tenant_id, email, email_hash, last_sign_in_at) VALUES (${u.id}, ${tid}, ${email}, ${eh}, now()) ON CONFLICT (tenant_id, email_hash) DO NOTHING`;
    return u.id;
  });
  await audit(null, 'practice.account_created', 'app_user', userId, {});
  return { user_id: userId, subject: `pub:${eh}`, tenant_slug: slug, created: true };
}

// ---- the signed cookie ------------------------------------------------------------------------------------------

export const PRACTICE_COOKIE = 'rp_pub';
const COOKIE_DAYS = 7;
export function practiceCookieValue(v: Verified): string {
  const body = Buffer.from(JSON.stringify({ s: v.subject, t: v.tenant_slug, e: Date.now() + COOKIE_DAYS * 86_400_000 })).toString('base64url');
  return `${body}.${mac('cookie', body)}`;
}
export function readPracticeCookie(raw: string | undefined): { subject: string; tenant: string } | null {
  if (!raw) return null;
  const [body, sig] = raw.split('.');
  try {
    if (!body || !sig || !same(sig, mac('cookie', body))) return null;
    const v = JSON.parse(Buffer.from(body, 'base64url').toString()) as { s: string; t: string; e: number };
    return v.e > Date.now() && typeof v.s === 'string' && v.s.startsWith('pub:') ? { subject: v.s, tenant: v.t } : null;
  } catch { return null; }
}
export const PRACTICE_COOKIE_MAX_AGE = COOKIE_DAYS * 86_400;

// ---- the limit ----------------------------------------------------------------------------------------------------

export interface Allowance { email: string; limit: number; used: number; left: number; custom: boolean }

const USED = sql`(state <> 'abandoned' OR learner_turn_count >= ${REAL_CONVERSATION_ANSWERS})`;

/** null for anyone who is not a practice account (they have no limit). */
export async function practiceAllowance(actor: Pick<Actor, 'tenant_id' | 'user_id'>): Promise<Allowance | null> {
  const [a] = await sql<{ email: string; session_limit: number | null }[]>`SELECT email, session_limit FROM rp.pub_account WHERE user_id = ${actor.user_id} AND tenant_id = ${actor.tenant_id}`;
  if (!a) return null;
  const [{ used }] = await sql<{ used: number }[]>`SELECT count(*)::int used FROM rp.conv_session WHERE tenant_id = ${actor.tenant_id} AND learner_id = ${actor.user_id} AND ${USED}`;
  const limit = a.session_limit ?? (await practiceSettings(actor.tenant_id)).default_limit;
  return { email: a.email, limit, used, left: Math.max(0, limit - used), custom: a.session_limit !== null };
}

/** Throws a calm 403 when a practice account has no conversations left. */
export async function assertPracticeLeft(actor: Pick<Actor, 'tenant_id' | 'user_id'>) {
  const a = await practiceAllowance(actor);
  if (a && a.left <= 0) throw new ApiError(403, 'PRACTICE_LIMIT', `You have used all ${a.limit} of your practice conversations. Ask the practice team if you would like more.`, false, { limit: a.limit, used: a.used });
}

// ---- operations -----------------------------------------------------------------------------------------------------

export interface PracticePerson {
  user_id: string; email: string; status: 'active' | 'disabled'; created_at: Date; last_sign_in_at: Date | null; last_conversation_at: Date | null;
  limit: number; custom_limit: boolean; used: number; conversations: number; left: number; ai_calls: number; failed_calls: number; cost_usd: number; cost_inr: number;
}
export interface PracticeOverview {
  settings: PracticeSettings; accounts: number; disabled: number; new_today: number; conversations: number; ai_calls: number; cost_usd: number; cost_inr: number; unpriced_calls: number; usd_inr: number;
  people: PracticePerson[]; total_people: number;
}

type UsageRow = { model: string; calls: number; failed: number; input_tokens: number; cached_tokens: number; output_tokens: number; characters: number; audio_seconds: number };
const costOf = (rows: UsageRow[]) => rows.reduce((a, r) => { const c = costUsd(r.model, r); return c === null ? { usd: a.usd, unpriced: a.unpriced + r.calls - r.failed } : { usd: a.usd + c, unpriced: a.unpriced }; }, { usd: 0, unpriced: 0 });
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Everyone with a practice account, their conversations, AI calls and cost (live spend only). Operations only. */
export async function practiceOverview(actor: Actor, opts: { q?: string; limit?: number; offset?: number } = {}): Promise<PracticeOverview> {
  requireRole(actor, 'operator');
  const t = actor.tenant_id;
  const q = (opts.q ?? '').trim().slice(0, 80);
  const limit = Math.min(Math.max(Math.floor(opts.limit ?? 50), 1), 200), offset = Math.max(Math.floor(opts.offset ?? 0), 0);
  const settings = await practiceSettings(t);
  const [totals] = await sql<{ accounts: number; disabled: number; matching: number; conversations: number }[]>`
    SELECT count(*)::int accounts, (count(*) FILTER (WHERE a.status = 'disabled'))::int disabled,
           (count(*) FILTER (WHERE ${q} = '' OR a.email ILIKE ${like(q)}))::int matching,
           COALESCE(sum((SELECT count(*) FROM rp.conv_session c WHERE c.tenant_id = a.tenant_id AND c.learner_id = a.user_id AND ${USED})), 0)::int conversations
      FROM rp.pub_account a WHERE a.tenant_id = ${t}`;
  const rows = await sql<{ user_id: string; email: string; status: 'active' | 'disabled'; session_limit: number | null; created_at: Date; last_sign_in_at: Date | null; used: number; total: number; last_at: Date | null }[]>`
    SELECT a.user_id, a.email, a.status, a.session_limit, a.created_at, a.last_sign_in_at, COALESCE(c.used, 0)::int used, COALESCE(c.total, 0)::int total, c.last_at
      FROM rp.pub_account a
      LEFT JOIN (SELECT learner_id, (count(*) FILTER (WHERE ${USED}))::int used, count(*)::int total, max(started_at) last_at FROM rp.conv_session WHERE tenant_id = ${t} GROUP BY learner_id) c ON c.learner_id = a.user_id
     WHERE a.tenant_id = ${t} AND (${q} = '' OR a.email ILIKE ${like(q)}) ORDER BY a.created_at DESC LIMIT ${limit} OFFSET ${offset}`;
  const ids = rows.map((r) => r.user_id);
  const perPerson = ids.length ? await sql<(UsageRow & { learner_id: string })[]>`
    SELECT s.learner_id, u.model, count(*)::int calls, (count(*) FILTER (WHERE NOT u.ok))::int failed,
           COALESCE(sum(u.input_tokens), 0)::float input_tokens, COALESCE(sum(u.cached_tokens), 0)::float cached_tokens, COALESCE(sum(u.output_tokens), 0)::float output_tokens,
           COALESCE(sum(u.characters), 0)::float characters, COALESCE(sum(u.audio_seconds), 0)::float audio_seconds
      FROM app.ai_usage u JOIN rp.conv_session s ON s.id = u.session_id AND s.tenant_id = u.tenant_id
     WHERE u.tenant_id = ${t} AND s.learner_id = ANY(${ids}::uuid[]) AND u.feature LIKE 'conversation.%' AND u.purpose = 'live' GROUP BY 1, 2` : [];
  const all = await sql<UsageRow[]>`
    SELECT u.model, count(*)::int calls, (count(*) FILTER (WHERE NOT u.ok))::int failed,
           COALESCE(sum(u.input_tokens), 0)::float input_tokens, COALESCE(sum(u.cached_tokens), 0)::float cached_tokens, COALESCE(sum(u.output_tokens), 0)::float output_tokens,
           COALESCE(sum(u.characters), 0)::float characters, COALESCE(sum(u.audio_seconds), 0)::float audio_seconds
      FROM app.ai_usage u JOIN rp.conv_session s ON s.id = u.session_id AND s.tenant_id = u.tenant_id JOIN rp.pub_account a ON a.user_id = s.learner_id
     WHERE u.tenant_id = ${t} AND u.feature LIKE 'conversation.%' AND u.purpose = 'live' GROUP BY 1`;
  const sum = costOf(all);
  const people = rows.map((r): PracticePerson => {
    const mine = perPerson.filter((p) => p.learner_id === r.user_id);
    const limitNow = r.session_limit ?? settings.default_limit;
    return { user_id: r.user_id, email: r.email, status: r.status, created_at: r.created_at, last_sign_in_at: r.last_sign_in_at, last_conversation_at: r.last_at,
      limit: limitNow, custom_limit: r.session_limit !== null, used: r.used, conversations: r.total, left: Math.max(0, limitNow - r.used),
      ai_calls: mine.reduce((a, p) => a + p.calls, 0), failed_calls: mine.reduce((a, p) => a + p.failed, 0), cost_usd: costOf(mine).usd, cost_inr: costOf(mine).usd * USD_INR };
  });
  return { settings, accounts: totals.accounts, disabled: totals.disabled, new_today: await newAccountsToday(t), conversations: totals.conversations, ai_calls: all.reduce((a, r) => a + r.calls, 0),
    cost_usd: sum.usd, cost_inr: sum.usd * USD_INR, unpriced_calls: sum.unpriced, usd_inr: USD_INR, people, total_people: totals.matching };
}

async function accountOf(actor: Actor, userId: string) {
  if (!UUID.test(userId)) throw notFound('Account');
  const [a] = await sql<{ user_id: string; session_limit: number | null; status: string; email: string }[]>`SELECT user_id, session_limit, status, email FROM rp.pub_account WHERE user_id = ${userId} AND tenant_id = ${actor.tenant_id}`;
  if (!a) throw notFound('Account');
  return a;
}
const checkLimit = (n: unknown): number => { if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 100) throw new ApiError(400, 'INVALID_LIMIT', 'The limit must be a whole number from 0 to 100.'); return n; };

/** Set one person's limit, or null to follow the default. */
export async function setPracticeLimit(actor: Actor, userId: string, limit: number | null) {
  requireRole(actor, 'operator');
  const a = await accountOf(actor, userId);
  const next = limit === null ? null : checkLimit(limit);
  await sql`UPDATE rp.pub_account SET session_limit = ${next} WHERE user_id = ${userId}`;
  await audit(actor, 'practice.limit_set', 'app_user', userId, { before: a.session_limit, after: next });
  return { user_id: userId, session_limit: next };
}

/** Give a person more conversations: their current limit plus `extra`. */
export async function grantPractice(actor: Actor, userId: string, extra: number) {
  requireRole(actor, 'operator');
  const a = await accountOf(actor, userId);
  if (!Number.isInteger(extra) || extra < 1 || extra > 50) throw new ApiError(400, 'INVALID_LIMIT', 'Add a whole number from 1 to 50.');
  const current = a.session_limit ?? (await practiceSettings(actor.tenant_id)).default_limit;
  const next = Math.min(100, current + extra);
  await sql`UPDATE rp.pub_account SET session_limit = ${next} WHERE user_id = ${userId}`;
  await audit(actor, 'practice.limit_granted', 'app_user', userId, { before: current, after: next });
  return { user_id: userId, session_limit: next };
}

export async function setPracticeStatus(actor: Actor, userId: string, status: 'active' | 'disabled') {
  requireRole(actor, 'operator');
  await accountOf(actor, userId);
  if (status !== 'active' && status !== 'disabled') throw new ApiError(400, 'INVALID_STATUS', 'Status must be active or disabled.');
  await sql`UPDATE rp.pub_account SET status = ${status} WHERE user_id = ${userId}`;
  await audit(actor, status === 'disabled' ? 'practice.account_disabled' : 'practice.account_enabled', 'app_user', userId, {});
  return { user_id: userId, status };
}

export async function setPracticeSettings(actor: Actor, input: { default_limit?: unknown; signups_per_day?: unknown; open?: unknown }) {
  requireRole(actor, 'operator');
  const before = await practiceSettings(actor.tenant_id);
  const next = { pub_default_limit: input.default_limit === undefined ? before.default_limit : checkLimit(input.default_limit),
    pub_signups_per_day: input.signups_per_day === undefined ? before.signups_per_day : (() => { const n = input.signups_per_day; if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 10000) throw new ApiError(400, 'INVALID_LIMIT', 'Daily sign-ups must be a whole number from 0 to 10000.'); return n; })(),
    pub_open: input.open === undefined ? before.open : input.open === true };
  await sql`UPDATE rp.tenant SET settings = settings || ${sql.json(next as never)} WHERE id = ${actor.tenant_id}`;
  await audit(actor, 'practice.settings_changed', 'tenant', actor.tenant_id, { before, after: next });
  return practiceSettings(actor.tenant_id);
}

/** Erase a practice account: its conversations, consent and email. The address can sign up afresh afterwards. */
export async function erasePracticePerson(actor: Actor, userId: string) {
  requireRole(actor, 'operator');
  const a = await accountOf(actor, userId);
  const [u] = await sql<{ subject: string }[]>`SELECT subject FROM rp.app_user WHERE id = ${userId} AND tenant_id = ${actor.tenant_id}`;
  const done = await sql.begin(async (tx) => {
    const r = await eraseLearner(tx as never, u.subject);
    await tx`DELETE FROM rp.pub_login_code WHERE tenant_id = ${actor.tenant_id} AND email_hash = (SELECT email_hash FROM rp.pub_account WHERE user_id = ${userId})`;
    await tx`DELETE FROM rp.pub_account WHERE user_id = ${userId}`;
    await tx`UPDATE rp.app_user SET subject = ${`erased:${userId}`} WHERE id = ${userId}`;
    return r;
  });
  await audit(actor, 'practice.account_erased', 'app_user', userId, { conversations: done.conversations });
  void a;
  return done;
}
