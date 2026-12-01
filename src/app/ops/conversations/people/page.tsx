import { practiceOverview } from '@/modules/conversation';
import { fmtDateTime } from '@/lib/clock';
import { Pill } from '../../../ui';
import { opsActor } from '../auth';
import { ConversationsNav } from '../nav';
import { PeopleControls, PersonControls } from './people-client';
export const dynamic = 'force-dynamic';

const PAGE = 50;
const inr = (n: number) => `₹${n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString('en-IN')}`;

export default async function PracticePeople({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const actor = await opsActor();
  const { q = '', page } = await searchParams;
  const pageNo = Math.max(1, Number(page) || 1);
  const o = await practiceOverview(actor, { q, limit: PAGE, offset: (pageNo - 1) * PAGE });
  return <main className="page">
    <div className="page-head"><h1>Practice accounts</h1><p>People who signed in with an email code at <code>/practice</code>. They reach only the conversation coach. Set how many conversations each may have, see how much they use, and switch anyone off.</p></div>
    <ConversationsNav current="people" />
    <section className="grid g4 mb" aria-label="Totals">
      {[['Accounts', o.accounts], ['Joined in 24 hours', o.new_today], ['Conversations taken', o.conversations], ['AI calls', o.ai_calls]].map(([k, v]) => <div className="card" key={String(k)}><div className="card-body"><div className="small muted">{k}</div><div style={{ fontSize: 28, fontWeight: 700 }}>{v}</div></div></div>)}
    </section>
    <p className="small muted mb">Cost of these accounts so far (live spend): <strong>{inr(o.cost_inr)}</strong> (${o.cost_usd.toFixed(2)}) at ₹{o.usd_inr} to the dollar.{o.unpriced_calls ? ` ${o.unpriced_calls} calls use a model with no price on file, so the cost is higher than shown.` : ''}{o.disabled ? ` ${o.disabled} switched off.` : ''}</p>
    <PeopleControls settings={o.settings} />
    <form className="btnrow mb" method="get"><input name="q" defaultValue={q} placeholder="Search by email" aria-label="Search by email" /><button className="btn btn-sm">Search</button></form>
    <div className="card"><div className="card-body tight tblwrap"><table aria-label="Practice accounts">
      <thead><tr><th>Email</th><th>Joined</th><th>Last conversation</th><th className="num">Used</th><th className="num">Limit</th><th className="num">AI calls</th><th className="num">Cost</th><th>Status</th><th>Change</th></tr></thead>
      <tbody>{o.people.length === 0 ? <tr><td colSpan={9} className="muted">{q ? 'No one matches that search.' : 'No one has signed in yet.'}</td></tr> : o.people.map((p) => <tr key={p.user_id}>
        <td>{p.email}</td><td>{fmtDateTime(p.created_at)}</td><td>{p.last_conversation_at ? fmtDateTime(p.last_conversation_at) : '—'}</td>
        <td className="num">{p.used}{p.conversations > p.used ? <span className="small muted"> ({p.conversations} started)</span> : null}</td>
        <td className="num">{p.limit}{p.custom_limit ? '' : <span className="small muted"> default</span>}</td>
        <td className="num">{p.ai_calls}{p.failed_calls ? <span className="small muted"> ({p.failed_calls} failed)</span> : null}</td><td className="num">{inr(p.cost_inr)}</td>
        <td>{p.status === 'disabled' ? <Pill tone="bad">switched off</Pill> : p.left === 0 ? <Pill tone="warn">none left</Pill> : <Pill tone="ok">{p.left} left</Pill>}</td>
        <td><PersonControls userId={p.user_id} email={p.email} status={p.status} limit={p.limit} custom={p.custom_limit} /></td></tr>)}</tbody>
    </table></div></div>
    {o.total_people > PAGE && <p className="small mt">Showing {(pageNo - 1) * PAGE + 1} to {Math.min(pageNo * PAGE, o.total_people)} of {o.total_people}. {pageNo > 1 && <a href={`?q=${encodeURIComponent(q)}&page=${pageNo - 1}`}>Newer</a>} {pageNo * PAGE < o.total_people && <a href={`?q=${encodeURIComponent(q)}&page=${pageNo + 1}`}>Older</a>}</p>}
  </main>;
}
