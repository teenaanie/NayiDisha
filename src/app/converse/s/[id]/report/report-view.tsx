import { Pill } from '../../../../ui';
import { fmtMinutes } from '../../../shared';

interface Report {
  status: 'ready' | 'insufficient_evidence'; topic_title: string; duration_ms: number; message?: string;
  result?: { percent: number; band_label: string; band_description: string };
  dimensions?: { id: string; name: string; score: number; max: number; rationale: string; measures: string; capped_reason: string | null }[];
  strengths: { text: string; quote: string }[]; improvements: { dimension: string; issue: string; quote: string; better: string }[];
  grammar_patterns: { pattern: string; explanation: string; examples: string[] }[];
  vocabulary: { used: string[]; to_try: { term: string; example: string }[] };
  habits?: { title: string; detail: string; tip: string; good?: boolean }[];
  next_goal?: string; metrics: Record<string, number>; notes: string[];
}
interface History { session_id: string; date: string; topic_title: string; percent: number; band_label: string }

const LABELS: [string, string, (v: number) => string][] = [
  ['words_per_turn', 'Words per answer', (v) => String(v)], ['longest_turn_words', 'Longest answer (words)', String], ['unique_words', 'Different words used', String],
  ['questions_asked', 'Questions you asked', String], ['linkers_used', 'Linking words used', String], ['talk_share', 'Share of the talking', (v) => `${Math.round(v * 100)}%`],
];

const Bar = ({ score, max }: { score: number; max: number }) => <span className="cv-bar" role="img" aria-label={`${score} out of ${max}`}>{Array.from({ length: max }, (_, i) => <span key={i} className={i < score ? 'on' : ''} />)}</span>;

export function ReportView({ report: r, history }: { report: Report; history: History[]; topicId?: string }) {
  const last = history[0];
  return <div>
    {r.status === 'ready' && r.result && <section className="card cv-section" aria-label="Your result"><div className="card-body">
      <div className="cv-score"><span className="cv-big">{r.result.percent}%</span><div><strong>{r.result.band_label}</strong><br /><span className="muted">{r.result.band_description}</span></div></div>
      <p className="small muted">{Math.round(r.duration_ms / 60000) > 0 ? `You spoke for about ${fmtMinutes(r.duration_ms)}. ` : ''}{last ? `Last time: ${last.percent}% (${last.band_label}).` : 'This is your first result, so there is nothing to compare with yet.'}</p>
    </div></section>}
    {r.status === 'insufficient_evidence' && <div className="note warn cv-section" role="status"><strong>This conversation was too short to score.</strong> {r.message}</div>}

    {r.dimensions && <section className="card cv-section" aria-label="Your skills"><div className="card-head"><h2>Your skills</h2></div><div className="card-body">
      {r.dimensions.map((d) => <div key={d.id} className="mb"><strong>{d.name}</strong> <Bar score={d.score} max={d.max} /> <span className="small muted">{d.score} of {d.max}</span>
        <p className="small">{d.rationale}</p>
        {d.capped_reason && <p className="small muted">Held at {d.score} because: {d.capped_reason}</p>}</div>)}
    </div></section>}

    {r.strengths.length > 0 && <section className="card cv-section" aria-label="What went well"><div className="card-head"><h2>What went well</h2></div><div className="card-body">
      {r.strengths.map((s, i) => <div key={i} className="mb"><p>{s.text}</p><blockquote className="cv-quote">You said: &ldquo;{s.quote}&rdquo;</blockquote></div>)}
    </div></section>}

    {r.improvements.length > 0 && <section className="card cv-section" aria-label="What to work on"><div className="card-head"><h2>What to work on</h2></div><div className="card-body">
      {r.improvements.map((s, i) => <div key={i} className="mb"><p><Pill tone="info">{s.dimension}</Pill> {s.issue}</p>
        <blockquote className="cv-quote">You said: &ldquo;{s.quote}&rdquo;</blockquote><blockquote className="cv-better">Try: &ldquo;{s.better}&rdquo;</blockquote></div>)}
    </div></section>}

    {r.grammar_patterns.length > 0 && <section className="card cv-section" aria-label="Patterns to watch"><div className="card-head"><h2>Patterns to watch</h2></div><div className="card-body">
      {r.grammar_patterns.map((p, i) => <div key={i} className="mb"><strong>{p.pattern}</strong><p className="small">{p.explanation}</p>{p.examples.map((e, j) => <blockquote key={j} className="cv-quote">&ldquo;{e}&rdquo;</blockquote>)}</div>)}
    </div></section>}

    {r.habits && r.habits.length > 0 && <section className="card cv-section" aria-label="How you speak"><div className="card-head"><h2>How you speak</h2></div><div className="card-body">
      {r.habits.map((h) => <div key={h.title} className="mb"><p><strong>{h.title}</strong> {h.good ? <Pill tone="ok">going well</Pill> : <Pill tone="info">to try</Pill>}</p><p className="small">{h.detail}</p><p className="small muted">{h.tip}</p></div>)}
    </div></section>}

    <section className="card cv-section" aria-label="Words and phrases"><div className="card-head"><h2>Words and phrases</h2></div><div className="card-body">
      {r.vocabulary.used.length > 0 && <p><strong>You used:</strong> {r.vocabulary.used.map((t) => <span className="cv-chip" key={t}>{t}</span>)}</p>}
      {r.vocabulary.to_try.length > 0 && <><strong>Try these next time:</strong><ul>{r.vocabulary.to_try.map((v) => <li key={v.term}><strong>{v.term}</strong>: &ldquo;{v.example}&rdquo;</li>)}</ul></>}
    </div></section>

    {r.next_goal && <div className="note cv-section"><strong>Your goal for next time:</strong> {r.next_goal}</div>}

    <section className="card cv-section" aria-label="Your numbers"><div className="card-head"><h2>Your numbers</h2></div><div className="card-body">
      <div className="cv-stats">{LABELS.map(([k, label, fmt]) => <div className="cv-stat" key={k}><div className="k">{label}</div><div className="v">{fmt(r.metrics[k] ?? 0)}</div></div>)}</div>
    </div></section>

    {history.length > 0 && <section className="card cv-section" aria-label="Your earlier results"><div className="card-head"><h2>Your earlier results</h2></div><div className="card-body tight tblwrap"><table>
      <thead><tr><th>When</th><th>Topic</th><th className="num">Result</th><th>Level</th></tr></thead>
      <tbody>{history.map((h) => <tr key={h.session_id}><td>{h.date}</td><td>{h.topic_title}</td><td className="num">{h.percent}%</td><td>{h.band_label}</td></tr>)}</tbody></table></div></section>}

    <ul className="small muted cv-section">{r.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
  </div>;
}
