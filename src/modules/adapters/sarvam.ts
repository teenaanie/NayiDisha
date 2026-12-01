/**
 * Sarvam AI — Indian-language speech, translation and chat.
 *
 * Used by sales practice, where a candidate talks to an AI customer in their
 * own language. Same shape as the other adapters: raw fetch, no SDK, and every
 * call is optional. Without SARVAM_API_KEY the practice still runs: chat falls
 * back to Claude or Gemini (see llm.ts), speech to the browser, and translation
 * to "keep the original", which the evaluator is told about.
 *
 * Endpoints and model ids follow docs.sarvam.ai; each is overridable by env so a
 * model rename is a config change, not a deploy.
 */

import { recordUsage, openaiTokens, wavSeconds, type UsageTags } from '@/modules/ai-usage';

/** Read each time so a test can point the adapter at a local stand-in server. */
const base = () => process.env.SARVAM_API_URL || 'https://api.sarvam.ai';

export type SarvamLanguage = 'en' | 'hi' | 'mr' | 'ta' | 'te' | 'kn' | 'bn' | 'gu' | 'ml' | 'pa' | 'od';
export const SARVAM_LANGUAGES: readonly SarvamLanguage[] = ['en', 'hi', 'mr', 'ta', 'te', 'kn', 'bn', 'gu', 'ml', 'pa', 'od'];
export const LANGUAGE_NAMES: Record<SarvamLanguage, string> = {
  en: 'English', hi: 'हिन्दी', mr: 'मराठी', ta: 'தமிழ்', te: 'తెలుగు', kn: 'ಕನ್ನಡ',
  bn: 'বাংলা', gu: 'ગુજરાતી', ml: 'മലയാളം', pa: 'ਪੰਜਾਬੀ', od: 'ଓଡ଼ିଆ',
};
/** BCP-47 tag Sarvam and the browser speech APIs both accept. */
export const bcp47 = (l: SarvamLanguage) => `${l}-IN`;

export const sarvamConfigured = () => !!process.env.SARVAM_API_KEY;

/** Sarvam's enum error code only (never the message, which may echo input), for logs. */
async function failure(what: string, res: Response): Promise<Error> {
  let code = '';
  try { const c = (await res.json())?.error?.code; if (typeof c === 'string' && /^[a-z0-9_]{1,60}$/i.test(c)) code = ' ' + c; } catch { /* not JSON */ }
  return new Error(`Sarvam ${what} returned HTTP ${res.status}${code}`);
}

const headers = () => ({ 'api-subscription-key': process.env.SARVAM_API_KEY ?? '' });

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }

/*
 * Model IDs as of Sarvam's API docs, 29 Sep 2026. saarika, sarvam-m and the
 * `target_language_code` TTS field are gone; each ID can be overridden by env.
 */
export const SARVAM_CHAT_MODEL = process.env.SARVAM_CHAT_MODEL || 'sarvam-105b-conversations';
export const SARVAM_STT_MODEL = process.env.SARVAM_STT_MODEL || 'saaras:v3';
const TTS_MODEL = process.env.SARVAM_TTS_MODEL || 'bulbul:v3';
// Speakers are model-specific; the customer is a father, so the defaults are male voices.
const TTS_SPEAKER = process.env.SARVAM_TTS_SPEAKER || (TTS_MODEL === 'bulbul:v2' ? 'abhilash' : 'aditya');
/**
 * A female voice for a named partner (Maya). Only `ishita` is labelled female in Sarvam's bulbul:v3 docs (checked 1 Dec 2026), so it is the
 * default; set SARVAM_TTS_SPEAKER_PARTNER to any other speaker valid for the model after listening to it. Other models keep their own default.
 */
export const partnerSpeaker = () => process.env.SARVAM_TTS_SPEAKER_PARTNER || (TTS_MODEL === 'bulbul:v3' ? 'ishita' : undefined);
const TTS_MAX_CHARS = TTS_MODEL === 'bulbul:v2' ? 1500 : 2500;

/** Reasoning models may still wrap thinking in <think> tags; only the answer is wanted. */
export const stripThinking = (s: string) => s.replace(/<think>[\s\S]*?<\/think>/g, '').trim();

