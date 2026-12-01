import { test, expect, identityCookie, actAsCookie } from './fixtures';
import { E2E_PORT } from './env';
import type { Browser } from '@playwright/test';

/**
 * Managers and operations looking at a learner's conversation. A learner (Asha, North team) has a
 * conversation made through the API; her manager (Neha) can read it, the other team's manager (Sanjay)
 * cannot, and operations can read everything, including how it was assessed and what it cost.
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

test('managers and operations can read a learner\'s conversation, and only the right ones', async ({ browser }) => {
  // Asha has a conversation, through the same API the screens use.
  const asha = await as(browser, 'synthetic:learner.asha');
  const post = async (path: string, data?: unknown) => { const r = await asha.request.post(`${BASE}/api/converse/${path}`, { data }); expect(r.ok(), `${path} ${r.status()}`).toBeTruthy(); return r.json(); };
  const started = await post('sessions', { topic_id: 'CV_STUDY' });
  const id: string = started.session.session_id;
  for (const [i, text] of ANSWERS.entries()) await post(`sessions/${id}/turns`, { client_message_id: `oversight-${i}-${Date.now()}`, text, input_mode: 'text' });
  await post(`sessions/${id}/finish`);
  await expect.poll(async () => (await (await asha.request.get(`${BASE}/api/converse/sessions/${id}/report`)).json()).report_status, { timeout: 90_000 }).toBe('ready');
  await asha.close();

  // Her manager sees her on the team page, opens the report and reads what was said.
  const neha = await as(browser, 'synthetic:manager.neha');
  const np = await neha.newPage();
  await np.goto(`${BASE}/converse/team`);
  await expect(np.getByRole('heading', { name: 'Team conversations' })).toBeVisible();
  const row = np.getByRole('row', { name: /Asha.*My studies and final-year project/ });
  await expect(row).toBeVisible();
  await expect(np.getByRole('navigation', { name: 'Teams' }).getByRole('link', { name: 'South sales team' })).toHaveCount(0);
  await row.getByRole('link', { name: /\d+%/ }).click();
  await expect(np.getByRole('heading', { name: 'The conversation' })).toBeVisible();
  await expect(np.getByRole('table', { name: 'Transcript' })).toContainText('I am studying computer applications in Pune');
  await expect(np.locator('main')).toContainText('viewed as manager');
  await neha.close();

  // The manager of the other team sees nothing of hers.
  const sanjay = await as(browser, 'synthetic:manager.sanjay');
  const sp = await sanjay.newPage();
  await sp.goto(`${BASE}/converse/team`);
  await expect(sp.getByRole('heading', { name: 'Team conversations' })).toBeVisible();
  await expect(sp.getByRole('row', { name: /Asha/ })).toHaveCount(0);
  await sp.goto(`${BASE}/converse/s/${id}/report`);
  await expect(sp.getByRole('heading', { name: 'Report not found' })).toBeVisible();
  await sanjay.close();

  // Operations: the list, then the full detail with how it was assessed and what it cost.
  const ops = await as(browser, null);
  const op = await ops.newPage();
  await op.goto(`${BASE}/ops/conversations`);
  await expect(op.getByRole('heading', { name: 'Conversations', exact: true })).toBeVisible();
  await op.getByRole('row', { name: /Asha/ }).getByRole('link', { name: /Asha/ }).click();
  for (const h of ['The conversation', 'How it was assessed', 'Cost']) await expect(op.getByRole('heading', { name: h, exact: true })).toBeVisible();
  await expect(op.getByRole('table', { name: 'Transcript' })).toContainText('opening');
  await expect(op.locator('main')).toContainText('mock');
  await expect(op.locator('main')).toContainText('conv_assess_v1');
  await op.goto(`${BASE}/ops/conversations/cost`);
  await expect(op.getByRole('heading', { name: 'Cost', exact: true })).toBeVisible();
  await expect(op.getByRole('heading', { name: 'Weekly summary' })).toBeVisible();
  await op.getByRole('link', { name: 'Monthly' }).click();
  await expect(op.getByRole('heading', { name: 'Monthly summary' })).toBeVisible();
  const csv = await ops.request.get(`${BASE}/ops/conversations/cost/export?by=week`);
  expect(csv.status()).toBe(200);
  expect(csv.headers()['content-type']).toContain('text/csv');
  expect(await csv.text()).toContain('period_start,period_end,granularity,conversations');
  await op.goto(`${BASE}/ops/conversations/content`);
  await expect(op.getByRole('heading', { name: 'Topics and rubric' })).toBeVisible();
  await expect(op.getByRole('region', { name: 'Topics' })).toContainText('Tell me about yourself');
  await op.getByRole('region', { name: 'Rubric' }).getByRole('button', { name: 'View' }).first().click();
  await expect(op.getByLabel('rubric JSON', { exact: true })).toContainText('CONV_COMM');
  await ops.close();

  // A candidate cannot open the operations pages.
  const cand = await browser.newContext();
  await cand.addCookies([identityCookie('CAN-001', 'CANDIDATE')]);
  const cp = await cand.newPage();
  await cp.goto(`${BASE}/ops/conversations`);
  await expect(cp.getByRole('heading', { name: 'All conversations' })).toHaveCount(0);
  const csv2 = await cand.request.get(`${BASE}/ops/conversations/cost/export?by=week`);
  expect(csv2.status()).toBe(403);
  await cand.close();
});
