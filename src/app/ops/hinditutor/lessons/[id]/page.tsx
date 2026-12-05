import Link from 'next/link';
import { Pill } from '../../../../ui';
import { opsActor } from '../../../conversations/auth';
import { getPackVersion } from '@/modules/hinditutor';
import { HindiNav } from '../../nav';
import { LessonView } from '../../lesson-view';
import { PrintButton } from '../../print-button';
export const dynamic = 'force-dynamic';

/** One lesson, read in full: every phrase and every line the coach may say, to proofread. */
export default async function LessonReview({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await opsActor();
  let l;
  try { l = await getPackVersion(actor, id); } catch { return <main className="page"><div className="page-head"><h1>Lesson not found</h1><p><Link href="/ops/hinditutor/lessons">Back to the lessons</Link></p></div></main>; }
  return <main className="page">
    <div className="page-head no-print"><div className="nd-section-kicker">Operations</div><h1>Hindi Tutor: review a lesson</h1>
      <p>Everything a child will see or hear in this lesson, in Devanagari, Roman Hindi and English. Have a Hindi speaker read it, then start a new version with any corrections.</p></div>
    <div className="no-print"><HindiNav current="lessons" /></div>
    <div className="btnrow mb no-print"><Link className="btn btn-sm" href="/ops/hinditutor/lessons">← All lessons</Link>
      <Link className="btn btn-sm btn-primary" href={`/ops/hinditutor/lessons?from=${l.id}#new-lesson`}>Start a new version from this</Link><PrintButton />
      <Pill tone={l.status === 'published' ? 'ok' : l.status === 'in_review' ? 'warn' : 'info'}>{l.status}</Pill></div>
    <LessonView pack={l.bundle} version={l.version} status={l.status} />
    {l.review_note && <p className="small muted">Review note: {l.review_note}</p>}
    <details className="no-print"><summary className="small">The lesson as JSON</summary><pre className="small" style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(l.bundle, null, 2)}</pre></details>
  </main>;
}
