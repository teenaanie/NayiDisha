/**
 * Cost of the conversation coach, from the shared AI usage meter (app.ai_usage).
 * Cost is worked out when read, from the price list, so correcting a price re-prices
 * history. Weeks run Monday to Sunday and months are calendar months, both in India
 * time. Test, eval and rescore spend is shown apart from live spend, never hidden.
 * Operations only.
 */
import { sql } from '@/lib/db';
import { costUsd, USD_INR } from '../ai-usage/prices';
import { requireRole, type Actor } from '../roleplay/service/context';
import { loadSession } from './service';

export type Granularity = 'week' | 'month';
export type Purpose = 'live' | 'test' | 'eval' | 'rescore';
const PURPOSES: Purpose[] = ['live', 'test', 'eval', 'rescore'];
export const JOB_LABELS: Record<string, string> = { 'conversation.partner': 'Partner replies', 'conversation.evaluate': 'Assessment', 'conversation.stt': 'Speech to text', 'conversation.tts': 'Read aloud' };

interface Group {
  bucket: string; provider: string; model: string; feature: string; purpose: Purpose;
  calls: number; failed: number; input_tokens: number; cached_tokens: number; output_tokens: number; characters: number; audio_seconds: number; latency_sum: number;
}

export interface Line { calls: number; failed: number; input_tokens: number; cached_tokens: number; output_tokens: number; characters: number; audio_seconds: number; cost_usd: number; unpriced_calls: number }
const blank = (): Line => ({ calls: 0, failed: 0, input_tokens: 0, cached_tokens: 0, output_tokens: 0, characters: 0, audio_seconds: 0, cost_usd: 0, unpriced_calls: 0 });
function add(l: Line, g: Group) {
  l.calls += g.calls; l.failed += g.failed; l.input_tokens += g.input_tokens; l.cached_tokens += g.cached_tokens; l.output_tokens += g.output_tokens; l.characters += g.characters; l.audio_seconds += g.audio_seconds;
  const c = costUsd(g.model, g);
  if (c === null) l.unpriced_calls += g.calls - g.failed; else l.cost_usd += c;
}

export interface PeriodCost {
  start: string; end: string; label: string;
  total: Line;
  /** Live spend only, the figure to plan with. */
  live: Line;
  by_purpose: Record<Purpose, number>;
  by_job: ({ feature: string; label: string } & Line)[];
  by_model: ({ provider: string; model: string; avg_latency_ms: number } & Line)[];
  conversations: number;
  live_cost_per_conversation_usd: number | null;
  change_vs_previous_pct: number | null;
  partner_replies: number; fallback_replies: number;
}
export interface CostSummary { granularity: Granularity; periods: PeriodCost[]; usd_inr: number; unpriced_models: string[] }

