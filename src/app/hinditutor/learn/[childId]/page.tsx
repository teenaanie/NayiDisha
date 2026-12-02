import Link from 'next/link';
import '../../hinditutor.css';
import { course, listChildren } from '@/modules/hinditutor';
import { contextForParentSafe } from '../../server';
import { Learn } from './learn-client';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Hindi Tutor: get ready' };

export default async function LearnPage({ params, searchParams }: { params: Promise<{ childId: string }>; searchParams: Promise<{ day?: string }> }) {
  const { childId } = await params;
  const { day } = await searchParams;
  const ctx = await contextForParentSafe();
  const back = <p><Link href="/hinditutor">Back to Hindi Tutor</Link></p>;
  if (!ctx) return <main className="page ht-wrap"><div className="ht-head"><h1>Please sign in</h1></div>{back}</main>;
  const child = (await listChildren(ctx)).find((c) => c.id === childId);
  if (!child) return <main className="page ht-wrap"><div className="ht-head"><h1>Profile not found</h1></div>{back}</main>;
  const days = await course(ctx.actor.tenant_id);
  const d = days.find((x) => x.day === (Number(day) || child.current_day));
  if (!d) return <main className="page ht-wrap"><div className="ht-head"><h1>This day is not ready yet</h1></div>{back}</main>;
  return <main className="page ht-wrap">
    <div className="ht-head"><div className="nd-section-kicker">Day {d.day}</div><h1>{d.title}</h1><p>{d.goal}</p></div>
    <Learn childId={child.id} childName={child.display_name} day={d.day} situation={d.situation} phrases={d.phrases} words={d.words} />
  </main>;
}
