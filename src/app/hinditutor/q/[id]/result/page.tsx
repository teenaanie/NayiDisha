import Link from 'next/link';
import '../../../hinditutor.css';
import { quizResult } from '@/modules/hinditutor';
import { contextForParentSafe } from '../../../server';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Hindi Tutor: quiz result' };

const WORD = { got: 'Got it', part: 'Part of it', not_yet: 'Not yet', talked: 'Shared', skipped: 'Skipped' } as const;

export default async function QuizResultPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await contextForParentSafe();
  const back = <p className="mt"><Link className="btn btn-primary" href="/hinditutor">Back to Hindi Tutor</Link></p>;
  if (!ctx) return <main className="page ht-wrap"><div className="ht-head"><h1>Please sign in</h1></div>{back}</main>;
  let r;
  try { r = await quizResult(ctx, id); } catch { return <main className="page ht-wrap"><div className="ht-head"><h1>Quiz not found</h1></div>{back}</main>; }
  if (r.state === 'abandoned' || r.summary.asked === 0) return <main className="page ht-wrap"><div className="ht-head"><h1>No answers yet</h1><p>The quiz ended before any answer, so there is no result. Try again whenever she is ready.</p></div>{back}</main>;
  const s = r.summary; const f = s.first_pass; const fin = s.final;
  const graded = s.rows.filter((x) => x.kind !== 'talk');
  return <main className="page ht-wrap">
    <div className="ht-head"><div className="nd-section-kicker">Quiz result · {r.child_name}</div><h1>{r.quiz.title}</h1><p>{r.quiz.title_english}</p></div>
    {r.state === 'active' && <p className="note warn">The quiz is not finished yet, so this is the result so far.</p>}

    <section className="ht-card ht-coach" aria-label="Summary"><h2 style={{ marginTop: 0 }}>How it went</h2>
      <p className="ht-english" style={{ fontSize: 20 }}>First time through the questions: {f.got} fully right, {f.part} part right, {f.not_yet} to learn again{f.talked ? `, ${f.talked} shared in conversation` : ''}.</p>
      {(fin.got !== f.got || fin.part !== f.part || fin.not_yet !== f.not_yet) && <p>After the second go at the missed ones: {fin.got} fully right, {fin.part} part right, {fin.not_yet} to learn again.</p>}
      {s.to_revisit.length > 0 && <p className="small">{s.to_revisit.length === 1 ? '1 question is' : `${s.to_revisit.length} questions are`} marked below to read again before the school quiz.</p>}
    </section>

    <section aria-label="Every question">
      {s.rows.map((row) => <div key={row.question_id} className="ht-card" aria-label={`Question ${row.question_id}`}>
        <p className="small muted">{row.section === 'oral' ? 'Oral' : row.section === 'written' ? 'Written' : row.section === 'tick' ? 'Tick the right answer' : row.section === 'words' ? 'Word meaning' : 'Talk'} · <strong>{WORD[row.status]}</strong>{row.first !== row.status ? ` (first time: ${WORD[row.first]})` : ''}{s.to_revisit.includes(row.question_id) ? ' · read again' : ''}</p>
        <p className="ht-hindi" lang="hi" style={{ fontSize: 22 }}>{row.ask.hindi}</p><p className="ht-english">{row.ask.english}</p>
        {row.text && <p className="small">She said: <span lang="hi">&ldquo;{row.text}&rdquo;</span></p>}
        {row.covered.length > 0 && <p className="small">Covered: {row.covered.map((c) => c.english).join('; ')}</p>}
        {row.missed.length > 0 && row.status !== 'got' && <p className="small">Still to add: {row.missed.map((c) => c.english).join('; ')}</p>}
        {row.model && row.status !== 'got' && <div className="ht-note"><p className="ht-hindi" lang="hi">{row.model.hindi}</p><p className="ht-roman">{row.model.roman}</p><p className="ht-english">{row.model.english}</p></div>}
      </div>)}
      {graded.length === 0 && <p className="small muted">No graded questions yet.</p>}
    </section>
    {back}
    <p className="small muted">Her words are saved as text. You and the NayiDisha team can read them. An AI helps check the answers; the answers shown come from the lesson itself.</p>
  </main>;
}
