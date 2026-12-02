import Link from 'next/link';
import { fmtDateTime } from '@/lib/clock';
import { Pill } from '../../../../ui';
import { fmtMinutes } from '../../../../converse/shared';
import { opsActor } from '../../../conversations/auth';
import { dollars, int, rupees } from '../../../conversations/format';
import { operatorSession, sessionCost } from '@/modules/hinditutor';
import { HindiNav } from '../../nav';
import { LiveRefresh } from '../../live-refresh';
export const dynamic = 'force-dynamic';

const RUNG: Record<string, string> = { ask: 'asked', repeat: 'repeated', choices: 'two choices', starter: 'starter', model: 'modelled' };
const OUTCOME: Record<string, { label: string; tone: 'ok' | 'warn' | 'mute' | 'info' }> = { full: { label: 'full answer', tone: 'ok' }, partial: { label: 'short answer', tone: 'warn' }, none: { label: 'no relevant answer', tone: 'mute' }, help: { label: 'asked for help', tone: 'info' } };

/** One conversation for operations: live or finished, how each step went, the report, and every AI call with its cost. */
export default async function MonitorSession({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await opsActor();
  let data;
  try { data = await Promise.all([operatorSession(actor, id), sessionCost(actor, id)]); }
  catch { return <main className="page"><div className="page-head"><h1>Conversation not found</h1><p><Link href="/ops/hinditutor">Back to the Hindi Tutor</Link></p></div></main>; }
  const [s, cost] = data;
  const live = s.state === 'active';
  const money = (usd: number) => <>{rupees(usd)} <span className="muted small">{dollars(usd)}</span></>;
  const per = (c: { characters: number; audio_seconds: number; input_tokens: number; cached_tokens: number; output_tokens: number }) => c.characters ? `${int(c.characters)} chars` : c.audio_seconds ? `${c.audio_seconds.toFixed(1)}s audio` : `${int(c.input_tokens)} / ${int(c.cached_tokens)} / ${int(c.output_tokens)}`;
  const rep = s.report;
  return <main className="page">
    {live && <LiveRefresh />}
    <div className="page-head"><div className="nd-section-kicker">Hindi Tutor</div><h1>{s.child} · Day {s.day}: {s.title}</h1>
      <p>Parent {s.parent_name ? `${s.parent_name} (${s.parent_email})` : s.parent_email} · started {fmtDateTime(s.started_at)} · {live ? <><Pill tone="info">Live</Pill> {fmtMinutes(s.elapsed_ms)} so far; this page updates by itself</> : `${fmtMinutes(s.elapsed_ms)} · ${s.state === 'completed' ? 'finished' : 'ended early'}`}</p></div>
    <HindiNav current="overview" />
    <p className="small"><Link href="/ops/hinditutor">← All conversations</Link></p>

    {rep && <section className="card mb"><div className="card-head"><h2>Report</h2><span className="small muted">{s.wording_polished ? 'wording by the model, checked' : 'first version, from the program'}</span></div><div className="card-body">
      <table><tbody>{rep.progress.map((p) => <tr key={p.area}><td>{p.area}</td><td>{p.label}</td></tr>)}</tbody></table>
      <p className="mt"><strong>Parent view:</strong> {rep.parent.summary}</p>
      <p className="small muted">Next step: {rep.next_step.issue}{rep.next_step.model ? ` ${rep.next_step.model.hindi}` : ''}</p>
    </div></section>}

    <section className="card mb"><div className="card-head"><h2>The conversation</h2><span className="small muted">beside each line: the step, how the coach asked, and how it went (measured by the program)</span></div><div className="card-body tight tblwrap"><table aria-label="Transcript">
      <thead><tr><th>Time</th><th>Who</th><th>Said</th><th>Step</th><th>Notes</th></tr></thead>
      <tbody>{s.turns.map((t) => { const o = t.outcome ? OUTCOME[t.outcome] : null; return <tr key={t.turn_id}>
        <td className="num">{Math.floor(t.elapsed_ms / 60000)}:{String(Math.floor((t.elapsed_ms % 60000) / 1000)).padStart(2, '0')}</td>
        <td>{t.speaker === 'coach' ? 'Didi' : s.child}</td>
        <td lang="hi">{t.text}{t.coach && <div className="small muted">{t.coach.roman} · {t.coach.english}</div>}</td>
        <td className="small">{t.step_id ?? '—'}</td>
        <td className="small">{t.speaker === 'child' && <>{t.input_mode === 'voice' ? 'spoken' : t.input_mode === 'choice' ? 'tapped a choice' : 'typed'}{t.speech_provider ? ` · ${t.speech_provider}` : ''} </>}
          {t.speaker === 'coach' && t.rung && <span className="muted">{RUNG[t.rung] ?? t.rung}</span>}{t.speaker === 'child' && o && <Pill tone={o.tone}>{o.label}</Pill>}{t.speaker === 'child' && t.rung && <span className="muted"> on the {RUNG[t.rung] ?? t.rung} line</span>}</td></tr>; })}</tbody>
    </table></div></section>

    <section className="card mb"><div className="card-head"><h2>What it cost</h2><span className="small muted">every AI call for this conversation, at ₹{cost.usd_inr} to the dollar; live spend is shown apart from tests and re-runs</span></div><div className="card-body">
      <div className="cv-tiles mb">
        <div className="card stat"><div className="k">Live cost</div><div className="v">{rupees(cost.live_cost_usd)}</div><div className="d">{dollars(cost.live_cost_usd)}</div></div>
        <div className="card stat"><div className="k">AI calls</div><div className="v">{cost.calls.length}</div><div className="d">{cost.failed_calls ? `${cost.failed_calls} failed` : 'none failed'}</div></div>
        <div className="card stat"><div className="k">Average per call</div><div className="v">{cost.calls.length - cost.failed_calls > 0 ? rupees(cost.live_cost_usd / (cost.calls.length - cost.failed_calls)) : '—'}</div><div className="d">live calls</div></div>
        <div className="card stat"><div className="k">Per minute</div><div className="v">{cost.minutes >= 1 && cost.live_cost_usd > 0 ? rupees(cost.live_cost_usd / cost.minutes) : '—'}</div><div className="d">over {Math.round(cost.minutes * 10) / 10} min</div></div>
      </div>
      {cost.unpriced_calls > 0 && <div className="note mb small">{cost.unpriced_calls} call{cost.unpriced_calls === 1 ? '' : 's'} had no price in the price list, so the figures are an undercount.</div>}
      {cost.calls.length === 0 ? <p className="muted">No AI calls were recorded for this conversation (the offline mock does not call a provider).</p> : <div className="tblwrap"><table>
        <thead><tr><th>When</th><th>Call</th><th>Model</th><th>Purpose</th><th className="num">In / cached / out, or size</th><th className="num">Time</th><th className="num">Cost</th></tr></thead>
        <tbody>{cost.calls.map((c, i) => <tr key={i}><td className="small">{new Date(c.at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })}</td><td>{c.label}{!c.ok && <> <Pill tone="bad">failed</Pill></>}</td><td className="small">{c.model}</td>
          <td><Pill tone={c.purpose === 'live' ? 'ok' : 'mute'}>{c.purpose}</Pill></td><td className="num">{per(c)}</td><td className="num">{c.latency_ms === null ? '—' : `${(c.latency_ms / 1000).toFixed(1)}s`}</td>
          <td className="num">{!c.ok ? '—' : c.cost_usd === null ? <Pill tone="warn">no price</Pill> : money(c.cost_usd)}</td></tr>)}</tbody>
      </table></div>}
    </div></section>
    <p className="small muted">Opening a conversation is recorded in the audit log. Parents are told that the NayiDisha team can read what was said. prompts {s.prompt_version} · engine {s.engine_version}</p>
  </main>;
}
