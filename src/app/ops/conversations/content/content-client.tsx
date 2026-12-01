'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Pill } from '../../../ui';
import { createDraftAction, discardAction, publishAction, sendBackAction, submitAction, viewAction, type Result } from '../actions';

interface Row { id: string; item_id: string; version: string; status: string; title: string; created_by: string; submitted_by: string | null; published_by: string | null; review_note: string | null; created_at: string; published_at: string | null }
const TONE: Record<string, 'ok' | 'warn' | 'info' | 'mute'> = { published: 'ok', in_review: 'warn', draft: 'info', retired: 'mute' };
const when = (d: string | null) => d ? new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export function ContentAdmin({ kind, title, rows, canAuthor, canReview }: { kind: 'topic' | 'rubric'; title: string; rows: Row[]; canAuthor: boolean; canReview: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<Result | null>(null);
  const [viewing, setViewing] = useState<{ id: string; json: string } | null>(null);
  const [draft, setDraft] = useState('');
  const run = (fn: () => Promise<Result>, after?: () => void) => start(async () => { const r = await fn(); setMsg(r); if (r.ok) { after?.(); router.refresh(); } });
  const word = kind === 'topic' ? 'topic' : 'rubric';
  return <section className="card mb" aria-label={title}><div className="card-head"><h2>{title}</h2><span className="small muted">{rows.length} version{rows.length === 1 ? '' : 's'}</span></div>
    <div className="card-body tight tblwrap"><table>
      <thead><tr><th>{kind === 'topic' ? 'Topic' : 'Rubric'}</th><th>Version</th><th>Status</th><th>People</th><th>Note</th><th /></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.id}>
        <td>{r.title}<div className="small muted">{r.item_id}</div></td><td className="num">{r.version}</td><td><Pill tone={TONE[r.status] ?? 'mute'}>{r.status.replace('_', ' ')}</Pill></td>
        <td className="small">drafted by {r.created_by}{r.submitted_by && <>, submitted by {r.submitted_by}</>}{r.published_by && <>, published by {r.published_by} on {when(r.published_at)}</>}</td>
        <td className="small">{r.review_note ?? '—'}</td>
        <td><div className="btnrow">
          <button className="btn btn-sm" disabled={pending} onClick={() => viewing?.id === r.id ? setViewing(null) : run(async () => { const x = await viewAction(kind, r.id); if (x.json) setViewing({ id: r.id, json: x.json }); return x.json ? { ok: true } : x; })}>{viewing?.id === r.id ? 'Hide' : 'View'}</button>
          {r.status === 'draft' && canAuthor && <button className="btn btn-sm" disabled={pending} onClick={() => run(() => submitAction(kind, r.id))}>Submit for review</button>}
          {r.status === 'in_review' && canReview && <><button className="btn btn-sm btn-primary" disabled={pending} onClick={() => run(() => publishAction(kind, r.id, note), () => setNote(''))}>Publish</button>
            <button className="btn btn-sm" disabled={pending} onClick={() => run(() => sendBackAction(kind, r.id, note), () => setNote(''))}>Send back</button></>}
          {(r.status === 'draft' || r.status === 'in_review') && canAuthor && <button className="btn btn-sm" disabled={pending} onClick={() => { if (window.confirm(`Discard ${r.title} ${r.version}? The draft is deleted and cannot be brought back. Published versions are never affected.`)) run(() => discardAction(kind, r.id)); }}>Discard</button>}
        </div></td></tr>)}</tbody>
    </table></div>
    <div className="card-body">
      {viewing && <pre className="small" style={{ maxHeight: 340, overflow: 'auto', background: 'var(--surface-2)', padding: 12, borderRadius: 6 }} aria-label={`${word} JSON`}>{viewing.json}</pre>}
      {canReview && <label className="small">Note for publish or send back<br /><input type="text" value={note} maxLength={500} style={{ width: '100%', maxWidth: 520 }} onChange={(e) => setNote(e.target.value)} placeholder="Required when sending back" /></label>}
      {canAuthor && <details className="mt"><summary><strong>New {word} version</strong></summary>
        <p className="small muted">Paste the whole JSON file. It is checked against the same rules as the seed files, and every problem is listed with its path.</p>
        <textarea value={draft} rows={8} style={{ width: '100%', fontFamily: 'var(--mono)' }} aria-label={`New ${word} JSON`} onChange={(e) => setDraft(e.target.value)} />
        <div className="btnrow mt"><button className="btn btn-primary" disabled={pending || !draft.trim()} onClick={() => run(() => createDraftAction(kind, draft), () => setDraft(''))}>Create draft</button></div>
      </details>}
      {msg?.error && <div role="alert" className="note warn mt">{msg.error}{msg.errors && <ul>{msg.errors.map((e, i) => <li key={i}><code>{e.path || '/'}</code> {e.message}</li>)}</ul>}</div>}
      {msg?.ok && !msg.error && <p role="status" className="small mt">Done.</p>}
    </div></section>;
}
