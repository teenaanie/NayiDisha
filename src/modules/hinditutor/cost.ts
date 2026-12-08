/**
 * What the Hindi Tutor costs, from the shared AI usage meter (app.ai_usage): per call, per conversation, and over a period.
 * Cost is worked out when read from the price list, so correcting a price re-prices history. Days are India days.
 * Operations only.
 */
import { sql } from '@/lib/db';
import { costUsd, USD_INR } from '../ai-usage/prices';
import { notFound, requireRole, type Actor } from '../roleplay/service/context';

export const HT_FEATURES = ['hindi.coach', 'hindi.report', 'hindi.quiz', 'hindi.stt', 'hindi.tts'] as const;
export const HT_LABELS: Record<string, string> = { 'hindi.coach': 'Coach reaction', 'hindi.report': 'Report wording', 'hindi.quiz': 'Quiz answer check', 'hindi.stt': 'Speech to text', 'hindi.tts': 'Coach voice' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Metered { input_tokens: number; cached_tokens: number; output_tokens: number; characters: number; audio_seconds: number }
export interface Call extends Metered { at: Date; feature: string; label: string; model: string; job: string | null; purpose: string; ok: boolean; latency_ms: number | null; cost_usd: number | null }
const withCost = (r: Omit<Call, 'cost_usd' | 'label'>): Call => ({ ...r, label: HT_LABELS[r.feature] ?? r.feature, cost_usd: r.ok ? costUsd(r.model, r) : 0 });

export interface SessionCost { calls: Call[]; live_cost_usd: number; other_cost_usd: number; unpriced_calls: number; failed_calls: number; usd_inr: number; minutes: number }

/** Every AI call made for one conversation, one row each, with what it cost. */
export async function sessionCost(actor: Actor, sessionId: string): Promise<SessionCost> {
  requireRole(actor, 'operator');
  if (!UUID.test(sessionId)) throw notFound('Session');
  let [s] = await sql<{ id: string; elapsed_ms: string }[]>`SELECT id, elapsed_ms FROM rp.ht_session WHERE id = ${sessionId} AND tenant_id = ${actor.tenant_id}`;
  if (!s) {
    // A quiz attempt is metered under its own id the same way; its length is first answer to last.
    const [q] = await sql<{ id: string; ms: string }[]>`SELECT id, (EXTRACT(EPOCH FROM (last_activity_at - started_at)) * 1000)::text AS ms FROM rp.ht_quiz_attempt WHERE id = ${sessionId} AND tenant_id = ${actor.tenant_id}`;
    if (!q) throw notFound('Session');
    s = { id: q.id, elapsed_ms: q.ms };
  }
  const rows = await sql<(Omit<Call, 'cost_usd' | 'label'>)[]>`
    SELECT at, feature, model, job, purpose, ok, latency_ms, COALESCE(input_tokens, 0)::float AS input_tokens, COALESCE(cached_tokens, 0)::float AS cached_tokens,
           COALESCE(output_tokens, 0)::float AS output_tokens, COALESCE(characters, 0)::float AS characters, COALESCE(audio_seconds, 0)::float AS audio_seconds
      FROM app.ai_usage WHERE tenant_id = ${actor.tenant_id} AND session_id = ${s.id} AND feature LIKE 'hindi.%' ORDER BY at, id`;
  const calls = rows.map(withCost);
  const sum = (xs: Call[]) => xs.reduce((a, c) => a + (c.cost_usd ?? 0), 0);
  return {
    calls, live_cost_usd: sum(calls.filter((c) => c.purpose === 'live')), other_cost_usd: sum(calls.filter((c) => c.purpose !== 'live')),
    unpriced_calls: calls.filter((c) => c.ok && c.cost_usd === null).length, failed_calls: calls.filter((c) => !c.ok).length, usd_inr: USD_INR, minutes: Number(s.elapsed_ms) / 60_000,
  };
}

export interface FeatureLine extends Metered { feature: string; label: string; model: string; calls: number; failed: number; cost_usd: number; unpriced_calls: number }
export interface DayLine { day: string; conversations: number; calls: number; cost_usd: number }
export interface CostOverview {
  days: number; usd_inr: number;
  conversations: number; conversations_with_cost: number; calls: number; failed_calls: number; unpriced_calls: number;
  live_cost_usd: number; other_cost_usd: number;
  cost_per_conversation_usd: number | null; cost_per_call_usd: number | null; cost_per_minute_usd: number | null;
  by_feature: FeatureLine[]; by_day: DayLine[];
}

/** Spend over the last `days` days (India time): live spend is what real conversations cost; tests, evaluations and re-runs are kept apart. */
export async function costOverview(actor: Actor, days = 30): Promise<CostOverview> {
  requireRole(actor, 'operator');
  const window = [7, 30, 90].includes(days) ? days : 30;
  const rows = await sql<{ day: string; feature: string; model: string; purpose: string; session_id: string | null; ok: boolean; calls: number; input_tokens: number; cached_tokens: number; output_tokens: number; characters: number; audio_seconds: number }[]>`
    SELECT to_char((at AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS day, feature, model, purpose, session_id, ok, count(*)::int AS calls,
           COALESCE(sum(input_tokens), 0)::float AS input_tokens, COALESCE(sum(cached_tokens), 0)::float AS cached_tokens, COALESCE(sum(output_tokens), 0)::float AS output_tokens,
           COALESCE(sum(characters), 0)::float AS characters, COALESCE(sum(audio_seconds), 0)::float AS audio_seconds
      FROM app.ai_usage
     WHERE tenant_id = ${actor.tenant_id} AND feature LIKE 'hindi.%' AND at > now() - make_interval(days => ${window})
     GROUP BY 1, 2, 3, 4, 5, 6`;
  const [conv] = await sql<{ n: number; minutes: number }[]>`
    SELECT count(*)::int AS n, COALESCE(sum(elapsed_ms), 0)::float / 60000 AS minutes FROM rp.ht_session
     WHERE tenant_id = ${actor.tenant_id} AND state <> 'abandoned' AND started_at > now() - make_interval(days => ${window})`;
  let live = 0, other = 0, unpriced = 0, calls = 0, failed = 0;
  const feat = new Map<string, FeatureLine>(); const day = new Map<string, DayLine & { sessions: Set<string> }>(); const liveSessions = new Set<string>();
  for (const r of rows) {
    const m: Metered = { input_tokens: r.input_tokens, cached_tokens: r.cached_tokens, output_tokens: r.output_tokens, characters: r.characters, audio_seconds: r.audio_seconds };
    const c = r.ok ? costUsd(r.model, m) : 0;
    calls += r.calls; if (!r.ok) failed += r.calls;
    if (r.ok && c === null) unpriced += r.calls;
    if (r.purpose === 'live') { live += c ?? 0; if (r.session_id) liveSessions.add(r.session_id); } else other += c ?? 0;
    if (r.purpose !== 'live') continue;
    const k = `${r.feature}|${r.model}`;
    const f = feat.get(k) ?? { feature: r.feature, label: HT_LABELS[r.feature] ?? r.feature, model: r.model, calls: 0, failed: 0, cost_usd: 0, unpriced_calls: 0, input_tokens: 0, cached_tokens: 0, output_tokens: 0, characters: 0, audio_seconds: 0 };
    f.calls += r.calls; if (!r.ok) f.failed += r.calls; if (r.ok && c === null) f.unpriced_calls += r.calls; f.cost_usd += c ?? 0;
    f.input_tokens += m.input_tokens; f.cached_tokens += m.cached_tokens; f.output_tokens += m.output_tokens; f.characters += m.characters; f.audio_seconds += m.audio_seconds; feat.set(k, f);
    const d = day.get(r.day) ?? { day: r.day, conversations: 0, calls: 0, cost_usd: 0, sessions: new Set<string>() };
    d.calls += r.calls; d.cost_usd += c ?? 0; if (r.session_id) d.sessions.add(r.session_id); day.set(r.day, d);
  }
  return {
    days: window, usd_inr: USD_INR, conversations: conv.n, conversations_with_cost: liveSessions.size, calls, failed_calls: failed, unpriced_calls: unpriced, live_cost_usd: live, other_cost_usd: other,
    cost_per_conversation_usd: liveSessions.size ? live / liveSessions.size : null, cost_per_call_usd: calls - failed > 0 ? live / Math.max(1, calls - failed) : null, cost_per_minute_usd: conv.minutes >= 1 && live > 0 ? live / conv.minutes : null,
    by_feature: [...feat.values()].sort((a, b) => b.cost_usd - a.cost_usd),
    by_day: [...day.values()].sort((a, b) => b.day.localeCompare(a.day)).map(({ sessions, ...d }) => ({ ...d, conversations: sessions.size })),
  };
}

/** Live cost of each conversation in a list (for the overview table). */
export async function costBySession(actor: Actor, sessionIds: string[]): Promise<Map<string, number | null>> {
  requireRole(actor, 'operator');
  const out = new Map<string, number | null>();
  if (!sessionIds.length) return out;
  const rows = await sql<{ session_id: string; model: string; ok: boolean; input_tokens: number; cached_tokens: number; output_tokens: number; characters: number; audio_seconds: number }[]>`
    SELECT session_id, model, ok, COALESCE(sum(input_tokens), 0)::float AS input_tokens, COALESCE(sum(cached_tokens), 0)::float AS cached_tokens, COALESCE(sum(output_tokens), 0)::float AS output_tokens,
           COALESCE(sum(characters), 0)::float AS characters, COALESCE(sum(audio_seconds), 0)::float AS audio_seconds
      FROM app.ai_usage WHERE tenant_id = ${actor.tenant_id} AND session_id = ANY(${sessionIds}::uuid[]) AND feature LIKE 'hindi.%' AND purpose = 'live' GROUP BY 1, 2, 3`;
  for (const r of rows) {
    const c = r.ok ? costUsd(r.model, r) : 0;
    out.set(r.session_id, c === null ? (out.get(r.session_id) ?? 0) : (out.get(r.session_id) ?? 0) + c);
  }
  return out;
}
