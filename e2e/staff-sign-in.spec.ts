import postgres from 'postgres';
import { test, expect } from './fixtures';
import { E2E_DATABASE_URL, E2E_PORT } from './env';

/**
 * The main page is an email-code sign-in for people on a list an operator keeps. An address that is not listed gets the
 * same answer and no email. A button leads to the open Conversation AI practice. A super admin keeps the list and cannot
 * lock everyone out. Emails go to a local table (MAIL_PROVIDER=outbox), never to a real inbox.
 */
const BASE = `http://127.0.0.1:${E2E_PORT}`;
const OWNER = 'teena.anie9@gmail.com';   // seeded as super admin by migration 030
const STRANGER = 'stranger.e2e@example.com';
const COLLEAGUE = 'colleague.e2e@example.com';

async function clearCodes() { const sql = postgres(E2E_DATABASE_URL, { max: 1 }); try { await sql`DELETE FROM app.staff_login_code`; await sql`DELETE FROM rp.mail_outbox WHERE to_email = ${OWNER}`; } finally { await sql.end(); } }   // the half-minute wait between codes is the product's rule, not this test's
async function mailsTo(email: string): Promise<string[]> {
  const db = postgres(E2E_DATABASE_URL, { max: 1 });
  try { return (await db<{ subject: string }[]>`SELECT subject FROM rp.mail_outbox WHERE to_email = ${email} ORDER BY created_at DESC`).map((m) => m.subject); } finally { await db.end(); }
}
const codeOf = async (email: string) => (await mailsTo(email))[0]?.match(/\d{6}/)?.[0] ?? '';

