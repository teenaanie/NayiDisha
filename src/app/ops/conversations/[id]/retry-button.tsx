'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { retryAssessmentAction } from '../actions';

export function RetryButton({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState('');
  return <span><button className="btn btn-sm" disabled={pending} onClick={() => start(async () => { const r = await retryAssessmentAction(sessionId); if (r.error) setMsg(r.error); else { setMsg('Retrying. Refresh in a moment.'); router.refresh(); } })}>{pending ? 'Retrying…' : 'Retry the assessment'}</button>{msg && <span role="status" className="small"> {msg}</span>}</span>;
}
