import './hinditutor.css';
import { contextForParentSafe } from './server';
import { course, listChildren, listSessions, publishedQuizzes, recentQuizAttempts } from '@/modules/hinditutor';
import { ParentSignIn } from './sign-in-form';
import { Home } from './home-client';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Hindi Tutor' };

export default async function HindiTutorHome({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  const ctx = await contextForParentSafe();
  if (!ctx) return <main className="page ht-wrap" style={{ maxWidth: 520 }}>
    <div className="ht-head"><div className="nd-section-kicker">Learn to speak Hindi</div><h1>Hindi Tutor</h1>
      <p>A short, friendly Hindi conversation every day. A parent signs in with an email, and we send a code, so there is no password to remember.</p></div>
    <ParentSignIn />
    <p className="small muted mt">Hindi Tutor is by invitation. If you would like to try it, ask the NayiDisha team to add your email.</p>
  </main>;
  const [kids, days, quizzes] = await Promise.all([listChildren(ctx), course(ctx.actor.tenant_id), publishedQuizzes(ctx.actor.tenant_id)]);
  const titleOf = (d: number) => days.find((x) => x.day === d)?.title ?? null;
  const children = await Promise.all(kids.map(async (c) => ({
    id: c.id, display_name: c.display_name, interests: c.interests, current_day: c.current_day, today_title: titleOf(c.current_day),
    quiz_attempts: (await recentQuizAttempts(ctx, c.id)).map((a) => ({ id: a.id, state: a.state, started_at: new Date(a.started_at).toISOString(), title: a.title })),
    sessions: (await listSessions(ctx, c.id)).slice(0, 7).map((s) => ({ session_id: s.session_id, day: s.day, state: s.state, started_at: new Date(s.started_at).toISOString(), title: s.title })),
  })));
  return <main className="page ht-wrap">
    <div className="ht-head"><div className="nd-section-kicker">Learn to speak Hindi</div><h1>Hindi Tutor</h1><p>नमस्ते! A few minutes of Hindi each day.</p></div>
    <Home kids={children} days={days.map((d) => ({ day: d.day, title: d.title }))} quizzes={quizzes.map((z) => ({ quiz_id: z.quiz_id, title: z.title, title_english: z.title_english, questions: z.questions }))} email={ctx.email} tab={tab === 'quiz' ? 'quiz' : 'lessons'} />
  </main>;
}
