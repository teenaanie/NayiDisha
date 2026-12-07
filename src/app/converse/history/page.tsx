import Link from 'next/link';
import { countMySessions, listMySessions, nudgeWaitingAssessments } from '@/modules/conversation';
import { fmtDateTime } from '@/lib/clock';
import { Pill } from '../../ui';
import { fmtMinutes, NotALearner, SignInFirst, withActor } from '../shared';
export const dynamic = 'force-dynamic';

const STATE: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' | 'info' | 'mute' }> = {
  active: { label: 'In progress', tone: 'info' }, completed: { label: 'Preparing your report', tone: 'warn' }, evaluating: { label: 'Preparing your report', tone: 'warn' },
  reported: { label: 'Report ready', tone: 'ok' }, evaluation_failed: { label: 'Report delayed', tone: 'bad' }, abandoned: { label: 'Ended early', tone: 'mute' },
};
const PAGE = 10;

/** Every conversation the signed-in person has had, a page at a time. Only their own: the list is keyed to them. */
export default async function MyConversations({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const actor = await withActor();
  if (!actor) return <SignInFirst />;
  if (!actor.roles.includes('learner')) return <NotALearner actor={actor} />;
  const total = await countMySessions(actor);
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const pageNo = Math.min(Math.max(1, Number((await searchParams).page) || 1), pages);
  const sessions = await listMySessions(actor, { limit: PAGE, offset: (pageNo - 1) * PAGE });
  await nudgeWaitingAssessments(actor.tenant_id);
  const href = (n: number) => (n === 1 ? '/converse/history' : `/converse/history?page=${n}`);
  return <main className="page">
    <div className="page-head"><h1>My conversations</h1><p>{total === 0 ? 'Your conversations and their reports will appear here.' : `${total} ${total === 1 ? 'conversation' : 'conversations'}, newest first.`}</p></div>
    {sessions.length === 0 ? <p className="muted">You have not had a conversation yet. <Link href="/converse">Start one</Link>.</p> : <div className="card"><div className="card-body tight tblwrap"><table>
      <thead><tr><th>Topic</th><th>When</th><th>Length</th><th>Status</th><th></th></tr></thead>
      <tbody>{sessions.map((s) => { const st = (s.report_state === 'insufficient' ? { label: 'Too short to score', tone: 'warn' as const } : STATE[s.state]) ?? { label: s.state, tone: 'mute' as const }; return <tr key={s.session_id}>
        <td>{s.topic_title}</td><td>{fmtDateTime(s.started_at)}</td><td>{s.state === 'active' ? '—' : fmtMinutes(s.elapsed_ms)}</td><td><Pill tone={st.tone}>{st.label}</Pill></td>
        <td>{s.state === 'active' ? <Link href={`/converse/s/${s.session_id}`}>Continue</Link> : s.state === 'abandoned' ? null : <Link href={`/converse/s/${s.session_id}/report`}>{s.report_state === 'insufficient' ? 'See what to try next' : 'Open report'}</Link>}</td></tr>; })}</tbody>
    </table></div></div>}
    {pages > 1 && <nav className="btnrow mt" aria-label="Pages of conversations">
      {pageNo > 1 ? <Link className="btn btn-sm" href={href(pageNo - 1)} rel="prev">← Newer</Link> : <span />}
      <span className="small muted">Page {pageNo} of {pages}</span>
      {pageNo < pages ? <Link className="btn btn-sm" href={href(pageNo + 1)} rel="next">Older →</Link> : <span />}
    </nav>}
  </main>;
}
