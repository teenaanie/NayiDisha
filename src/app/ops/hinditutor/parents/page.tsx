import { fmtDateTime } from '@/lib/clock';
import { Pill } from '../../../ui';
import { opsActor } from '../../conversations/auth';
import { listParents } from '@/modules/hinditutor';
import { AddParent, ParentActions } from '../client';
import { HindiNav } from '../nav';
export const dynamic = 'force-dynamic';

export default async function HindiParents() {
  const actor = await opsActor();
  const parents = await listParents(actor);
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">Operations</div><h1>Hindi Tutor: parents</h1><p>Only the parents on this list can sign in at <code>/hinditutor</code>.</p></div>
    <HindiNav current="parents" />
    <section className="card mb"><div className="card-head"><h2>Parents who can sign in</h2></div><div className="card-body tight tblwrap"><table>
      <thead><tr><th>Email</th><th>Name</th><th>Profiles</th><th>Lessons</th><th>Last sign-in</th><th>Status</th><th></th></tr></thead>
      <tbody>{parents.length === 0 ? <tr><td colSpan={7} className="muted">Nobody is on the list yet.</td></tr> : parents.map((p) => <tr key={p.id}><td>{p.email}</td><td>{p.name ?? '—'}</td><td className="num">{p.children}</td><td className="num">{p.sessions}</td>
        <td className="small">{p.last_sign_in_at ? fmtDateTime(p.last_sign_in_at) : 'never'}</td><td><Pill tone={p.status === 'active' ? 'ok' : 'mute'}>{p.status === 'active' ? 'Active' : 'Switched off'}</Pill></td><td><ParentActions id={p.id} status={p.status} /></td></tr>)}</tbody>
    </table></div></section>
    <section className="card mb"><div className="card-head"><h2>Add a parent</h2></div><div className="card-body"><AddParent /><p className="small muted mt">Only addresses on this list receive a code. Anyone else sees the same message and nothing arrives.</p></div></section>
  </main>;
}
