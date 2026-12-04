/**
 * Voice-activity detection for hands-free answering: decide from the microphone's loudness, tick by tick, when the
 * learner has started speaking and when a pause means the answer is over. It does not depend on any speech service,
 * so it works the same with the browser's recogniser or with Sarvam, and it is plain code so it can be tested.
 *
 *   - The first few ticks measure the room's noise; "speech" is anything clearly above it (never below BASE_RMS).
 *   - After at least MIN_SPEECH_MS of speech, `autoStopMs` of quiet ends the answer ('silence').
 *   - If no speech is heard for `noSpeechMs`, stop with nothing to send ('no_speech').
 */
export const BASE_RMS = 0.01;   // laptop and phone microphones with noise suppression are quiet; 0.015 missed soft voices
export const MAX_RMS = 0.04;
export const MIN_SPEECH_MS = 300;
const CALIBRATION_TICKS = 5;

export interface VadConfig { autoStopMs: number; noSpeechMs: number; tickMs: number }
export interface VadResult { voiced: boolean; spoke: boolean; stop: null | 'silence' | 'no_speech' }

export function createVad(cfg: VadConfig) {
  let ticks = 0, floor = Infinity, voicedMs = 0, spoke = false, lastVoice: number | null = null, started: number | null = null;
  return {
    push(level: number, now: number): VadResult {
      started ??= now;
      ticks++;
      if (ticks <= CALIBRATION_TICKS) floor = Math.min(floor, level);
      const threshold = Math.min(MAX_RMS, Math.max(BASE_RMS, floor * 3));
      const voiced = level >= threshold;
      if (voiced) { voicedMs += cfg.tickMs; lastVoice = now; if (voicedMs >= MIN_SPEECH_MS) spoke = true; }
      let stop: VadResult['stop'] = null;
      if (spoke && lastVoice !== null && now - lastVoice >= cfg.autoStopMs) stop = 'silence';
      else if (!spoke && now - started >= cfg.noSpeechMs) stop = 'no_speech';
      return { voiced, spoke, stop };
    },
  };
}

/**
 * Room noise and other people's voices before and after an answer make a recogniser invent or append words (a tester's
 * "chocolate" came back as "music", and a sentence about a cemetery was added to a name). `cropWav` keeps only the stretch where
 * the learner was heard, plus a little either side so no word is clipped. Input and output are 16-bit mono PCM WAV (what the
 * browser sends); anything else, or a crop that would leave less than MIN_SPEECH_MS, is returned unchanged.
 */
export function cropWav(wav: ArrayBuffer, fromMs: number, toMs: number): ArrayBuffer {
  if (wav.byteLength <= 44) return wav;
  const v = new DataView(wav);
  const rate = v.getUint32(24, true), bits = v.getUint16(34, true), channels = v.getUint16(22, true);
  if (bits !== 16 || channels !== 1 || !rate) return wav;
  const bytesPer = 2, total = Math.floor((wav.byteLength - 44) / bytesPer);
  const a = Math.max(0, Math.min(total, Math.round((fromMs / 1000) * rate)));
  const b = Math.max(a, Math.min(total, Math.round((toMs / 1000) * rate)));
  if (((b - a) / rate) * 1000 < MIN_SPEECH_MS) return wav;
  if (a === 0 && b === total) return wav;
  const n = (b - a) * bytesPer;
  const out = new DataView(new ArrayBuffer(44 + n));
  for (let i = 0; i < 44; i++) out.setUint8(i, v.getUint8(i));
  out.setUint32(4, 36 + n, true); out.setUint32(40, n, true);
  new Uint8Array(out.buffer, 44).set(new Uint8Array(wav, 44 + a * bytesPer, n));
  return out.buffer;
}

/** Where, within a recording, the learner was heard (milliseconds from its start), padded; null when no speech was heard. */
export function speechSpan(firstVoicedMs: number | null, lastVoicedMs: number | null, leadMs = 500, tailMs = 700): { from: number; to: number } | null {
  if (firstVoicedMs === null || lastVoicedMs === null) return null;
  return { from: Math.max(0, firstVoicedMs - leadMs), to: lastVoicedMs + tailMs };
}
