import Link from 'next/link';
import '../../../hinditutor.css';
import { getReport } from '@/modules/hinditutor';
import { contextForParentSafe } from '../../../server';
import { PolishPoller } from './poller';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Hindi Tutor: report' };

const CODE_CLASS = { own: 'own', hint: 'hint', model: 'model' } as const;

export default async function HindiReport({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await contextForParentSafe();
  const back = <p className="mt"><Link className="btn btn-primary" href="/hinditutor">Back to Hindi Tutor</Link></p>;
  if (!ctx) return <main className="page ht-wrap"><div className="ht-head"><h1>Please sign in</h1></div>{back}</main>;
  let r;
  try { r = await getReport(ctx, id); } catch { return <main className="page ht-wrap"><div className="ht-head"><h1>Report not found</h1></div>{back}</main>; }
  if (!r.report) return <main className="page ht-wrap"><div className="ht-head"><h1>No report for this one</h1><p>{r.report_status === 'not_finished' ? 'This conversation is not finished yet.' : 'The conversation ended before any answers, so there is nothing to report. That is fine: try again whenever she is ready.'}</p></div>{back}</main>;
  const rep = r.report;
  const notes = new Map(rep.turn_notes.map((n) => [n.sequence, n]));
  return <main className="page ht-wrap">
    <div className="ht-head"><div className="nd-section-kicker">Day {rep.day} · {rep.child_name}</div><h1>{rep.title}</h1></div>
    {r.polishing && <PolishPoller id={id} />}

    <section className="ht-card ht-coach" aria-label="Today I can"><h2 style={{ marginTop: 0 }}>Today I can…</h2><p className="ht-english" style={{ fontSize: 20 }}>{rep.today_i_can}</p></section>

    <section className="ht-card" aria-label="Two things I did well"><h2 style={{ marginTop: 0 }}>Two things I did well</h2>
      {rep.did_well.map((d, i) => <div key={i} className="mb"><p>{d.text}</p>{d.quote && <p className="ht-hindi" lang="hi" style={{ fontSize: 22 }}>&ldquo;{d.quote}&rdquo;</p>}</div>)}</section>

    <section className="ht-card" aria-label="My next small step"><h2 style={{ marginTop: 0 }}>My next small step</h2>
      <p>{rep.next_step.issue}</p>
      {rep.next_step.quote && <p className="small muted">You said: <span lang="hi">&ldquo;{rep.next_step.quote}&rdquo;</span></p>}
      {rep.next_step.model && <div className="ht-note"><p className="ht-hindi" lang="hi">{rep.next_step.model.hindi}</p>{rep.next_step.model.roman && <p className="ht-roman">{rep.next_step.model.roman}</p>}{rep.next_step.model.english && <p className="ht-english">{rep.next_step.model.english}</p>}</div>}</section>

    <section className="ht-card" aria-label="Try it again"><h2 style={{ marginTop: 0 }}>Try it again</h2>
      <p className="ht-hindi" lang="hi">{rep.try_again.hindi}</p><p className="ht-roman">{rep.try_again.roman}</p><p className="ht-english">{rep.try_again.english}</p></section>

    <section className="ht-card" aria-label="My progress"><h2 style={{ marginTop: 0 }}>My progress</h2>
      <table className="ht-table"><tbody>{rep.progress.map((p) => <tr key={p.area}><td>{p.area}</td><td><span className={`ht-label ${p.code ? CODE_CLASS[p.code] : 'none'}`}>{p.label}</span></td></tr>)}</tbody></table>
      {rep.help.count > 0 && <p className="small">{rep.help.independent ? 'You asked for help by yourself: that counts as a real strength.' : 'You asked for help when you needed it: that counts as a real strength.'}</p>}</section>

    <details className="ht-card" aria-label="For my parent"><summary><strong>For my parent</strong></summary>
      <p className="mt">{rep.parent.summary}</p>
      <p><strong>On her own:</strong> {rep.parent.independent.length ? rep.parent.independent.join(', ') : 'nothing yet'}.<br /><strong>With help:</strong> {rep.parent.needed_help.length ? rep.parent.needed_help.join(', ') : 'nothing today'}.</p>
      <p><strong>One-minute activity:</strong> {rep.parent.activity}</p></details>

    <section className="ht-card" aria-label="The conversation"><h2 style={{ marginTop: 0 }}>The conversation, and how it could be said</h2>
      {r.turns.map((t) => t.speaker === 'coach'
        ? <div key={t.turn_id} className="mb"><p className="small muted">{`Didi`}</p><p lang="hi" style={{ margin: 0 }}>{t.coach?.hindi ?? t.text}</p>{t.coach && <p className="small muted" style={{ margin: 0 }}>{t.coach.english}</p>}</div>
        : <div key={t.turn_id} className="mb ht-you ht-card" style={{ marginLeft: 16 }}>
            <p className="small muted">{rep.child_name}</p><p className="ht-hindi" lang="hi" style={{ fontSize: 22 }}>{t.text}</p>
            {notes.get(t.sequence)?.state === 'good' && <p className="small">✓ {notes.get(t.sequence)?.why ?? 'Good: no change needed.'}</p>}
            {notes.get(t.sequence)?.state === 'try' && (() => { const n = notes.get(t.sequence)!; return <div className="ht-note"><p className="small muted">{n.why}</p><p><strong>Try:</strong> <span lang="hi" style={{ fontSize: 20 }}>{n.better!.hindi}</span></p>{n.better!.roman && <p className="small">{n.better!.roman}</p>}{n.better!.english && <p className="small muted">{n.better!.english}</p>}</div>; })()}
          </div>)}
    </section>

    <ul className="small muted">{rep.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
    {back}
  </main>;
}
