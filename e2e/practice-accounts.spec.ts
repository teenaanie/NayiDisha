import postgres from 'postgres';
import { test, expect, identityCookie } from './fixtures';
import { E2E_DATABASE_URL, E2E_PORT } from './env';

/**
 * Practice accounts: a person signs in at /practice with an emailed code, reaches only the conversation coach,
 * and has a limited number of conversations that operations can change. The emails go to a local table
 * (MAIL_PROVIDER=outbox), never to a real inbox.
 */
const BASE = `http://127.0.0.1:${E2E_PORT}`;
const EMAIL = 'pub.e2e@example.com';

async function lastCode(email: string): Promise<string> {
  const db = postgres(E2E_DATABASE_URL, { max: 1 });
  try {
    const [m] = await db<{ subject: string }[]>`SELECT subject FROM rp.mail_outbox WHERE to_email = ${email} ORDER BY created_at DESC LIMIT 1`;
    return m?.subject.match(/\d{6}/)?.[0] ?? '';
  } finally { await db.end(); }
}

test('sign in with an emailed code, use the limit, and operations raise it', async ({ browser }) => {
  // ---- the learner signs in ----
  const lctx = await browser.newContext();
  const page = await lctx.newPage();
  await page.goto(`${BASE}/practice`);
  await expect(page.getByRole('heading', { name: 'Spoken English practice' })).toBeVisible();
  await page.getByLabel('Your email address').fill(EMAIL);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await expect(page.getByLabel('Your code')).toBeVisible();
  await expect.poll(() => lastCode(EMAIL)).toMatch(/^\d{6}$/);
  const code = await lastCode(EMAIL);

  // A wrong code is refused with a calm message.
  await page.getByLabel('Your code').fill(code === '000000' ? '111111' : '000000');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('That code is not right or has expired')).toBeVisible();
  await page.getByLabel('Your code').fill(code);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/converse$/);
  await expect(page.getByRole('heading', { name: 'Conversation practice' })).toBeVisible();
  await expect(page.getByText('Practice conversations left: 3 of 3')).toBeVisible();
  await expect(page.getByLabel('Choose a topic').locator('option')).toHaveCount(9);

  // ---- only the conversation coach: nothing else in the app knows this person ----
  await page.goto(`${BASE}/ops/conversations/people`);
  await expect(page.getByRole('heading', { name: 'Practice accounts' })).toHaveCount(0);
  await expect(page.getByText(EMAIL)).toHaveCount(0);
  await page.goto(`${BASE}/converse/team`);
  await expect(page.getByText('This page needs the manager role.')).toBeVisible();
  const v1 = await lctx.request.get(`${BASE}/api/v1/me`);
  expect([401, 403, 404]).toContain(v1.status());

  // ---- operations see the new person and set the limit to 1 ----
  const octx = await browser.newContext();
  await octx.addCookies([identityCookie('ADMIN-001', 'ADMIN')]);
  const ops = await octx.newPage();
  await ops.goto(`${BASE}/ops/conversations/people`);
  await expect(ops.getByRole('heading', { name: 'Practice accounts' })).toBeVisible();
  const row = ops.getByRole('row', { name: new RegExp(EMAIL) });
  await expect(row).toBeVisible();
  await ops.getByRole('spinbutton', { name: `Limit for ${EMAIL}` }).fill('1');
  await ops.getByRole('button', { name: `Set limit for ${EMAIL}` }).click();
  await expect(ops.getByRole('row', { name: new RegExp(`${EMAIL}.*1 left`) })).toBeVisible();

  // ---- the learner can start one conversation, and not a second ----
  const first = await lctx.request.post(`${BASE}/api/converse/sessions`, { data: { topic_id: 'CV_INTRO' } });
  expect(first.status()).toBe(201);
  const second = await lctx.request.post(`${BASE}/api/converse/sessions`, { data: { topic_id: 'CV_STUDY' } });
  expect(second.status()).toBe(403);
  expect((await second.json()).error.code).toBe('PRACTICE_LIMIT');
  // The one already begun can still be resumed.
  expect((await lctx.request.post(`${BASE}/api/converse/sessions`, { data: { topic_id: 'CV_INTRO' } })).status()).toBe(200);
  await page.goto(`${BASE}/converse`);
  await expect(page.getByText('You have used all your practice conversations')).toBeVisible();
  await page.getByLabel('Choose a topic').selectOption({ label: 'My studies and final-year project' });
  await expect(page.getByText('No practice conversations left')).toBeVisible();
  await expect(page.getByRole('link', { name: /^Start (?!a conversation)/ })).toHaveCount(0);

  // ---- operations add 2; the learner can start again ----
  await ops.reload();
  await ops.getByRole('button', { name: `Add 1 to ${EMAIL}` }).click();
  await expect(ops.getByRole('row', { name: new RegExp(`${EMAIL}.*1 left`) })).toBeVisible();
  const third = await lctx.request.post(`${BASE}/api/converse/sessions`, { data: { topic_id: 'CV_STUDY' } });
  expect(third.status()).toBe(201);
  await ops.reload();
  await expect(ops.getByText('Conversations taken')).toBeVisible();
  await expect(ops.getByRole('row', { name: new RegExp(`${EMAIL}.*none left`) })).toBeVisible();

  // ---- switching the account off ends its access at once ----
  await ops.getByRole('button', { name: `Switch off ${EMAIL}` }).click();
  await expect(ops.getByRole('row', { name: new RegExp(`${EMAIL}.*switched off`) })).toBeVisible();
  expect((await lctx.request.get(`${BASE}/api/converse/sessions`)).status()).toBe(401);

  // ---- sign out is available while signed in; the sign-in page comes back ----
  await ops.getByRole('button', { name: `Switch on ${EMAIL}` }).click();
  await expect(ops.getByRole('row', { name: new RegExp(`${EMAIL}.*left|none left`) })).toBeVisible();
  await page.goto(`${BASE}/converse`);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/practice$/);
  await lctx.close(); await octx.close();
});
