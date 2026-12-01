/**
 * Sending email: one small interface, so the provider is a setting and tests need no network.
 *
 *   MAIL_PROVIDER=resend   RESEND_API_KEY + MAIL_FROM   (Resend, https://resend.com)
 *   MAIL_PROVIDER=outbox   offline test sender: the message is stored in rp.mail_outbox. Refused in production.
 *   (unset)                nothing is sent and the caller is told email is not set up. It never pretends.
 *
 * Message bodies carry a sign-in code, so they are never logged.
 */
import { sql } from '@/lib/db';
import { ApiError } from '../roleplay/service/context';

export interface Mail { to: string; subject: string; text: string }

export function mailMode(): 'resend' | 'outbox' | 'none' {
  const m = process.env.MAIL_PROVIDER;
  if (m === 'resend' && process.env.RESEND_API_KEY && process.env.MAIL_FROM) return 'resend';
  if (m === 'outbox' && process.env.NODE_ENV !== 'production') return 'outbox';
  return 'none';
}

export async function sendMail(mail: Mail): Promise<void> {
  const mode = mailMode();
  if (mode === 'none') throw new ApiError(503, 'MAIL_NOT_CONFIGURED', 'Email sign-in is not available right now. Please try again later.', true);
  if (mode === 'outbox') { await sql`INSERT INTO rp.mail_outbox (to_email, subject, body) VALUES (${mail.to}, ${mail.subject}, ${mail.text})`; return; }
  let res: Response;
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: process.env.MAIL_FROM, to: [mail.to], subject: mail.subject, text: mail.text }), signal: AbortSignal.timeout(10_000),
    });
  } catch { throw new ApiError(503, 'MAIL_FAILED', 'We could not send the email. Please try again in a minute.', true); }
  if (!res.ok) throw new ApiError(503, 'MAIL_FAILED', 'We could not send the email. Please try again in a minute.', true);
}
