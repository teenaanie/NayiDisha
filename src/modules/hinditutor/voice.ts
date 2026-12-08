/**
 * Voice for the Hindi Tutor. She speaks; the words recognised (Hindi, English or mixed) are what is committed. The coach is read
 * aloud slowly in Hindi. With SARVAM_API_KEY set both run on the server through Sarvam; otherwise the browser's own voice and
 * recogniser (hi-IN) are used. Audio of the child is never stored. Audio of the fixed phrases is the same for everyone, so it is
 * made once and kept.
 */
import { createHash } from 'node:crypto';
import { sql } from '@/lib/db';
import { partnerSpeaker, sarvamConfigured, sarvamSpeechToText, sarvamTextToSpeech, SARVAM_STT_MODEL } from '@/modules/adapters/sarvam';
import { ApiError, forbidden, logError, metric, notFound } from '../roleplay/service/context';
import { rateLimit } from '../roleplay/service/guards';
import { hasVoiceConsent, MAX_AUDIO_BYTES } from '../roleplay/service/voice';
import { assertNotPaused } from '../conversation/controls';
import type { ParentContext } from './access';
import type { DayPack } from './pack';

export const LANGUAGE = 'hi-IN';
const PACE = Number(process.env.HINDI_TTS_PACE ?? 0.85);
/** 'codemix' keeps English words in Latin letters; 'transcribe' writes everything in Devanagari. Switchable without code if one hears her better. */
const STT_MODE = process.env.HINDI_STT_MODE === 'transcribe' ? 'transcribe' : 'codemix';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const NOTICE = 'The words she says are saved as text with the report, and you (the parent) and the NayiDisha team can read them. An AI is the coach and also writes the report. No recording is kept.';

export async function voiceCaps(ctx: ParentContext) {
  const server = sarvamConfigured();
  return {
    recognition: server ? 'server' : 'browser', speech: server ? 'server' : 'browser', server_provider: server ? 'sarvam' : null, language: LANGUAGE, consent: await hasVoiceConsent(ctx.actor),
    notice: `${server ? 'When she uses the microphone, her recording is sent to Sarvam AI to be turned into text. It is not stored.' : 'When she uses the microphone, the browser turns her speech into text using its own speech service (for Chrome and Edge, that is Google or Microsoft). NayiDisha does not record her voice.'} ${NOTICE}`,
  };
}

async function activeOwn(ctx: ParentContext, sessionId: string) {
  if (!UUID.test(sessionId)) throw notFound('Session');
  const [s] = await sql<{ id: string; tenant_id: string; state: string }[]>`SELECT id, tenant_id, state FROM rp.ht_session WHERE id = ${sessionId} AND tenant_id = ${ctx.actor.tenant_id} AND parent_id = ${ctx.parent_id}`;
  if (!s) throw notFound('Session');
  return s;
}

export async function transcribe(ctx: ParentContext, sessionId: string, audio: Blob) {
  const s = await activeOwn(ctx, sessionId);
  if (s.state !== 'active') throw new ApiError(409, 'SESSION_NOT_ACTIVE', 'This session has ended.');
  return transcribeAudio(ctx, s, audio);
}

/** The recognition itself, for a session or a quiz attempt (the caller has already checked it is the parent's own and still open). */
export async function transcribeAudio(ctx: ParentContext, s: { id: string; tenant_id: string }, audio: Blob) {
  const sessionId = s.id;
  await assertNotPaused(ctx.actor.tenant_id);
  if (!sarvamConfigured()) throw new ApiError(503, 'VOICE_UNAVAILABLE', 'Server speech recognition is not configured; the browser recogniser is used instead.');
  if (!(await hasVoiceConsent(ctx.actor))) throw forbidden('Allow voice before using the microphone.');
  if (!audio.size) throw new ApiError(400, 'NO_AUDIO', 'No recording was received.');
  if (audio.size > MAX_AUDIO_BYTES) throw new ApiError(422, 'AUDIO_TOO_LONG', 'That recording is too long. Keep each answer short.');
  await rateLimit(ctx.actor, 'turn');
  const started = Date.now();
  try {
    const { transcript } = await sarvamSpeechToText(audio, 'hi', 'hindi.stt', { tenantId: s.tenant_id, sessionId: s.id, job: 'stt' }, { mode: STT_MODE });
    await metric('ht_stt_ms', Date.now() - started, { provider: 'sarvam' }, ctx.actor.tenant_id);
    return { transcript, asr_provider: `sarvam:${SARVAM_STT_MODEL.replace(/[^a-z0-9_.-]/gi, '_')}`, asr_confidence: null, language: LANGUAGE };
  } catch (e) {
    logError('ht.transcribe', e, { tenant_id: ctx.actor.tenant_id, session_id: sessionId });
    await metric('ht_stt_failed', 1, { provider: 'sarvam' }, ctx.actor.tenant_id);
    throw new ApiError(502, 'TRANSCRIPTION_FAILED', 'We could not turn that recording into text. Try again, or type instead.', true);
  }
}

