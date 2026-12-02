import { fmtDateTime } from '@/lib/clock';
import { Pill } from '../../../ui';
import { opsActor } from '../../conversations/auth';
import { packVersions } from '@/modules/hinditutor';
import { LessonActions, NewLesson } from '../client';
import { HindiNav } from '../nav';
export const dynamic = 'force-dynamic';

export default async function HindiLessons() {
  const actor = await opsActor();
  const packs = await packVersions(actor);
  const tone = (s: string) => (s === 'published' ? 'ok' : s === 'in_review' ? 'warn' : s === 'retired' ? 'mute' : 'info') as 'ok' | 'warn' | 'mute' | 'info';
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">Operations</div><h1>Hindi Tutor: lessons</h1><p>The course is the latest published lesson of each day, in day order. A new day is a published lesson with the next day number: no deploy needed.</p></div>
    <HindiNav current="lessons" />
    <section className="card mb"><div className="card-head"><h2>Lessons (the course)</h2></div><div className="card-body tight tblwrap"><table>
      <thead><tr><th className="num">Day</th><th>Lesson</th><th>Version</th><th>Status</th><th>Published</th><th></th></tr></thead>
      <tbody>{packs.map((p) => <tr key={p.id}><td className="num">{p.day}</td><td>{p.title}</td><td>{p.version}</td><td><Pill tone={tone(p.status)}>{p.status}</Pill></td><td className="small">{p.published_at ? fmtDateTime(p.published_at) : '—'}</td><td><LessonActions id={p.id} status={p.status} /></td></tr>)}</tbody>
    </table></div></section>
    <section className="card mb"><div className="card-head"><h2>Add or change a lesson</h2></div><div className="card-body"><NewLesson />
      <p className="small muted mt">A published lesson is never edited: a change is a new version number. Have a Hindi speaker check the Devanagari and Roman Hindi before publishing.</p></div></section>
  </main>;
}
