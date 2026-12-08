'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useVoice, VoiceConsent, type VoiceCaps } from '@/app/roleplay/s/[id]/voice';
import { BASE, call, ApiFailure, newKey } from '../../client';
import { SILENCE_MS, NO_SPEECH_MS, LISTEN_DELAY_MS, CONFIRM_MS } from '../../s/[id]/session-client';

type Trio = { hindi: string; roman: string; english: string };
type Q = { id: string; n: number; of: number; round: 0 | 1; section: string; kind: 'open' | 'tick' | 'talk'; ask: Trio; options?: Trio[]; retry: { hint: Trio; covered: Trio[] } | null };
type FB = { question_id: string; kind: 'open' | 'tick' | 'talk'; status: 'got' | 'part' | 'not_yet' | 'talked' | 'skipped'; ack: Trio; covered: Trio[]; missed: Trio[]; picked: number | null; correct: number | null; model: Trio | null; hint: Trio | null; can_retry: boolean; final: boolean; answer_id: string };
export type QuizAttempt = { attempt_id: string; coach_name: string; child_name: string; quiz: { title: string; title_english: string }; over: boolean; round: 0 | 1; question: Q | null; answered: number; total_questions: number };
type Heard = { text: string; provider?: string };

const SECTION: Record<string, string> = { oral: 'Oral question', written: 'Written question', tick: 'Tick the right answer', words: 'Word meaning', talk: 'Let us talk' };
const STATUS: Record<FB['status'], string> = { got: '✔ You got it', part: '◐ Part of it', not_yet: '○ Not yet', talked: '✔ Thank you for sharing', skipped: '○ Skipped' };

function ThreeForms({ t, size }: { t: Trio; size?: number }) {
  return <>
    <p className="ht-hindi" lang="hi" style={size ? { fontSize: size } : undefined}>{t.hindi}</p>
    <p className="ht-roman">{t.roman}</p>
    <p className="ht-english">{t.english}</p>
  </>;
}