/** A date as India wall time, since the periods are India's weeks and months. */
const ist = (d: Date) => new Date(d.getTime() + 330 * 60_000);
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Start of the period that contains `now`, as a UTC date holding India wall-clock fields. */
function periodStart(now: Date, g: Granularity): Date {
  const d = ist(now);
  const base = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  if (g === 'month') return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  return new Date(base.getTime() - ((base.getUTCDay() + 6) % 7) * 86_400_000);   // back to Monday
}
const next = (d: Date, g: Granularity) => g === 'week' ? new Date(d.getTime() + 7 * 86_400_000) : new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
const prev = (d: Date, g: Granularity) => g === 'week' ? new Date(d.getTime() - 7 * 86_400_000) : new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));
const fmt = (d: Date, opts: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en-IN', { timeZone: 'UTC', ...opts });
function labelOf(start: Date, g: Granularity) {
  if (g === 'month') return fmt(start, { month: 'long', year: 'numeric' });
  const end = new Date(start.getTime() + 6 * 86_400_000);
  return `${fmt(start, { day: 'numeric', month: 'short' })} to ${fmt(end, { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

export async function costSummary(actor: Actor, opts: { granularity?: Granularity; periods?: number; now?: Date } = {}): Promise<CostSummary> {
  requireRole(actor, 'operator');
  const g: Granularity = opts.granularity === 'month' ? 'month' : 'week';
  const count = Math.min(Math.max(Math.floor(opts.periods ?? (g === 'week' ? 8 : 6)), 1), 26);
  const now = opts.now ?? new Date();
  const current = periodStart(now, g);
  const starts: Date[] = [current];
  for (let i = 1; i < count + 1; i++) starts.push(prev(starts[i - 1], g));   // one extra, only to compare the oldest shown period with its predecessor
  const earliest = starts[starts.length - 1], end = next(current, g);
  const since = `${ymd(earliest)}T00:00:00+05:30`, until = `${ymd(end)}T00:00:00+05:30`;
  const unit = g;

  const rows = await sql<(Omit<Group, 'purpose'> & { purpose: string; job: string })[]>`
    SELECT to_char(date_trunc(${unit}, at AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD') AS bucket, provider, model, feature, purpose,
           count(*)::int AS calls, (count(*) FILTER (WHERE NOT ok))::int AS failed,
           COALESCE(sum(input_tokens), 0)::float AS input_tokens, COALESCE(sum(cached_tokens), 0)::float AS cached_tokens, COALESCE(sum(output_tokens), 0)::float AS output_tokens,
           COALESCE(sum(characters), 0)::float AS characters, COALESCE(sum(audio_seconds), 0)::float AS audio_seconds, COALESCE(sum(latency_ms), 0)::float AS latency_sum
      FROM app.ai_usage
     WHERE tenant_id = ${actor.tenant_id} AND feature LIKE 'conversation.%' AND at >= ${since}::timestamptz AND at < ${until}::timestamptz
     GROUP BY 1, 2, 3, 4, 5`;
  const convs = await sql<{ bucket: string; n: number }[]>`
    SELECT to_char(date_trunc(${unit}, at AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD') AS bucket, count(DISTINCT session_id)::int AS n
      FROM app.ai_usage WHERE tenant_id = ${actor.tenant_id} AND feature = 'conversation.partner' AND purpose = 'live' AND session_id IS NOT NULL AND at >= ${since}::timestamptz AND at < ${until}::timestamptz GROUP BY 1`;
  const replies = await sql<{ bucket: string; replies: number; fallbacks: number }[]>`
    SELECT to_char(date_trunc(${unit}, t.created_at AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD') AS bucket, count(*)::int AS replies, (count(*) FILTER (WHERE t.origin = 'fallback'))::int AS fallbacks
      FROM rp.conv_turn t WHERE t.tenant_id = ${actor.tenant_id} AND t.speaker = 'partner' AND t.origin IN ('live', 'fallback') AND t.created_at >= ${since}::timestamptz AND t.created_at < ${until}::timestamptz GROUP BY 1`;

  const unpriced = new Set<string>();
  const build = (start: Date): PeriodCost => {
    const key = ymd(start);
    const groups = rows.filter((r) => r.bucket === key && PURPOSES.includes(r.purpose as Purpose)) as Group[];
    const total = blank(), live = blank();
    const by_purpose: Record<Purpose, number> = { live: 0, test: 0, eval: 0, rescore: 0 };
    const jobs = new Map<string, Line>(), models = new Map<string, Line & { latency: number }>();
    for (const r of groups) {
      add(total, r);
      if (r.purpose === 'live') add(live, r);
      const c = costUsd(r.model, r); if (c === null) unpriced.add(r.model); else by_purpose[r.purpose] += c;
      const j = jobs.get(r.feature) ?? blank(); add(j, r); jobs.set(r.feature, j);
      const mk = `${r.provider}|${r.model}`; const m = models.get(mk) ?? { ...blank(), latency: 0 }; add(m, r); m.latency += r.latency_sum; models.set(mk, m);
    }
    const conversations = convs.find((c) => c.bucket === key)?.n ?? 0;
    const rep = replies.find((x) => x.bucket === key);
    return {
      start: key, end: ymd(new Date(next(start, g).getTime() - 86_400_000)), label: labelOf(start, g), total, live, by_purpose,
      by_job: [...jobs.entries()].map(([feature, l]) => ({ feature, label: JOB_LABELS[feature] ?? feature, ...l })).sort((a, b) => b.cost_usd - a.cost_usd),
      by_model: [...models.entries()].map(([k, { latency, ...l }]) => { const [provider, model] = k.split('|'); return { provider, model, avg_latency_ms: l.calls ? Math.round(latency / l.calls) : 0, ...l }; }).sort((a, b) => b.cost_usd - a.cost_usd),
      conversations, live_cost_per_conversation_usd: conversations ? live.cost_usd / conversations : null, change_vs_previous_pct: null,
      partner_replies: rep?.replies ?? 0, fallback_replies: rep?.fallbacks ?? 0,
    };
  };
  const built = starts.map(build);
  for (let i = 0; i < built.length - 1; i++) { const before = built[i + 1].live.cost_usd; built[i].change_vs_previous_pct = before > 0 ? Math.round(((built[i].live.cost_usd - before) / before) * 1000) / 10 : null; }
  return { granularity: g, periods: built.slice(0, count), usd_inr: USD_INR, unpriced_models: [...unpriced].sort() };
}

export interface ConversationCost {
  lines: ({ feature: string; label: string; job: string | null; provider: string; model: string; purpose: Purpose } & Line)[];
  live_cost_usd: number; other_cost_usd: number; unpriced_calls: number; minutes: number; live_cost_per_minute_usd: number | null; usd_inr: number;
}

/** Every AI call behind one conversation, by job and model. Operations only. */
export async function conversationCost(actor: Actor, sessionId: string): Promise<ConversationCost> {
  requireRole(actor, 'operator');
  const { s } = await loadSession(actor, sessionId, 'readers');
  const rows = await sql<(Omit<Group, 'bucket' | 'purpose'> & { job: string | null; purpose: string })[]>`
    SELECT provider, model, feature, job, purpose, count(*)::int AS calls, (count(*) FILTER (WHERE NOT ok))::int AS failed,
           COALESCE(sum(input_tokens), 0)::float AS input_tokens, COALESCE(sum(cached_tokens), 0)::float AS cached_tokens, COALESCE(sum(output_tokens), 0)::float AS output_tokens,
           COALESCE(sum(characters), 0)::float AS characters, COALESCE(sum(audio_seconds), 0)::float AS audio_seconds, COALESCE(sum(latency_ms), 0)::float AS latency_sum
      FROM app.ai_usage WHERE tenant_id = ${s.tenant_id} AND session_id = ${s.id} AND feature LIKE 'conversation.%' GROUP BY 1, 2, 3, 4, 5 ORDER BY feature, purpose`;
  let live = 0, other = 0, unpriced = 0;
  const lines = rows.filter((r) => PURPOSES.includes(r.purpose as Purpose)).map((r) => {
    const l = blank(); add(l, { ...r, bucket: '', purpose: r.purpose as Purpose });
    if (r.purpose === 'live') live += l.cost_usd; else other += l.cost_usd;
    unpriced += l.unpriced_calls;
    return { feature: r.feature, label: JOB_LABELS[r.feature] ?? r.feature, job: r.job, provider: r.provider, model: r.model, purpose: r.purpose as Purpose, ...l };
  });
  const minutes = Number(s.elapsed_ms) / 60_000;
  return { lines, live_cost_usd: live, other_cost_usd: other, unpriced_calls: unpriced, minutes, live_cost_per_minute_usd: minutes >= 1 && live > 0 ? live / minutes : null, usd_inr: USD_INR };
}

const q = (v: string | number | null) => { const t = v === null ? '' : String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };

/** The summary as a spreadsheet: one row per period, rupees and dollars, live spend and the rest apart. */
export function costCsv(summary: CostSummary): string {
  const head = ['period_start', 'period_end', 'granularity', 'conversations', 'calls', 'failed_calls', 'input_tokens', 'cached_tokens', 'output_tokens', 'characters', 'audio_seconds',
    'cost_usd', 'cost_inr', 'live_cost_usd', 'live_cost_inr', 'live_cost_per_conversation_inr', 'test_cost_usd', 'eval_cost_usd', 'rescore_cost_usd', 'unpriced_calls', 'partner_replies', 'fallback_replies'];
  const r2 = (n: number) => Math.round(n * 10000) / 10000;
  const lines = summary.periods.map((p) => [p.start, p.end, summary.granularity, p.conversations, p.total.calls, p.total.failed, p.total.input_tokens, p.total.cached_tokens, p.total.output_tokens, p.total.characters, r2(p.total.audio_seconds),
    r2(p.total.cost_usd), r2(p.total.cost_usd * summary.usd_inr), r2(p.live.cost_usd), r2(p.live.cost_usd * summary.usd_inr), p.live_cost_per_conversation_usd === null ? '' : r2(p.live_cost_per_conversation_usd * summary.usd_inr),
    r2(p.by_purpose.test), r2(p.by_purpose.eval), r2(p.by_purpose.rescore), p.total.unpriced_calls, p.partner_replies, p.fallback_replies].map(q).join(','));
  return [head.join(','), ...lines].join('\r\n') + '\r\n';
}