/** Read one of the coach's lines aloud (Hindi only). Only the coach's own words can be spoken. */
export async function speak(ctx: ParentContext, sessionId: string, turnId: string) {
  const s = await activeOwn(ctx, sessionId);
  await assertNotPaused(ctx.actor.tenant_id);
  if (!sarvamConfigured()) throw new ApiError(503, 'VOICE_UNAVAILABLE', 'Server speech is not configured; the browser voice is used instead.');
  await rateLimit(ctx.actor, 'turn');
  if (!UUID.test(turnId)) throw notFound('Turn');
  const [t] = await sql<{ text: string }[]>`SELECT text FROM rp.ht_turn WHERE id = ${turnId} AND session_id = ${s.id} AND speaker = 'coach'`;
  if (!t) throw notFound('Turn');
  return speakText(ctx, s, t.text, false);
}

/**
 * Read a fixed line aloud. With `cache` the audio is kept by the hash of the text (the same for every learner, like phrase audio),
 * which is right for a quiz's questions and right answers; a coach's reply in a conversation is not cached.
 */
export async function speakText(ctx: ParentContext, s: { id: string; tenant_id: string }, text: string, cache: boolean) {
  const hash = createHash('sha256').update(`${text}|${partnerSpeaker()}|${PACE}`).digest('hex');
  if (cache) {
    const [hit] = await sql<{ wav_base64: string }[]>`SELECT wav_base64 FROM rp.ht_audio_cache WHERE text_hash = ${hash}`;
    if (hit) return { audio_base64: hit.wav_base64, format: 'wav', cached: true };
  }
  try {
    const audio = await sarvamTextToSpeech(text, 'hi', 'hindi.tts', { tenantId: s.tenant_id, sessionId: s.id, job: 'tts' }, partnerSpeaker(), { pace: PACE });
    if (cache) await sql`INSERT INTO rp.ht_audio_cache (text_hash, wav_base64) VALUES (${hash}, ${audio}) ON CONFLICT DO NOTHING`;
    return { audio_base64: audio, format: 'wav' };
  } catch (e) {
    logError('ht.speak', e, { tenant_id: ctx.actor.tenant_id, session_id: s.id });
    throw new ApiError(502, 'SPEECH_FAILED', 'The reply could not be read aloud.', true);
  }
}

/** Audio of one of a lesson's own phrases or words, made once and kept. Only text that is in a published lesson can be asked for. */
export async function phraseAudio(ctx: ParentContext, day: number, kind: 'phrase' | 'word', index: number) {
  if (!sarvamConfigured()) throw new ApiError(503, 'VOICE_UNAVAILABLE', 'Server speech is not configured; the browser voice is used instead.');
  await assertNotPaused(ctx.actor.tenant_id);
  await rateLimit(ctx.actor, 'turn');
  const [p] = await sql<{ bundle: DayPack }[]>`SELECT bundle FROM rp.ht_pack_version WHERE tenant_id = ${ctx.actor.tenant_id} AND status = 'published' AND day = ${day} ORDER BY published_at DESC LIMIT 1`;
  if (!p) throw notFound('Lesson');
  const text = (kind === 'phrase' ? p.bundle.phrases[index]?.hindi : p.bundle.words?.[index]?.hindi)?.replace('___', '…');
  if (!text) throw notFound('Phrase');
  const hash = createHash('sha256').update(`${text}|${partnerSpeaker()}|${PACE}`).digest('hex');
  const [hit] = await sql<{ wav_base64: string }[]>`SELECT wav_base64 FROM rp.ht_audio_cache WHERE text_hash = ${hash}`;
  if (hit) return { audio_base64: hit.wav_base64, format: 'wav', cached: true };
  try {
    const audio = await sarvamTextToSpeech(text, 'hi', 'hindi.tts', { tenantId: ctx.actor.tenant_id, job: 'tts_phrase' }, partnerSpeaker(), { pace: PACE });
    await sql`INSERT INTO rp.ht_audio_cache (text_hash, wav_base64) VALUES (${hash}, ${audio}) ON CONFLICT DO NOTHING`;
    return { audio_base64: audio, format: 'wav', cached: false };
  } catch (e) {
    logError('ht.phrase_audio', e, { tenant_id: ctx.actor.tenant_id });
    throw new ApiError(502, 'SPEECH_FAILED', 'The phrase could not be read aloud.', true);
  }
}
