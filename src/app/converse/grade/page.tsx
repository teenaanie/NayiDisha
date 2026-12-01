import Link from 'next/link';
import { gradingQueue } from '@/modules/conversation';
import { SignInFirst, WhoAmI, withActor } from '../shared';
export const dynamic = 'force-dynamic';

/**
 * Conversations waiting for a teacher's grade. Nothing the AI said about a conversation appears here or on the grading
 * page, and a grader with only the reviewer role cannot open the pages that show it: grading is blind by construction.
 */
export default async function GradeQueue() {
  const actor = await withActor();
  if (!actor) return <SignInFirst />;
  if (!actor.roles.includes('reviewer') && !actor.roles.includes('operator')) return <main className="page"><div className="page-head"><h1>Grading</h1><p>This page is for teachers who grade conversations (the reviewer role).</p></div><WhoAmI actor={actor} /></main>;
  const queue = await gradingQueue(actor);
  const todo = queue.filter((q) => !q.graded_by_me);
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">Teachers</div><h1>Conversations to grade</h1>
      <p>Read a finished conversation and score each skill from 1 to 5. <strong>You will not see the AI&apos;s scores or the learner&apos;s name</strong>, so your judgement is your own. Your grades are used to check whether the AI scores the way a teacher would.</p></div>
    <WhoAmI actor={actor} />
    <section className="card"><div className="card-head"><h2>Waiting for you</h2><span className="small muted">{todo.length} not graded by you yet</span></div><div className="card-body tight">
      {queue.length === 0 ? <p className="muted" style={{ padding: 16 }}>There are no finished, scored conversations to grade yet.</p> : <div className="tblwrap"><table>
        <thead><tr><th>Topic</th><th>When</th><th className="num">Answers</th><th className="num">Teachers so far</th><th /></tr></thead>
        <tbody>{queue.slice(0, 50).map((q) => <tr key={q.session_id}><td>{q.topic_title}</td><td>{new Date(q.started_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}</td>
          <td className="num">{q.learner_turns}</td><td className="num">{q.grades}</td><td><Link className="btn btn-sm" href={`/converse/grade/${q.session_id}`}>{q.graded_by_me ? 'Revise my grade' : 'Grade'}</Link></td></tr>)}</tbody>
      </table></div>}
    </div></section>
  </main>;
}
