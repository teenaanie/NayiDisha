import Link from 'next/link';
import { fmtDateTime } from '@/lib/clock';
import { Pill } from '../../ui';
import { fmtMinutes } from '../../converse/shared';
import { opsActor } from '../conversations/auth';
import { dollars, rupees } from '../conversations/format';
import { costBySession, costOverview, listAllSessions } from '@/modules/hinditutor';
import { HindiNav } from './nav';
export const dynamic = 'force-dynamic';

/** Overview of the Hindi Tutor for operations: how much it is used, what it costs, and every conversation (live ones too). */
export default async function HindiTutorOps() {
  const actor = await opsActor();
  const [sessions, cost] = await Promise.all([listAllSessions(actor, 60), costOverview(actor, 30)]);
  const costs = await costBySession(actor, sessions.map((s) => s.id));
  const money = (usd: number) => <>{rupees(usd)} <span className="muted small">{dollars(usd)}</span></>;
  const live = sessions.filter((s) => s.state === 'active').length;
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">Operations</div><h1>Hindi Tutor</h1>
      <p>Every conversation, live or finished, with how it went and what it cost. Open any one to read it and follow it as it happens. The learner side is at <Link href="/hinditutor">/hinditutor</Link>.</p></div>
    <HindiNav current="overview" />
    <div className="cv-tiles mb">
      <div className="card stat"><div className="k">Conversations (30 days)</div><div className="v">{cost.conversations}</div><div className="d">{live} on now</div></div>
      <div className="card stat"><div className="k">Live cost (30 days)</div><div className="v">{rupees(cost.live_cost_usd)}</div><div className="d">{dollars(cost.live_cost_usd)}</div></div>
      <div className="card stat"><div className="k">Per conversation</div><div className="v">{cost.cost_per_conversation_usd === null ? '—' : rupees(cost.cost_per_conversation_usd)}</div><div className="d">{cost.cost_per_conversation_usd === null ? 'no calls yet' : dollars(cost.cost_per_conversation_usd)}</div></div>
      <div className="card stat"><div className="k">Per AI call</div><div className="v">{cost.cost_per_call_usd === null ? '—' : rupees(cost.cost_per_call_usd)}</div><div className="d">{cost.calls} calls{cost.failed_calls ? `, ${cost.failed_calls} failed` : ''}</div></div>
    </div>
    {cost.unpriced_calls > 0 && <div className="note warn mb small" role="status">{cost.unpriced_calls} call{cost.unpriced_calls === 1 ? '' : 's'} had no price in the price list, so the figures are an undercount. See the Cost tab.</div>}
    <section className="card mb"><div className="card-head"><h2>Conversations</h2><span className="small muted">newest first; a live one updates by itself when you open it</span></div><div className="card-body tight tblwrap"><table>
      <thead><tr><th>Child</th><th>Parent</th><th className="num">Day</th><th>Lesson</th><th>Started</th><th>Length</th><th>Status</th><th className="num">Live cost</th><th></th></tr></thead>
      <tbody>{sessions.length === 0 ? <tr><td colSpan={9} className="muted">No conversations yet.</td></tr> : sessions.map((s) => { const c = costs.get(s.id); return <tr key={s.id}>
        <td>{s.child}</td><td className="small">{s.parent_email}</td><td className="num">{s.day}</td><td>{s.title}</td><td className="small">{fmtDateTime(s.started_at)}</td>
        <td>{s.state === 'active' ? '—' : fmtMinutes(Number(s.elapsed_ms))}</td>
        <td><Pill tone={s.state === 'completed' ? 'ok' : s.state === 'active' ? 'info' : 'mute'}>{s.state === 'active' ? 'Live' : s.state === 'completed' ? 'Finished' : 'Ended early'}</Pill></td>
        <td className="num">{c === undefined || c === null ? "—" : money(c)}</td><td><Link href={`/ops/hinditutor/s/${s.id}`}>{s.state === 'active' ? 'Monitor' : 'Open'}</Link></td></tr>; })}</tbody>
    </table></div></section>
  </main>;
}
