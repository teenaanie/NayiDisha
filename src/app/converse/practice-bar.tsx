'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

/** For practice accounts: how many conversations are left, and a way to sign out. */
export function PracticeBar({ email, left, limit }: { email: string; left: number; limit: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const out = async () => { setBusy(true); await fetch('/api/practice/sign-out', { method: 'POST' }); router.push('/practice'); router.refresh(); };
  return <section className={'note mb' + (left === 0 ? ' warn' : '')} aria-label="Your practice conversations">
    <strong>{left === 0 ? 'You have used all your practice conversations.' : `Practice conversations left: ${left} of ${limit}`}</strong>
    {left === 0 && <> You can still open your earlier reports below. Ask the practice team if you would like more.</>}
    <span className="small muted"> · {email}</span>
    <div className="btnrow mt"><button className="btn btn-sm" disabled={busy} onClick={out}>Sign out</button></div>
  </section>;
}
