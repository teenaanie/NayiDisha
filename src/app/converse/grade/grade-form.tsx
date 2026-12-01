'use client';
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { saveGradeAction } from './actions';

interface Dim { id: string; name: string; measures: string; anchors: Record<string, string> }

export function GradeForm({ sessionId, rubric, mine }: { sessionId: string; rubric: { id: string; version: string; dimensions: Dim[] }; mine: { scores: Record<string, number>; note: string | null } | null }) {
  const [scores, setScores] = useState<Record<string, number>>(mine?.scores ?? {});
  const [note, setNote] = useState(mine?.note ?? '');
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ percent?: number; band?: string; error?: string } | null>(null);
  const complete = rubric.dimensions.every((d) => scores[d.id]);
  return <form className="card" aria-label="Your grade" onSubmit={(e) => { e.preventDefault(); start(async () => setResult(await saveGradeAction(sessionId, scores, note))); }}>
    <div className="card-head"><h2>Your scores</h2><span className="small muted">rubric {rubric.id} v{rubric.version}{mine ? ' · you have graded this before; saving revises it' : ''}</span></div>
    <div className="card-body">
      {rubric.dimensions.map((d) => <fieldset key={d.id} className="mb"><legend><strong>{d.name}</strong> <span className="small muted">{d.measures}</span></legend>
        {[1, 2, 3, 4, 5].map((n) => <label key={n} className="small" style={{ display: 'flex', gap: 8, alignItems: 'baseline', margin: '3px 0' }}>
          <input type="radio" name={`s-${d.id}`} value={n} checked={scores[d.id] === n} onChange={() => setScores((x) => ({ ...x, [d.id]: n }))} aria-label={`${d.name}: ${n}`} />
          <span><strong>{n}</strong> {d.anchors[String(n)]}</span></label>)}
      </fieldset>)}
      <label className="small">Note (optional)<br /><textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} style={{ width: '100%' }} aria-label="Grader note" /></label>
      <div className="btnrow mt"><button className="btn btn-primary" disabled={pending || !complete}>{pending ? 'Saving…' : mine ? 'Save revised grade' : 'Save grade'}</button>
        <Link className="btn" href="/converse/grade">Back to the list</Link></div>
      {!complete && <p className="small muted">Score every skill to save.</p>}
      {result?.error && <p role="alert" className="note warn mt">{result.error}</p>}
      {result?.percent !== undefined && <p role="status" className="note mt">Saved. Your scores come to <strong>{result.percent}%</strong> ({result.band}). <span className="muted">Operations can compare your scores with the AI&apos;s.</span></p>}
    </div></form>;
}
