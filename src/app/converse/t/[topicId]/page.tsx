import Link from 'next/link';
import { listTopics, pauseState, PAUSED_MESSAGE } from '@/modules/conversation';
import { voiceCaps } from '@/modules/conversation/voice';
import { NotALearner, SignInFirst, WhoAmI, withActor } from '../../shared';
import { PrebriefClient } from './prebrief-client';
export const dynamic = 'force-dynamic';

export default async function Prebrief({ params }: { params: Promise<{ topicId: string }> }) {
  const { topicId } = await params;
  const actor = await withActor();
  if (!actor) return <SignInFirst />;
  if (!actor.roles.includes('learner')) return <NotALearner actor={actor} />;
  const topic = (await listTopics(actor)).find((t) => t.topic_id === topicId);
  if (!topic) return <main className="page"><div className="page-head"><h1>Topic not found</h1><p>This topic is not available. <Link href="/converse">Choose another topic</Link>.</p></div></main>;
  const [caps, pause] = await Promise.all([voiceCaps(actor), pauseState(actor.tenant_id)]);
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">{topic.category} · {topic.level_min === topic.level_max ? topic.level_min : `${topic.level_min}–${topic.level_max}`} · about {topic.target_minutes} minutes</div><h1>{topic.title}</h1></div>
    <WhoAmI actor={actor} />
    {pause.paused && <div className="note warn mb" role="status"><strong>Conversation practice is paused.</strong> {PAUSED_MESSAGE}</div>}
    <PrebriefClient topic={topic} caps={caps} paused={pause.paused} />
  </main>;
}
