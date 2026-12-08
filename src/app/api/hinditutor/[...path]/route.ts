import { cookies } from 'next/headers';
import { ApiError, logError, metric } from '@/modules/roleplay/service/context';
import { setVoiceConsent } from '@/modules/roleplay/service/voice';
import * as ht from '@/modules/hinditutor';
import * as voice from '@/modules/hinditutor/voice';

/**
 * Hindi Tutor HTTP API. One router so every route shares the same authentication, error envelope and request id.
 * Errors: {error:{code,message,retryable,request_id,details}}. Nothing hidden (prompts, provider bodies) ever appears in a response.
 */
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

type Params = { params: Promise<{ path: string[] }> };
type Ctx = ht.ParentContext;
type Handler = (c: Ctx, m: string[], req: Request, body: any) => Promise<{ status?: number; body: unknown }>;
const clientIp = (req: Request) => (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || req.headers.get('x-real-ip') || null;
const cookieOpts = { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path: '/' };

const routes: [string, RegExp, Handler][] = [
  ['GET', /^me$/, async (c) => ({ body: { parent: { email: c.email, name: c.name }, children: await ht.listChildren(c), course: await ht.course(c.actor.tenant_id) } })],
  ['GET', /^course$/, async (c) => ({ body: { days: await ht.course(c.actor.tenant_id) } })],
  ['GET', /^children$/, async (c) => ({ body: { items: await ht.listChildren(c) } })],
  ['POST', /^children$/, async (c, _m, _r, b) => ({ status: 201, body: await ht.addChild(c, { name: b?.name, interests: b?.interests }) })],
  ['PUT', /^children\/([^/]+)$/, async (c, m, _r, b) => ({ body: await ht.updateChild(c, m[1], { name: b?.name, interests: b?.interests, day: b?.day }) })],
  ['DELETE', /^children\/([^/]+)$/, async (c, m) => { await ht.deleteChild(c, m[1]); return { body: { ok: true } }; }],
  ['GET', /^children\/([^/]+)\/sessions$/, async (c, m) => ({ body: { items: await ht.listSessions(c, m[1]) } })],
  ['POST', /^sessions$/, async (c, _m, _r, b) => { const r = await ht.startSession(c, { child_id: b?.child_id, day: b?.day }); return { status: r.resumed ? 200 : 201, body: r }; }],
  ['GET', /^sessions\/([^/]+)$/, async (c, m) => ({ body: await ht.getSession(c, m[1]) })],
  ['POST', /^sessions\/([^/]+)\/turns$/, async (c, m, _r, b) => ({ body: await ht.submitTurn(c, m[1], { client_message_id: b?.client_message_id, text: b?.text, input_mode: b?.input_mode, speech_provider: b?.speech_provider }) })],
  ['POST', /^sessions\/([^/]+)\/finish$/, async (c, m) => ({ body: await ht.finishSession(c, m[1]) })],
  ['GET', /^sessions\/([^/]+)\/report$/, async (c, m) => {
    const r = await ht.getReport(c, m[1]);
    if (r.polishing) ht.runReportsAfterResponse();   // a lost background run never leaves the wording unpolished for good
    return { body: r };
  }],
  ['GET', /^voice$/, async (c) => ({ body: await voice.voiceCaps(c) })],
  ['PUT', /^voice\/consent$/, async (c, _m, _r, b) => ({ body: await setVoiceConsent(c.actor, b?.granted === true) })],
  ['POST', /^sessions\/([^/]+)\/transcribe$/, async (c, m, req) => {
    let form: FormData;
    try { form = await req.formData(); } catch { throw new ApiError(400, 'BAD_UPLOAD', 'Send the recording as multipart form data with an "audio" field.'); }
    const audio = form.get('audio');
    if (!(audio instanceof Blob)) throw new ApiError(400, 'NO_AUDIO', 'No recording was received.');
    return { body: await voice.transcribe(c, m[1], audio) };
  }],
  ['POST', /^sessions\/([^/]+)\/speech$/, async (c, m, _r, b) => ({ body: await voice.speak(c, m[1], String(b?.turn_id ?? '')) })],
  ['GET', /^quizzes$/, async (c) => ({ body: { items: await ht.publishedQuizzes(c.actor.tenant_id) } })],
  ['POST', /^quiz\/attempts$/, async (c, _m, _r, b) => { const r = await ht.startQuizAttempt(c, { child_id: b?.child_id, quiz_id: b?.quiz_id }); return { status: r.resumed ? 200 : 201, body: r }; }],
  ['GET', /^quiz\/attempts\/([^/]+)$/, async (c, m) => ({ body: await ht.getQuizAttempt(c, m[1]) })],
  ['POST', /^quiz\/attempts\/([^/]+)\/answers$/, async (c, m, _r, b) => ({ body: await ht.submitQuizAnswer(c, m[1], { client_message_id: b?.client_message_id, text: b?.text, choice: b?.choice, skip: b?.skip, input_mode: b?.input_mode, speech_provider: b?.speech_provider }) })],
  ['POST', /^quiz\/attempts\/([^/]+)\/finish$/, async (c, m) => ({ body: await ht.finishQuizAttempt(c, m[1]) })],
  ['GET', /^quiz\/attempts\/([^/]+)\/result$/, async (c, m) => ({ body: await ht.quizResult(c, m[1]) })],
  ['POST', /^quiz\/attempts\/([^/]+)\/transcribe$/, async (c, m, req) => {
    let form: FormData;
    try { form = await req.formData(); } catch { throw new ApiError(400, 'BAD_UPLOAD', 'Send the recording as multipart form data with an "audio" field.'); }
    const audio = form.get('audio');
    if (!(audio instanceof Blob)) throw new ApiError(400, 'NO_AUDIO', 'No recording was received.');
    return { body: await ht.quizTranscribe(c, m[1], audio) };
  }],
  ['POST', /^quiz\/attempts\/([^/]+)\/speech$/, async (c, m, _r, b) => ({ body: await ht.quizSpeak(c, m[1], String(b?.turn_id ?? '')) })],
  ['POST', /^phrase-audio$/, async (c, _m, _r, b) => ({ body: await voice.phraseAudio(c, Number(b?.day), b?.kind === 'word' ? 'word' : 'phrase', Number(b?.index)) })],
];

async function handle(method: string, req: Request, { params }: Params) {
  const path = (await params).path.join('/');
  const started = Date.now();
  const requestId = crypto.randomUUID();
  try {
    let body: unknown = null;
    if (method !== 'GET' && method !== 'DELETE' && !/\/transcribe$/.test(path)) {
      const text = await req.text();
      if (text) { try { body = JSON.parse(text); } catch { throw new ApiError(400, 'INVALID_JSON', 'Request body is not valid JSON.'); } }
    }
    // Sign-in does not need a signed-in parent.
    if (method === 'POST' && path === 'auth/request-code') return Response.json(await ht.requestParentCode({ email: (body as any)?.email, ip: clientIp(req) }), { headers: { 'x-request-id': requestId } });
    if (method === 'POST' && path === 'auth/verify') {
      const v = await ht.verifyParentCode({ email: (body as any)?.email, code: (body as any)?.code });
      (await cookies()).set(ht.HT_COOKIE, ht.parentCookieValue(v), { ...cookieOpts, maxAge: ht.HT_COOKIE_MAX_AGE });
      return Response.json({ ok: true }, { headers: { 'x-request-id': requestId } });
    }
    if (method === 'POST' && path === 'auth/sign-out') {
      (await cookies()).set(ht.HT_COOKIE, '', { ...cookieOpts, maxAge: 0 });
      return Response.json({ ok: true }, { headers: { 'x-request-id': requestId } });
    }
    const ctx = await ht.parentContext();
    if (!ctx) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to use the Hindi Tutor.');
    ctx.actor.request_id = requestId;
    const route = routes.find(([m, re]) => m === method && re.test(path));
    if (!route) throw new ApiError(404, 'NOT_FOUND', 'No such endpoint.');
    const res = await route[2](ctx, path.match(route[1])!, req, body);
    await metric('ht_api_ms', Date.now() - started, { route: route[1].source.slice(1, 40), status: res.status ?? 200 }, ctx.actor.tenant_id);
    return Response.json(res.body, { status: res.status ?? 200, headers: { 'x-request-id': requestId } });
  } catch (e) {
    const err = e instanceof ApiError ? e : new ApiError(500, 'INTERNAL', 'Something went wrong. Please try again.', true);
    if (!(e instanceof ApiError) || err.status >= 500) logError(`ht api ${method} ${path.split('/')[0]}`, e, { request_id: requestId });
    const headers: Record<string, string> = { 'x-request-id': requestId };
    if (err.status === 429) headers['retry-after'] = String(err.details.retry_after_seconds ?? 60);
    return Response.json({ error: { code: err.code, message: err.message, retryable: err.retryable, request_id: requestId, details: err.details } }, { status: err.status, headers });
  }
}
export const GET = (req: Request, ctx: Params) => handle('GET', req, ctx);
export const POST = (req: Request, ctx: Params) => handle('POST', req, ctx);
export const PUT = (req: Request, ctx: Params) => handle('PUT', req, ctx);
export const DELETE = (req: Request, ctx: Params) => handle('DELETE', req, ctx);
