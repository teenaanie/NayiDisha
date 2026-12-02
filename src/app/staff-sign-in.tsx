'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

type ApiErr = { error?: { message?: string } };
async function post(action: string, body: unknown): Promise<{ ok: boolean; message: string }> {
  try {
    const r = await fetch(`/api/staff/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (r.ok) return { ok: true, message: '' };
    const d = (await r.json().catch(() => ({}))) as ApiErr;
    return { ok: false, message: d.error?.message ?? 'Something went wrong. Please try again.' };
  } catch { return { ok: false, message: 'Could not reach the server. Check your connection and try again.' }; }
}

/** The main page for anyone not signed in: an email, then the code that was sent to it. Only people on the staff list get one. */
export function StaffSignIn() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ask = async (e?: React.FormEvent) => {
    e?.preventDefault(); if (busy) return;
    setBusy(true); setError('');
    const r = await post('request-code', { email });
    setBusy(false);
    if (r.ok) { setStep('code'); setCode(''); } else setError(r.message);
  };
  const enter = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy) return;
    setBusy(true); setError('');
    const r = await post('verify', { email, code });
    if (r.ok) { router.refresh(); return; }
    setBusy(false); setError(r.message);
  };
  return <div className="card"><div className="card-body">
    {step === 'email' ? <form onSubmit={ask}>
      <label htmlFor="st-email"><strong>Your work email</strong></label>
      <input id="st-email" type="email" inputMode="email" autoComplete="email" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" style={{ width: '100%' }} />
      <div className="btnrow mt"><button className="btn btn-primary" disabled={busy || !email.trim()}>{busy ? 'Sending…' : 'Send me a code'}</button></div>
    </form> : <form onSubmit={enter}>
      <p>If <strong>{email}</strong> is on the staff list, a 6-digit code is on its way. It works once and expires in 10 minutes.</p>
      <label htmlFor="st-code"><strong>Your code</strong></label>
      <input id="st-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="123456" style={{ width: '100%', letterSpacing: '0.3em' }} />
      <div className="btnrow mt"><button className="btn btn-primary" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Sign in'}</button>
        <button type="button" className="btn" disabled={busy} onClick={() => { setStep('email'); setError(''); }}>Use a different email</button>
        <button type="button" className="btn" disabled={busy} onClick={() => ask()}>Send a new code</button></div>
    </form>}
    {error && <p role="alert" className="note warn mt">{error}</p>}
  </div></div>;
}
