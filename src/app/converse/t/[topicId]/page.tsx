import Link from 'next/link';
import { listTopics } from '@/modules/conversation';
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
  const caps = await voiceCaps(actor);
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">{topic.category} · {topic.level_min === topic.level_max ? topic.level_min : `${topic.level_min}–${topic.level_max}`} · about {topic.target_minutes} minutes</div><h1>{topic.title}</h1></div>
    <WhoAmI actor={actor} />
    <PrebriefClient topic={topic} caps={caps} />
  </main>;
}
