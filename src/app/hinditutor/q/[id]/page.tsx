import Link from 'next/link';
import { redirect } from 'next/navigation';
import '../../hinditutor.css';
import { getQuizAttempt } from '@/modules/hinditutor';
import { voiceCaps } from '@/modules/hinditutor/voice';
import { contextForParentSafe } from '../../server';
import { QuizClient } from './quiz-client';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Hindi Tutor: lesson quiz' };

export default async function HindiQuiz({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await contextForParentSafe();
  const back = <p><Link href="/hinditutor">Back to Hindi Tutor</Link></p>;
  if (!ctx) return <main className="page ht-wrap"><div className="ht-head"><h1>Please sign in</h1></div>{back}</main>;
  let a;
  try { a = await getQuizAttempt(ctx, id); } catch { return <main className="page ht-wrap"><div className="ht-head"><h1>Quiz not found</h1></div>{back}</main>; }
  if (a.state !== 'active') redirect(`/hinditutor/q/${id}/result`);
  const caps = await voiceCaps(ctx);
  return <main className="page ht-wrap">
    <div className="ht-head"><div className="nd-section-kicker">Quiz on a school lesson · {a.child_name}</div><h1>{a.quiz.title}</h1><p>{a.quiz.title_english}</p></div>
    <QuizClient initial={JSON.parse(JSON.stringify(a))} caps={caps as never} />
  </main>;
}
