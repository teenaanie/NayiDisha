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
