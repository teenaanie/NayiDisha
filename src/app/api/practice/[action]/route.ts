import { cookies } from 'next/headers';
import { ApiError, logError } from '@/modules/roleplay/service/context';
import { PRACTICE_COOKIE, PRACTICE_COOKIE_MAX_AGE, practiceCookieValue, requestCode, verifyCode } from '@/modules/conversation/public';

/**
 * Sign-in for practice accounts: ask for a code by email, enter it, sign out. Errors use the same envelope as the
 * conversation API. Nothing here reveals whether an address already has an account.
 */
export const dynamic = 'force-dynamic';
type Params = { params: Promise<{ action: string }> };

const clientIp = (req: Request) => (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || req.headers.get('x-real-ip') || null;

export async function POST(req: Request, { params }: Params) {
  const { action } = await params;
  const requestId = crypto.randomUUID();
  try {
    let body: Record<string, unknown> = {};
    const text = await req.text();
    if (text) { try { body = JSON.parse(text); } catch { throw new ApiError(400, 'INVALID_JSON', 'Request body is not valid JSON.'); } }
    if (action === 'request-code') return Response.json(await requestCode({ email: body.email, ip: clientIp(req) }), { headers: { 'x-request-id': requestId } });
    if (action === 'verify') {
      const v = await verifyCode({ email: body.email, code: body.code });
      (await cookies()).set(PRACTICE_COOKIE, practiceCookieValue(v), { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: PRACTICE_COOKIE_MAX_AGE });
      return Response.json({ ok: true, created: v.created }, { headers: { 'x-request-id': requestId } });
    }
    if (action === 'sign-out') {
      (await cookies()).set(PRACTICE_COOKIE, '', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 0 });
      return Response.json({ ok: true }, { headers: { 'x-request-id': requestId } });
    }
    throw new ApiError(404, 'NOT_FOUND', 'No such endpoint.');
  } catch (e) {
    const err = e instanceof ApiError ? e : new ApiError(500, 'INTERNAL', 'Something went wrong. Please try again.', true);
    if (!(e instanceof ApiError) || err.status >= 500) logError(`practice ${action}`, e, { request_id: requestId });
    const headers: Record<string, string> = { 'x-request-id': requestId };
    if (err.status === 429) headers['retry-after'] = String(err.details.retry_after_seconds ?? 60);
    return Response.json({ error: { code: err.code, message: err.message, retryable: err.retryable, request_id: requestId, details: err.details } }, { status: err.status, headers });
  }
}
