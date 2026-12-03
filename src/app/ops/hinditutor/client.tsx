'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { addParentAction, createPackAction, discardPackAction, publishPackAction, setParentStatusAction, submitPackAction, type Result } from './actions';

export function AddParent() {
  const router = useRouter();
  const [email, setEmail] = useState(''); const [name, setName] = useState(''); const [msg, setMsg] = useState(''); const [pending, start] = useTransition();
  return <form onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await addParentAction(email, name); if (r.error) setMsg(r.error); else { setMsg('Added.'); setEmail(''); setName(''); router.refresh(); } }); }}>
    <div className="field"><label htmlFor="hp-email">Parent&apos;s email</label><input id="hp-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" /></div>
    <div className="field"><label htmlFor="hp-name">Name</label><input id="hp-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></div>
    <div className="btnrow mt"><button className="btn btn-primary" disabled={pending || !email.trim()}>{pending ? 'Adding…' : 'Add to the list'}</button>{msg && <span role="status" className="small">{msg}</span>}</div>
  </form>;
}

export function ParentActions({ id, status }: { id: string; status: 'active' | 'disabled' }) {
  const router = useRouter(); const [pending, start] = useTransition(); const [msg, setMsg] = useState('');
  return <span className="btnrow"><button className="btn btn-sm" disabled={pending} onClick={() => start(async () => { const r = await setParentStatusAction(id, status === 'active' ? 'disabled' : 'active'); if (r.error) setMsg(r.error); else router.refresh(); })}>{status === 'active' ? 'Switch off' : 'Switch on'}</button>{msg && <span role="alert" className="small"> {msg}</span>}</span>;
}

export function NewLesson({ initial = '' }: { initial?: string }) {
  const router = useRouter(); const [text, setText] = useState(initial); const [res, setRes] = useState<Result | null>(null); const [pending, start] = useTransition();
  return <form onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await createPackAction(text); setRes(r); if (r.ok) { setText(''); router.refresh(); } }); }}>
    <label htmlFor="pk-json" className="small">Paste a lesson (the whole pack.json), or start from an existing one with "Start a new version from this". A change needs a higher version number; a new day is a lesson with the next day number.</label>
    <textarea id="pk-json" rows={initial ? 20 : 8} value={text} onChange={(e) => setText(e.target.value)} style={{ width: '100%', fontFamily: 'monospace' }} spellCheck={false} />
    <div className="btnrow mt"><button className="btn btn-primary" disabled={pending || !text.trim()}>{pending ? 'Checking…' : 'Save as a draft'}</button>{res?.ok && <span role="status" className="small">Saved as a draft.</span>}</div>
    {res?.error && <p role="alert" className="note warn mt">{res.error}</p>}
    {res?.errors && <ul role="alert" className="small">{res.errors.map((e, i) => <li key={i}><code>{e.path || '/'}</code> {e.message}</li>)}</ul>}
  </form>;
}

export function LessonActions({ id, status }: { id: string; status: string }) {
  const router = useRouter(); const [pending, start] = useTransition(); const [msg, setMsg] = useState(''); const [note, setNote] = useState('');
  const run = (fn: () => Promise<Result>) => start(async () => { const r = await fn(); if (r.error) setMsg(r.error); else router.refresh(); });
  if (status === 'draft') return <span className="btnrow"><button className="btn btn-sm" disabled={pending} onClick={() => run(() => submitPackAction(id))}>Submit for review</button><button className="btn btn-sm" disabled={pending} onClick={() => run(() => discardPackAction(id))}>Discard</button>{msg && <span role="alert" className="small"> {msg}</span>}</span>;
  if (status === 'in_review') return <span className="btnrow"><input aria-label="Review note" placeholder="Review note" value={note} onChange={(e) => setNote(e.target.value)} /><button className="btn btn-sm btn-primary" disabled={pending} onClick={() => run(() => publishPackAction(id, note))}>Publish</button><button className="btn btn-sm" disabled={pending} onClick={() => run(() => discardPackAction(id))}>Discard</button>{msg && <span role="alert" className="small"> {msg}</span>}</span>;
  return null;
}
