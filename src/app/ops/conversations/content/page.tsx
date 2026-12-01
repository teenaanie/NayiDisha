import { listRubricVersions, listTopicVersions } from '@/modules/conversation';
import { opsActor } from '../auth';
import { ConversationsNav } from '../nav';
import { ContentAdmin } from './content-client';
export const dynamic = 'force-dynamic';

export default async function ConversationContent() {
  const actor = await opsActor();
  const [topics, rubrics] = await Promise.all([listTopicVersions(actor), listRubricVersions(actor)]);
  const flags = { canAuthor: actor.roles.includes('author'), canReview: actor.roles.includes('reviewer') };
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">Conversation coach</div><h1>Topics and rubric</h1>
      <p>The subject matter and the scoring rules, as versioned content. A new version is pasted in as JSON, checked, submitted, and published by a different person. A published version never changes: to change it, publish a newer one. Conversations keep the version they started under.</p></div>
    <ConversationsNav current="content" />
    <div className="note small mb">You are acting as <strong>{actor.display_name}</strong> ({actor.roles.filter((r) => ['author', 'reviewer', 'operator'].includes(r)).join(', ')}). The person who submits a version cannot publish it themselves; switch account under Demo identities to review.</div>
    <ContentAdmin kind="topic" title="Topics" rows={JSON.parse(JSON.stringify(topics))} {...flags} />
    <ContentAdmin kind="rubric" title="Rubric" rows={JSON.parse(JSON.stringify(rubrics))} {...flags} />
  </main>;
}
