import Link from 'next/link';
import { costSummary } from '@/modules/conversation';
import { Pill } from '../../../ui';
import { opsActor } from '../auth';
import { ConversationsNav } from '../nav';
import { dollars, int, rupees } from '../format';
export const dynamic = 'force-dynamic';

export default async function ConversationCost({ searchParams }: { searchParams: Promise<{ by?: string }> }) {
  const actor = await opsActor();
  const { by } = await searchParams;
  const g = by === 'month' ? 'month' : 'week';
  const s = await costSummary(actor, { granularity: g });
  const money = (usd: number) => <>{rupees(usd)} <span className="muted small">{dollars(usd)}</span></>;
  const replies = s.periods.reduce((a, p) => a + p.partner_replies, 0), fallbacks = s.periods.reduce((a, p) => a + p.fallback_replies, 0);
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">Conversation coach</div><h1>Cost</h1>
      <p>What the conversation coach costs, by {g === 'week' ? 'week (Monday to Sunday)' : 'calendar month'} in India time. Cost is worked out from the price list when you read this, at ₹{s.usd_inr} to the dollar. Live spend is real use; tests, evaluation runs and retried assessments are shown apart, never hidden.</p></div>
    <ConversationsNav current="cost" />
    <div className="btnrow mb"><Link className={'btn btn-sm' + (g === 'week' ? ' btn-primary' : '')} href="/ops/conversations/cost?by=week">Weekly</Link><Link className={'btn btn-sm' + (g === 'month' ? ' btn-primary' : '')} href="/ops/conversations/cost?by=month">Monthly</Link>
      <a className="btn btn-sm" href={`/ops/conversations/cost/export?by=${g}`}>Download CSV</a></div>
    {s.unpriced_models.length > 0 && <div className="note warn mb" role="status">No price is set for {s.unpriced_models.join(', ')}, so the totals are an undercount. Add the price in <code>src/modules/ai-usage/prices.ts</code> or the <code>AI_PRICES</code> setting (Sarvam prices are entered in rupees).</div>}
    {fallbacks > 0 && <div className="note mb small">In these periods the partner used its fallback line for {fallbacks} of {replies} replies ({Math.round((fallbacks / Math.max(replies, 1)) * 1000) / 10}%), usually because the model was slow or down.</div>}

    <section className="card mb"><div className="card-head"><h2>{g === 'week' ? 'Weekly' : 'Monthly'} summary</h2></div><div className="card-body tight tblwrap"><table>
      <thead><tr><th>{g === 'week' ? 'Week' : 'Month'}</th><th className="num">Conversations</th><th className="num">Live cost</th><th className="num">Per conversation</th><th className="num">Change</th><th className="num">Tests, evals, retries</th><th className="num">Calls</th></tr></thead>
      <tbody>{s.periods.map((p, i) => <tr key={p.start}>
        <td>{p.label}{i === 0 && <> <Pill tone="info">now</Pill></>}</td><td className="num">{p.conversations}</td><td className="num">{money(p.live.cost_usd)}</td>
        <td className="num">{p.live_cost_per_conversation_usd === null ? '—' : money(p.live_cost_per_conversation_usd)}</td>
        <td className="num">{p.change_vs_previous_pct === null ? '—' : `${p.change_vs_previous_pct > 0 ? '+' : ''}${p.change_vs_previous_pct}%`}</td>
        <td className="num">{money(p.by_purpose.test + p.by_purpose.eval + p.by_purpose.rescore)}</td><td className="num">{int(p.total.calls)}{p.total.failed > 0 && <> <Pill tone="bad">{p.total.failed} failed</Pill></>}{p.total.unpriced_calls > 0 && <> <Pill tone="warn">{p.total.unpriced_calls} no price</Pill></>}</td></tr>)}</tbody>
    </table></div></section>

    {s.periods.filter((p) => p.total.calls > 0).slice(0, 3).map((p) => <section className="card mb" key={p.start}><div className="card-head"><h2>{p.label}</h2><span className="small muted">{p.partner_replies ? `${p.fallback_replies} of ${p.partner_replies} partner replies used the fallback line` : 'no partner replies'}</span></div><div className="card-body">
      <div>
        <div className="mb"><h3>By model</h3><div className="tblwrap"><table><thead><tr><th>Model</th><th className="num">Calls</th><th className="num">Avg time</th><th className="num">Cost</th></tr></thead>
          <tbody>{p.by_model.map((m) => <tr key={m.provider + m.model}><td className="small">{m.provider} · {m.model}</td><td className="num">{int(m.calls)}{m.failed > 0 && <> <Pill tone="bad">{m.failed} failed</Pill></>}</td><td className="num">{(m.avg_latency_ms / 1000).toFixed(1)}s</td><td className="num">{m.unpriced_calls ? <Pill tone="warn">no price</Pill> : money(m.cost_usd)}</td></tr>)}</tbody></table></div></div>
        <div><h3>By job</h3><div className="tblwrap"><table><thead><tr><th>Job</th><th className="num">Calls</th><th className="num">Tokens in / out</th><th className="num">Cost</th></tr></thead>
          <tbody>{p.by_job.map((j) => <tr key={j.feature}><td>{j.label}</td><td className="num">{int(j.calls)}</td><td className="num">{j.characters ? `${int(j.characters)} chars` : j.audio_seconds ? `${Math.round(j.audio_seconds / 60)} min audio` : `${int(j.input_tokens + j.cached_tokens)} / ${int(j.output_tokens)}`}</td><td className="num">{j.unpriced_calls && !j.cost_usd ? <Pill tone="warn">no price</Pill> : money(j.cost_usd)}</td></tr>)}</tbody></table></div>
          <h3 className="mt">By purpose</h3><p className="small">{(['live', 'test', 'eval', 'rescore'] as const).map((k) => <span key={k} className="cv-chip">{k}: {rupees(p.by_purpose[k])}</span>)}</p></div>
      </div></div></section>)}
    {s.periods.every((p) => p.total.calls === 0) && <section className="card"><div className="card-body"><p className="muted">No AI calls have been recorded for the conversation coach in these periods. They appear as soon as a real model is configured (<code>RP_PROVIDER=openai_compatible</code>); the offline mock records nothing.</p></div></section>}
  </main>;
}
