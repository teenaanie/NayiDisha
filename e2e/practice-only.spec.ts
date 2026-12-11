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

  // ---- no workspace menu or demo banner; one small menu: start, my conversations, sign out ----
  await expect(a.page.getByRole('heading', { name: 'Conversation practice' })).toBeVisible();
  await expect(a.page.locator('.nd-sidebar, .nd-topbar, .demo-banner')).toHaveCount(0);
  const menu = a.page.getByRole('navigation', { name: 'Conversation practice' });
  await expect(menu.getByRole('link')).toHaveText(['Start a conversation', 'My conversations']);
  await expect(menu.getByRole('link', { name: 'Start a conversation' })).toHaveAttribute('aria-current', 'page');
  await expect(a.page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  // The home page is for starting: the list of conversations lives on its own page.
  await expect(a.page.getByRole('heading', { name: 'My conversations' })).toHaveCount(0);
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
  await expect(a.page.getByText('You have a conversation in progress')).toBeVisible();
  await a.page.getByRole('link', { name: 'My conversations' }).click();
  await expect(a.page).toHaveURL(/\/converse\/history$/);
  await expect(a.page.getByRole('heading', { name: 'My conversations' })).toBeVisible();
  await expect(a.page.getByRole('link', { name: 'Continue' })).toBeVisible();
  await expect(a.page.getByRole('navigation', { name: 'Conversation practice' }).getByRole('link', { name: 'My conversations' })).toHaveAttribute('aria-current', 'page');

  // ---- twelve more for A: the list is paged, newest first, and B's list stays empty ----
  const db = postgres(E2E_DATABASE_URL, { max: 1 });
  try {
    await db`CREATE TEMP TABLE cv_copy AS SELECT * FROM rp.conv_session WHERE id = ${sid}`;
    for (let i = 1; i <= 12; i++) {
      await db`UPDATE cv_copy SET id = gen_random_uuid(), state = 'abandoned', started_at = now() - make_interval(hours => ${i})`;
      await db`INSERT INTO rp.conv_session SELECT * FROM cv_copy`;
    }
  } finally { await db.end(); }
  await a.page.goto(`${BASE}/converse/history`);
  await expect(a.page.getByText('13 conversations, newest first.')).toBeVisible();
  await expect(a.page.getByText('Page 1 of 2')).toBeVisible();
  await expect(a.page.locator('tbody tr')).toHaveCount(10);
  await a.page.getByRole('link', { name: 'Older →' }).click();
  await expect(a.page).toHaveURL(/page=2$/);
  await expect(a.page.locator('tbody tr')).toHaveCount(3);
  await a.page.goto(`${BASE}/converse/history?page=99`);   // beyond the end lands on the last page
  await expect(a.page.getByText('Page 2 of 2')).toBeVisible();

  await b.page.goto(`${BASE}/converse/history`);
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

test('a practice learner who finishes a conversation gets one summary email, with no transcript in it', async ({ browser }) => {
  const email = 'only.mail@example.com';
  const a = await signIn(browser, email);
  const started = await a.ctx.request.post(`${BASE}/api/converse/sessions`, { data: { topic_id: 'CV_STUDY' } });
  expect(started.ok()).toBe(true);
  const sid = (await started.json()).session.session_id as string;
  const said = [
    'I study computer applications at a college in Pune and I like it a lot because the teachers explain things clearly',
    'My final year project is a small website that helps students find part time jobs near their college and I built the search page myself',
    'The hardest part was testing it with real people because many of them used it in a way that I did not expect at all',
    'After that I changed the design and now it is much easier for a new student to understand what to do first',
  ];
  for (const [i, text] of said.entries()) {
    const r = await a.ctx.request.post(`${BASE}/api/converse/sessions/${sid}/turns`, { data: { client_message_id: `m${i}`, text, input_mode: 'text' } });
    expect(r.ok(), `turn ${i}`).toBe(true);
  }
  expect((await a.ctx.request.post(`${BASE}/api/converse/sessions/${sid}/finish`)).status()).toBeLessThan(300);

  const db = postgres(E2E_DATABASE_URL, { max: 1 });
  try {
    await expect.poll(async () => (await db`SELECT 1 FROM rp.mail_outbox WHERE to_email = ${email} AND subject LIKE 'Your practice report:%'`).length, { timeout: 60_000 }).toBe(1);
    const [m] = await db<{ body: string; subject: string }[]>`SELECT subject, body FROM rp.mail_outbox WHERE to_email = ${email} AND subject LIKE 'Your practice report:%'`;
    expect(m.subject).toMatch(/%$/);
    expect(m.body).toContain('Your skills');
    expect(m.body).not.toContain('Pune');
    // Asking for the report again does not send a second email.
    await a.ctx.request.get(`${BASE}/api/converse/sessions/${sid}/report`);
    await new Promise((r) => setTimeout(r, 1500));
    expect((await db`SELECT 1 FROM rp.mail_outbox WHERE to_email = ${email} AND subject LIKE 'Your practice report:%'`).length).toBe(1);
  } finally { await db.end(); }
  await a.ctx.close();
});

test('when the learner asks to close the call, Maya says goodbye and does not carry on', async ({ browser }) => {
  const a = await signIn(browser, 'only.close@example.com');
  const started = await a.ctx.request.post(`${BASE}/api/converse/sessions`, { data: { topic_id: 'CV_STUDY' } });
  expect(started.ok()).toBe(true);
  const sid = (await started.json()).session.session_id as string;
  const talk = async (cid: string, text: string) => { const r = await a.ctx.request.post(`${BASE}/api/converse/sessions/${sid}/turns`, { data: { client_message_id: cid, text, input_mode: 'text' } }); expect(r.ok()).toBe(true); return r.json(); };
  const first = await talk('c1', 'I study computer applications at a college in Pune and I like it a lot');
  expect(first.conversation_over).toBe(false);
  const last = await talk('c2', 'I would like to close the call');
  expect(last.conversation_over).toBe(true);
  expect(last.partner_turn.text).not.toMatch(/\?/);
  await a.ctx.close();
});
