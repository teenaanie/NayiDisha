/**
 * Voice for the conversation coach. The learner speaks; the words recognised
 * are what is committed. There is no step where the learner edits the text,
 * because correcting it would defeat the purpose of practising speaking. A
 * line that is wrong can be flagged ("not what I said") instead.
 *
 * Recognition and read-aloud run in the browser by default. With SARVAM_API_KEY
 * set they run on the server through Sarvam, which handles Indian accents better.
 * Audio is never stored in either mode. Consent is the practice coach's own
 * voice consent (one choice per person).
 */
import { sql } from '@/lib/db';
import { partnerPace, partnerSpeaker, sarvamConfigured, sarvamSpeechToText, sarvamTextToSpeech, SARVAM_STT_MODEL } from '@/modules/adapters/sarvam';
import { ApiError, forbidden, logError, metric, notFound, type Actor } from '../roleplay/service/context';
import { rateLimit } from '../roleplay/service/guards';
import { hasVoiceConsent, MAX_AUDIO_BYTES } from '../roleplay/service/voice';
import { assertNotPaused } from './controls';
import { loadSession } from './service';

export const LANGUAGE = 'en-IN';

const SAME_FOR_BOTH = 'You are talking to an AI partner, and an AI also writes your report. The text you see is exactly what is saved: you cannot edit it, because the point is to practise speaking. If a line is wrong, mark it "not what I said" and it will not count against you. Your transcript, scores and report can be read by you, your manager and the NayiDisha team.';

export interface ConversationVoiceCaps { recognition: 'server' | 'browser'; speech: 'server' | 'browser'; server_provider: 'sarvam' | null; language: string; notice: string; consent: boolean }

export async function voiceCaps(actor: Actor): Promise<ConversationVoiceCaps> {
  const server = sarvamConfigured();
  return {
    recognition: server ? 'server' : 'browser', speech: server ? 'server' : 'browser', server_provider: server ? 'sarvam' : null, language: LANGUAGE, consent: await hasVoiceConsent(actor),
    notice: `${server
      ? 'When you use the microphone, your recording is sent to Sarvam AI to be turned into text. It is not stored.'
      : 'When you use the microphone, your browser turns your speech into text using its own speech service (for Chrome and Edge, that is Google or Microsoft). NayiDisha does not record your voice.'} ${SAME_FOR_BOTH}`,
  };
}

async function activeOwn(actor: Actor, sessionId: string) {
  const { s } = await loadSession(actor, sessionId);
  if (s.state !== 'active') throw new ApiError(409, 'SESSION_NOT_ACTIVE', 'This conversation has ended.');
  return s;
}

export async function transcribe(actor: Actor, sessionId: string, audio: Blob) {
  const s = await activeOwn(actor, sessionId);
  await assertNotPaused(actor.tenant_id);
  if (!sarvamConfigured()) throw new ApiError(503, 'VOICE_UNAVAILABLE', 'Server speech recognition is not configured; the browser recogniser is used instead.');
  if (!(await hasVoiceConsent(actor))) throw forbidden('Allow voice before using the microphone.');
  if (!audio.size) throw new ApiError(400, 'NO_AUDIO', 'No recording was received.');
  if (audio.size > MAX_AUDIO_BYTES) throw new ApiError(422, 'AUDIO_TOO_LONG', 'That recording is too long. Keep each answer under about a minute.');
  await rateLimit(actor, 'turn');
  const started = Date.now();
  try {
    const { transcript } = await sarvamSpeechToText(audio, 'en', 'conversation.stt', { tenantId: s.tenant_id, sessionId: s.id, job: 'stt' });
    await metric('conv_stt_ms', Date.now() - started, { provider: 'sarvam' }, actor.tenant_id);
    // The audio goes out of scope here; nothing is written anywhere.
    return { transcript, asr_provider: `sarvam:${SARVAM_STT_MODEL.replace(/[^a-z0-9_.-]/gi, '_')}`, asr_confidence: null, language: LANGUAGE };
  } catch (e) {
    logError('conv.transcribe', e, { tenant_id: actor.tenant_id, session_id: sessionId });
    await metric('conv_stt_failed', 1, { provider: 'sarvam' }, actor.tenant_id);
    throw new ApiError(502, 'TRANSCRIPTION_FAILED', 'We could not turn that recording into text. Try again, or type instead.', true);
  }
}

/** Read one of the partner's committed lines aloud. Only the partner's own words can be spoken. */
export async function speak(actor: Actor, sessionId: string, turnId: string) {
  const { s } = await loadSession(actor, sessionId);
  await assertNotPaused(actor.tenant_id);
  if (!sarvamConfigured()) throw new ApiError(503, 'VOICE_UNAVAILABLE', 'Server speech is not configured; the browser voice is used instead.');
  await rateLimit(actor, 'turn');   // read-aloud costs money per call
  if (!/^[0-9a-f-]{36}$/i.test(turnId)) throw notFound('Turn');
  const [t] = await sql<{ text: string }[]>`SELECT text FROM rp.conv_turn WHERE id = ${turnId} AND session_id = ${s.id} AND speaker = 'partner'`;
  if (!t) throw notFound('Turn');
  try {
    const audio = await sarvamTextToSpeech(t.text, 'en', 'conversation.tts', { tenantId: s.tenant_id, sessionId: s.id, job: 'tts' }, partnerSpeaker(), { pace: partnerPace() });
    return { audio_base64: audio, format: 'wav' };
  } catch (e) {
    logError('conv.speak', e, { tenant_id: actor.tenant_id, session_id: sessionId });
    throw new ApiError(502, 'SPEECH_FAILED', 'The reply could not be read aloud.', true);
  }
}

const OUTCOMES = ['played', 'blocked', 'timeout', 'error'];
const VIA = ['server', 'browser'];

/** The kind of phone or computer, from the browser's own description: only a few fixed labels are ever stored. */
export function deviceKind(userAgent: string | null): string {
  const ua = userAgent ?? '';
  const system = /iPhone|iPad|iPod/i.test(ua) ? 'ios' : /Android/i.test(ua) ? 'android' : 'computer';
  const browser = /CriOS|EdgiOS|FxiOS/i.test(ua) ? (/FxiOS/i.test(ua) ? 'firefox' : 'chrome') : /Edg\//i.test(ua) ? 'edge' : /Chrome|Chromium/i.test(ua) ? 'chrome' : /Safari/i.test(ua) ? 'safari' : /Firefox/i.test(ua) ? 'firefox' : 'other';
  return `${system}_${browser}`;
}

/** How a spoken reply went on the learner's device. Stored as a count with fixed labels only, so it holds no words. */
export async function reportAudio(actor: Actor, sessionId: string, body: { outcome?: unknown; via?: unknown }, userAgent: string | null) {
  const { s } = await loadSession(actor, sessionId);
  if (typeof body?.outcome !== 'string' || !OUTCOMES.includes(body.outcome) || typeof body?.via !== 'string' || !VIA.includes(body.via)) throw new ApiError(400, 'BAD_REPORT', 'Unknown playback report.');
  await metric('conv_audio', 1, { outcome: body.outcome, via: body.via, device: deviceKind(userAgent) }, s.tenant_id);
  return { ok: true };
}
