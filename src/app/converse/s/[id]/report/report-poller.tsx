'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { call } from '../../../client';

/** While a report is being prepared, ask for it every few seconds (which also nudges a stalled job) and refresh the page when it is ready. */
export function ReportPoller({ id }: { id: string }) {
  const router = useRouter();
  useEffect(() => {
    let stopped = false;
    const started = Date.now();
    const tick = async () => {
      if (stopped || Date.now() - started > 5 * 60_000) return;
      try { const r = await call('GET', `sessions/${id}/report`); if (r.data.report_status !== 'pending') { router.refresh(); return; } } catch { /* try again */ }
      setTimeout(tick, 3000);
    };
    const t = setTimeout(tick, 1500);
    return () => { stopped = true; clearTimeout(t); };
  }, [id, router]);
  return null;
}

/** Sentence tips arrive a little after the report: ask until they are there (or have failed), then refresh. */
export function TipsPoller({ id }: { id: string }) {
  const router = useRouter();
  useEffect(() => {
    let stopped = false;
    const started = Date.now();
    const tick = async () => {
      if (stopped || Date.now() - started > 3 * 60_000) return;
      try { const r = await call('GET', `sessions/${id}/report`); if (!r.data.tips_pending) { router.refresh(); return; } } catch { /* try again */ }
      setTimeout(tick, 3000);
    };
    const t = setTimeout(tick, 2000);
    return () => { stopped = true; clearTimeout(t); };
  }, [id, router]);
  return null;
}
