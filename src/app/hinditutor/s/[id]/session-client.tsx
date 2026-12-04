'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useVoice, VoiceConsent, type VoiceCaps } from '@/app/roleplay/s/[id]/voice';
import { BASE, call, ApiFailure, newKey } from '../../client';

type Trio = { hindi: string; roman: string; english: string };
type Turn = { turn_id: string; sequence: number; speaker: 'coach' | 'child'; text: string; coach: (Trio & { choices?: Trio[] }) | null; input_mode: string; rung: string | null };
type Session = { session_id: string; day: number; title: string; coach_name: string; child_name: string; remaining_ms: number; over: boolean; turns: Turn[] };
type Pending = { id: string; text: string; inputMode: 'voice' | 'text' | 'choice'; provider?: string };
type Heard = { text: string; provider?: string };

/** A pause this long after the last words sends the answer (a little longer than the English coach: she is thinking in a new language). */
export const SILENCE_MS = 2500;
export const NO_SPEECH_MS = 12_000;
/** The microphone opens this long after Didi finishes, so the tail of her voice in the room is not heard as the child's answer. */
export const LISTEN_DELAY_MS = 900;
/** What was heard is shown for this long before it is sent, so a wrong word can be caught and said again. */
export const CONFIRM_MS = 4000;
const clock = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function SessionClient({ initial, caps }: { initial: Session; caps: VoiceCaps }) {
  const router = useRouter();
  const [s, setS] = useState(initial);
  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState<'voice' | 'text'>('voice');
  const [mounted, setMounted] = useState(false); const [started, setStarted] = useState(false);
  const [busy, setBusy] = useState(false); const [speaking, setSpeaking] = useState(false);
  const [over, setOver] = useState(initial.over);
  const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState<Pending | null>(null);
  const [heard, setHeard] = useState<Heard | null>(null);
  const [typed, setTyped] = useState(''); const [askConsent, setAskConsent] = useState(false); const [finishing, setFinishing] = useState(false);
  const [endsAt, setEndsAt] = useState(() => Date.now() + initial.remaining_ms); const [now, setNow] = useState(() => Date.now());
  const end = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false); const overRef = useRef(over); overRef.current = over;
  const modeRef = useRef(mode); modeRef.current = mode;
  const sRef = useRef(s); sRef.current = s;
  const draftRef = useRef(draft); draftRef.current = draft;
  const submitRef = useRef<(text: string, inputMode: 'voice' | 'text' | 'choice', provider?: string, reuse?: Pending) => Promise<void>>(async () => {});

  const voice = useVoice(initial.session_id, caps, (text, meta) => {
    if (meta) { setDraft(''); setHeard({ text, provider: meta.asr_provider }); } else setDraft(text);
  }, BASE, { autoStopMs: SILENCE_MS, noSpeechMs: NO_SPEECH_MS - 2000, femaleVoice: true, trimToSpeech: true });
  const voiceRef = useRef(voice); voiceRef.current = voice;

  useEffect(() => { setMounted(true); }, []);
  useEffect(() => { if (mounted && !(voice.supported && voice.consent)) setMode('text'); }, [mounted, voice.supported, voice.consent]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [s.turns.length, draft]);
  useEffect(() => {
    if (caps.recognition !== 'browser' || !voice.listening || !draft.trim()) return;
    const t = setTimeout(() => voiceRef.current.stop(), SILENCE_MS);
    return () => clearTimeout(t);
  }, [draft, voice.listening]);
  useEffect(() => {
    if (caps.recognition !== 'browser' || !voice.listening) return;
    const t = setTimeout(() => { if (!draftRef.current.trim()) { voiceRef.current.stop(); setNotice('I did not hear anything. Press Listen again when you are ready, or type instead.'); } }, NO_SPEECH_MS);
    return () => clearTimeout(t);
  }, [voice.listening]);

  // What she was heard to say is held for a few seconds first: a mishearing can be said again, or typed, before Didi answers it.
  useEffect(() => {
    if (!heard) return;
    const t = setTimeout(() => { const h = heard; setHeard(null); void submitRef.current(h.text, 'voice', h.provider); }, CONFIRM_MS);
    return () => clearTimeout(t);
  }, [heard]);
  const sendHeard = () => { if (!heard) return; const h = heard; setHeard(null); void submit(h.text, 'voice', h.provider); };
  const sayAgain = () => { setHeard(null); void listen(); };
  const typeInstead = () => { if (!heard) return; setTyped(heard.text); setHeard(null); setMode('text'); };

  const listen = async () => {
    if (!voiceRef.current.supported || overRef.current || busyRef.current) return;
    if (!voiceRef.current.consent) { setAskConsent(true); return; }
    setNotice(''); setDraft('');
    await voiceRef.current.start();
  };
  const speakThenListen = async (turn: Turn) => {
    setSpeaking(true);
    try { await voiceRef.current.say(turn.turn_id, turn.coach?.hindi ?? turn.text, true); } finally { setSpeaking(false); }
    if (modeRef.current === 'voice' && !overRef.current) { await new Promise((r) => setTimeout(r, LISTEN_DELAY_MS)); if (modeRef.current === 'voice' && !overRef.current && !busyRef.current) await listen(); }
  };

  const submit = async (text: string, inputMode: 'voice' | 'text' | 'choice', provider?: string, reuse?: Pending) => {
    const clean = text.trim();
    if (!clean || busyRef.current) return;
    const pending: Pending = reuse ?? { id: newKey(), text: clean, inputMode, provider };
    busyRef.current = true; setBusy(true); setError(''); setRetry(null); setNotice('');
    const tempId = `local-${pending.id}`;
    setS((x) => (x.turns.some((t) => t.turn_id === tempId) ? x : { ...x, turns: [...x.turns, { turn_id: tempId, sequence: x.turns.length + 1, speaker: 'child', text: clean, coach: null, input_mode: inputMode, rung: null }] }));
    let toSpeak: Turn | null = null;
    try {
      const body = { client_message_id: pending.id, text: clean, input_mode: inputMode, ...(pending.provider ? { speech_provider: pending.provider } : {}) };
      let r;
      try { r = await call('POST', `sessions/${sRef.current.session_id}/turns`, body); }
      catch (e) { if (e instanceof ApiFailure) throw e; r = await call('POST', `sessions/${sRef.current.session_id}/turns`, body); }
      const d = r.data;
      setS((x) => ({ ...x, turns: [...x.turns.filter((t) => t.turn_id !== tempId), d.child_turn, ...(d.coach_turn ? [d.coach_turn] : [])] }));
      if (typeof d.remaining_ms === 'number') setEndsAt(Date.now() + d.remaining_ms);
      if (d.over) { overRef.current = true; setOver(true); }
      toSpeak = d.coach_turn ?? null;
    } catch (e) {
      setS((x) => ({ ...x, turns: x.turns.filter((t) => t.turn_id !== tempId) }));
      if (e instanceof ApiFailure && e.code === 'SESSION_NOT_ACTIVE') router.push(`/hinditutor/s/${sRef.current.session_id}/report`);
      else if (e instanceof ApiFailure && e.code === 'TIME_UP') { overRef.current = true; setOver(true); setError('The time for this conversation is over. Finish to see the report.'); }
      else { setRetry(pending); setError(e instanceof ApiFailure ? e.message : 'Could not send. Check the connection, then send it again.'); }
    } finally { busyRef.current = false; setBusy(false); }
    if (toSpeak) await speakThenListen(toSpeak);
  };
  submitRef.current = submit;

  const begin = async () => {
    voiceRef.current.unlockAudio();   // from the tap itself, so a phone lets Didi's later replies play
    setStarted(true);
    const last = [...sRef.current.turns].reverse().find((t) => t.speaker === 'coach');
    if (last) await speakThenListen(last);
  };

  const answers = s.turns.filter((t) => t.speaker === 'child').length;
  const finish = async () => {
    setFinishing(true); setError('');
    voiceRef.current.stop(); window.speechSynthesis?.cancel();
    try { await call('POST', `sessions/${s.session_id}/finish`); router.push(`/hinditutor/s/${s.session_id}/report`); }
    catch (e) { setError(e instanceof ApiFailure ? e.message : 'Could not finish. Please try again.'); setFinishing(false); }
  };

  const left = Math.max(0, endsAt - now);
  const coach = s.coach_name;
  const lastCoach = [...s.turns].reverse().find((t) => t.speaker === 'coach');
  const canTalk = started && !busy && !speaking && !voice.working && !over && !finishing && !heard;
  const status = !started ? '' : finishing ? 'Finishing…' : busy ? `${coach} is thinking…` : speaking ? `${coach} is speaking…` : voice.listening ? 'Listening… speak, then pause. It is fine to take your time.'
    : heard ? 'Is this what you said?' : voice.working ? 'Writing down what you said…' : over ? `${coach} has said goodbye. Finish to see the report.` : mode === 'voice' ? 'Your turn. Press Listen again when you are ready.' : 'Your turn. Type your answer.';

  return <div>
    <p className="ht-timer" aria-label={`${clock(left)} left`}>{clock(left)} <span className="small muted">left, about five minutes in all</span></p>
    <div role="log" aria-live="polite" aria-label="Conversation">
      {s.turns.map((t) => t.speaker === 'coach'
        ? <div key={t.turn_id} className="ht-card ht-coach">
            <p className="small muted">{coach}</p>
            <p className="ht-hindi" lang="hi">{t.coach?.hindi ?? t.text}</p>
            {t.coach && <><p className="ht-roman">{t.coach.roman}</p><p className="ht-english">{t.coach.english}</p></>}
            <button type="button" className="cv-link" aria-label={`Hear ${coach} again`} onClick={() => voiceRef.current.say(t.turn_id, t.coach?.hindi ?? t.text, true)}>🔊 Hear again</button>
          </div>
        : <div key={t.turn_id} className="ht-card ht-you"><p className="small muted">{s.child_name}{t.input_mode === 'voice' ? ' · 🎤 spoken' : ''}</p><p className="ht-hindi" lang="hi">{t.text}</p></div>)}
      {voice.listening && draft && <div className="ht-card ht-you" aria-label="What you are saying now"><p className="ht-hindi ht-live" lang="hi">{draft}</p></div>}
      {heard && <div className="ht-card ht-you" role="group" aria-label="Check what was heard">
        <p className="small muted">I heard:</p><p className="ht-hindi" lang="hi">{heard.text}</p>
        <div className="btnrow"><button type="button" className="btn btn-primary" onClick={sendHeard}>Yes, send it</button>
          <button type="button" className="btn" onClick={sayAgain}>Not right, say it again</button>
          <button type="button" className="btn" onClick={typeInstead}>Type it instead</button></div>
        <p className="small muted">It is sent by itself in a few seconds if you do nothing.</p></div>}
      <div ref={end} />
    </div>

    {started && canTalk && lastCoach?.coach?.choices && <div className="mb" aria-label="Choices"><p className="small muted">Tap one if you like, or say your own:</p>
      {lastCoach.coach.choices.map((c) => <button key={c.hindi} type="button" className="ht-chip" lang="hi" onClick={() => void submit(c.hindi, 'choice')}>{c.hindi}<span className="small muted"> · {c.roman}</span></button>)}</div>}

    {!started ? <div className="ht-card"><p>{answers ? 'Welcome back. Ready to continue?' : `${coach} will start. Make sure your sound is on.`}</p>
      <button className="btn btn-primary ht-big" onClick={begin}>{answers ? 'Continue' : 'Start talking'}</button></div>
    : <div className="ht-card" aria-live="polite"><p role="status">{status}</p>
        {mode === 'voice' && mounted && voice.supported && voice.listening && <span className="cv-live-dot" aria-hidden="true">● Listening</span>}
        {mode === 'voice' && mounted && voice.supported && !voice.listening && canTalk && <button type="button" className="btn btn-sm" onClick={() => { voiceRef.current.unlockAudio(); void listen(); }}>Listen again</button>}
      </div>}

    {started && <div className="btnrow"><button className={`btn ${over ? 'btn-primary ht-big' : ''}`} disabled={finishing || answers === 0} onClick={finish}>{finishing ? 'Finishing…' : 'Finish and see the report'}</button>
      <span className="small muted">{over ? `${coach} has said goodbye.` : 'You can stop whenever you are ready.'}</span></div>}

    {started && voice.audioBlocked && <div className="note warn mt" role="status">This phone did not play {coach}&apos;s voice, so read her words above. <button type="button" className="btn btn-sm btn-primary" onClick={() => { voiceRef.current.unlockAudio(); if (lastCoach) void voiceRef.current.say(lastCoach.turn_id, lastCoach.coach?.hindi ?? lastCoach.text, true); }}>Play it</button></div>}
    {notice && <p role="status" className="small">{notice}</p>}
    {voice.error && <p role="alert" className="small">{voice.error}</p>}
    {error && <div role="alert" className="note warn mt">{error} {retry && <button className="btn btn-sm" onClick={() => submit(retry.text, retry.inputMode, retry.provider, retry)}>Send again</button>}</div>}
    {askConsent && !voice.consent && <VoiceConsent notice={caps.notice} onAllow={async () => { await voice.grant(true); setAskConsent(false); setMode('voice'); }} onDecline={() => { setAskConsent(false); setMode('text'); }} />}

    {mode === 'text' ? <form className="mt" onSubmit={(e) => { e.preventDefault(); const t = typed; setTyped(''); void submit(t, 'text'); }}>
      <label className="small" htmlFor="ht-typed">Type your answer (Hindi, Roman Hindi or English)</label>
      <textarea id="ht-typed" value={typed} maxLength={400} rows={2} disabled={!canTalk && started} onChange={(e) => setTyped(e.target.value)} placeholder="Type what you would say…"
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const t = typed; setTyped(''); void submit(t, 'text'); } }} />
      <div className="btnrow mt"><button className="btn btn-primary" disabled={!started || !canTalk || !typed.trim()}>Send</button>
        {mounted && voice.supported && <button type="button" className="btn" onClick={() => { if (!voice.consent) setAskConsent(true); else setMode('voice'); }}>Use the microphone instead</button>}</div>
    </form> : mounted && <p className="small"><button type="button" className="cv-link" onClick={() => { voice.stop(); setMode('text'); }}>Type instead</button></p>}
  </div>;
}
