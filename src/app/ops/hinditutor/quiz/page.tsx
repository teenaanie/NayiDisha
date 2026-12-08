import Link from 'next/link';
import { fmtDateTime } from '@/lib/clock';
import { Pill } from '../../../ui';
import { opsActor } from '../../conversations/auth';
import { dollars, rupees } from '../../conversations/format';
import { costBySession, listAllQuizAttempts, quizVersions } from '@/modules/hinditutor';
import { HindiNav } from '../nav';
export const dynamic = 'force-dynamic';

/** The lesson quizzes for operations: what is published, and every attempt with how it went and what it cost. */
export default async function QuizOps() {
  const actor = await opsActor();
  const [attempts, versions] = await Promise.all([listAllQuizAttempts(actor, 60), quizVersions(actor)]);
  const costs = await costBySession(actor, attempts.map((a) => a.id));
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">Operations</div><h1>Lesson quizzes</h1>
      <p>Quizzes on school lessons. Every attempt shows what she said and how each answer was marked. The quiz content is read-only here: it changes only as a new reviewed version.</p></div>
    <HindiNav current="quiz" />
    <section className="card mb"><div className="card-head"><h2>Quiz versions</h2></div><div className="card-body tight tblwrap"><table>
      <thead><tr><th>Quiz</th><th>Version</th><th>Status</th><th className="num">Questions</th></tr></thead>
      <tbody>{versions.length === 0 ? <tr><td colSpan={4} className="muted">No quiz has been added yet.</td></tr> : versions.map((v) => <tr key={v.id}><td>{v.title}</td><td>{v.version}</td><td><Pill tone={v.status === 'published' ? 'ok' : 'mute'}>{v.status}</Pill></td><td className="num">{v.questions}</td></tr>)}</tbody>
    </table></div></section>
    <section className="card mb"><div className="card-head"><h2>Attempts</h2><span className="small muted">newest first</span></div><div className="card-body tight tblwrap"><table>
      <thead><tr><th>Child</th><th>Parent</th><th>Quiz</th><th>Started</th><th>Status</th><th className="num">Answers</th><th>First time through</th><th className="num">Live cost</th><th></th></tr></thead>
      <tbody>{attempts.length === 0 ? <tr><td colSpan={9} className="muted">No quiz attempts yet.</td></tr> : attempts.map((a) => { const c = costs.get(a.id); const f = a.summary?.first_pass; return <tr key={a.id}>
        <td>{a.child}</td><td className="small">{a.parent_email}</td><td>{a.title}</td><td className="small">{fmtDateTime(a.started_at)}</td>
        <td><Pill tone={a.state === 'completed' ? 'ok' : a.state === 'active' ? 'info' : 'mute'}>{a.state === 'active' ? 'Live' : a.state === 'completed' ? 'Finished' : 'Ended early'}</Pill></td>
        <td className="num">{a.answers}</td><td className="small">{f ? `${f.got} right · ${f.part} part · ${f.not_yet} not yet` : '—'}</td>
        <td className="num">{c === undefined || c === null ? '—' : <>{rupees(c)} <span className="muted small">{dollars(c)}</span></>}</td><td><Link href={`/ops/hinditutor/quiz/${a.id}`}>Open</Link></td></tr>; })}</tbody>
    </table></div></section>
  </main>;
}
