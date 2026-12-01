import { test, expect, identityCookie, actAsCookie, finishedConversation } from './fixtures';
import { E2E_PORT } from './env';
import type { Browser } from '@playwright/test';

/**
 * The pilot toolset: a teacher grades a conversation blind, the calibration page compares the AI with the
 * teachers, and operations can pause conversation practice (learners see a calm message, nothing is lost).
 */
const BASE = `http://127.0.0.1:${E2E_PORT}`;
const ANSWERS = [
  'I am studying computer applications in Pune because I like building small programs and solving problems',
  'My favourite subject is databases because it was practical and for example we built a small library system',
  'For my final year project I made a simple attendance app for my college and tested it with fifty students',
  'I was responsible for the database design and testing so I learned how important it is to plan before writing code',
];
const as = async (browser: Browser, subject: string | null) => {
  const ctx = await browser.newContext();
  await ctx.addCookies(subject ? [identityCookie('ADMIN-001', 'ADMIN'), actAsCookie(subject)] : [identityCookie('ADMIN-001', 'ADMIN')]);
  return ctx;
};

test('a teacher grades blind and the calibration page compares the AI with the teachers', async ({ browser }) => {
  const id = await finishedConversation(browser, 'synthetic:learner.vikram', 'CV_STUDY', ANSWERS);
  const ops = await as(browser, null);
  const page = await ops.newPage();

  // Blind: the transcript and the rubric, but not the AI's result.
  await page.goto(`${BASE}/converse/grade/${id}`);
  await expect(page.getByRole('heading', { name: /Grade a conversation/ })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Transcript' })).toContainText('I am studying computer applications in Pune');
  const text = await page.locator('main').innerText();
  expect(text, 'the AI result is hidden').not.toMatch(/Intermediate|Beginner|Upper-intermediate|\d+%/);
  expect(text, 'the learner is not named').not.toMatch(/Vikram/);
  await expect(page.getByRole('button', { name: 'Save grade' })).toBeDisabled();

  for (const skill of ['Fluency and flow', 'Vocabulary', 'Grammar', 'Coherence and organisation', 'Interaction and engagement', 'Topic depth']) await page.getByLabel(`${skill}: 4`, { exact: true }).check();
  await page.getByLabel('Grader note').fill('Clear and steady; could give more examples.');
  await page.getByRole('button', { name: 'Save grade' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toContainText('75%');

  // Afterwards the AI's scores sit beside the teacher's.
  await page.goto(`${BASE}/ops/conversations/${id}`);
  const grades = page.getByRole('region', { name: "Teachers' grades" });
  await expect(grades).toContainText('The AI');
  await expect(grades).toContainText('75%');
  await expect(grades).toContainText('Clear and steady');

  await page.goto(`${BASE}/ops/conversations/calibration`);
  await expect(page.getByRole('heading', { name: 'Calibration', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Rubric CONV_COMM/ })).toBeVisible();
  await expect(page.getByText('not ready')).toBeVisible();
  await expect(page.getByText(/Only 1 conversation graded/)).toBeVisible();
  const csv = await ops.request.get(`${BASE}/ops/conversations/calibration/export`);
  expect(csv.status()).toBe(200);
  expect(await csv.text()).toContain('rubric_version,learner,topic,ai_percent');
  await ops.close();
});

test('operations can pause conversation practice, and learners see a calm message', async ({ browser }) => {
  const ops = await as(browser, null);
  const op = await ops.newPage();
  await op.goto(`${BASE}/ops/conversations`);
  await expect(op.getByRole('region', { name: 'Pause conversation practice' })).toContainText('running');
  await expect(op.getByText('The AI here is the offline mock')).toBeVisible();
  await op.getByLabel('Pause note').fill('Checking the pause switch');
  await op.getByRole('button', { name: 'Pause conversation practice' }).click();
  await expect(op.getByRole('region', { name: 'Pause conversation practice' })).toContainText('is paused', { timeout: 15_000 });

  const learner = await as(browser, 'synthetic:learner.asha');
  const lp = await learner.newPage();
  await lp.goto(`${BASE}/converse`);
  await expect(lp.getByRole('status').filter({ hasText: 'Conversation practice is paused' })).toBeVisible();
  await lp.goto(`${BASE}/converse/t/CV_INTRO`);
  await expect(lp.getByRole('button', { name: 'Start the conversation' })).toBeDisabled();
  const r = await learner.request.post(`${BASE}/api/converse/sessions`, { data: { topic_id: 'CV_INTRO' } });
  expect(r.status()).toBe(503);
  expect((await r.json()).error.code).toBe('PAUSED');
  await learner.close();

  await op.getByRole('button', { name: 'Resume conversation practice' }).click();
  await expect(op.getByRole('region', { name: 'Pause conversation practice' })).toContainText('is running', { timeout: 15_000 });
  await ops.close();
});

test('a reviewer grades blind by construction: the AI\'s scores are out of reach', async ({ browser }) => {
  const id = await finishedConversation(browser, 'synthetic:learner.vikram', 'CV_CHALLENGE', ANSWERS);
  const rahul = await as(browser, 'synthetic:reviewer.rahul');   // the reviewer role only: no operator role
  const page = await rahul.newPage();
  await page.goto(`${BASE}/converse/grade`);
  await expect(page.getByRole('heading', { name: 'Conversations to grade' })).toBeVisible();
  await expect(page.getByRole('row', { name: /A problem I solved/ }).first()).toBeVisible();
  await page.goto(`${BASE}/converse/grade/${id}`);
  await expect(page.getByRole('heading', { name: /Grade a conversation/ })).toBeVisible();
  for (const skill of ['Fluency and flow', 'Vocabulary', 'Grammar', 'Coherence and organisation', 'Interaction and engagement', 'Topic depth']) await page.getByLabel(`${skill}: 3`, { exact: true }).check();
  await page.getByRole('button', { name: 'Save grade' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toContainText('50%');

  // Everything that shows the AI's result is closed to this grader.
  await page.goto(`${BASE}/ops/conversations/calibration`);
  await expect(page.getByRole('heading', { name: 'Calibration', exact: true })).toHaveCount(0);
  await page.goto(`${BASE}/ops/conversations/${id}`);
  await expect(page.getByRole('heading', { name: 'Teachers\' grades' })).toHaveCount(0);
  expect((await rahul.request.get(`${BASE}/api/converse/sessions/${id}/report`)).status()).toBe(404);
  expect((await rahul.request.get(`${BASE}/api/converse/sessions/${id}`)).status()).toBe(404);
  expect((await rahul.request.get(`${BASE}/ops/conversations/calibration/export`)).status()).toBe(403);
  await rahul.close();

  // Operations then see the two side by side.
  const ops = await as(browser, null);
  const op = await ops.newPage();
  await op.goto(`${BASE}/ops/conversations/${id}`);
  await expect(op.getByRole('region', { name: 'Teachers\' grades' })).toContainText('50%');
  await ops.close();
});
