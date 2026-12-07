'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';

/**
 * The only chrome a person who signed in at /practice ever sees: the name, two places to go and a way out.
 * Nothing else in the app is linked from here.
 */
export function PracticeShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const mine = path === '/converse/history' || path.startsWith('/converse/s/');
  const out = async () => { setBusy(true); await fetch('/api/practice/sign-out', { method: 'POST' }); router.push('/practice'); router.refresh(); };
  return <div className="nd-clean nd-pshell">
    <header className="nd-pnav">
      <Link href="/converse" className="nd-pnav-brand"><span className="nd-sun" aria-hidden="true">☀</span><strong>NayiDisha</strong></Link>
      <nav aria-label="Conversation practice">
        <Link href="/converse" aria-current={!mine ? 'page' : undefined}>Start a conversation</Link>
        <Link href="/converse/history" aria-current={mine ? 'page' : undefined}>My conversations</Link>
      </nav>
      <button type="button" className="btn btn-sm" disabled={busy} onClick={out}>Sign out</button>
    </header>
    {children}
  </div>;
}
