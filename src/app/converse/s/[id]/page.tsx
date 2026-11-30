import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSession } from '@/modules/conversation';
import { voiceCaps } from '@/modules/conversation/voice';
import { SignInFirst, WhoAmI, withActor } from '../../shared';
import { ConversationClient } from './conversation-client';
export const dynamic = 'force-dynamic';

export default async function Conversation({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await withActor();
  if (!actor) return <SignInFirst />;
  let session;
  try { session = await getSession(actor, id); } catch { return <main className="page"><div className="page-head"><h1>Conversation not found</h1><p><Link href="/converse">Back to topics</Link></p></div></main>; }
  if (session.state !== 'active') redirect(`/converse/s/${id}/report`);
  if (session.viewer !== 'owner') return <main className="page"><div className="page-head"><h1>{session.topic_title}</h1><p>This conversation is still in progress. The report will be available when the learner finishes.</p></div><WhoAmI actor={actor} /></main>;
  const caps = await voiceCaps(actor);
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">Conversation practice</div><h1>{session.topic_title}</h1></div>
    <WhoAmI actor={actor} />
    <ConversationClient initial={JSON.parse(JSON.stringify(session))} caps={caps} />
  </main>;
}
