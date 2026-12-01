'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { setPausedAction } from './actions';

/** The pause switch: stops new conversations and turns with a calm message; resumes at once. */
export function PauseControl({ paused, note }: { paused: boolean; note: string | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const go = (p: boolean) => start(async () => { const r = await setPausedAction(p, text); if (r.error) setError(r.error); else { setError(''); setText(''); router.refresh(); } });
  return <section className={'note mb' + (paused ? ' warn' : '')} aria-label="Pause conversation practice">
    {paused
      ? <><strong>Conversation practice is paused.</strong>{note ? <> Note: {note}.</> : null} Learners see a calm message and cannot start or continue. Finished conversations wait to be assessed.
        <div className="btnrow mt"><button className="btn btn-sm btn-primary" disabled={pending} onClick={() => go(false)}>{pending ? 'Resuming…' : 'Resume conversation practice'}</button></div></>
      : <><strong>Conversation practice is running.</strong> If something goes wrong (the model is misbehaving, spend is running away), pause it here. It takes effect at once.
        <div className="btnrow mt"><input type="text" value={text} maxLength={200} placeholder="Optional note for the team" aria-label="Pause note" onChange={(e) => setText(e.target.value)} style={{ minWidth: 260 }} />
          <button className="btn btn-sm" disabled={pending} onClick={() => go(true)}>{pending ? 'Pausing…' : 'Pause conversation practice'}</button></div></>}
    {error && <p role="alert" className="small">{error}</p>}
  </section>;
}
