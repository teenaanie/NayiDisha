'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { call, ApiFailure } from './client';

/** A parent's sign-in: the email, then the code sent to it. Only parents on the list receive a code. */
export function ParentSignIn() {
  const router = useRouter();
  const [email, setEmail] = useState(''); const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const run = async (fn: () => Promise<void>) => { if (busy) return; setBusy(true); setError(''); try { await fn(); } catch (e) { setError(e instanceof ApiFailure ? e.message : 'Something went wrong. Please try again.'); } finally { setBusy(false); } };
  const ask = (e?: React.FormEvent) => { e?.preventDefault(); void run(async () => { await call('POST', 'auth/request-code', { email }); setStep('code'); setCode(''); }); };
  const enter = (e: React.FormEvent) => { e.preventDefault(); void run(async () => { await call('POST', 'auth/verify', { email, code }); router.refresh(); }); };
  return <div className="ht-card">
    {step === 'email' ? <form onSubmit={ask}>
      <label htmlFor="ht-email"><strong>Parent&apos;s email address</strong></label>
      <input id="ht-email" type="email" inputMode="email" autoComplete="email" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" style={{ width: '100%' }} />
      <div className="btnrow mt"><button className="btn btn-primary ht-big" disabled={busy || !email.trim()}>{busy ? 'Sending…' : 'Send me a code'}</button></div>
    </form> : <form onSubmit={enter}>
      <p>If <strong>{email}</strong> is on the list, a 6-digit code is on its way. It works once and expires in 10 minutes.</p>
      <label htmlFor="ht-code"><strong>Your code</strong></label>
      <input id="ht-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="123456" style={{ width: '100%', letterSpacing: '0.3em' }} />
      <div className="btnrow mt"><button className="btn btn-primary ht-big" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Sign in'}</button>
        <button type="button" className="btn" disabled={busy} onClick={() => { setStep('email'); setError(''); }}>Use a different email</button>
        <button type="button" className="btn" disabled={busy} onClick={() => ask()}>Send a new code</button></div>
    </form>}
    {error && <p role="alert" className="note warn mt">{error}</p>}
  </div>;
}
