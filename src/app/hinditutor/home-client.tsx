'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { call, ApiFailure } from './client';

export interface HomeChild { id: string; display_name: string; interests: string | null; current_day: number; today_title: string | null; sessions: { session_id: string; day: number; state: string; started_at: string; title: string }[] }
export interface HomeDay { day: number; title: string }

export function Home({ kids, days, email }: { kids: HomeChild[]; days: HomeDay[]; email: string }) {
  const router = useRouter();
  const [name, setName] = useState(''); const [interests, setInterests] = useState('');
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); setMsg(''); try { await fn(); router.refresh(); } catch (e) { setMsg(e instanceof ApiFailure ? e.message : 'Something went wrong. Please try again.'); } finally { setBusy(false); } };
  return <div>
    {kids.map((c) => <section key={c.id} className="ht-card" aria-label={`Profile ${c.display_name}`}>
      <h2 style={{ marginTop: 0 }}>{c.display_name}</h2>
      {c.interests && <p className="small muted">Likes: {c.interests}</p>}
      <p><strong>Day {c.current_day}</strong>{c.today_title ? `: ${c.today_title}` : ' (the next lesson is not ready yet)'}</p>
      <div className="btnrow">
        {c.today_title && <Link className="btn btn-primary ht-big" href={`/hinditutor/learn/${c.id}`}>Start today&apos;s lesson</Link>}
        <label className="small">Another day{' '}<select aria-label={`Choose a day for ${c.display_name}`} value={c.current_day} disabled={busy} onChange={(e) => void act(() => call('PUT', `children/${c.id}`, { day: Number(e.target.value) }))}>{days.map((d) => <option key={d.day} value={d.day}>Day {d.day}: {d.title}</option>)}</select></label>
      </div>
      {c.sessions.length > 0 && <><h3>Past lessons</h3><table className="ht-table"><tbody>{c.sessions.map((s) => <tr key={s.session_id}><td>Day {s.day}</td><td>{s.title}</td><td className="small muted">{new Date(s.started_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</td><td>{s.state === 'completed' ? <Link href={`/hinditutor/s/${s.session_id}/report`}>See the report</Link> : <Link href={`/hinditutor/s/${s.session_id}`}>Continue</Link>}</td></tr>)}</tbody></table></>}
      <p className="small mt"><button type="button" className="cv-link" disabled={busy} onClick={() => { if (confirm(`Remove ${c.display_name} and everything she said? This cannot be undone.`)) void act(() => call('DELETE', `children/${c.id}`)); }}>Remove this profile and everything she said</button></p>
    </section>)}
    <section className="ht-card" aria-label="Add a child">
      <h2 style={{ marginTop: 0 }}>{kids.length ? 'Add another profile' : 'Who is learning?'}</h2>
      <form onSubmit={(e) => { e.preventDefault(); void act(async () => { await call('POST', 'children', { name, interests }); setName(''); setInterests(''); }); }}>
        <label htmlFor="ht-name"><strong>The name she likes to be called</strong> <span className="small muted">(it can be a made-up name)</span></label>
        <input id="ht-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} style={{ width: '100%' }} />
        <label htmlFor="ht-int" className="mt"><strong>Things she likes</strong> <span className="small muted">(optional, for example music, cricket)</span></label>
        <input id="ht-int" value={interests} maxLength={200} onChange={(e) => setInterests(e.target.value)} style={{ width: '100%' }} />
        <div className="btnrow mt"><button className="btn btn-primary" disabled={busy || !name.trim()}>Add her</button></div>
      </form>
    </section>
    {msg && <p role="alert" className="note warn">{msg}</p>}
    <p className="small muted">Signed in as {email}. <button type="button" className="cv-link" onClick={async () => { await call('POST', 'auth/sign-out'); router.refresh(); }}>Sign out</button></p>
    <p className="small muted">Her words are saved as text with each report. You and the NayiDisha team can read them. No recording is kept. An AI is the coach and also writes the report.</p>
  </div>;
}
