import Link from 'next/link';
import { redirect } from 'next/navigation';
import '../../hinditutor.css';
import { getSession } from '@/modules/hinditutor';
import { voiceCaps } from '@/modules/hinditutor/voice';
import { contextForParentSafe } from '../../server';
import { SessionClient } from './session-client';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Hindi Tutor: conversation' };

export default async function HindiSession({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await contextForParentSafe();
  const back = <p><Link href="/hinditutor">Back to Hindi Tutor</Link></p>;
  if (!ctx) return <main className="page ht-wrap"><div className="ht-head"><h1>Please sign in</h1></div>{back}</main>;
  let session;
  try { session = await getSession(ctx, id); } catch { return <main className="page ht-wrap"><div className="ht-head"><h1>Conversation not found</h1></div>{back}</main>; }
  if (session.state !== 'active') redirect(`/hinditutor/s/${id}/report`);
  const caps = await voiceCaps(ctx);
  return <main className="page ht-wrap">
    <div className="ht-head"><div className="nd-section-kicker">Day {session.day}</div><h1>{session.title}</h1></div>
    <SessionClient initial={JSON.parse(JSON.stringify(session))} caps={caps as never} />
  </main>;
}
