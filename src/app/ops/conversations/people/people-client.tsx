'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { erasePersonAction, grantPracticeAction, setPracticeLimitAction, setPracticeSettingsAction, setPracticeStatusAction } from '../actions';

type Result = { ok?: true; error?: string };

/** Defaults for everyone: conversations per person, the daily cap on new sign-ups, and a switch for new sign-ups. */
export function PeopleControls({ settings }: { settings: { default_limit: number; signups_per_day: number; open: boolean } }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [limit, setLimit] = useState(String(settings.default_limit));
  const [perDay, setPerDay] = useState(String(settings.signups_per_day));
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const run = (fn: () => Promise<Result>, msg: string) => start(async () => { const r = await fn(); if (r.error) { setError(r.error); setSaved(''); } else { setError(''); setSaved(msg); router.refresh(); } });
  return <section className="card mb" aria-label="Defaults"><div className="card-head"><h2>Defaults</h2></div><div className="card-body">
    <div className="btnrow">
      <label className="small">Conversations for each new person <input type="number" min={0} max={100} value={limit} onChange={(e) => setLimit(e.target.value)} aria-label="Default conversations per person" style={{ width: 80 }} /></label>
      <label className="small">New sign-ups per day (all) <input type="number" min={0} max={10000} value={perDay} onChange={(e) => setPerDay(e.target.value)} aria-label="New sign-ups per day" style={{ width: 90 }} /></label>
      <button className="btn btn-sm btn-primary" disabled={pending} onClick={() => run(() => setPracticeSettingsAction({ default_limit: Number(limit), signups_per_day: Number(perDay) }), 'Saved.')}>Save defaults</button>
    </div>
    <p className="small mt">New sign-ups are <strong>{settings.open ? 'open' : 'closed'}</strong>. <button className="btn btn-sm" disabled={pending} onClick={() => run(() => setPracticeSettingsAction({ open: !settings.open }), settings.open ? 'New sign-ups closed.' : 'New sign-ups opened.')}>{settings.open ? 'Close new sign-ups' : 'Open new sign-ups'}</button></p>
    <p className="small muted">A new default applies to everyone who has not been given their own number. People already signed up keep their account either way.</p>
    {saved && <p role="status" className="small">{saved}</p>}{error && <p role="alert" className="small">{error}</p>}
  </div></section>;
}

/** Per person: add conversations, set an exact limit, switch off or on, erase. */
export function PersonControls({ userId, email, status, limit, custom }: { userId: string; email: string; status: 'active' | 'disabled'; limit: number; custom: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [value, setValue] = useState(String(limit));
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const run = (fn: () => Promise<Result>) => start(async () => { const r = await fn(); if (r.error) setError(r.error); else { setError(''); setConfirm(false); router.refresh(); } });
  return <div className="small">
    <div className="btnrow">
      {[1, 3, 5].map((n) => <button key={n} className="btn btn-sm" disabled={pending} aria-label={`Add ${n} to ${email}`} onClick={() => run(() => grantPracticeAction(userId, n))}>+{n}</button>)}
      <input type="number" min={0} max={100} value={value} onChange={(e) => setValue(e.target.value)} aria-label={`Limit for ${email}`} style={{ width: 64 }} />
      <button className="btn btn-sm" disabled={pending} aria-label={`Set limit for ${email}`} onClick={() => run(() => setPracticeLimitAction(userId, Number(value)))}>Set</button>
      {custom && <button className="btn btn-sm" disabled={pending} aria-label={`Use the default for ${email}`} onClick={() => run(() => setPracticeLimitAction(userId, null))}>Use default</button>}
    </div>
    <div className="btnrow mt">
      <button className="btn btn-sm" disabled={pending} aria-label={`${status === 'active' ? 'Switch off' : 'Switch on'} ${email}`} onClick={() => run(() => setPracticeStatusAction(userId, status === 'active' ? 'disabled' : 'active'))}>{status === 'active' ? 'Switch off' : 'Switch on'}</button>
      {!confirm ? <button className="btn btn-sm" onClick={() => setConfirm(true)}>Erase…</button>
        : <><span>Erase {email} and all their conversations? This cannot be undone.</span><button className="btn btn-sm btn-primary" disabled={pending} onClick={() => run(() => erasePersonAction(userId))}>Yes, erase</button><button className="btn btn-sm" onClick={() => setConfirm(false)}>Keep</button></>}
    </div>
    {error && <p role="alert">{error}</p>}
  </div>;
}
