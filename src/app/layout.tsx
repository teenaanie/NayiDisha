import {readQuery} from '@/lib/read-query';
import './globals.css';
import {Suspense} from 'react';
import type { Metadata } from 'next';
import { sql } from '@/lib/db';
import { fmtDateTime } from '@/lib/clock';
import {WorkspaceShell} from './workspace-shell';
import {isCleanScreen} from './clean-screen';
import {identity} from '@/lib/auth';
import {cookies,headers} from 'next/headers';
import {PRACTICE_COOKIE,readPracticeCookie} from '@/modules/conversation/public';
import './ops/operations.css';
import './workspace.css';
import './theme.css';

export const metadata: Metadata = {
  title: 'NayiDisha — Jobs. Skills. Better Futures.',
  description: 'PRD v1.3 prototype. Demo data only.',
};

export const dynamic = 'force-dynamic';

async function DemoBanner() {
  let clockLabel = '—';
  let demoMode = true;
  try {
    const [row] = await readQuery(sql<{ now_at: Date; demo_mode: boolean }[]>`
      SELECT now_at, demo_mode FROM app.demo_clock WHERE id = 1
    `);
    if (row) { clockLabel = fmtDateTime(row.now_at); demoMode = row.demo_mode; }
  } catch {
    clockLabel = 'clock unavailable';
  }

  return demoMode ? <div className="demo-banner"><span>Demo mode · fictional data · no live messaging or payouts</span><span className="clock">Demo clock: {clockLabel} IST</span></div> : null;
}
export default async function RootLayout({children}:{children:React.ReactNode}) {
  const viewer=await identity();
  // middleware.ts puts the pathname on every request so a server component can
  // branch on it. The standalone applicant journey shows no demo clock banner —
  // a job seeker is not an audience for the demo controls.
  const pagePath=(await headers()).get('x-page-path')??'';
  // A person signed in only at /practice has no staff or candidate identity: they get no menu anywhere.
  const practiceOnly=!viewer&&!!readPracticeCookie((await cookies()).get(PRACTICE_COOKIE)?.value);
  const standalone=pagePath.startsWith('/apply')||isCleanScreen(pagePath,viewer?.role||null,practiceOnly);
  return (
    <html lang="en" data-theme="light">
      <body className="nd-theme">
        {!standalone&&<Suspense fallback={<div className="demo-banner">Demo mode · loading clock…</div>}><DemoBanner /></Suspense>}
        <Suspense fallback={<main className="page">Opening your workspace…</main>}><WorkspaceShell role={viewer?.role||null} practiceOnly={practiceOnly}>{children}</WorkspaceShell></Suspense>
      </body>
    </html>
  );
}
