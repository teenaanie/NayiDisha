/**
 * Playing a spoken reply on a phone.
 *
 * Phone browsers only let a page start sound after the person has tapped it, and an iPhone can leave a
 * play() request waiting for ever. A reply that is fetched from the server after the tap is therefore played on ONE
 * audio player that was started by a tap ("unlocked") and is then reused, and every wait here has a deadline, so a
 * blocked or stuck player ends the wait instead of freezing the conversation.
 *
 * The functions take the player as an argument so they can be tested without a browser.
 */
export type PlayOutcome = 'played' | 'blocked' | 'timeout' | 'error';

export interface PlayerLike {
  src: string;
  duration: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onended: ((e: any) => any) | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onerror: ((e: any) => any) | null;
  play(): Promise<void>;
  pause(): void;
}

export interface PlayLimits {
  /** How long play() may take to start before it is treated as stuck. */
  startMs?: number;
  /** Used for the end deadline when the player cannot say how long the sound is. */
  estimateMs?: number;
  /** Extra time allowed after the expected end. */
  slackMs?: number;
}

const delay = <T,>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms));

/** A short silent recording, used only to start the player from a tap. */
export function silentWavDataUrl(): string {
  const n = 800, bytes = new Uint8Array(44 + n);   // 0.1 s of 8-bit silence at 8 kHz
  const dv = new DataView(bytes.buffer);
  const str = (o: number, t: string) => { for (let i = 0; i < t.length; i++) dv.setUint8(o + i, t.charCodeAt(i)); };
  str(0, 'RIFF'); dv.setUint32(4, 36 + n, true); str(8, 'WAVE'); str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, 8000, true); dv.setUint32(28, 8000, true); dv.setUint16(32, 1, true); dv.setUint16(34, 8, true); str(36, 'data'); dv.setUint32(40, n, true);
  bytes.fill(0x80, 44);
  let s = ''; for (const b of bytes) s += String.fromCharCode(b);
  return `data:audio/wav;base64,${btoa(s)}`;
}

/**
 * Call this directly inside a tap handler (before any await): it starts the player so later replies may use it.
 * Returns whether the browser allowed it.
 */
export async function unlockPlayer(a: PlayerLike, limits: PlayLimits = {}): Promise<boolean> {
  try {
    a.src = silentWavDataUrl();
    const r = await Promise.race([a.play().then(() => true), delay(limits.startMs ?? 1500, false)]);
    a.pause();
    return r;
  } catch { return false; }
}

/** Plays `src` on the player and says how it went. Never waits longer than the sound plus a little. */
export async function playOn(a: PlayerLike, src: string, limits: PlayLimits = {}): Promise<PlayOutcome> {
  a.pause();
  const done = new Promise<'ended' | 'error'>((resolve) => { a.onended = () => resolve('ended'); a.onerror = () => resolve('error'); });
  a.src = src;
  let started: 'ok' | 'timeout';
  try { started = await Promise.race([a.play().then(() => 'ok' as const), delay(limits.startMs ?? 4000, 'timeout' as const)]); }
  catch (e) { return (e as { name?: string })?.name === 'NotAllowedError' ? 'blocked' : 'error'; }
  if (started === 'timeout') { try { a.pause(); } catch { /* nothing to stop */ } return 'timeout'; }
  const known = Number.isFinite(a.duration) && a.duration > 0 ? a.duration * 1000 : (limits.estimateMs ?? 15_000);
  const end = await Promise.race([done, delay(known + (limits.slackMs ?? 4000), 'timeout' as const)]);
  return end === 'ended' ? 'played' : end === 'error' ? 'error' : 'timeout';
}
