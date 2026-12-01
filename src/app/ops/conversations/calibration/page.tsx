import Link from 'next/link';
import { calibrationReport, gradingQueue } from '@/modules/conversation';
import { Pill } from '../../../ui';
import { opsActor } from '../auth';
import { ConversationsNav } from '../nav';
export const dynamic = 'force-dynamic';

const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n * 100)}%`);

export default async function Calibration() {
  const actor = await opsActor();
  const [cal, queue] = await Promise.all([calibrationReport(actor), gradingQueue(actor)]);
  const t = cal.targets;
  const todo = queue.filter((q) => !q.graded_by_me);
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">Conversation coach</div><h1>Calibration</h1>
      <p>Is the AI scoring like a teacher would? Teachers grade finished conversations <strong>without seeing the AI&apos;s scores</strong>; this page then compares the two. Until the targets below are met, treat the level shown to learners as a draft.</p></div>
    <ConversationsNav current="calibration" />

    <section className="card mb"><div className="card-head"><h2>Waiting for your grade</h2><span className="small muted">{todo.length} conversation{todo.length === 1 ? '' : 's'} you have not graded</span></div><div className="card-body tight">
      {queue.length === 0 ? <p className="muted" style={{ padding: 16 }}>No scored conversations yet.</p> : <div className="tblwrap"><table>
        <thead><tr><th>Topic</th><th>When</th><th className="num">Answers</th><th className="num">Teachers so far</th><th /></tr></thead>
        <tbody>{queue.slice(0, 30).map((q) => <tr key={q.session_id}><td>{q.topic_title}</td><td>{new Date(q.started_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}</td>
          <td className="num">{q.learner_turns}</td><td className="num">{q.grades}</td><td><Link className="btn btn-sm" href={`/converse/grade/${q.session_id}`}>{q.graded_by_me ? 'Revise my grade' : 'Grade'}</Link></td></tr>)}</tbody>
      </table></div>}
    </div></section>

    <section className="card mb"><div className="card-head"><h2>Targets</h2><span className="small muted">proposed; the owner can change them</span></div><div className="card-body">
      <ul className="small"><li>At least <strong>{t.min_conversations}</strong> conversations graded, and at least <strong>{t.min_double_graded}</strong> graded by two or more teachers.</li>
        <li>The AI&apos;s band matches the teachers&apos; on at least <strong>{pct(t.band_agreement)}</strong> of conversations.</li>
        <li>On every skill the AI is within one point of the teachers on at least <strong>{pct(t.within_one)}</strong>, and its average error is no more than <strong>{t.max_mean_error}</strong> points either way.</li></ul>
      <a className="btn btn-sm" href="/ops/conversations/calibration/export">Download the comparison (CSV)</a>
    </div></section>

    {cal.groups.length === 0 && <div className="note">No conversation has been graded yet. Use the list above to grade the first ones.</div>}
    {cal.groups.map((g) => <section className="card mb" key={g.rubric_version}><div className="card-head"><h2>Rubric {g.rubric_version}</h2><Pill tone={g.verdict.ready ? 'ok' : 'warn'}>{g.verdict.ready ? 'targets met' : 'not ready'}</Pill></div><div className="card-body">
      <p className="small muted">Graded by {g.graders} grader account{g.graders === 1 ? '' : 's'}. For teachers to grade blind they should sign in with the reviewer role only: the pages that show the AI&apos;s scores need the operator role.</p>
      <div className="cv-tiles mb">
        <div className="card stat"><div className="k">Conversations graded</div><div className="v">{g.conversations}</div><div className="d">{g.double_graded} by two or more teachers</div></div>
        <div className="card stat"><div className="k">Band agreement</div><div className="v">{pct(g.band_agreement)}</div><div className="d">AI band equals the teachers&apos; band</div></div>
        <div className="card stat"><div className="k">Average difference</div><div className="v">{g.mean_percent_error === null ? '—' : `${g.mean_percent_error > 0 ? '+' : ''}${g.mean_percent_error}`}</div><div className="d">points; positive = the AI is more generous</div></div>
        <div className="card stat"><div className="k">Teachers with each other</div><div className="v">{pct(g.grader_band_agreement)}</div><div className="d">same band, where two teachers graded</div></div>
      </div>
      {g.verdict.reasons.length > 0 && <div className="note warn mb"><strong>Not yet:</strong><ul>{g.verdict.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul></div>}
      <h3>By skill</h3><div className="tblwrap"><table>
        <thead><tr><th>Skill</th><th className="num">Conversations</th><th className="num">Average error</th><th className="num">Average size of error</th><th className="num">Within one point</th><th className="num">Teachers agree within one</th></tr></thead>
        <tbody>{g.dimensions.map((d) => <tr key={d.id}><td>{d.name}</td><td className="num">{d.n}</td><td className="num">{d.mean_error > 0 ? '+' : ''}{d.mean_error}</td><td className="num">{d.mean_abs_error}</td><td className="num">{pct(d.within_one)}</td><td className="num">{pct(d.grader_within_one)}</td></tr>)}</tbody>
      </table></div>
      <h3 className="mt">Conversation by conversation</h3><div className="tblwrap"><table>
        <thead><tr><th>Learner</th><th>Topic</th><th className="num">AI</th><th className="num">Teachers</th><th className="num">Difference</th><th>Same band</th><th /></tr></thead>
        <tbody>{g.rows.map((r) => <tr key={r.session_id}><td>{r.learner}</td><td>{r.topic}</td><td className="num">{r.ai_percent}% <span className="small muted">{r.ai_band}</span></td><td className="num">{r.human_percent}% <span className="small muted">{r.human_band} · {r.graders} teacher{r.graders === 1 ? '' : 's'}</span></td>
          <td className="num">{r.difference > 0 ? '+' : ''}{r.difference}</td><td>{r.band_match ? <Pill tone="ok">yes</Pill> : <Pill tone="warn">no</Pill>}</td><td><Link href={`/ops/conversations/${r.session_id}`}>Open</Link></td></tr>)}</tbody>
      </table></div>
    </div></section>)}
  </main>;
}