export async function sarvamChat(messages: ChatMessage[], opts: { temperature?: number; maxTokens?: number; feature?: string } = {}): Promise<string> {
  const started = Date.now();
  const meter = { provider: 'sarvam' as const, model: SARVAM_CHAT_MODEL, feature: opts.feature ?? 'practice.chat' };
  const res = await fetch(`${base()}/v1/chat/completions`, {
    method: 'POST',
    headers: { ...headers(), 'content-type': 'application/json' },
    body: JSON.stringify({
      model: SARVAM_CHAT_MODEL,
      messages,
      reasoning_effort: null,   // a conversational reply, not a reasoning task; also keeps latency down
      temperature: opts.temperature ?? 0.4,
      max_tokens: opts.maxTokens ?? 600,
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    recordUsage({ ...meter, ok: false, latencyMs: Date.now() - started });
    throw new Error(`Sarvam chat returned HTTP ${res.status}`);
  }
  const body = await res.json();
  recordUsage({ ...meter, ...openaiTokens(body), latencyMs: Date.now() - started });
  return stripThinking(String(body?.choices?.[0]?.message?.content ?? ''));
}

export async function sarvamTranslate(text: string, from: SarvamLanguage, to: SarvamLanguage, feature = 'practice.translate'): Promise<string> {
  if (from === to || !text.trim()) return text;
  const started = Date.now();
  const input = text.slice(0, 1000);
  const model = process.env.SARVAM_TRANSLATE_MODEL || 'mayura:v1';
  const res = await fetch(`${base()}/translate`, {
    method: 'POST',
    headers: { ...headers(), 'content-type': 'application/json' },
    body: JSON.stringify({
      input,
      source_language_code: bcp47(from),
      target_language_code: bcp47(to),
      model,
    }),
    signal: AbortSignal.timeout(12000),
  });
  recordUsage({ provider: 'sarvam', model, feature, characters: res.ok ? input.length : 0, ok: res.ok, latencyMs: Date.now() - started });
  if (!res.ok) throw new Error(`Sarvam translate returned HTTP ${res.status}`);
  const body = await res.json();
  return String(body?.translated_text ?? '');
}

export async function sarvamSpeechToText(audio: Blob, language: SarvamLanguage, feature = 'voice.transcribe', tags: UsageTags = {}): Promise<{ transcript: string; language: string | null }> {
  const started = Date.now();
  const form = new FormData();
  form.append('file', audio, /wav/.test(audio.type) ? 'answer.wav' : /mp4|m4a/.test(audio.type) ? 'answer.m4a' : /ogg/.test(audio.type) ? 'answer.ogg' : 'answer.webm');
  form.append('model', SARVAM_STT_MODEL);
  if (SARVAM_STT_MODEL === 'saaras:v3') form.append('mode', 'transcribe');
  form.append('language_code', bcp47(language));
  const res = await fetch(`${base()}/speech-to-text`, {
    method: 'POST', headers: headers(), body: form, signal: AbortSignal.timeout(20000),
  });
  recordUsage({ provider: 'sarvam', model: SARVAM_STT_MODEL, feature, audioSeconds: res.ok ? await wavSeconds(audio) : 0, ok: res.ok, latencyMs: Date.now() - started, ...tags });
  if (!res.ok) throw await failure('speech-to-text', res);
  const body = await res.json();
  return { transcript: String(body?.transcript ?? ''), language: body?.language_code ?? null };
}

/** Returns a base64 WAV. */
export async function sarvamTextToSpeech(text: string, language: SarvamLanguage, feature = 'voice.read_aloud', tags: UsageTags = {}, speaker?: string): Promise<string> {
  const started = Date.now();
  const input = text.slice(0, TTS_MAX_CHARS);
  const res = await fetch(`${base()}/text-to-speech`, {
    method: 'POST',
    headers: { ...headers(), 'content-type': 'application/json' },
    body: JSON.stringify({
      text: input,
      language_code: bcp47(language),
      speaker: speaker ?? TTS_SPEAKER,
      model: TTS_MODEL,
    }),
    signal: AbortSignal.timeout(20000),
  });
  recordUsage({ provider: 'sarvam', model: TTS_MODEL, feature, characters: res.ok ? input.length : 0, ok: res.ok, latencyMs: Date.now() - started, ...tags });
  if (!res.ok) throw await failure('text-to-speech', res);
  const body = await res.json();
  const audio = body?.audios?.[0];
  if (typeof audio !== 'string') throw new Error('Sarvam text-to-speech returned no audio');
  return audio;
}
