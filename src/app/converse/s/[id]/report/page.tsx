import Link from 'next/link';
import { getReport } from '@/modules/conversation';
import { fmtDateTime } from '@/lib/clock';
import { SignInFirst, WhoAmI, withActor } from '../../../shared';
import { ReportPoller } from './report-poller';
import { ReportView } from './report-view';
export const dynamic = 'force-dynamic';

export default async function ConversationReport({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await withActor();
  if (!actor) return <SignInFirst />;
  let r;
  try { r = await getReport(actor, id); } catch { return <main className="page"><div className="page-head"><h1>Report not found</h1><p><Link href="/converse">Back to topics</Link></p></div></main>; }
  const title = r.report?.topic_title ?? 'Your conversation';
  return <main className="page">
    <div className="page-head"><div className="nd-section-kicker">Conversation report{r.viewer !== 'owner' ? ` · viewed as ${r.viewer}` : ''}</div><h1>{title}</h1></div>
    <WhoAmI actor={actor} />
    {r.report_status === 'not_finished' && <div className="note">This conversation has not been finished yet. <Link href={`/converse/s/${id}`}>Go back to it</Link>.</div>}
    {r.report_status === 'pending' && <div className="note" role="status"><strong>Preparing your report…</strong> This usually takes under a minute. This page updates by itself.<ReportPoller id={id} /></div>}
    {r.report_status === 'failed' && <div className="note warn" role="status"><strong>Your report is taking longer than usual.</strong> Your conversation is saved and nothing is lost. The NayiDisha team has been told and will fix it. Please check again later.{'error' in r && r.error ? <p className="small">Details for operations: {String(r.error)}</p> : null}</div>}
    {r.report && <ReportView report={JSON.parse(JSON.stringify(r.report))} history={r.history.map((h) => ({ ...h, date: fmtDateTime(h.date) }))} />}
    <div className="btnrow mt"><Link className="btn btn-primary" href="/converse">Practise another topic</Link></div>
  </main>;
}
