import { Pill } from '../ui';

export interface TranscriptTurn { sequence: number; speaker: 'learner' | 'partner'; text: string; elapsed_ms: number; input_mode: string; disputed: boolean }
export interface TurnTipView { sequence: number; quote: string; better: string; reason: string; why: string }
export interface TurnTrace { sequence: number; origin: string; move: string | null; phase: string | null; model: string | null; latency_ms: number | null }

const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;

/** A finished conversation, read only. Flagged lines are marked; operations can add how each partner reply was made. */
export function TranscriptView({ turns, partnerName, learnerName, trace, tips, tipsPending }: { turns: TranscriptTurn[]; partnerName: string; learnerName?: string | null; trace?: TurnTrace[]; tips?: TurnTipView[]; tipsPending?: boolean }) {
  const by = new Map((trace ?? []).map((t) => [t.sequence, t]));
  const tipsBy = new Map<number, TurnTipView[]>();
  for (const t of tips ?? []) tipsBy.set(t.sequence, [...(tipsBy.get(t.sequence) ?? []), t]);
  return <div className="tblwrap">{tipsPending && <p className="small muted" role="status" style={{ margin: '8px 12px' }}>Sentence tips are being prepared. They will appear under your answers.</p>}<table aria-label="Transcript">
    <thead><tr><th>Time</th><th>Who</th><th>Said</th><th>Notes</th></tr></thead>
    <tbody>{turns.map((t) => { const x = by.get(t.sequence); return <tr key={t.sequence}>
      <td className="num">{clock(t.elapsed_ms)}</td>
      <td>{t.speaker === 'partner' ? partnerName : learnerName ?? 'Learner'}</td>
      <td style={t.disputed ? { textDecoration: 'line-through', color: 'var(--muted)' } : undefined}>{t.text}</td>
      <td className="small">
        {t.speaker === 'learner' && <>{t.input_mode === 'voice' ? 'spoken' : 'typed'} </>}
        {t.disputed && <Pill tone="warn">flagged: not what they said</Pill>}
        {(tipsBy.get(t.sequence) ?? []).map((tip, i) => <div key={i} className="cv-tip"><Pill tone="info">{tip.reason}</Pill> <span className="muted">You said:</span> &ldquo;{tip.quote}&rdquo;<br /><strong>Try:</strong> &ldquo;{tip.better}&rdquo;<br /><span className="muted">{tip.why}</span></div>)}
        {x && t.speaker === 'partner' && <>{x.origin === 'fallback' && <Pill tone="bad">fallback line</Pill>}{x.origin === 'opening' && <Pill>opening</Pill>}{x.move && <span className="muted"> {x.phase} · {x.move.replace(/_/g, ' ')}</span>}{x.model && <span className="muted"> · {x.model}</span>}{x.latency_ms !== null && <span className="muted"> · {(x.latency_ms / 1000).toFixed(1)}s</span>}</>}
      </td></tr>; })}</tbody>
  </table></div>;
}
