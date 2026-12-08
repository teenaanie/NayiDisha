import Link from 'next/link';
import { fmtDateTime } from '@/lib/clock';
import { Pill } from '../../../../ui';
import { opsActor } from '../../../conversations/auth';
import { dollars, rupees } from '../../../conversations/format';
import { operatorQuizAttempt, sessionCost } from '@/modules/hinditutor';
import { HindiNav } from '../../nav';
import { LiveRefresh } from '../../live-refresh';
export const dynamic = 'force-dynamic';

const TONE = { got: 'ok', part: 'warn', not_yet: 'bad', talked: 'info', skipped: 'mute' } as const;

/** One quiz attempt for operations: every answer in order, how it was marked, whether the model was asked, and what it cost. */
export default async function MonitorQuiz({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await opsActor();
  let data;
  try { data = await Promise.all([operatorQuizAttempt(actor, id), sessionCost(actor, id)]); }
  catch { return <main className="page"><div className="page-head"><h1>Quiz attempt not found</h1><p><Link href="/ops/hinditutor/quiz">Back to the quizzes</Link></p></div></main>; }
  const [a, cost] = data;
  const live = a.state === 'active';
  const ask = new Map(a.questions.map((q) => [q.id, q.ask]));
  const f = a.summary.first_pass;
  return <main className="page">
    {live && <LiveRefresh />}
    <div className="page-head"><div className="nd-section-kicker">Hindi Tutor quiz</div><h1>{a.child} · {a.title}</h1>
      <p>Parent {a.parent_email} · started {fmtDateTime(a.started_at)} · {live ? <><Pill tone="info">Live</Pill> this page updates by itself</> : a.state === 'completed' ? 'finished' : 'ended early'} · engine {a.engine_version}</p></div>
    <HindiNav current="quiz" />
    <section className="card mb"><div className="card-head"><h2>First time through</h2></div><div className="card-body"><p>{f.got} fully right, {f.part} part right, {f.not_yet} not yet{f.talked ? `, ${f.talked} shared` : ''}. {a.summary.to_revisit.length} to revisit.</p></div></section>
    <section className="card mb"><div className="card-head"><h2>Every answer, in order</h2><span className="small muted">&ldquo;model asked&rdquo; means the code did not grade it right, so the AI looked for missed ideas</span></div><div className="card-body tight tblwrap"><table>
      <thead><tr><th className="num">#</th><th>Question</th><th>She said</th><th>How</th><th>Marked</th><th>Model asked</th></tr></thead>
      <tbody>{a.answers.length === 0 ? <tr><td colSpan={6} className="muted">No answers yet.</td></tr> : a.answers.map((x) => <tr key={x.sequence}>
        <td className="num">{x.sequence}</td><td className="small">{ask.get(x.question_id)?.english ?? x.question_id}{x.round === 1 ? ' (second go)' : ''}</td><td lang="hi">{x.text || '—'}</td>
        <td className="small">{x.input_mode}{x.speech_provider ? ` · ${x.speech_provider}` : ''}</td><td><Pill tone={TONE[x.status as keyof typeof TONE] ?? 'mute'}>{x.status}</Pill></td><td className="small">{x.model_used ? 'yes' : 'no'}</td></tr>)}</tbody>
    </table></div></section>
    <section className="card mb"><div className="card-head"><h2>What it cost</h2><span className="small muted">at ₹{cost.usd_inr} to the dollar</span></div><div className="card-body">
      <p>{rupees(cost.live_cost_usd)} <span className="muted small">{dollars(cost.live_cost_usd)}</span> over {cost.calls.length} AI call{cost.calls.length === 1 ? '' : 's'}{cost.failed_calls ? `, ${cost.failed_calls} failed` : ''}.</p>
      {cost.unpriced_calls > 0 && <div className="note mb small">{cost.unpriced_calls} call{cost.unpriced_calls === 1 ? '' : 's'} had no price, so this is an undercount.</div>}
    </div></section>
  </main>;
}
