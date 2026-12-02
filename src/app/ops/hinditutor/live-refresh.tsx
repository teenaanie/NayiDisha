'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** While a conversation is still going on, reload what has been said every few seconds, so an operator can follow it live. */
export function LiveRefresh({ every = 5000 }: { every?: number }) {
  const router = useRouter();
  useEffect(() => { const t = setInterval(() => router.refresh(), every); return () => clearInterval(t); }, [router, every]);
  return null;
}