export function QuizClient({ initial, caps }: { initial: QuizAttempt; caps: VoiceCaps }) {
  const router = useRouter();
  const id = initial.attempt_id; const coach = initial.coach_name;
  const [q, setQ] = useState<Q | null>(initial.question);
  const [next, setNext] = useState<Q | null>(null);
  const [fb, setFb] = useState<FB | null>(null);
  const [over, setOver] = useState(initial.over);
  const [answered, setAnswered] = useState(initial.answered);
  const [draft, setDraft] = useState(''); const [typed, setTyped] = useState('');
  const [mode, setMode] = useState<'voice' | 'text'>('voice');
  const [mounted, setMounted] = useState(false); const [started, setStarted] = useState(false);
  const [busy, setBusy] = useState(false); const [speaking, setSpeaking] = useState(false); const [finishing, setFinishing] = useState(false);
  const [heard, setHeard] = useState<Heard | null>(null); const [askConsent, setAskConsent] = useState(false);
  const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState<(() => void) | null>(null);

  const busyRef = useRef(false); const overRef = useRef(over); overRef.current = over;
  const modeRef = useRef(mode); modeRef.current = mode;
  const qRef = useRef(q); qRef.current = q;
  const fbRef = useRef(fb); fbRef.current = fb;
  const draftRef = useRef(draft); draftRef.current = draft;
  const submitRef = useRef<(body: Record<string, unknown>) => Promise<void>>(async () => {});

  const voice = useVoice(id, caps, (text, meta) => { if (meta) { setDraft(''); setHeard({ text, provider: meta.asr_provider }); } else setDraft(text); },
    BASE, { autoStopMs: SILENCE_MS, noSpeechMs: NO_SPEECH_MS - 2000, femaleVoice: true, trimToSpeech: true, path: `quiz/attempts/${id}` });
  const voiceRef = useRef(voice); voiceRef.current = voice;

  useEffect(() => { setMounted(true); }, []);
  useEffect(() => { if (mounted && !(voice.supported && voice.consent)) setMode('text'); }, [mounted, voice.supported, voice.consent]);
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

  // What was heard is shown first, so a wrong word can be said again or typed before it is marked.
  useEffect(() => {
    if (!heard) return;
    const t = setTimeout(() => { const h = heard; setHeard(null); void submitRef.current({ text: h.text, input_mode: 'voice', ...(h.provider ? { speech_provider: h.provider } : {}) }); }, CONFIRM_MS);
    return () => clearTimeout(t);
  }, [heard]);
  const sendHeard = () => { if (!heard) return; const h = heard; setHeard(null); void submit({ text: h.text, input_mode: 'voice', ...(h.provider ? { speech_provider: h.provider } : {}) }); };
  const sayAgain = () => { setHeard(null); void listen(); };
  const typeInstead = () => { if (!heard) return; setTyped(heard.text); setHeard(null); setMode('text'); };

  const listen = async () => {
    if (!voiceRef.current.supported || overRef.current || busyRef.current || fbRef.current) return;
    if (!voiceRef.current.consent) { setAskConsent(true); return; }
    setNotice(''); setDraft('');
    await voiceRef.current.start();
  };
  const listenSoon = async () => {
    if (modeRef.current !== 'voice' || overRef.current) return;
    await new Promise((r) => setTimeout(r, LISTEN_DELAY_MS));
    if (modeRef.current === 'voice' && !overRef.current && !busyRef.current && !fbRef.current) await listen();
  };
  const speak = async (key: string, text: string) => {
    setSpeaking(true);
    try { await voiceRef.current.say(key, text, true); } finally { setSpeaking(false); }
  };
  /** Ask a question aloud, then (for a spoken answer) open the microphone. */
  const ask = async (question: Q) => { await speak(`q:${question.id}`, question.ask.hindi); await listenSoon(); };

  const submit = async (body: Record<string, unknown>) => {
    if (busyRef.current) return;
    const message = { client_message_id: newKey(), ...body };
    busyRef.current = true; setBusy(true); setError(''); setRetry(null); setNotice('');
    let spoken: FB | null = null;
    try {
      let r;
      try { r = await call('POST', `quiz/attempts/${id}/answers`, message); }
      catch (e) { if (e instanceof ApiFailure) throw e; r = await call('POST', `quiz/attempts/${id}/answers`, message); }
      const d = r.data;
      setFb(d.feedback); fbRef.current = d.feedback; setNext(d.question); setOver(!!d.over); overRef.current = !!d.over; setAnswered(d.answered);
      spoken = d.feedback;
    } catch (e) {
      if (e instanceof ApiFailure && (e.code === 'QUIZ_NOT_ACTIVE' || e.code === 'QUIZ_OVER')) { if (e.code === 'QUIZ_OVER') { setOver(true); overRef.current = true; setError('Every question is done. Finish to see the result.'); } else router.push(`/hinditutor/q/${id}/result`); }
      else { setRetry(() => () => void submit(body)); setError(e instanceof ApiFailure ? e.message : 'Could not send. Check the connection, then send it again.'); }
    } finally { busyRef.current = false; setBusy(false); }
    if (spoken) await speak(`fb:${spoken.answer_id}`, [spoken.ack.hindi, spoken.final ? spoken.model?.hindi : spoken.hint?.hindi].filter(Boolean).join(' '));
  };
  submitRef.current = submit;

  const begin = async () => {
    voiceRef.current.unlockAudio();   // from the tap itself, so a phone lets Didi's later lines play
    setStarted(true);
    if (qRef.current) await ask(qRef.current);
  };
  const goNext = async () => {
    const n = next; setFb(null); fbRef.current = null; setDraft(''); setNotice('');
    if (!n) return;
    setQ(n); qRef.current = n;
    await ask(n);
  };
  const tryAgain = async () => { if (!next) return; setFb(null); fbRef.current = null; setQ(next); qRef.current = next; setNotice(''); await listenSoon(); };
  const finish = async () => {
    setFinishing(true); setError(''); voiceRef.current.stop(); window.speechSynthesis?.cancel();
    try { await call('POST', `quiz/attempts/${id}/finish`); router.push(`/hinditutor/q/${id}/result`); }
    catch (e) { setError(e instanceof ApiFailure ? e.message : 'Could not finish. Please try again.'); setFinishing(false); }
  };

  const canAnswer = started && !busy && !speaking && !voice.working && !fb && !over && !finishing && !heard;
  const status = !started ? '' : finishing ? 'Finishing…' : busy ? `${coach} is checking…` : speaking ? `${coach} is speaking…` : voice.listening ? 'Listening… speak, then pause. It is fine to take your time.'
    : heard ? 'Is this what you said?' : voice.working ? 'Writing down what you said…' : fb ? '' : over ? 'All the questions are done.' : mode === 'voice' ? 'Your turn. Press Listen again when you are ready.' : 'Your turn. Type your answer, or tap one.';

  return <div>
    {q && !over && <p className="small muted" aria-label="Where you are">
      {q.round === 1 ? 'Another go at the ones to revisit' : SECTION[q.section] ?? 'Question'} · Question {q.n} of {q.of}</p>}
    {q && !over && <div className="ht-card ht-coach" aria-label="Question">
      <p className="small muted">{coach}</p>
      <ThreeForms t={q.ask} />
      <button type="button" className="cv-link" aria-label={`Hear the question again`} onClick={() => void speak(`q:${q.id}`, q.ask.hindi)}>🔊 Hear again</button>
      {q.retry && !fb && <div className="ht-note mt"><p className="small muted">A hint</p><ThreeForms t={q.retry.hint} size={22} />
        {q.retry.covered.length > 0 && <><p className="small muted">You have already said:</p><ul>{q.retry.covered.map((c, i) => <li key={i} lang="hi">{c.hindi} <span className="small muted">· {c.english}</span></li>)}</ul></>}</div>}
    </div>}

    {draft && voice.listening && <div className="ht-card ht-you" aria-label="What you are saying now"><p className="ht-hindi ht-live" lang="hi">{draft}</p></div>}
    {heard && <div className="ht-card ht-you" role="group" aria-label="Check what was heard">
      <p className="small muted">I heard:</p><p className="ht-hindi" lang="hi">{heard.text}</p>
      <div className="btnrow"><button type="button" className="btn btn-primary" onClick={sendHeard}>Yes, check it</button>
        <button type="button" className="btn" onClick={sayAgain}>Not right, say it again</button>
        <button type="button" className="btn" onClick={typeInstead}>Type it instead</button></div>
      <p className="small muted">It is checked by itself in a few seconds if you do nothing.</p></div>}

    {fb && <section className="ht-card" aria-label="How it went" aria-live="polite">
      <p><strong>{STATUS[fb.status]}</strong></p>
      <ThreeForms t={fb.ack} size={24} />
      {fb.kind === 'tick' && q?.options && fb.picked !== null && fb.picked !== fb.correct && <p className="small">You chose: <span lang="hi">{q.options[fb.picked]?.hindi}</span></p>}
      {fb.covered.length > 0 && <div className="mt"><p className="small muted">What you said that was right</p><ul>{fb.covered.map((c, i) => <li key={i}><span lang="hi">{c.hindi}</span> <span className="small muted">· {c.roman} · {c.english}</span></li>)}</ul></div>}
      {fb.final && fb.missed.length > 0 && <div className="mt"><p className="small muted">Also in the answer</p><ul>{fb.missed.map((c, i) => <li key={i}><span lang="hi">{c.hindi}</span> <span className="small muted">· {c.roman} · {c.english}</span></li>)}</ul></div>}
      {fb.can_retry && fb.hint && <div className="ht-note mt"><p className="small muted">A hint</p><ThreeForms t={fb.hint} size={22} /></div>}
      {fb.final && fb.model && <div className="ht-note mt"><p className="small muted">The answer</p><ThreeForms t={fb.model} /></div>}
      <div className="btnrow mt">
        {fb.can_retry && <button type="button" className="btn btn-primary ht-big" disabled={busy || speaking} onClick={() => void tryAgain()}>Try once more</button>}
        {fb.can_retry && <button type="button" className="btn" disabled={busy} onClick={() => void submit({ skip: true })}>Show the answer and go on</button>}
        {!fb.can_retry && !over && <button type="button" className="btn btn-primary ht-big" onClick={() => void goNext()}>Next question</button>}
        {!fb.can_retry && over && <button type="button" className="btn btn-primary ht-big" disabled={finishing} onClick={finish}>{finishing ? 'Finishing…' : 'See the result'}</button>}
      </div>
    </section>}

    {q && !fb && started && !over && q.kind === 'tick' && q.options && <div className="mb" aria-label="Choices"><p className="small muted">Tap the right one, or say it:</p>
      {q.options.map((o, i) => <button key={i} type="button" className="ht-chip" lang="hi" disabled={busy} onClick={() => void submit({ choice: i })}>{o.hindi}<span className="small muted"> · {o.roman} · {o.english}</span></button>)}</div>}

    {!started ? <div className="ht-card"><p>{answered ? 'Welcome back. Ready to carry on with the quiz?' : `${coach} will ask the questions from the lesson. Make sure your sound is on.`}</p>
      <button className="btn btn-primary ht-big" onClick={begin}>{answered ? 'Continue the quiz' : 'Start the quiz'}</button></div>
    : !fb && <div className="ht-card" aria-live="polite"><p role="status">{status}</p>
        {mode === 'voice' && mounted && voice.supported && voice.listening && <span className="cv-live-dot" aria-hidden="true">● Listening</span>}
        {mode === 'voice' && mounted && voice.supported && !voice.listening && canAnswer && <button type="button" className="btn btn-sm" onClick={() => { voiceRef.current.unlockAudio(); void listen(); }}>Listen again</button>}
        {canAnswer && q && <button type="button" className="btn btn-sm" onClick={() => void submit({ skip: true })}>I do not know, show me</button>}
      </div>}

    {over && !fb && <div className="btnrow"><button className="btn btn-primary ht-big" disabled={finishing} onClick={finish}>{finishing ? 'Finishing…' : 'See the result'}</button></div>}
    {started && !over && !fb && answered > 0 && <p className="small"><button type="button" className="cv-link" disabled={finishing} onClick={finish}>Stop here and see the result so far</button></p>}

    {started && voice.audioBlocked && <div className="note warn mt" role="status">This phone did not play {coach}&apos;s voice, so read her words above. <button type="button" className="btn btn-sm btn-primary" onClick={() => { voiceRef.current.unlockAudio(); if (q) void voiceRef.current.say(`q:${q.id}`, q.ask.hindi, true); }}>Play it</button></div>}
    {notice && <p role="status" className="small">{notice}</p>}
    {voice.error && <p role="alert" className="small">{voice.error}</p>}
    {error && <div role="alert" className="note warn mt">{error} {retry && <button className="btn btn-sm" onClick={retry}>Send again</button>}</div>}
    {askConsent && !voice.consent && <VoiceConsent notice={caps.notice} onAllow={async () => { await voice.grant(true); setAskConsent(false); setMode('voice'); }} onDecline={() => { setAskConsent(false); setMode('text'); }} />}

    {started && !fb && !over && q && (mode === 'text' ? <form className="mt" onSubmit={(e) => { e.preventDefault(); const t = typed.trim(); if (!t) return; setTyped(''); void submit({ text: t, input_mode: 'text' }); }}>
      <label className="small" htmlFor="ht-typed">Type your answer (Hindi, Roman Hindi or English)</label>
      <textarea id="ht-typed" value={typed} maxLength={600} rows={3} disabled={!canAnswer} onChange={(e) => setTyped(e.target.value)} placeholder="Type what you would say…"
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const t = typed.trim(); if (!t) return; setTyped(''); void submit({ text: t, input_mode: 'text' }); } }} />
      <div className="btnrow mt"><button className="btn btn-primary" disabled={!canAnswer || !typed.trim()}>Send</button>
        {mounted && voice.supported && <button type="button" className="btn" onClick={() => { if (!voice.consent) setAskConsent(true); else setMode('voice'); }}>Use the microphone instead</button>}</div>
    </form> : mounted && <p className="small"><button type="button" className="cv-link" onClick={() => { voice.stop(); setMode('text'); }}>Type instead</button></p>)}
  </div>;
}
