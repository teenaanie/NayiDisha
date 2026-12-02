import { requireRole } from '@/lib/auth';
import { fmtDateTime } from '@/lib/clock';
import { Pill } from '../../ui';
import { currentStaff, listStaff } from '@/modules/staff-access';
import { AddStaff, RowActions } from './client';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Staff access' };

/** Who may sign in on the main page. Administrators read it; only a super admin changes it. */
export default async function StaffAccess() {
  await requireRole(['ADMIN']);
  const [rows, me] = await Promise.all([listStaff(), currentStaff()]);
  const canEdit = !!me?.is_super;
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">Operations</div><h1>Staff access</h1>
      <p>Only the people listed here can sign in on the main page, by an emailed code. Everyone listed gets full administrator access. Anyone not listed cannot get in, and the page does not tell them why.</p></div>
    {!canEdit && <div className="note warn mb" role="status">{me ? 'Only a super admin can change this list.' : 'You are signed in with the older demo sign-in, so the list is read-only. Sign in with your emailed code to change it.'}</div>}
    <section className="card mb"><div className="card-head"><h2>People who can sign in</h2></div><div className="card-body tight tblwrap"><table>
      <thead><tr><th>Email</th><th>Name</th><th>Access</th><th>Last sign-in</th><th>Added by</th><th></th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.email}><td>{r.email}</td><td>{r.name ?? '—'}</td>
        <td>{r.is_super ? <Pill tone="info">Super admin</Pill> : <Pill>Admin</Pill>} {!r.active && <Pill tone="mute">Switched off</Pill>}</td>
        <td className="small">{r.last_sign_in_at ? fmtDateTime(r.last_sign_in_at) : 'never'}</td><td className="small">{r.added_by ?? '—'}</td>
        <td><RowActions email={r.email} active={r.active} canEdit={canEdit} isSelf={r.email === me?.email} /></td></tr>)}</tbody>
    </table></div></section>
    {canEdit && <section className="card"><div className="card-head"><h2>Add someone</h2></div><div className="card-body"><AddStaff />
      <p className="small muted mt">A switched-off or removed person is refused at the next sign-in. A session they already have lasts up to 8 hours.</p></div></section>}
  </main>;
}
