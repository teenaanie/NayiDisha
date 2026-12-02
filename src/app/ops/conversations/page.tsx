import Link from 'next/link';
import { aiMode, listConversations, nudgeWaitingAssessments, listTopics, pauseState, teamSummary, visibleTeams } from '@/modules/conversation';
import { fmtDateTime } from '@/lib/clock';
import { Pill } from '../../ui';
import { fmtMinutes } from '../../converse/shared';
import { opsActor } from './auth';
import { ConversationsNav } from './nav';
import { PauseControl } from './pause-control';
export const dynamic = 'force-dynamic';

const STATE: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' | 'info' | 'mute' }> = {
  ready: { label: 'Report ready', tone: 'ok' }, insufficient: { label: 'Too short', tone: 'warn' }, pending: { label: 'Preparing', tone: 'warn' },
  failed: { label: 'Assessment failed', tone: 'bad' }, in_progress: { label: 'In progress', tone: 'info' }, ended_early: { label: 'Ended early', tone: 'mute' },
};
const PAGE = 30;
type Q = { team?: string; state?: string; topic?: string; q?: string; from?: string; to?: string; days?: string; page?: string };

export default async function Conversations({ searchParams }: { searchParams: Promise<Q> }) {
  const actor = await opsActor();
  const q = await searchParams;
  await nudgeWaitingAssessments(actor.tenant_id);
  const teams = await visibleTeams(actor);
  const teamId = q.team && teams.some((t) => t.id === q.team) ? q.team : null;
  const days = ['7', '30', '90'].includes(q.days ?? '') ? Number(q.days) : 30;
  const pageNo = Math.max(1, Number(q.page) || 1);
  const [pause, summary, list, topics] = await Promise.all([
    pauseState(actor.tenant_id),
    teamSummary(actor, teamId, days),
    listConversations(actor, { team_id: teamId ?? undefined, state: q.state, topic_id: q.topic, q: q.q, from: q.from, to: q.to, limit: PAGE, offset: (pageNo - 1) * PAGE }),
    listTopics(actor),
  ]);
  const href = (over: Partial<Q>) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries({ ...q, ...over })) if (v) p.set(k, String(v)); return `/ops/conversations?${p}`; };
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">Conversation coach</div><h1>Conversations</h1><p>Every learner&apos;s conversation practice in the tenant: open one to read the transcript, the report, how each reply was made, and what it cost.</p></div>
    <ConversationsNav current="overview" />
    {aiMode().mock && <div className="note warn mb" role="status"><strong>The AI here is the offline mock.</strong> Partner replies are scripted from the topic pack and scores come from simple rules on the speaking measurements. That is right for testing and wrong for learners. Set <code>RP_PROVIDER=openai_compatible</code> with the model settings before real use.</div>}
    <PauseControl paused={pause.paused} note={pause.note} />
    <nav className="btnrow mb" aria-label="Team"><Link className={'btn btn-sm' + (!teamId ? ' btn-primary' : '')} href={href({ team: undefined, page: undefined })}>All teams</Link>
      {teams.map((t) => <Link key={t.id} className={'btn btn-sm' + (t.id === teamId ? ' btn-primary' : '')} href={href({ team: t.id, page: undefined })}>{t.name}</Link>)}
      <span className="small muted"> · </span>{[7, 30, 90].map((d) => <Link key={d} className={'btn btn-sm' + (d === days ? ' btn-primary' : '')} href={href({ days: String(d) })}>{d} days</Link>)}</nav>
    {summary.rubric_versions.length > 1 && <div className="note warn mb small" role="status">These averages mix results scored under {summary.rubric_versions.length} rubric versions ({summary.rubric_versions.join(', ')}), so they are not strictly comparable.</div>}
    <div className="cv-tiles mb">
      <div className="card stat"><div className="k">Conversations</div><div className="v">{summary.started}</div><div className="d">{summary.learners_active} learners · last {days} days</div></div>
      <div className="card stat"><div className="k">Reports ready</div><div className="v">{summary.reported}</div><div className="d">{summary.too_short} too short · {summary.waiting_or_failed} waiting or failed</div></div>
      <div className="card stat"><div className="k">Average result</div><div className="v">{summary.average_percent === null ? '—' : `${summary.average_percent}%`}</div><div className="d">{summary.band_counts.map((b) => `${b.count} × ${b.label}`).join(' · ') || 'nothing scored yet'}</div></div>
      <div className="card stat"><div className="k">Lines flagged</div><div className="v">{summary.flagged_lines}</div><div className="d">{summary.abandoned} ended early</div></div>
    </div>
    <section className="card"><div className="card-head"><h2>All conversations</h2></div>
      <form method="get" className="card-body" aria-label="Filter conversations">
        {teamId && <input type="hidden" name="team" value={teamId} />}<input type="hidden" name="days" value={days} />
        <div className="btnrow">
          <label className="small">Learner<br /><input type="search" name="q" defaultValue={q.q ?? ''} placeholder="Name" maxLength={40} /></label>
          <label className="small">Topic<br /><select name="topic" defaultValue={q.topic ?? ''}><option value="">All</option>{topics.map((t) => <option key={t.topic_id} value={t.topic_id}>{t.title}</option>)}</select></label>
          <label className="small">Status<br /><select name="state" defaultValue={q.state ?? ''}><option value="">All</option>{[['active', 'In progress'], ['reported', 'Reported'], ['evaluation_failed', 'Assessment failed'], ['abandoned', 'Ended early']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label className="small">From<br /><input type="date" name="from" defaultValue={q.from ?? ''} /></label>
          <label className="small">To<br /><input type="date" name="to" defaultValue={q.to ?? ''} /></label>
          <button className="btn btn-primary" type="submit">Filter</button>
        </div>
      </form>
      {list.items.length === 0 ? <p className="muted" style={{ padding: '0 16px 16px' }}>No conversations match.</p> : <div className="tblwrap"><table>
        <thead><tr><th>Learner</th><th>Topic</th><th>When</th><th>Length</th><th className="num">Result</th><th>Status</th><th className="num">Flagged</th><th className="num">Fallbacks</th></tr></thead>
        <tbody>{list.items.map((c) => { const st = STATE[c.report_state]; return <tr key={c.session_id}>
          <td><Link href={`/ops/conversations/${c.session_id}`}>{c.learner_name}</Link><div className="small muted">{c.teams.join(', ') || 'no team'}</div></td><td>{c.topic_title}</td><td>{fmtDateTime(c.started_at)}</td>
          <td>{c.state === 'active' ? '—' : fmtMinutes(c.elapsed_ms)}</td><td className="num">{c.percent !== null ? `${c.percent}% · ${c.band_label}` : '—'}</td>
          <td><Pill tone={st.tone}>{st.label}</Pill></td><td className="num">{c.flagged_lines || '—'}</td><td className="num">{c.fallback_replies ? <Pill tone="bad">{c.fallback_replies}</Pill> : '—'}</td></tr>; })}</tbody>
      </table></div>}
      <div className="btnrow" style={{ padding: 16 }}>
        {pageNo > 1 && <Link className="btn btn-sm" href={href({ page: String(pageNo - 1) })}>← Newer</Link>}
        {list.has_more && <Link className="btn btn-sm" href={href({ page: String(pageNo + 1) })}>Older →</Link>}
      </div>
    </section>
  </main>;
}
