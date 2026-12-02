import Link from 'next/link';
import { Pill } from '../../../ui';
import { opsActor } from '../../conversations/auth';
import { dollars, int, rupees } from '../../conversations/format';
import { costOverview } from '@/modules/hinditutor';
import { HindiNav } from '../nav';
export const dynamic = 'force-dynamic';

export default async function HindiCost({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const actor = await opsActor();
  const { days } = await searchParams;
  const c = await costOverview(actor, Number(days) || 30);
  const money = (usd: number) => <>{rupees(usd)} <span className="muted small">{dollars(usd)}</span></>;
  const per = (l: { characters: number; audio_seconds: number; input_tokens: number; cached_tokens: number; output_tokens: number }) => l.characters ? `${int(l.characters)} chars` : l.audio_seconds ? `${Math.round(l.audio_seconds)}s audio` : `${int(l.input_tokens)} / ${int(l.cached_tokens)} / ${int(l.output_tokens)}`;
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">Operations</div><h1>Hindi Tutor: cost</h1>
      <p>What the Hindi Tutor costs over the last {c.days} days (India time), at ₹{c.usd_inr} to the dollar. Cost is worked out from the price list when you read this. Live spend is what real conversations cost; tests, evaluations and re-runs are shown apart. To see one conversation call by call, open it from the Conversations tab.</p></div>
    <HindiNav current="cost" />
    <div className="btnrow mb">{[7, 30, 90].map((d) => <Link key={d} className={'btn btn-sm' + (d === c.days ? ' btn-primary' : '')} href={`/ops/hinditutor/cost?days=${d}`}>{d} days</Link>)}</div>
    {c.unpriced_calls > 0 && <div className="note warn mb" role="status">{c.unpriced_calls} call{c.unpriced_calls === 1 ? '' : 's'} had no price in the price list, so the totals are an undercount. Add the model in <code>src/modules/ai-usage/prices.ts</code> or set <code>AI_PRICES</code>.</div>}
    <div className="cv-tiles mb">
      <div className="card stat"><div className="k">Live cost</div><div className="v">{rupees(c.live_cost_usd)}</div><div className="d">{dollars(c.live_cost_usd)}</div></div>
      <div className="card stat"><div className="k">Per conversation</div><div className="v">{c.cost_per_conversation_usd === null ? '—' : rupees(c.cost_per_conversation_usd)}</div><div className="d">{c.conversations_with_cost} with AI calls</div></div>
      <div className="card stat"><div className="k">Per AI call</div><div className="v">{c.cost_per_call_usd === null ? '—' : rupees(c.cost_per_call_usd)}</div><div className="d">{c.calls - c.failed_calls} calls</div></div>
      <div className="card stat"><div className="k">Per minute</div><div className="v">{c.cost_per_minute_usd === null ? '—' : rupees(c.cost_per_minute_usd)}</div><div className="d">of conversation</div></div>
      <div className="card stat"><div className="k">Tests and re-runs</div><div className="v">{rupees(c.other_cost_usd)}</div><div className="d">{dollars(c.other_cost_usd)}</div></div>
    </div>
    <section className="card mb"><div className="card-head"><h2>By kind of call</h2><span className="small muted">live spend only</span></div><div className="card-body tight tblwrap"><table>
      <thead><tr><th>Call</th><th>Model</th><th className="num">Calls</th><th className="num">In / cached / out, or size</th><th className="num">Cost</th></tr></thead>
      <tbody>{c.by_feature.length === 0 ? <tr><td colSpan={5} className="muted">No AI calls in this period. The offline mock does not call a provider.</td></tr> : c.by_feature.map((l) => <tr key={`${l.feature}${l.model}`}>
        <td>{l.label}{l.failed > 0 && <> <Pill tone="bad">{l.failed} failed</Pill></>}</td><td className="small">{l.model}</td><td className="num">{l.calls}</td><td className="num">{per(l)}</td>
        <td className="num">{l.unpriced_calls ? <Pill tone="warn">no price</Pill> : money(l.cost_usd)}</td></tr>)}</tbody>
    </table></div></section>
    <section className="card mb"><div className="card-head"><h2>By day</h2></div><div className="card-body tight tblwrap"><table>
      <thead><tr><th>Day</th><th className="num">Conversations</th><th className="num">AI calls</th><th className="num">Live cost</th></tr></thead>
      <tbody>{c.by_day.length === 0 ? <tr><td colSpan={4} className="muted">Nothing yet.</td></tr> : c.by_day.map((d) => <tr key={d.day}><td>{d.day}</td><td className="num">{d.conversations}</td><td className="num">{d.calls}</td><td className="num">{money(d.cost_usd)}</td></tr>)}</tbody>
    </table></div></section>
  </main>;
}
