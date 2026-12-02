'use client';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { call, ApiFailure } from '../../client';

interface Item { hindi: string; roman: string; english: string }

/** The two or three minutes of getting ready: each phrase with its sound, Hindi, Roman Hindi and English. No clock runs yet. */
export function Learn({ childId, childName, day, situation, phrases, words }: { childId: string; childName: string; day: number; situation: string; phrases: Item[]; words: Item[] }) {
  const router = useRouter();
  const audio = useRef<HTMLAudioElement | null>(null);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(''); const [playing, setPlaying] = useState('');
  const player = () => (audio.current ??= new Audio());

  const play = async (kind: 'phrase' | 'word', index: number, item: Item) => {
    setMsg(''); setPlaying(`${kind}${index}`);
    try {
      const r = await call('POST', 'phrase-audio', { day, kind, index });
      const a = player(); a.src = `data:audio/wav;base64,${r.data.audio_base64}`; await a.play();
    } catch {
      // No server voice: use the browser's Hindi voice, slowly.
      if ('speechSynthesis' in window) { const u = new SpeechSynthesisUtterance(item.hindi.replace('___', '')); u.lang = 'hi-IN'; u.rate = 0.8; window.speechSynthesis.cancel(); window.speechSynthesis.speak(u); }
      else setMsg('This device cannot play the sound. Read the Roman Hindi aloud instead.');
    } finally { setTimeout(() => setPlaying(''), 600); }
  };

  const start = async () => {
    setBusy(true); setMsg('');
    try { const r = await call('POST', 'sessions', { child_id: childId, day }); router.push(`/hinditutor/s/${r.data.session.session_id}`); }
    catch (e) { setMsg(e instanceof ApiFailure ? e.message : 'Could not start. Please try again.'); setBusy(false); }
  };

  const card = (kind: 'phrase' | 'word', i: number, x: Item) => <div key={`${kind}${i}`} className="ht-card">
    <p className="ht-hindi" lang="hi">{x.hindi}</p><p className="ht-roman">{x.roman}</p><p className="ht-english">{x.english}</p>
    <button type="button" className="btn btn-sm" onClick={() => play(kind, i, x)} aria-label={`Hear ${x.roman}`}>{playing === `${kind}${i}` ? '🔊 …' : '🔊 Listen'}</button>
  </div>;

  return <div>
    <p className="note"><strong>Today&apos;s little story:</strong> {situation}</p>
    <h2>Listen, then say each one out loud</h2>
    <p className="small muted">Press Listen, then say it back in your own voice. Change one word to make it yours.</p>
    {phrases.map((x, i) => card('phrase', i, x))}
    {words.length > 0 && <><h2>Words to choose from</h2><p className="small muted">Pick the ones you like. You will use them in the conversation.</p>{words.map((x, i) => card('word', i, x))}</>}
    <div className="ht-card ht-coach">
      <p><strong>Ready, {childName}?</strong> Didi will talk with you for about five minutes. Take your time: it is fine to pause, use short answers or mix in English, and you can ask Didi for help any time.</p>
      <button className="btn btn-primary ht-big" disabled={busy} onClick={start}>{busy ? 'Starting…' : 'Start the conversation'}</button>
    </div>
    {msg && <p role="alert" className="note warn">{msg}</p>}
    <p><Link href="/hinditutor">Back</Link></p>
  </div>;
}
