import Link from 'next/link';
import { conversationCost, getReport, getSession, gradesFor, operatorTrace } from '@/modules/conversation';
import { fmtDateTime } from '@/lib/clock';
import { Pill } from '../../../ui';
import { ReportView } from '../../../converse/s/[id]/report/report-view';
import { TranscriptView } from '../../../converse/transcript-view';
import { fmtMinutes } from '../../../converse/shared';
import { opsActor } from '../auth';
import { ConversationsNav } from '../nav';
import { dollars, int, rupees } from '../format';
import { RetryButton, TipsButton } from './retry-button';
import { ReportPoller, TipsPoller } from '../../../converse/s/[id]/report/report-poller';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;   // "Retry the assessment" runs the assessment after the response, and a real model can take a while

export default async function ConversationDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await opsActor();
  let data;
  try { data = await Promise.all([getSession(actor, id), getReport(actor, id), operatorTrace(actor, id), conversationCost(actor, id), gradesFor(actor, id)]); }
  catch { return <main className="page"><div className="page-head"><h1>Conversation not found</h1><p><Link href="/ops/conversations">Back to conversations</Link></p></div></main>; }
  const [s, r, trace, cost, grades] = data;
  const evalFailed = s.state === 'evaluation_failed';
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">Conversation coach</div><h1>{s.learner_name ?? 'Learner'} · {s.topic_title}</h1>
      <p>Started {fmtDateTime(s.started_at)} · {s.state === 'active' ? 'in progress' : fmtMinutes(s.elapsed_ms)} · {s.learner_turn_count} answers · topic v{s.topic_version}{trace.rubric_version ? ` · rubric v${trace.rubric_version}` : ''}</p></div>
    <ConversationsNav current="overview" />
    <p className="small"><Link href="/ops/conversations">← All conversations</Link></p>

    {r.report_status === 'failed' && <div className="note warn mb" role="alert"><strong>The assessment failed.</strong> {'error' in r && r.error ? String(r.error) : ''} <RetryButton sessionId={id} /></div>}
    {r.report_status === 'pending' && <div className="note mb" role="status">The report is still being prepared. This page updates by itself.<ReportPoller id={id} /></div>}
    {r.report_status === 'not_finished' && <div className="note mb">This conversation has not been finished.</div>}
    {r.report && <ReportView report={JSON.parse(JSON.stringify(r.report))} history={r.history.map((h) => ({ ...h, date: fmtDateTime(h.date) }))} />}

    {'tips_pending' in r && r.tips_pending && <TipsPoller id={id} />}
    {r.report?.status === 'ready' && !r.report.turn_tips && !('tips_pending' in r && r.tips_pending) && <div className="note mb small">{r.report.tips_state === 'failed' ? 'The sentence tips could not be made. ' : 'This report has no sentence tips. '}<TipsButton sessionId={id} /></div>}
    <section className="card mb"><div className="card-head"><h2>The conversation</h2><span className="small muted">How each partner reply was made is shown beside it.</span></div><div className="card-body tight">
      <TranscriptView turns={JSON.parse(JSON.stringify(s.transcript))} partnerName={s.partner_name} learnerName={s.learner_name} tips={r.report?.turn_tips} tipsPending={'tips_pending' in r && r.tips_pending} trace={trace.turns.map((t) => ({ sequence: t.sequence, origin: t.origin, move: t.move, phase: t.phase, model: t.model, latency_ms: t.latency_ms }))} />
    </div></section>

    <section className="card mb" aria-label="Teachers' grades"><div className="card-head"><h2>Teachers&apos; grades</h2><Link className="btn btn-sm" href={`/converse/grade/${id}`}>Grade blind</Link></div><div className="card-body tight">
      {grades.length === 0 ? <p className="muted" style={{ padding: 16 }}>No teacher has graded this conversation yet.</p> : <div className="tblwrap"><table>
        <thead><tr><th>Teacher</th><th className="num">Result</th>{r.report?.dimensions?.map((d) => <th key={d.id} className="num">{d.name}</th>)}<th>Note</th></tr></thead>
        <tbody>{r.report?.result && <tr><td><strong>The AI</strong></td><td className="num">{r.report.result.percent}%</td>{r.report.dimensions!.map((d) => <td key={d.id} className="num">{d.score}</td>)}<td className="small muted">{r.report.result.band_label}</td></tr>}
          {grades.map((g, i) => <tr key={i}><td>{g.grader}</td><td className="num">{g.percent}%</td>{r.report?.dimensions?.map((d) => <td key={d.id} className="num">{g.scores[d.id]}</td>)}<td className="small">{g.note ?? '—'} <span className="muted">{g.band_label}</span></td></tr>)}</tbody>
      </table></div>}
    </div></section>

    <section className="card mb"><div className="card-head"><h2>How it was assessed</h2><span className="small muted">prompts {trace.prompt_version} · engine {trace.engine_version}</span></div><div className="card-body tight">
      {trace.evaluations.length === 0 ? <p className="muted" style={{ padding: 16 }}>No assessment has run yet.</p> : <div className="tblwrap"><table>
        <thead><tr><th className="num">Attempt</th><th>Status</th><th>Rubric</th><th>Prompt</th><th>Model</th><th className="num">Model tries</th><th className="num">Findings dropped</th><th>When</th><th>Error</th></tr></thead>
        <tbody>{trace.evaluations.map((e) => <tr key={e.attempt}><td className="num">{e.attempt}</td>
          <td><Pill tone={e.status === 'succeeded' ? 'ok' : e.status === 'failed' ? 'bad' : e.status === 'insufficient' ? 'warn' : 'info'}>{e.status}</Pill></td>
          <td className="small">{e.rubric_version ?? '—'}</td><td className="small">{e.prompt_version ?? '—'}</td><td className="small">{e.provider ? `${e.provider} · ${e.model}` : '—'}</td>
          <td className="num">{e.model_attempts}</td><td className="num">{e.dropped_findings}</td><td className="small">{fmtDateTime(e.completed_at ?? e.created_at)}</td><td className="small">{e.error ?? '—'}</td></tr>)}</tbody>
      </table></div>}
    </div></section>

    <section className="card mb"><div className="card-head"><h2>Cost</h2><span className="small muted">at ₹88 to the dollar · live spend is what this conversation cost; retries and tests are shown apart</span></div><div className="card-body">
      <div className="cv-tiles mb">
        <div className="card stat"><div className="k">Live cost</div><div className="v">{rupees(cost.live_cost_usd)}</div><div className="d">{dollars(cost.live_cost_usd)}</div></div>
        <div className="card stat"><div className="k">Per minute</div><div className="v">{cost.live_cost_per_minute_usd === null ? '—' : rupees(cost.live_cost_per_minute_usd)}</div><div className="d">over {Math.round(cost.minutes * 10) / 10} min</div></div>
        <div className="card stat"><div className="k">Retries and tests</div><div className="v">{rupees(cost.other_cost_usd)}</div><div className="d">{dollars(cost.other_cost_usd)}</div></div>
      </div>
      {cost.unpriced_calls > 0 && <div className="note mb small">{cost.unpriced_calls} call{cost.unpriced_calls === 1 ? '' : 's'} had no price in the price list, so the figures are an undercount.</div>}
      {cost.lines.length === 0 ? <p className="muted">No AI calls were recorded for this conversation (the offline mock does not call a provider).</p> : <div className="tblwrap"><table>
        <thead><tr><th>Job</th><th>Model</th><th>Purpose</th><th className="num">Calls</th><th className="num">In / cached / out</th><th className="num">Cost</th></tr></thead>
        <tbody>{cost.lines.map((l, i) => <tr key={i}><td>{l.label}{l.failed > 0 && <> <Pill tone="bad">{l.failed} failed</Pill></>}</td><td className="small">{l.provider} · {l.model}</td><td><Pill tone={l.purpose === 'live' ? 'ok' : 'mute'}>{l.purpose}</Pill></td>
          <td className="num">{l.calls}</td><td className="num">{l.characters ? `${int(l.characters)} chars` : l.audio_seconds ? `${Math.round(l.audio_seconds)}s audio` : `${int(l.input_tokens)} / ${int(l.cached_tokens)} / ${int(l.output_tokens)}`}</td>
          <td className="num">{l.unpriced_calls ? <Pill tone="warn">no price</Pill> : <>{rupees(l.cost_usd)} <span className="muted small">{dollars(l.cost_usd)}</span></>}</td></tr>)}</tbody>
      </table></div>}
    </div></section>
  </main>;
}
