import Link from 'next/link';
import { opsActor } from '../../../conversations/auth';
import { publishedLessons } from '@/modules/hinditutor';
import { HindiNav } from '../../nav';
import { LessonView } from '../../lesson-view';
import { PrintButton } from '../../print-button';
export const dynamic = 'force-dynamic';

/** The whole course as a child meets it, one lesson after another, to proofread or print. */
export default async function ReviewAll() {
  const actor = await opsActor();
  const lessons = await publishedLessons(actor);
  return <main className="page">
    <div className="page-head no-print"><div className="nd-section-kicker">Operations</div><h1>Hindi Tutor: the whole course</h1>
      <p>The latest published lesson of each day, in order ({lessons.length} {lessons.length === 1 ? 'day' : 'days'}). Each lesson prints on its own page.</p></div>
    <div className="no-print"><HindiNav current="lessons" /></div>
    <div className="btnrow mb no-print"><Link className="btn btn-sm" href="/ops/hinditutor/lessons">← Lessons</Link><PrintButton />
      {lessons.map((l) => <a key={l.id} className="btn btn-sm" href={`#day-${l.bundle.pack.day}`}>Day {l.bundle.pack.day}</a>)}</div>
    {lessons.map((l) => <div key={l.id} id={`day-${l.bundle.pack.day}`}><LessonView pack={l.bundle} version={l.version} /><p className="small no-print"><Link href={`/ops/hinditutor/lessons/${l.id}`}>Open Day {l.bundle.pack.day} on its own, or start a new version from it</Link></p></div>)}
  </main>;
}
