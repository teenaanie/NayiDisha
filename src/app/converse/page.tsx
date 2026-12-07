import Link from 'next/link';
import { listMySessions, nudgeWaitingAssessments, listTopics, pauseState, PAUSED_MESSAGE, practiceAllowance } from '@/modules/conversation';
import { PracticeBar } from './practice-bar';
import { TopicPicker } from './topic-picker';
import { NotALearner, SignInFirst, WhoAmI, withActor } from './shared';
export const dynamic = 'force-dynamic';

export default async function ConverseHome({ searchParams }: { searchParams: Promise<{ topic?: string }> }) {
  const { topic } = await searchParams;
  const actor = await withActor();
  if (!actor) return <SignInFirst />;
  if (!actor.roles.includes('learner')) return <NotALearner actor={actor} />;
  const [topics, sessions, pause, allowance] = await Promise.all([listTopics(actor), listMySessions(actor, { limit: 20 }), pauseState(actor.tenant_id), practiceAllowance(actor)]);
  await nudgeWaitingAssessments(actor.tenant_id);
  const inProgress = sessions.find((x) => x.state === 'active');
  const noneLeft = !!allowance && allowance.left <= 0;
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">Speak English with confidence</div><h1>Conversation practice</h1>
      <p>Have a real conversation of about 15 minutes with an AI partner on a topic you choose. Afterwards you get a report: what went well, what to work on, and words to try next time.</p></div>
    {allowance ? <PracticeBar email={allowance.email} left={allowance.left} limit={allowance.limit} /> : <WhoAmI actor={actor} />}
    {pause.paused && <div className="note warn mb" role="status"><strong>Conversation practice is paused.</strong> {PAUSED_MESSAGE}{pause.note ? <> {pause.note}</> : null}</div>}
    {(actor.roles.includes('manager') || actor.roles.includes('operator')) && <p className="small"><Link href="/converse/team">See your team&apos;s conversations →</Link></p>}
    {(actor.roles.includes('reviewer') || actor.roles.includes('operator')) && <p className="small"><Link href="/converse/grade">Conversations to grade →</Link></p>}
    {inProgress && <div className="note mb" role="status"><strong>You have a conversation in progress:</strong> {inProgress.topic_title}. <Link href={`/converse/s/${inProgress.session_id}`}>Continue</Link></div>}
    {!allowance && <p className="small"><Link href="/converse/history">My conversations →</Link></p>}
    {topics.length === 0 && <p className="muted">No topics are published yet.</p>}
    {topics.length > 0 && <TopicPicker topics={topics} initial={topic} disabled={noneLeft} />}
  </main>;
}
