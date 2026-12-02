import Link from 'next/link';
import { fmtDateTime } from '@/lib/clock';
import { Pill } from '../../ui';
import { opsActor } from '../conversations/auth';
import { listAllSessions, listParents, packVersions } from '@/modules/hinditutor';
import { AddParent, LessonActions, NewLesson, ParentActions } from './client';
export const dynamic = 'force-dynamic';

export default async function HindiTutorOps() {
  const actor = await opsActor();
  const [parents, packs, sessions] = await Promise.all([listParents(actor), packVersions(actor), listAllSessions(actor, 40)]);
  const tone = (s: string) => (s === 'published' ? 'ok' : s === 'in_review' ? 'warn' : s === 'retired' ? 'mute' : 'info') as 'ok' | 'warn' | 'mute' | 'info';
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">Operations</div><h1>Hindi Tutor</h1>
      <p>Who may sign in, the lessons, and every conversation. The learner side is at <Link href="/hinditutor">/hinditutor</Link>.</p></div>

    <section className="card mb"><div className="card-head"><h2>Parents who can sign in</h2></div><div className="card-body tight tblwrap"><table>
      <thead><tr><th>Email</th><th>Name</th><th>Profiles</th><th>Lessons</th><th>Last sign-in</th><th>Status</th><th></th></tr></thead>
      <tbody>{parents.length === 0 ? <tr><td colSpan={7} className="muted">Nobody is on the list yet.</td></tr> : parents.map((p) => <tr key={p.id}><td>{p.email}</td><td>{p.name ?? '—'}</td><td className="num">{p.children}</td><td className="num">{p.sessions}</td>
        <td className="small">{p.last_sign_in_at ? fmtDateTime(p.last_sign_in_at) : 'never'}</td><td><Pill tone={p.status === 'active' ? 'ok' : 'mute'}>{p.status === 'active' ? 'Active' : 'Switched off'}</Pill></td><td><ParentActions id={p.id} status={p.status} /></td></tr>)}</tbody>
    </table></div></section>
    <section className="card mb"><div className="card-head"><h2>Add a parent</h2></div><div className="card-body"><AddParent /><p className="small muted mt">Only addresses on this list receive a code. Anyone else sees the same message and nothing arrives.</p></div></section>

    <section className="card mb"><div className="card-head"><h2>Lessons (the course)</h2><span className="small muted">The course is the latest published lesson of each day, in day order.</span></div><div className="card-body tight tblwrap"><table>
      <thead><tr><th className="num">Day</th><th>Lesson</th><th>Version</th><th>Status</th><th>Published</th><th></th></tr></thead>
      <tbody>{packs.map((p) => <tr key={p.id}><td className="num">{p.day}</td><td>{p.title}</td><td>{p.version}</td><td><Pill tone={tone(p.status)}>{p.status}</Pill></td><td className="small">{p.published_at ? fmtDateTime(p.published_at) : '—'}</td><td><LessonActions id={p.id} status={p.status} /></td></tr>)}</tbody>
    </table></div></section>
    <section className="card mb"><div className="card-head"><h2>Add or change a lesson</h2></div><div className="card-body"><NewLesson />
      <p className="small muted mt">A published lesson is never edited: a change is a new version number. Have a Hindi speaker check the Devanagari and Roman Hindi before publishing.</p></div></section>

    <section className="card mb"><div className="card-head"><h2>Conversations</h2></div><div className="card-body tight tblwrap"><table>
      <thead><tr><th>Child</th><th>Parent</th><th>Day</th><th>Lesson</th><th>When</th><th>Status</th></tr></thead>
      <tbody>{sessions.length === 0 ? <tr><td colSpan={6} className="muted">No conversations yet.</td></tr> : sessions.map((s) => <tr key={s.id}><td>{s.child}</td><td className="small">{s.parent_email}</td><td className="num">{s.day}</td><td>{s.title}</td><td className="small">{fmtDateTime(s.started_at)}</td><td><Pill tone={s.state === 'completed' ? 'ok' : s.state === 'active' ? 'info' : 'mute'}>{s.state}</Pill></td></tr>)}</tbody>
    </table></div></section>
  </main>;
}
