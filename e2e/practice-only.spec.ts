import postgres from 'postgres';
import type { Browser } from '@playwright/test';
import { test, expect } from './fixtures';
import { E2E_DATABASE_URL, E2E_PORT } from './env';

/**
 * A person who signs in at /practice sees the start of a conversation and their own conversations, and nothing
 * else: no workspace menu, no links into the rest of the app, and no way to read another learner's conversation.
 */
const BASE = `http://127.0.0.1:${E2E_PORT}`;

async function lastCode(email: string): Promise<string> {
  const db = postgres(E2E_DATABASE_URL, { max: 1 });
  try {
    const [m] = await db<{ subject: string }[]>`SELECT subject FROM rp.mail_outbox WHERE to_email = ${email} ORDER BY created_at DESC LIMIT 1`;
    return m?.subject.match(/\d{6}/)?.[0] ?? '';
  } finally { await db.end(); }
}

async function signIn(browser: Browser, email: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${BASE}/practice`);
  await page.getByLabel('Your email address').fill(email);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await expect(page.getByLabel('Your code')).toBeVisible();
  await expect.poll(() => lastCode(email)).toMatch(/^\d{6}$/);
  await page.getByLabel('Your code').fill(await lastCode(email));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/converse$/);
  return { ctx, page };
}

test('a practice learner sees no menu, and cannot read anyone else\'s conversation', async ({ browser }) => {
  const a = await signIn(browser, 'only.a@example.com');
  const b = await signIn(browser, 'only.b@example.com');

  // ---- no menu, no demo banner, and no link to any other part of the app ----
  await expect(a.page.getByRole('heading', { name: 'Conversation practice' })).toBeVisible();
  await expect(a.page.locator('.nd-sidebar, .nd-topbar, .demo-banner')).toHaveCount(0);
  const hrefs = await a.page.locator('a').evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
  for (const bad of ['/ops', '/employer', '/partner', '/finance', '/wa', '/roleplay', '/demo', '/sign-in']) {
    expect(hrefs.filter((h) => h === bad || h.startsWith(bad + '/')), `link to ${bad}`).toEqual([]);
  }

  // ---- every other page is menu-free too, and shows nothing of the operators' side ----
  for (const path of ['/ops', '/ops/conversations', '/employer', '/roleplay/admin', '/demo']) {
    await a.page.goto(`${BASE}${path}`);
    await expect(a.page.locator('.nd-sidebar, .nd-topbar, .demo-banner'), path).toHaveCount(0);
  }
  await a.page.goto(`${BASE}/converse/team`);
  await expect(a.page.getByText('This page needs the manager role.')).toBeVisible();
  await a.page.goto(`${BASE}/converse/grade`);
  await expect(a.page.getByText('This page is for teachers who grade conversations')).toBeVisible();

  // ---- A starts a conversation and sees it listed; B sees none and cannot open A's ----
  const started = await a.ctx.request.post(`${BASE}/api/converse/sessions`, { data: { topic_id: 'CV_INTRO' } });
  expect(started.status()).toBe(201);
  const sid = (await started.json()).session.session_id as string;
  await a.page.goto(`${BASE}/converse`);
  await expect(a.page.getByRole('link', { name: 'Continue' })).toBeVisible();

  await b.page.goto(`${BASE}/converse`);
  await expect(b.page.getByText('You have not had a conversation yet.')).toBeVisible();
  expect((await (await b.ctx.request.get(`${BASE}/api/converse/sessions`)).json()).items).toEqual([]);
  for (const path of [`/api/converse/sessions/${sid}`, `/api/converse/sessions/${sid}/report`]) {
    expect((await b.ctx.request.get(`${BASE}${path}`)).status(), path).toBe(404);
  }
  expect((await b.ctx.request.post(`${BASE}/api/converse/sessions/${sid}/turns`, { data: { client_message_id: 'x1', text: 'Hello there', input_mode: 'text' } })).status()).toBe(404);
  await b.page.goto(`${BASE}/converse/s/${sid}`);
  await expect(b.page.getByRole('heading', { name: 'Conversation not found' })).toBeVisible();
  await b.page.goto(`${BASE}/converse/s/${sid}/report`);
  await expect(b.page.locator('.nd-sidebar')).toHaveCount(0);
  await expect(b.page.getByText('Introduce yourself')).toHaveCount(0);

  // ---- nothing of the operators' API either ----
  for (const path of ['/api/v1/me', '/api/cron/anything']) expect([401, 403, 404, 405]).toContain((await a.ctx.request.get(`${BASE}${path}`)).status());
  await a.ctx.close(); await b.ctx.close();
});
