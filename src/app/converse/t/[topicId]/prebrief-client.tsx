'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { call, ApiFailure } from '../../client';

type Topic = { topic_id: string; title: string; learner_brief: string; target_minutes: number };
type Caps = { recognition: 'server' | 'browser'; speech: 'server' | 'browser'; language: string; notice: string; consent: boolean };

/** Is there any way to turn speech into text in this browser? Server recognition only needs the microphone. */
function canListen(caps: Caps) {
  if (typeof window === 'undefined') return false;
  if (caps.recognition === 'server') return !!navigator.mediaDevices && typeof MediaRecorder !== 'undefined';
  return !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}

export function PrebriefClient({ topic, caps, paused = false }: { topic: Topic; caps: Caps; paused?: boolean }) {
  const router = useRouter();
  const [consent, setConsent] = useState(caps.consent);
  const [declined, setDeclined] = useState(false);
  const [degree, setDegree] = useState('');
  const [year, setYear] = useState('');
  const [interest, setInterest] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);   // the voice choice is being saved: starting now could outrun it and fall back to typing
  const [error, setError] = useState('');
  const [supported, setSupported] = useState(true);
  const [mic, setMic] = useState<'idle' | 'testing' | 'ok' | 'quiet' | 'blocked'>('idle');
  const [level, setLevel] = useState(0);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => { setSupported(canListen(caps)); return () => stop.current?.(); }, [caps]);

  const testMic = async () => {
    setMic('testing'); setLevel(0);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
      const ctx: AudioContext = new Ctx();
      const analyser = ctx.createAnalyser(); analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const data = new Float32Array(1024);
      let peak = 0;
      const timer = setInterval(() => {
        analyser.getFloatTimeDomainData(data);
        let sum = 0; for (const v of data) sum += v * v;
        const rms = Math.sqrt(sum / data.length); peak = Math.max(peak, rms); setLevel(Math.min(100, Math.round(rms * 400)));
      }, 80);
      const done = () => { clearInterval(timer); stream.getTracks().forEach((t) => t.stop()); ctx.close?.(); stop.current = null; };
      stop.current = done;
      setTimeout(() => { done(); setLevel(0); setMic(peak > 0.01 ? 'ok' : 'quiet'); }, 4000);
    } catch { setMic('blocked'); }
  };

  const start = async () => {
    setBusy(true); setError('');
    try {
      const r = await call('POST', 'sessions', { topic_id: topic.topic_id, profile: { degree, year, job_interest: interest } });
      router.push(`/converse/s/${r.data.session.session_id}`);
    } catch (e) { setError(e instanceof ApiFailure ? e.message : 'Could not start. Please try again.'); setBusy(false); }
  };
  const allow = async (granted: boolean) => {
    setError(''); setSaving(true);
    try { await call('PUT', 'voice/consent', { granted }); setConsent(granted); setDeclined(!granted); }
    catch (e) { setError(e instanceof ApiFailure ? e.message : 'Could not save your choice.'); }
    finally { setSaving(false); }
  };

  return <div className="grid g2">
    <section className="card"><div className="card-head"><h2>What you will do</h2></div><div className="card-body">
      <p>{topic.learner_brief}</p>
      <ul>
        <li>You talk to <strong>Maya</strong>, an AI partner. She asks questions, listens, and keeps the conversation going. She does not correct you while you talk.</li>
        <li>After about {topic.target_minutes} minutes you finish, and an AI assessor writes your report: what went well, what to work on, and words to try.</li>
        <li>You can see everything that is heard as it appears. It is saved exactly as heard and <strong>cannot be edited</strong>, because the point is to practise speaking. If a line is wrong, mark it &ldquo;not what I said&rdquo; and it will not count against you.</li>
        <li>Your transcript, scores and report can be read by <strong>you, your manager and the NayiDisha team</strong>. Do not share phone numbers, addresses or other private details.</li>
      </ul>
      <fieldset className="mb cv-fieldset"><legend className="small"><strong>Optional: tell Maya a little about you</strong> (it helps her ask better questions)</legend>
        <div className="cv-fields">
          <label className="small">Degree or course<input type="text" value={degree} maxLength={80} onChange={(e) => setDegree(e.target.value)} placeholder="e.g. BCA, B.E. Mechanical" /></label>
          <label className="small">Year<select value={year} onChange={(e) => setYear(e.target.value)}><option value="">Select</option><option>Final year</option><option>Recently graduated</option><option>Working</option><option>Other</option></select></label>
          <label className="small">Job you want<input type="text" value={interest} maxLength={80} onChange={(e) => setInterest(e.target.value)} placeholder="e.g. software tester, bank officer" /></label>
        </div>
      </fieldset>
    </div></section>
    <section className="card"><div className="card-head"><h2>Get ready</h2></div><div className="card-body">
      {!supported && <div className="note warn mb">Voice needs Chrome, Edge or Safari with a microphone. You can still have the conversation by typing.</div>}
      {supported && !consent && !declined && <div className="note mb small" role="region" aria-label="Voice consent"><strong>Practise by speaking?</strong> {caps.notice}
        <div className="btnrow mt"><button type="button" className="btn btn-sm btn-primary" onClick={() => allow(true)}>Allow voice</button><button type="button" className="btn btn-sm" onClick={() => allow(false)}>Type instead</button></div></div>}
      {declined && <p className="small muted">You chose to type. You can change this later from the conversation screen.</p>}
      {supported && consent && <div className="mb">
        <button type="button" className="btn" onClick={testMic} disabled={mic === 'testing'}>{mic === 'testing' ? 'Listening… say something' : 'Test my microphone'}</button>
        {mic === 'testing' && <div className="cv-meter mt" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={level}><div style={{ width: `${level}%` }} /></div>}
        {mic === 'ok' && <p role="status" className="small">✓ We can hear you.</p>}
        {mic === 'quiet' && <p role="status" className="small">We heard almost nothing. Check that the right microphone is selected and speak a little louder.</p>}
        {mic === 'blocked' && <p role="alert" className="small">The microphone is blocked. Allow it in the browser, or choose to type.</p>}
      </div>}
      <ul className="small muted"><li>Find a quiet place. Wearing earphones helps Maya&apos;s voice stay out of your microphone.</li><li>Speak in full sentences. A pause of about two seconds sends your answer.</li></ul>
      {error && <p role="alert" className="note warn">{error}</p>}
      <div className="btnrow mt"><button className="btn btn-primary" disabled={busy || paused || saving} onClick={start}>{busy ? 'Starting…' : 'Start the conversation'}</button></div>
    </div></section>
  </div>;
}
