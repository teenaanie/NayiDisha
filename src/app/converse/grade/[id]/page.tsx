import Link from 'next/link';
import { blindView } from '@/modules/conversation';
import { SignInFirst, withActor } from '../../shared';
import { TranscriptView } from '../../transcript-view';
import { GradeForm } from '../grade-form';
export const dynamic = 'force-dynamic';

/** Grade a conversation without seeing the AI's scores: the page never loads them. */
export default async function Grade({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await withActor();
  if (!actor) return <SignInFirst />;
  let v;
  try { v = await blindView(actor, id); }
  catch (e) { return <main className="page"><div className="page-head"><h1>Cannot grade this conversation</h1><p>{(e as { message?: string }).message ?? 'Not available.'} <Link href="/converse/grade">Back to the list</Link></p></div></main>; }
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">Conversation coach · grading</div><h1>Grade a conversation: {v.topic_title}</h1>
      <p>Read the conversation, then score each skill from 1 to 5 as you would if no AI were involved. <strong>The AI&apos;s scores are hidden on this page</strong>, so they cannot influence you; they are shown beside yours afterwards. Lines struck through were marked by the learner as not what they said: please do not judge those.</p></div>
    <section className="card mb"><div className="card-head"><h2>The conversation</h2></div><div className="card-body tight">
      <TranscriptView turns={v.transcript.map((t) => ({ ...t, speaker: t.speaker as 'learner' | 'partner' }))} partnerName={v.partner_name} />
    </div></section>
    <GradeForm sessionId={v.session_id} rubric={v.rubric} mine={v.mine} />
  </main>;
}
