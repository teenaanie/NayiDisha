'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { call } from '../../../client';

/** The first report is complete; the model's friendlier wording arrives a moment later. Ask until it has, then refresh. */
export function PolishPoller({ id }: { id: string }) {
  const router = useRouter();
  useEffect(() => {
    let stopped = false; const started = Date.now();
    const tick = async () => {
      if (stopped || Date.now() - started > 2 * 60_000) return;
      try { const r = await call('GET', `sessions/${id}/report`); if (!r.data.polishing) { router.refresh(); return; } } catch { /* try again */ }
      setTimeout(tick, 3000);
    };
    const t = setTimeout(tick, 2000);
    return () => { stopped = true; clearTimeout(t); };
  }, [id, router]);
  return null;
}
