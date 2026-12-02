import { cookies } from 'next/headers';
import { setIdentity } from '@/lib/auth';
import { ApiError, logError } from '@/modules/roleplay/service/context';
import { requestStaffCode, STAFF_COOKIE, verifyStaffCode } from '@/modules/staff-access';

/**
 * Staff sign-in: ask for a code by email, enter it, sign out. Same error envelope as the practice sign-in.
 * Asking for a code gives the same answer whether or not the address is on the list.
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
    if (action === 'request-code') return Response.json(await requestStaffCode({ email: body.email, ip: clientIp(req) }), { headers: { 'x-request-id': requestId } });
    if (action === 'verify') {
      const who = await verifyStaffCode({ email: body.email, code: body.code });
      // The same two cookies the demo administrator sign-in sets, plus one that says who signed in.
      await setIdentity('ADMIN-001', 'ADMIN'); await setIdentity('ADMIN-001', 'ADMIN', 'nd_admin'); await setIdentity(who.email, 'ADMIN', STAFF_COOKIE);
      return Response.json({ ok: true }, { headers: { 'x-request-id': requestId } });
    }
    if (action === 'sign-out') {
      const jar = await cookies();
      for (const n of ['nd_identity', 'nd_admin', STAFF_COOKIE]) jar.set(n, '', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 0 });
      return Response.json({ ok: true }, { headers: { 'x-request-id': requestId } });
    }
    throw new ApiError(404, 'NOT_FOUND', 'No such endpoint.');
  } catch (e) {
    const err = e instanceof ApiError ? e : new ApiError(500, 'INTERNAL', 'Something went wrong. Please try again.', true);
    if (!(e instanceof ApiError) || err.status >= 500) logError(`staff ${action}`, e, { request_id: requestId });
    const headers: Record<string, string> = { 'x-request-id': requestId };
    if (err.status === 429) headers['retry-after'] = String(err.details.retry_after_seconds ?? 60);
    return Response.json({ error: { code: err.code, message: err.message, retryable: err.retryable, request_id: requestId, details: err.details } }, { status: err.status, headers });
  }
}
