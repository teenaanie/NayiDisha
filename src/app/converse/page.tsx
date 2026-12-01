import Link from 'next/link';
import { listMySessions, listTopics, pauseState, PAUSED_MESSAGE, practiceAllowance } from '@/modules/conversation';
import { fmtDateTime } from '@/lib/clock';
import { Pill } from '../ui';
import { PracticeBar } from './practice-bar';
import { fmtMinutes, NotALearner, SignInFirst, WhoAmI, withActor } from './shared';
export const dynamic = 'force-dynamic';

const STATE: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' | 'info' | 'mute' }> = {
  active: { label: 'In progress', tone: 'info' }, completed: { label: 'Preparing your report', tone: 'warn' }, evaluating: { label: 'Preparing your report', tone: 'warn' },
  reported: { label: 'Report ready', tone: 'ok' }, evaluation_failed: { label: 'Report delayed', tone: 'bad' }, abandoned: { label: 'Ended early', tone: 'mute' },
};

export default async function ConverseHome() {
  const actor = await withActor();
  if (!actor) return <SignInFirst />;
  if (!actor.roles.includes('learner')) return <NotALearner actor={actor} />;
  const [topics, sessions, pause, allowance] = await Promise.all([listTopics(actor), listMySessions(actor), pauseState(actor.tenant_id), practiceAllowance(actor)]);
  const noneLeft = !!allowance && allowance.left <= 0;
  const byCategory = new Map<string, typeof topics>();
  for (const t of topics) byCategory.set(t.category, [...(byCategory.get(t.category) ?? []), t]);
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">Speak English with confidence</div><h1>Conversation practice</h1>
      <p>Have a real conversation of about 15 minutes with an AI partner on a topic you choose. Afterwards you get a report: what went well, what to work on, and words to try next time.</p></div>
    {allowance ? <PracticeBar email={allowance.email} left={allowance.left} limit={allowance.limit} /> : <WhoAmI actor={actor} />}
    {pause.paused && <div className="note warn mb" role="status"><strong>Conversation practice is paused.</strong> {PAUSED_MESSAGE}{pause.note ? <> {pause.note}</> : null}</div>}
    {(actor.roles.includes('manager') || actor.roles.includes('operator')) && <p className="small"><Link href="/converse/team">See your team&apos;s conversations →</Link></p>}
    {(actor.roles.includes('reviewer') || actor.roles.includes('operator')) && <p className="small"><Link href="/converse/grade">Conversations to grade →</Link></p>}
    {topics.length === 0 && <p className="muted">No topics are published yet.</p>}
    {[...byCategory.entries()].map(([category, list]) => <section className="cv-section" key={category} aria-label={category}>
      <h2>{category}</h2>
      <div className="grid g2">{list.map((t) => <article className="card" key={t.topic_id}><div className="card-body cv-topic">
        <h3>{t.title}</h3>
        <div className="tags"><Pill tone="info">{t.level_min === t.level_max ? t.level_min : `${t.level_min}–${t.level_max}`}</Pill><Pill>{t.target_minutes} min</Pill></div>
        <p>{t.summary}</p>
        <div className="btnrow">{noneLeft ? <span className="small muted">No practice conversations left</span> : <Link className="btn btn-primary" href={`/converse/t/${t.topic_id}`} aria-label={`Start ${t.title}`}>Start</Link>}</div>
      </div></article>)}</div>
    </section>)}
    <section className="cv-section" aria-label="My conversations">
      <h2>My conversations</h2>
      {sessions.length === 0 ? <p className="muted">You have not had a conversation yet.</p> : <div className="card"><div className="card-body tight tblwrap"><table>
        <thead><tr><th>Topic</th><th>When</th><th>Length</th><th>Status</th><th></th></tr></thead>
        <tbody>{sessions.map((s) => { const st = STATE[s.state] ?? { label: s.state, tone: 'mute' as const }; return <tr key={s.session_id}>
          <td>{s.topic_title}</td><td>{fmtDateTime(s.started_at)}</td><td>{s.state === 'active' ? '—' : fmtMinutes(s.elapsed_ms)}</td><td><Pill tone={st.tone}>{st.label}</Pill></td>
          <td>{s.state === 'active' ? <Link href={`/converse/s/${s.session_id}`}>Continue</Link> : s.state === 'abandoned' ? null : <Link href={`/converse/s/${s.session_id}/report`}>Open report</Link>}</td></tr>; })}</tbody>
      </table></div></div>}
    </section>
  </main>;
}
