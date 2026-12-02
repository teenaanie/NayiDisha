import { requestActor } from '@/modules/roleplay/service/auth';
import { setVoiceConsent } from '@/modules/roleplay/service/voice';
import { ApiError, logError, metric, type Actor } from '@/modules/roleplay/service/context';
import * as conv from '@/modules/conversation';
import * as voice from '@/modules/conversation/voice';
import { practiceActor } from '@/modules/conversation/public-auth';

/**
 * Conversation coach HTTP API for the learner screens. One router so every route
 * shares the same authentication, error envelope and request id, like /v1 does
 * for the practice coach. Errors: {error:{code,message,retryable,request_id,details}}.
 * Nothing hidden (topic packs, prompts, provider bodies) ever appears in a response.
 */
export const dynamic = 'force-dynamic';
export const maxDuration = 300;   // the assessment runs after the finish request and can take a while

type Params = { params: Promise<{ path: string[] }> };
type Handler = (a: Actor, m: string[], req: Request, body: any) => Promise<{ status?: number; body: unknown }>;

const routes: [string, RegExp, Handler][] = [
  ['GET', /^topics$/, async (a) => ({ body: { items: await conv.listTopics(a) } })],
  ['GET', /^sessions$/, async (a) => ({ body: { items: await conv.listMySessions(a) } })],
  ['POST', /^sessions$/, async (a, _m, _r, body) => { const r = await conv.startSession(a, { topic_id: String(body?.topic_id ?? ''), profile: body?.profile }); return { status: r.resumed ? 200 : 201, body: r }; }],
  ['GET', /^sessions\/([^/]+)$/, async (a, m) => ({ body: await conv.getSession(a, m[1]) })],
  ['POST', /^sessions\/([^/]+)\/turns$/, async (a, m, _r, body) => ({ body: await conv.submitTurn(a, m[1], { client_message_id: body?.client_message_id, text: body?.text, input_mode: body?.input_mode, speech_provider: body?.speech_provider, timing: body?.timing }) })],
  ['POST', /^sessions\/([^/]+)\/turns\/([^/]+)\/flag$/, async (a, m) => ({ body: await conv.flagTurn(a, m[1], m[2]) })],
  ['POST', /^sessions\/([^/]+)\/finish$/, async (a, m) => ({ body: await conv.finishSession(a, m[1]) })],
  ['GET', /^sessions\/([^/]+)\/report$/, async (a, m) => {
    const r = await conv.getReport(a, m[1]);
    // A report still being made is picked up again here, so a lost background run never leaves it pending for good.
    if (r.report_status === 'pending' || ('tips_pending' in r && r.tips_pending)) conv.runAssessmentsAfterResponse();
    return { body: r };
  }],
  ['GET', /^voice$/, async (a) => ({ body: await voice.voiceCaps(a) })],
  ['PUT', /^voice\/consent$/, async (a, _m, _r, body) => ({ body: await setVoiceConsent(a, body?.granted === true) })],
  ['POST', /^sessions\/([^/]+)\/transcribe$/, async (a, m, req) => {
    let form: FormData;
    try { form = await req.formData(); } catch { throw new ApiError(400, 'BAD_UPLOAD', 'Send the recording as multipart form data with an "audio" field.'); }
    const audio = form.get('audio');
    if (!(audio instanceof Blob)) throw new ApiError(400, 'NO_AUDIO', 'No recording was received.');
    return { body: await voice.transcribe(a, m[1], audio) };
  }],
  ['POST', /^sessions\/([^/]+)\/audio$/, async (a, m, req, body) => ({ body: await voice.reportAudio(a, m[1], body ?? {}, req.headers.get('user-agent')) })],
  ['POST', /^sessions\/([^/]+)\/speech$/, async (a, m, _r, body) => ({ body: await voice.speak(a, m[1], String(body?.turn_id ?? '')) })],
];

async function handle(method: string, req: Request, { params }: Params) {
  const path = (await params).path.join('/');
  const started = Date.now();
  const requestId = crypto.randomUUID();
  try {
    const actor = (await requestActor()) ?? (await practiceActor());
    if (!actor) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to use conversation practice.');
    actor.request_id = requestId;
    const route = routes.find(([m, re]) => m === method && re.test(path));
    if (!route) throw new ApiError(404, 'NOT_FOUND', 'No such endpoint.');
    let body: unknown = null;
    if (method !== 'GET' && !/\/transcribe$/.test(path)) {
      const text = await req.text();
      if (text) { try { body = JSON.parse(text); } catch { throw new ApiError(400, 'INVALID_JSON', 'Request body is not valid JSON.'); } }
    }
    const res = await route[2](actor, path.match(route[1])!, req, body);
    await metric('conv_api_ms', Date.now() - started, { route: route[1].source.slice(1, 40), status: res.status ?? 200 }, actor.tenant_id);
    return Response.json(res.body, { status: res.status ?? 200, headers: { 'x-request-id': requestId } });
  } catch (e) {
    const err = e instanceof ApiError ? e : new ApiError(500, 'INTERNAL', 'Something went wrong. Your conversation is saved; please try again.', true);
    if (!(e instanceof ApiError) || err.status >= 500) logError(`conv api ${method} ${path.split('/')[0]}`, e, { request_id: requestId });
    const headers: Record<string, string> = { 'x-request-id': requestId };
    if (err.status === 429) headers['retry-after'] = String(err.details.retry_after_seconds ?? 60);
    return Response.json({ error: { code: err.code, message: err.message, retryable: err.retryable, request_id: requestId, details: err.details } }, { status: err.status, headers });
  }
}
export const GET = (req: Request, ctx: Params) => handle('GET', req, ctx);
export const POST = (req: Request, ctx: Params) => handle('POST', req, ctx);
export const PUT = (req: Request, ctx: Params) => handle('PUT', req, ctx);
