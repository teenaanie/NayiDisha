'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useVoice, VoiceConsent, type VoiceCaps } from '@/app/roleplay/s/[id]/voice';
import { BASE, call, ApiFailure, newKey } from '../../client';

type Turn = { turn_id: string; sequence: number; speaker: 'learner' | 'partner'; text: string; created_at: string; elapsed_ms: number; input_mode: string; disputed: boolean };
type Session = { session_id: string; topic_title: string; partner_name: string; state: string; remaining_ms: number; learner_turn_count: number; conversation_over: boolean; transcript: Turn[] };
type Timing = { delay_ms: number; speak_ms: number | null };
type Pending = { id: string; text: string; inputMode: 'voice' | 'text'; provider?: string; timing?: Timing };

/** A pause this long after the last words sends the answer. */
export const SILENCE_MS = 2000;
/** If nothing at all was heard for this long, stop listening and say so. */
export const NO_SPEECH_MS = 10_000;
/** Fewer answers than this cannot be assessed fairly. */
const MIN_ANSWERS = 4;

const clock = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function ConversationClient({ initial, caps }: { initial: Session; caps: VoiceCaps }) {
  const router = useRouter();
  const [s, setS] = useState(initial);
  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState<'voice' | 'text'>('voice');
  const [mounted, setMounted] = useState(false);
  const [started, setStarted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [over, setOver] = useState(initial.conversation_over);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState<Pending | null>(null);
  const [speakOn, setSpeakOn] = useState(true);
  const [auto, setAuto] = useState(true);
  const [typed, setTyped] = useState('');
  const [askConsent, setAskConsent] = useState(false);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [endsAt, setEndsAt] = useState(() => Date.now() + initial.remaining_ms);
  const [now, setNow] = useState(() => Date.now());
  const end = useRef<HTMLDivElement>(null);

  // Handlers that run later (after speech ends, after a reply) must see the latest values, not the ones from when they were created.
  const busyRef = useRef(false); const overRef = useRef(over); overRef.current = over;
  const autoRef = useRef(auto); autoRef.current = auto;
  const modeRef = useRef(mode); modeRef.current = mode;
  const speakRef = useRef(speakOn); speakRef.current = speakOn;
  const sRef = useRef(s); sRef.current = s;
  const draftRef = useRef(draft); draftRef.current = draft;
  const submitRef = useRef<(text: string, inputMode: 'voice' | 'text', provider?: string, reuse?: Pending, timing?: Timing) => Promise<void>>(async () => {});
  // Timing of a spoken answer, kept on this device and sent with the answer (no audio is stored): when the partner stopped,
  // when the first words appeared, and when the last words appeared.
  const handoverAt = useRef<number | null>(null);
  const firstWordAt = useRef<number | null>(null);
  const lastWordAt = useRef<number | null>(null);
  const takeTiming = (): Timing | undefined => {
    const t = handoverAt.current !== null && firstWordAt.current !== null
      ? { delay_ms: Math.max(0, firstWordAt.current - handoverAt.current), speak_ms: lastWordAt.current !== null && lastWordAt.current > firstWordAt.current ? lastWordAt.current - firstWordAt.current : null }
      : undefined;
    handoverAt.current = null; firstWordAt.current = null; lastWordAt.current = null;
    return t;
  };

  const voice = useVoice(initial.session_id, caps, (text, meta) => {
    // Words still coming in are shown as a live caption. Once the recogniser has finished, the answer is sent as heard.
    if (meta) { setDraft(''); void submitRef.current(text, 'voice', meta.asr_provider, undefined, takeTiming()); }
    else {
      setDraft(text);
      if (text.trim()) { const t = Date.now(); if (firstWordAt.current === null) firstWordAt.current = t; lastWordAt.current = t; }
    }
  }, BASE, {
    // A pause of about two seconds after speaking ends the answer; no button is needed. Maya's voice is a woman's.
    autoStopMs: SILENCE_MS, noSpeechMs: NO_SPEECH_MS - 2000, femaleVoice: true, rate: 0.88,
    onSpeech: () => { const t = Date.now(); if (firstWordAt.current === null) firstWordAt.current = t; lastWordAt.current = t; },
    // How each spoken reply went on this phone, for the team (no words, no personal data): played, blocked, stuck or failed.
    onPlayback: (outcome, via) => { void call('POST', `sessions/${initial.session_id}/audio`, { outcome, via }).catch(() => {}); },
  });
  const voiceRef = useRef(voice); voiceRef.current = voice;

  useEffect(() => { setMounted(true); }, []);
  useEffect(() => { if (mounted && !(voice.supported && voice.consent)) setMode('text'); }, [mounted, voice.supported, voice.consent]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [s.transcript.length, draft]);

  // A pause after speaking sends the answer; a long silence with nothing heard stops the microphone.
  useEffect(() => {
    if (caps.recognition !== 'browser' || !voice.listening || !draft.trim()) return;
    const t = setTimeout(() => voiceRef.current.stop(), SILENCE_MS);
    return () => clearTimeout(t);
  }, [draft, voice.listening]);
  useEffect(() => {
    if (caps.recognition !== 'browser' || !voice.listening) return;
    const t = setTimeout(() => { if (!draftRef.current.trim()) { voiceRef.current.stop(); setNotice('I did not hear anything. Press Listen again when you are ready, or type instead.'); setAuto(false); } }, NO_SPEECH_MS);
    return () => clearTimeout(t);
  }, [voice.listening]);

  const listen = async () => {
    if (!voiceRef.current.supported || overRef.current || busyRef.current) return;
    if (!voiceRef.current.consent) { setAskConsent(true); return; }
    setNotice(''); setDraft('');
    await voiceRef.current.start();
  };

  const speakThenListen = async (turn: Turn) => {
    if (speakRef.current) {
      setSpeaking(true);
      try { await voiceRef.current.say(turn.turn_id, turn.text, true); } finally { setSpeaking(false); }
    }
    // The clock for "how long before you started" starts when the partner has finished, and restarts with each listening.
    handoverAt.current = Date.now(); firstWordAt.current = null; lastWordAt.current = null;
    if (autoRef.current && modeRef.current === 'voice' && !overRef.current) await listen();
  };

  const submit = async (text: string, inputMode: 'voice' | 'text', provider?: string, reuse?: Pending, timing?: Timing) => {
    const clean = text.trim();
    if (!clean || busyRef.current) return;
    // The same id is used for a resend, so a retry after a dropped connection cannot create a second turn.
    const pending: Pending = reuse ?? { id: newKey(), text: clean, inputMode, provider, timing };
    busyRef.current = true; setBusy(true); setError(''); setRetry(null); setNotice('');
    const tempId = `local-${pending.id}`;
    setS((x) => (x.transcript.some((t) => t.turn_id === tempId) ? x : { ...x, transcript: [...x.transcript, { turn_id: tempId, sequence: x.transcript.length, speaker: 'learner', text: clean, created_at: new Date().toISOString(), elapsed_ms: 0, input_mode: inputMode, disputed: false }] }));
    let toSpeak: Turn | null = null;
    try {
      const body = { client_message_id: pending.id, text: clean, input_mode: inputMode, ...(pending.provider ? { speech_provider: pending.provider } : {}), ...(pending.inputMode === 'voice' && pending.timing ? { timing: pending.timing } : {}) };
      let r;
      try { r = await call('POST', `sessions/${sRef.current.session_id}/turns`, body); }
      catch (e) { if (e instanceof ApiFailure) throw e; r = await call('POST', `sessions/${sRef.current.session_id}/turns`, body); }
      const d = r.data;
      setS((x) => ({ ...x, learner_turn_count: x.learner_turn_count + (d.duplicate ? 0 : 1), transcript: [...x.transcript.filter((t) => t.turn_id !== tempId), d.learner_turn, ...(d.partner_turn ? [d.partner_turn] : [])] }));
      if (typeof d.remaining_ms === 'number') setEndsAt(Date.now() + d.remaining_ms);
      if (d.conversation_over) { overRef.current = true; setOver(true); }
      toSpeak = d.partner_turn ?? null;
    } catch (e) {
      setS((x) => ({ ...x, transcript: x.transcript.filter((t) => t.turn_id !== tempId) }));
      if (e instanceof ApiFailure && e.code === 'SESSION_NOT_ACTIVE') { router.push(`/converse/s/${sRef.current.session_id}/report`); }
      else if (e instanceof ApiFailure && e.code === 'TIME_UP') { overRef.current = true; setOver(true); setError('The time for this conversation is over. Finish to see your report.'); }
      else if (e instanceof ApiFailure && e.code === 'SESSION_EXPIRED') { overRef.current = true; setOver(true); setError(e.message); }
      else { setRetry(pending); setError(e instanceof ApiFailure ? e.message : 'Could not send. Check your connection, then send it again.'); }
    } finally { busyRef.current = false; setBusy(false); }
    if (toSpeak) await speakThenListen(toSpeak);
  };
  submitRef.current = submit;

  const begin = async () => {
    voiceRef.current.unlockAudio();   // from the tap itself, so a phone lets Maya's later replies play
    setStarted(true);
    const last = [...sRef.current.transcript].reverse().find((t) => t.speaker === 'partner');
    if (last) await speakThenListen(last);
  };

  const flag = async (t: Turn) => {
    try {
      await call('POST', `sessions/${sRef.current.session_id}/turns/${t.turn_id}/flag`);
      setS((x) => ({ ...x, transcript: x.transcript.map((y) => (y.turn_id === t.turn_id ? { ...y, disputed: true } : y)) }));
    } catch (e) { setError(e instanceof ApiFailure ? e.message : 'Could not save that.'); }
  };

  const answers = s.transcript.filter((t) => t.speaker === 'learner').length;
  const finish = async () => {
    if (answers < MIN_ANSWERS && !confirmFinish) { setConfirmFinish(true); return; }
    setFinishing(true); setError('');
    voiceRef.current.stop(); window.speechSynthesis?.cancel();
    try { await call('POST', `sessions/${s.session_id}/finish`); router.push(`/converse/s/${s.session_id}/report`); }
    catch (e) { setError(e instanceof ApiFailure ? e.message : 'Could not finish. Please try again.'); setFinishing(false); }
  };

  const left = Math.max(0, endsAt - now);
  const partner = s.partner_name;
  const status = !started ? '' : finishing ? 'Finishing…' : busy ? `${partner} is thinking…` : speaking ? `${partner} is speaking…` : voice.listening ? 'Listening… speak naturally. A pause of about two seconds sends your answer.'
    : voice.working ? 'Getting the accurate transcript…' : over ? `${partner} has said goodbye. Finish to see your report.` : mode === 'voice' ? 'Your turn. Press Listen again when you are ready.' : 'Your turn. Type your answer.';
  const canTalk = started && !busy && !speaking && !voice.working && !over && !finishing;

  return <div className="grid g2">
    <section className="card"><div className="card-head"><h2>Your conversation</h2></div><div className="card-body">
      <p className="small muted">Talk to <strong>{partner}</strong>, an AI partner. You see what is heard as it appears. It is saved as heard and cannot be edited; if a line is wrong, mark it &ldquo;not what I said&rdquo;.</p>
      <p><span className="small muted">Time left</span><br /><span className="cv-timer" aria-label={`${clock(left)} left`}>{clock(left)}</span>{left === 0 && <span className="small"> · time is up</span>}</p>
      {started && !over && left > 0 && left <= 120_000 && <p className="note warn" role="status">About 2 minutes left. {partner} will ask one last question soon; your report starts once you finish.</p>}
      <p className="small muted">Answers so far: {answers}</p>
      <hr />
      <label className="small"><input type="checkbox" checked={speakOn} onChange={(e) => setSpeakOn(e.target.checked)} /> Read {partner}&apos;s replies aloud{caps.speech === 'server' ? '' : ' (browser voice)'}</label>
      {mounted && mode === 'voice' && voice.supported && <p className="small muted">Hands-free: {partner} speaks, then your microphone opens by itself. Just talk; a pause of about two seconds sends your answer.</p>}
    </div></section>

    <section className="card cv-chatcard"><div className="card-head"><h2>{partner}</h2><span className="small muted">AI partner</span><span className="cv-timer cv-timer-small" aria-hidden="true">{clock(left)} left</span></div><div className="card-body">
      <div className="cv-chat" role="log" aria-live="polite" aria-label="Conversation transcript">
        {s.transcript.map((t) => <div key={t.turn_id} className={`cv-msg ${t.speaker === 'partner' ? 'cv-partner' : 'cv-you'}${t.disputed ? ' cv-disputed' : ''}`}>
          {t.text}
          <div className="cv-meta">
            <span>{t.speaker === 'partner' ? partner : 'You'}{t.input_mode === 'voice' ? ' · 🎤 spoken' : ''}</span>
            {t.speaker === 'partner' && <button type="button" className="cv-link" aria-label={`Hear ${partner}'s message again`} onClick={() => voiceRef.current.say(t.turn_id, t.text, true)}>🔊 Hear again</button>}
            {t.speaker === 'learner' && !t.disputed && !t.turn_id.startsWith('local-') && <button type="button" className="cv-link" onClick={() => flag(t)}>That is not what I said</button>}
            {t.disputed && <span>Marked as not what you said. It is left out of your feedback.</span>}
          </div>
        </div>)}
        {voice.listening && draft && <div className="cv-live" aria-label="What you are saying now">{draft}</div>}
        <div ref={end} />
      </div>

      {!started ? <div className="cv-stage">
        <p>{answers ? 'Welcome back. Ready to continue?' : `${partner} will start. Make sure your sound is on.`}</p>
        <button className="btn btn-primary" onClick={begin}>{answers ? 'Continue the conversation' : 'Start talking'}</button>
      </div> : <div className="cv-stage">
        <p className="cv-state" role="status">{status}</p>
        {mode === 'voice' && mounted && voice.supported && voice.listening && <span className="cv-live-dot" aria-hidden="true">● Listening</span>}
        {mode === 'voice' && mounted && voice.supported && !voice.listening && canTalk && <button type="button" className="btn btn-sm" onClick={() => { voiceRef.current.unlockAudio(); setAuto(true); void listen(); }}>Listen again</button>}
      </div>}
      {started && <div className="cv-finish">
        {confirmFinish && <div className="note warn mb" role="alert">You have given only {answers} answer{answers === 1 ? '' : 's'}. With fewer than {MIN_ANSWERS}, the report has measurements but no score. <div className="btnrow mt"><button className="btn btn-sm btn-primary" onClick={finish}>Finish anyway</button><button className="btn btn-sm" onClick={() => setConfirmFinish(false)}>Keep talking</button></div></div>}
        <button className={`btn ${over ? 'btn-primary' : ''}`} disabled={finishing || answers === 0} onClick={finish}>{finishing ? 'Finishing…' : 'Finish and see my report'}</button>
        <span className="small muted"> {over ? `${partner} has said goodbye.` : 'End the conversation whenever you are ready.'}</span>
      </div>}

      {started && voice.audioBlocked && <div className="note warn mb" role="status">Your phone did not play {partner}&apos;s voice, so read her reply above. <button type="button" className="btn btn-sm btn-primary" onClick={() => { voiceRef.current.unlockAudio(); const last = [...sRef.current.transcript].reverse().find((t) => t.speaker === 'partner'); if (last) void voiceRef.current.say(last.turn_id, last.text, true); }}>Tap to hear {partner}</button></div>}
      {notice && <p role="status" className="small">{notice}</p>}
      {voice.error && <p role="alert" className="small">{voice.error}</p>}
      {error && <div role="alert" className="note warn mt">{error} {retry && <button className="btn btn-sm" onClick={() => submit(retry.text, retry.inputMode, retry.provider, retry)}>Send again</button>}</div>}
      {askConsent && !voice.consent && <VoiceConsent notice={caps.notice} onAllow={async () => { await voice.grant(true); setAskConsent(false); setMode('voice'); }} onDecline={() => { setAskConsent(false); setMode('text'); }} />}

      {mode === 'text' ? <form className="mt" onSubmit={(e) => { e.preventDefault(); const t = typed; setTyped(''); void submit(t, 'text'); }}>
        <label className="small" htmlFor="cv-typed">Your answer</label>
        <textarea id="cv-typed" value={typed} maxLength={1200} rows={3} disabled={!canTalk && started} onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const t = typed; setTyped(''); void submit(t, 'text'); } }} placeholder="Type what you would say…" />
        <div className="btnrow mt"><button className="btn btn-primary" disabled={!started || !canTalk || !typed.trim()}>Send</button>
          {mounted && voice.supported && <button type="button" className="btn" onClick={() => { if (!voice.consent) setAskConsent(true); else setMode('voice'); }}>Use the microphone instead</button>}</div>
      </form> : mounted && <p className="small"><button type="button" className="cv-link" onClick={() => { voice.stop(); setMode('text'); }}>Type instead</button></p>}
    </div></section>
  </div>;
}
