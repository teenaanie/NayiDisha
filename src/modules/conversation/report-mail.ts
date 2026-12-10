/**
 * The emailed summary of a finished report (practice accounts only).
 *
 * Sent once per conversation, built from the saved report in code (no model call), and it never
 * affects the report: any failure here is swallowed and logged without the message body.
 * It holds scores and short advice, no transcript. The full report stays behind sign-in.
 */
import { sql } from '@/lib/db';
import { mailMode, sendMail, type Mail } from './mail';
import type { Report } from './report';

const origin = () => (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/+$/, '');

const minutes = (ms: number) => { const m = Math.max(1, Math.round(ms / 60_000)); return `${m} minute${m === 1 ? '' : 's'}`; };

/** Pure: the message for a ready report. Returns null when there is nothing worth sending. */
export function summaryMail(to: string, sessionId: string, r: Report): Mail | null {
  if (r.status !== 'ready' || !r.result || !r.dimensions) return null;
  const lines: string[] = [];
  lines.push(`Your practice conversation is done. Topic: ${r.topic_title} (${minutes(r.duration_ms)}).`, '');
  lines.push(`Overall: ${r.result.percent}%, ${r.result.band_label}`, r.result.band_description, '');
  lines.push('Your skills');
  for (const d of r.dimensions) lines.push(`  ${d.name}: ${d.score} of ${d.max}`);
  if (r.strengths.length) { lines.push('', 'What went well'); for (const s of r.strengths.slice(0, 3)) lines.push(`  - ${s.text}`); }
  if (r.improvements.length) {
    lines.push('', 'What to work on');
    for (const i of r.improvements.slice(0, 3)) lines.push(`  - ${i.issue}`, `    Try: ${i.better}`);
  }
  if (r.next_goal) lines.push('', `Your next goal: ${r.next_goal}`);
  const base = origin();
  lines.push('', base ? `See the full report, with a better way to say each of your sentences:\n${base}/converse/s/${sessionId}` : 'See the full report, with a better way to say each of your sentences, under My conversations after you sign in.');
  lines.push('', 'This is indicative practice feedback, not a test result or a certificate.', '', 'NayiDisha spoken English practice');
  return { to, subject: `Your practice report: ${r.topic_title}, ${r.result.percent}%`, text: lines.join('\n') };
}

/** Send the summary if this conversation belongs to a practice account and none was sent yet. Never throws. */
export async function emailReportSummary(session: { id: string; tenant_id: string; learner_id: string }, report: Report): Promise<'sent' | 'skipped' | 'failed'> {
  try {
    if (report.status !== 'ready' || mailMode() === 'none') return 'skipped';
    const [acct] = await sql<{ email: string }[]>`SELECT email FROM rp.pub_account WHERE user_id = ${session.learner_id} AND tenant_id = ${session.tenant_id} AND status = 'active'`;
    if (!acct) return 'skipped';   // staff and candidates are not emailed
    const mail = summaryMail(acct.email, session.id, report);
    if (!mail) return 'skipped';
    // Claim first, so two runs of the same job cannot both send; give the claim back if sending fails.
    const [claim] = await sql<{ id: string }[]>`UPDATE rp.conv_session SET summary_emailed_at = now() WHERE id = ${session.id} AND tenant_id = ${session.tenant_id} AND summary_emailed_at IS NULL RETURNING id`;
    if (!claim) return 'skipped';
    try { await sendMail(mail); return 'sent'; }
    catch { await sql`UPDATE rp.conv_session SET summary_emailed_at = NULL WHERE id = ${session.id}`; console.error('report summary email failed', { session: session.id }); return 'failed'; }
  } catch { console.error('report summary email error', { session: session.id }); return 'failed'; }
}
