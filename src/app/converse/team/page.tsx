import Link from 'next/link';
import { listConversations, listTopics, teamSummary, visibleTeams } from '@/modules/conversation';
import { fmtDateTime } from '@/lib/clock';
import { Pill } from '../../ui';
import { fmtMinutes, SignInFirst, WhoAmI, withActor } from '../shared';
export const dynamic = 'force-dynamic';

const STATE: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' | 'info' | 'mute' }> = {
  ready: { label: 'Report ready', tone: 'ok' }, insufficient: { label: 'Too short to score', tone: 'warn' }, pending: { label: 'Preparing report', tone: 'warn' },
  failed: { label: 'Report delayed', tone: 'bad' }, in_progress: { label: 'In progress', tone: 'info' }, ended_early: { label: 'Ended early', tone: 'mute' },
};
const PAGE = 25;
type Q = { team?: string; state?: string; topic?: string; q?: string; from?: string; to?: string; days?: string; page?: string };

/** A manager's view: only the teams they manage. Transcripts, scores and reports of those learners are readable by design. */
export default async function Team({ searchParams }: { searchParams: Promise<Q> }) {
  const actor = await withActor();
  if (!actor) return <SignInFirst />;
  if (!actor.roles.includes('manager') && !actor.roles.includes('operator')) return <main className="page"><div className="page-head"><h1>Team conversations</h1><p>This page needs the manager role.</p></div><WhoAmI actor={actor} /></main>;
  const q = await searchParams;
  const teams = await visibleTeams(actor);
  const teamId = q.team && teams.some((t) => t.id === q.team) ? q.team : null;
  const days = ['7', '30', '90'].includes(q.days ?? '') ? Number(q.days) : 30;
  const pageNo = Math.max(1, Number(q.page) || 1);
  const [summary, list, topics] = await Promise.all([
    teamSummary(actor, teamId, days),
    listConversations(actor, { team_id: teamId ?? undefined, state: q.state, topic_id: q.topic, q: q.q, from: q.from, to: q.to, limit: PAGE, offset: (pageNo - 1) * PAGE }),
    listTopics(actor),
  ]);
  const href = (over: Partial<Q>) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries({ ...q, ...over })) if (v) p.set(k, String(v)); return `/converse/team?${p}`; };
  const max = Math.max(5, ...summary.dimension_averages.map((d) => d.average));
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">For managers</div><h1>Team conversations</h1>
      <p>The conversation practice of the learners on your teams. You can open any conversation to read what was said and the report. Learners are told this before they start.</p></div>
    <WhoAmI actor={actor} />
    <nav className="btnrow mb" aria-label="Teams">
      {actor.roles.includes('operator') && <Link className={'btn' + (!teamId ? ' btn-primary' : '')} href={href({ team: undefined, page: undefined })}>All teams</Link>}
      {teams.map((t) => <Link key={t.id} className={'btn' + (t.id === teamId ? ' btn-primary' : '')} href={href({ team: t.id, page: undefined })}>{t.name}</Link>)}
    </nav>
    <div className="btnrow mb" role="group" aria-label="Period">{[7, 30, 90].map((d) => <Link key={d} className={'btn btn-sm' + (d === days ? ' btn-primary' : '')} href={href({ days: String(d) })}>Last {d} days</Link>)}</div>

    {summary.rubric_versions.length > 1 && <div className="note warn mb small" role="status">These averages mix results scored under {summary.rubric_versions.length} rubric versions ({summary.rubric_versions.join(', ')}), so they are not strictly comparable.</div>}
    <div className="cv-tiles mb">
      <div className="card stat"><div className="k">Conversations</div><div className="v">{summary.started}</div><div className="d">{summary.learners_active} of {summary.members} learners took part</div></div>
      <div className="card stat"><div className="k">Reports ready</div><div className="v">{summary.reported}</div><div className="d">{summary.too_short} too short to score · {summary.abandoned} ended early</div></div>
      <div className="card stat"><div className="k">Average result</div><div className="v">{summary.average_percent === null ? '—' : `${summary.average_percent}%`}</div><div className="d">{summary.band_counts.map((b) => `${b.count} × ${b.label}`).join(' · ') || 'no scored conversations yet'}</div></div>
      <div className="card stat"><div className="k">Lines flagged</div><div className="v">{summary.flagged_lines}</div><div className="d">marked &ldquo;not what I said&rdquo; by learners</div></div>
    </div>
    {summary.dimension_averages.length > 0 && <section className="card mb"><div className="card-head"><h2>Skill averages</h2><span className="small muted">out of 5, scored conversations only</span></div><div className="card-body"><div className="bars">
      {summary.dimension_averages.map((d) => <div className="bar" key={d.id}><span>{d.name}</span><span className="track"><span className="fill" style={{ width: `${(d.average / max) * 100}%` }} /></span><span className="val">{d.average}</span></div>)}
    </div></div></section>}

    <section className="card mb"><div className="card-head"><h2>Conversations</h2></div>
      <form method="get" className="card-body" aria-label="Filter conversations">
        {teamId && <input type="hidden" name="team" value={teamId} />}<input type="hidden" name="days" value={days} />
        <div className="btnrow">
          <label className="small">Learner<br /><input type="search" name="q" defaultValue={q.q ?? ''} placeholder="Name" maxLength={40} /></label>
          <label className="small">Topic<br /><select name="topic" defaultValue={q.topic ?? ''}><option value="">All</option>{topics.map((t) => <option key={t.topic_id} value={t.topic_id}>{t.title}</option>)}</select></label>
          <label className="small">Status<br /><select name="state" defaultValue={q.state ?? ''}><option value="">All</option>{[['active', 'In progress'], ['reported', 'Report ready'], ['evaluation_failed', 'Report delayed'], ['abandoned', 'Ended early']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label className="small">From<br /><input type="date" name="from" defaultValue={q.from ?? ''} /></label>
          <label className="small">To<br /><input type="date" name="to" defaultValue={q.to ?? ''} /></label>
          <button className="btn btn-primary" type="submit">Filter</button>
        </div>
      </form>
      {list.items.length === 0 ? <p className="muted" style={{ padding: '0 16px 16px' }}>No conversations match.</p> : <div className="tblwrap"><table>
        <thead><tr><th>Learner</th><th>Topic</th><th>When</th><th>Length</th><th className="num">Result</th><th>Status</th><th className="num">Flagged</th></tr></thead>
        <tbody>{list.items.map((c) => { const st = STATE[c.report_state]; return <tr key={c.session_id}>
          <td>{c.learner_name}<div className="small muted">{c.teams.join(', ')}</div></td><td>{c.topic_title}</td><td>{fmtDateTime(c.started_at)}</td><td>{c.state === 'active' ? '—' : fmtMinutes(c.elapsed_ms)}</td>
          <td className="num">{c.state === 'active' ? '—' : c.state === 'abandoned' ? '—' : <Link href={`/converse/s/${c.session_id}/report`}>{c.percent !== null ? `${c.percent}% · ${c.band_label}` : 'Open'}</Link>}</td>
          <td><Pill tone={st.tone}>{st.label}</Pill></td><td className="num">{c.flagged_lines || '—'}</td></tr>; })}</tbody>
      </table></div>}
      <div className="btnrow" style={{ padding: 16 }}>
        {pageNo > 1 && <Link className="btn btn-sm" href={href({ page: String(pageNo - 1) })}>← Newer</Link>}
        {list.has_more && <Link className="btn btn-sm" href={href({ page: String(pageNo + 1) })}>Older →</Link>}
      </div>
    </section>
  </main>;
}