test('the main page shows only a sign-in; only listed people get in; the list is kept by a super admin', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${BASE}/`);
  await expect(page.getByRole('heading', { name: 'Staff sign-in' })).toBeVisible();
  await expect(page.getByText('Multi-Industry Frontline Hiring Platform')).toHaveCount(0);   // nothing about operations before sign-in
  await expect(page.getByRole('link', { name: 'Conversation AI: click here' })).toHaveAttribute('href', '/practice');

  // A clean sign-in screen: no sidebar, search, account menu or demo banner, here and on the other sign-in pages.
  for (const path of ['/', '/sign-in', '/practice']) {
    await page.goto(`${BASE}${path}`);
    await expect(page.locator('.nd-sidebar')).toHaveCount(0);
    await expect(page.locator('.nd-topbar')).toHaveCount(0);
    await expect(page.locator('.demo-banner')).toHaveCount(0);
  }
  await page.goto(`${BASE}/`);

  // Not on the list: the same "code is on its way" answer, no email, and no code can work.
  await page.getByLabel('Your work email').fill(STRANGER);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await expect(page.getByLabel('Your code')).toBeVisible();
  expect(await mailsTo(STRANGER)).toHaveLength(0);
  await page.getByLabel('Your code').fill('123456');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('That code is not right or has expired')).toBeVisible();
  await expect(page.getByText('Multi-Industry Frontline Hiring Platform')).toHaveCount(0);

  // On the list: the code arrives; a wrong one is refused; the right one opens the dashboard.
  await page.getByRole('button', { name: 'Use a different email' }).click();
  await page.getByLabel('Your work email').fill(OWNER);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await expect(page.getByLabel('Your code')).toBeVisible();
  await expect.poll(() => codeOf(OWNER)).toMatch(/^\d{6}$/);
  const code = await codeOf(OWNER);
  await page.getByLabel('Your code').fill(code === '000000' ? '111111' : '000000');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('That code is not right or has expired')).toBeVisible();
  await page.getByLabel('Your code').fill(code);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Multi-Industry Frontline Hiring Platform' })).toBeVisible({ timeout: 20_000 });

  await expect(page.locator('.nd-sidebar')).toBeVisible();   // once signed in, the workspace menu is back

  // The list: add a colleague; you cannot switch yourself off; the last super admin is protected.
  await page.goto(`${BASE}/ops/staff`);
  await expect(page.getByRole('heading', { name: 'Staff access' })).toBeVisible();
  await expect(page.getByRole('row', { name: new RegExp(OWNER) })).toContainText('Super admin');
  await expect(page.getByRole('row', { name: new RegExp(OWNER) }).getByRole('button')).toHaveCount(0);   // no buttons on your own row
  await page.getByLabel('Email').fill(COLLEAGUE);
  await page.getByLabel('Name').fill('Colleague E2E');
  await page.getByRole('button', { name: 'Add to the list' }).click();
  await expect(page.getByRole('row', { name: new RegExp(COLLEAGUE) })).toBeVisible();
  const row = page.getByRole('row', { name: new RegExp(COLLEAGUE) });
  await row.getByRole('button', { name: 'Switch off' }).click();
  await expect(row).toContainText('Switched off');

  // A switched-off person gets no email and cannot sign in.
  const other = await browser.newContext(); const p2 = await other.newPage();
  await p2.goto(`${BASE}/`);
  await p2.getByLabel('Your work email').fill(COLLEAGUE);
  await p2.getByRole('button', { name: 'Send me a code' }).click();
  await expect(p2.getByLabel('Your code')).toBeVisible();
  expect(await mailsTo(COLLEAGUE)).toHaveLength(0);
  await other.close();

  page.once('dialog', (d) => d.accept());
  await row.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('row', { name: new RegExp(COLLEAGUE) })).toHaveCount(0);
  await ctx.close();
});

test('an operations page opened while signed out shows the staff email sign-in, and the Hindi Tutor address is forgiving', async ({ browser }) => {
  await clearCodes();
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  await page.goto(`${BASE}/ops/hinditutor`);
  // Not the old "choose a demo identity" error: the email sign-in, with no operations menu around it.
  await expect(page.getByRole('heading', { name: 'Staff sign-in' })).toBeVisible();
  await expect(page.getByText('Choose demo identity')).toHaveCount(0);
  await expect(page.locator('.nd-sidebar')).toHaveCount(0);
  await expect(page.locator('.demo-banner')).toHaveCount(0);
  await expect(page.getByText('Hindi Tutor: parents')).toHaveCount(0);

  // The old password page is gone: /demo sends a signed-out visitor to the email sign-in and has no password field.
  await page.goto(`${BASE}/demo`);
  await expect(page).toHaveURL(`${BASE}/`);
  await expect(page.locator('input[type=password]')).toHaveCount(0);
  await page.goto(`${BASE}/ops/hinditutor`);

  // A parent's address and a made-up address cannot open it either.
  await page.getByLabel('Your work email').fill(STRANGER);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await expect(page.getByLabel('Your code')).toBeVisible();
  await page.getByLabel('Your code').fill('123456'); await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('That code is not right or has expired')).toBeVisible();

  // The listed owner signs in with an emailed code, and the same page opens, with the Hindi Tutor in the menu.
  await clearCodes();
  await page.getByRole('button', { name: 'Use a different email' }).click();
  await page.getByLabel('Your work email').fill(OWNER);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await expect.poll(() => codeOf(OWNER)).toMatch(/^\d{6}$/);
  await page.getByLabel('Your code').fill(await codeOf(OWNER));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Hindi Tutor', exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/ops\/hinditutor$/);
  await expect(page.getByRole('link', { name: 'Hindi Tutor' }).first()).toBeVisible();

  // However the address is typed, it lands on the real page; the Platform menu lists it too.
  for (const typed of ['/ops/Hindi%20tutor', '/ops/hindi-tutor', '/ops/HindiTutor', '/ops/hindi']) { await page.goto(`${BASE}${typed}`); await expect(page).toHaveURL(/\/ops\/hinditutor$/); await expect(page.getByRole('heading', { name: 'Hindi Tutor', exact: true })).toBeVisible(); }
  await page.goto(`${BASE}/Hindi%20tutor`); await expect(page).toHaveURL(/\/hinditutor$/);
  await page.goto(`${BASE}/`);
  await expect(page.locator('.nd-sidebar').getByRole('link', { name: 'Hindi Tutor' })).toBeVisible();
  await ctx.close();
});
