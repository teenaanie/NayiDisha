import Link from 'next/link';
import { getReport, getSession } from '@/modules/conversation';
import { fmtDateTime } from '@/lib/clock';
import { SignInFirst, WhoAmI, withActor } from '../../../shared';
import { ReportPoller, TipsPoller } from './report-poller';
import { ReportView } from './report-view';
import { TranscriptView } from '../../../transcript-view';
export const dynamic = 'force-dynamic';

export default async function ConversationReport({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await withActor();
  if (!actor) return <SignInFirst />;
  let r, session;
  try { [r, session] = await Promise.all([getReport(actor, id), getSession(actor, id)]); } catch { return <main className="page"><div className="page-head"><h1>Report not found</h1><p><Link href="/converse">Back to topics</Link></p></div></main>; }
  const title = r.report?.topic_title ?? 'Your conversation';
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">Conversation report{r.viewer !== 'owner' ? ` · ${r.learner_name ?? 'learner'} · viewed as ${r.viewer}` : ''}</div><h1>{title}</h1></div>
    <WhoAmI actor={actor} />
    {r.report_status === 'not_finished' && <div className="note">This conversation has not been finished yet. <Link href={`/converse/s/${id}`}>Go back to it</Link>.</div>}
    {r.report_status === 'pending' && <div className="note" role="status"><strong>Preparing your report…</strong> This usually takes under a minute. This page updates by itself.<ReportPoller id={id} /></div>}
    {r.report_status === 'failed' && <div className="note warn" role="status"><strong>Your report is taking longer than usual.</strong> Your conversation is saved and nothing is lost. The NayiDisha team has been told and will fix it. Please check again later.{'error' in r && r.error ? <p className="small">Details for operations: {String(r.error)}</p> : null}</div>}
    {r.report && <ReportView report={JSON.parse(JSON.stringify(r.report))} history={r.history.map((h) => ({ ...h, date: fmtDateTime(h.date) }))} />}
    {session.transcript.length > 1 && <section className="card cv-section" aria-label="Transcript"><div className="card-head"><h2>The conversation</h2><span className="small muted">Exactly as it was heard. Lines marked as not what was said are struck through.</span></div><div className="card-body tight"><TranscriptView turns={JSON.parse(JSON.stringify(session.transcript))} partnerName={session.partner_name} learnerName={session.learner_name} tips={r.report?.turn_tips} tipsPending={'tips_pending' in r && r.tips_pending}/>{'tips_pending' in r && r.tips_pending && <TipsPoller id={id} />}</div></section>}
    <div className="btnrow mt"><Link className="btn btn-primary" href="/converse">Practise another topic</Link>{session.viewer !== 'owner' && <Link className="btn" href="/converse/team">Back to the team</Link>}</div>
  </main>;
}
