import { test as base, expect, type Page } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { E2E_SECRET, E2E_PORT } from './env';

/** The app's demo identity cookie, signed with the local test secret. */
export function identityCookie(id: string, role: string) {
  const body = Buffer.from(JSON.stringify({ id, role, expires: Date.now() + 3_600_000 })).toString('base64url');
  return { name: 'nd_identity', value: `${body}.${createHmac('sha256', E2E_SECRET).update(body).digest('base64url')}`, url: `http://127.0.0.1:${E2E_PORT}` };
}

/** The demo administrator acting as one of the seeded practice-coach accounts (the app's own "act as" cookie), e.g. a learner or a manager. */
export function actAsCookie(subject: string) {
  const v = `nayidisha|${subject}`;
  return { name: 'rp_act_as', value: `${Buffer.from(v).toString('base64url')}.${createHmac('sha256', E2E_SECRET).update('rp_act_as:' + v).digest('base64url')}`, url: `http://127.0.0.1:${E2E_PORT}` };
}

/** Signed in as the demo administrator (operator pages, practice coach). Records speech instead of playing it. */
export const test = base.extend<{ admin: Page }>({
  admin: async ({ page, context }, use) => {
    await context.addCookies([identityCookie('ADMIN-001', 'ADMIN')]);
    await page.addInitScript(() => {
      (window as unknown as { __spoken: string[] }).__spoken = [];
      if ('speechSynthesis' in window) window.speechSynthesis.speak = (u: SpeechSynthesisUtterance) => { (window as unknown as { __spoken: string[] }).__spoken.push(u.text); setTimeout(() => u.onend?.(new Event('end') as SpeechSynthesisEvent), 30); };
    });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await use(page);
    expect(errors, 'uncaught errors in the page').toEqual([]);
  },
});
export { expect };

/** A learner (through the API the screens use) has a finished, scored conversation. Returns its id. */
export async function finishedConversation(browser: import('@playwright/test').Browser, learnerSubject: string, topicId: string, answers: string[]) {
  const base = `http://127.0.0.1:${E2E_PORT}`;
  const ctx = await browser.newContext();
  await ctx.addCookies([identityCookie('ADMIN-001', 'ADMIN'), actAsCookie(learnerSubject)]);
  const post = async (path: string, data?: unknown) => { const r = await ctx.request.post(`${base}/api/converse/${path}`, { data }); expect(r.ok(), `${path} ${r.status()}`).toBeTruthy(); return r.json(); };
  const id: string = (await post('sessions', { topic_id: topicId })).session.session_id;
  for (const [i, text] of answers.entries()) await post(`sessions/${id}/turns`, { client_message_id: `pilot-${i}-${Date.now()}`, text, input_mode: 'text' });
  await post(`sessions/${id}/finish`);
  await expect.poll(async () => (await (await ctx.request.get(`${base}/api/converse/sessions/${id}/report`)).json()).report_status, { timeout: 90_000 }).toBe('ready');
  await ctx.close();
  return id;
}

/**
 * Allow voice on the pre-brief, if it is still asked for. A click that lands before the page has finished loading does
 * nothing, so the click is repeated until the choice shows as saved (the microphone test appears).
 */
export async function allowVoice(page: Page) {
  const allow = page.getByRole('button', { name: 'Allow voice' });
  const ready = page.getByRole('button', { name: 'Test my microphone' });
  // Wait until the pre-brief has loaded and shows one state or the other, rather than asking about a page still being navigated to.
  await expect(allow.or(ready)).toBeVisible();
  if (!(await allow.isVisible())) return;
  await expect(async () => {
    await allow.click({ timeout: 3000 });
    await expect(ready).toBeVisible({ timeout: 4000 });
  }).toPass({ timeout: 40_000 });
}
