'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { addStaffAction, changeStaffAction } from './actions';

export function AddStaff() {
  const router = useRouter();
  const [email, setEmail] = useState(''); const [name, setName] = useState(''); const [sup, setSup] = useState(false);
  const [msg, setMsg] = useState(''); const [pending, start] = useTransition();
  return <form onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await addStaffAction(email, name, sup); if (r.error) setMsg(r.error); else { setMsg('Added.'); setEmail(''); setName(''); setSup(false); router.refresh(); } }); }}>
    <div className="field"><label htmlFor="sf-email">Email</label><input id="sf-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" /></div>
    <div className="field"><label htmlFor="sf-name">Name</label><input id="sf-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></div>
    <label className="small"><input type="checkbox" checked={sup} onChange={(e) => setSup(e.target.checked)} /> Super admin (can change this list)</label>
    <div className="btnrow mt"><button className="btn btn-primary" disabled={pending || !email.trim()}>{pending ? 'Adding…' : 'Add to the list'}</button>{msg && <span role="status" className="small">{msg}</span>}</div>
  </form>;
}

export function RowActions({ email, active, canEdit, isSelf }: { email: string; active: boolean; canEdit: boolean; isSelf: boolean }) {
  const router = useRouter();
  const [msg, setMsg] = useState(''); const [pending, start] = useTransition();
  if (!canEdit) return null;
  const go = (a: 'deactivate' | 'activate' | 'remove') => start(async () => { if (a === 'remove' && !confirm(`Remove ${email} from the list?`)) return; const r = await changeStaffAction(email, a); if (r.error) setMsg(r.error); else router.refresh(); });
  return <span className="btnrow">{!isSelf && (active ? <button className="btn btn-sm" disabled={pending} onClick={() => go('deactivate')}>Switch off</button> : <button className="btn btn-sm" disabled={pending} onClick={() => go('activate')}>Switch on</button>)}
    {!isSelf && <button className="btn btn-sm" disabled={pending} onClick={() => go('remove')}>Remove</button>}{msg && <span role="alert" className="small"> {msg}</span>}</span>;
}
