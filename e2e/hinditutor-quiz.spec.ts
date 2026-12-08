import { readFileSync } from 'node:fs';
import postgres from 'postgres';
import { test, expect } from './fixtures';
import { E2E_DATABASE_URL, E2E_PORT } from './env';

/**
 * The lesson quiz in the Hindi Tutor, through the browser: a parent starts "Quiz on a school lesson" for her child, Didi asks the
 * questions of "गप्पी लाल के किस्से", she answers by typing or by speaking, each answer is marked with what she covered, and the right
 * answer comes back in Hindi, Roman Hindi and English. The marking here uses the offline mock model.
 */
const BASE = `http://127.0.0.1:${E2E_PORT}`;
const PARENT = 'ht.quiz.parent@example.com';
const quiz = JSON.parse(readFileSync('content/hindi-quiz/gappi-lal/quiz.json', 'utf8')) as { questions: { id: string; ask: { hindi: string; roman: string; english: string }; model: { hindi: string; roman: string; english: string } }[] };
const Q = (id: string) => quiz.questions.find((q) => q.id === id)!;

async function db<T>(fn: (sql: postgres.Sql) => Promise<T>): Promise<T> { const sql = postgres(E2E_DATABASE_URL, { max: 1 }); try { return await fn(sql); } finally { await sql.end(); } }
const codeOf = (email: string) => db(async (sql) => { const [m] = await sql<{ subject: string }[]>`SELECT subject FROM rp.mail_outbox WHERE to_email = ${email} ORDER BY created_at DESC LIMIT 1`; return m?.subject.match(/\d{6}/)?.[0] ?? ''; });

const QUICK_SPEECH = () => { if ('speechSynthesis' in window) window.speechSynthesis.speak = (u: SpeechSynthesisUtterance) => { setTimeout(() => u.onend?.(new Event('end') as SpeechSynthesisEvent), 30); }; };
const FAKE_RECOGNISER = () => {
  const w = window as unknown as { __heard: string[]; SpeechRecognition: unknown; webkitSpeechRecognition: unknown };
  w.__heard = [];
  class Fake {
    lang = 'en-IN'; continuous = false; interimResults = false;
    onresult: ((e: unknown) => void) | null = null; onend: (() => void) | null = null; onerror: ((e: unknown) => void) | null = null;
    private timers: ReturnType<typeof setTimeout>[] = [];
    private emit(text: string, final: boolean) { const r: any = [{ transcript: text, confidence: final ? 0.9 : 0 }]; r.isFinal = final; this.onresult?.({ results: [r] }); }
    start() { const phrase = w.__heard.shift(); if (!phrase) return; this.timers.push(setTimeout(() => this.emit(phrase, true), 300)); }
    stop() { this.timers.forEach(clearTimeout); setTimeout(() => this.onend?.(), 20); }
    abort() { this.stop(); }
  }
  w.SpeechRecognition = Fake; w.webkitSpeechRecognition = Fake;
};

async function signIn(page: import('@playwright/test').Page, email: string) {
  await db(async (sql) => { await sql`DELETE FROM rp.ht_login_code`; });
  await page.goto(`${BASE}/hinditutor`);
  await page.getByLabel("Parent's email address").fill(email);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await expect(page.getByLabel('Your code')).toBeVisible();
  await expect.poll(() => codeOf(email)).toMatch(/^\d{6}$/);
  await page.getByLabel('Your code').fill(await codeOf(email));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Hindi Tutor sections' })).toBeVisible();
}

test('a child takes the lesson quiz by typing: marked, one retry with a hint, the answer in three forms, and a result', async ({ browser, admin }) => {
  await admin.goto('/ops/hinditutor/parents');
  await admin.getByLabel("Parent's email").fill(PARENT); await admin.getByRole('button', { name: 'Add to the list' }).click();
  await expect(admin.getByRole('cell', { name: PARENT })).toBeVisible();

  const ctx = await browser.newContext(); await ctx.addInitScript(QUICK_SPEECH);
  const page = await ctx.newPage();
  await signIn(page, PARENT);
  await page.getByLabel(/The name she likes to be called/).fill('Tara');
  await page.getByRole('button', { name: 'Add her' }).click();
  // The daily lessons page has a menu with the quiz as its own section; the quiz is not mixed into the daily lesson card.
  const menu = page.getByRole('navigation', { name: 'Hindi Tutor sections' });
  await expect(menu.getByRole('link', { name: 'Daily lessons' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('region', { name: 'Profile Tara' })).not.toContainText('Quiz on a school lesson');
  await menu.getByRole('link', { name: 'School quiz' }).click();
  await expect(page).toHaveURL(/tab=quiz/);
  await expect(menu.getByRole('link', { name: 'School quiz' })).toHaveAttribute('aria-current', 'page');
  const card = page.getByRole('region', { name: 'Quiz for Tara' });
  await expect(card).toContainText('गप्पी लाल के किस्से');
  await card.getByRole('button', { name: 'Start the quiz' }).click();
  await expect(page).toHaveURL(/\/hinditutor\/q\/[0-9a-f-]+$/);
  const attemptId = page.url().split('/').pop()!;

  // Nothing about the answers is in the page before she answers.
  await page.getByRole('button', { name: 'Start the quiz' }).click();
  await expect(page.locator('.ht-coach').first()).toContainText(Q('o1').ask.hindi);
  await expect(page.locator('.ht-coach').first()).toContainText(Q('o1').ask.roman);
  await expect(page.locator('.ht-coach').first()).toContainText(Q('o1').ask.english);
  expect(await page.content()).not.toContain(Q('o1').model.hindi);
  expect(await page.content()).not.toContain(Q('o2').model.hindi);
  const type = async (text: string) => { await page.getByLabel(/Type your answer/).fill(text); await page.getByRole('button', { name: 'Send' }).click(); };

  // Q1: a right answer is "got it" and the answer comes back in all three forms.
  await type('अज्जू को झूठ बोलने और डींगे मारने की आदत थी');
  const how = page.getByRole('region', { name: 'How it went' });
  await expect(how).toContainText('You got it', { timeout: 30_000 });
  await expect(how).toContainText(Q('o1').model.hindi); await expect(how).toContainText(Q('o1').model.roman); await expect(how).toContainText(Q('o1').model.english);
  await how.getByRole('button', { name: 'Next question' }).click();

  // Q2: part of it first: what she said, a hint, and one more try.
  await expect(page.locator('.ht-coach').first()).toContainText(Q('o2').ask.hindi);
  await type('a bird with a blue neck');
  await expect(how).toContainText('Part of it', { timeout: 30_000 });
  await expect(how).toContainText('A hint');
  await expect(how.getByRole('button', { name: 'Try once more' })).toBeVisible();
  expect(await page.content()).not.toContain(Q('o2').model.hindi);       // the answer is still held back while she can try again
  await how.getByRole('button', { name: 'Try once more' }).click();
  await expect(page.getByText('You have already said:')).toBeVisible();
  await type('एक लाल हरे रंग की चिड़िया थी जिसकी गरदन नीली थी और सिर पर पीली कलगी थी, वह छोटी सी और बोलने वाली थी');
  await expect(how).toContainText('You got it', { timeout: 30_000 });
  await how.getByRole('button', { name: 'Next question' }).click();

  // Q3: "I do not know" shows the answer and moves on.
  await expect(page.locator('.ht-coach').first()).toContainText(Q('o3').ask.hindi);
  await page.getByRole('button', { name: 'I do not know, show me' }).click();
  await expect(how).toContainText('Skipped', { timeout: 30_000 });
  await expect(how).toContainText(Q('o3').model.english);
  await how.getByRole('button', { name: 'Next question' }).click();
  await expect(page.getByText('Question 4 of 20')).toBeVisible();

  // Stop and read the result so far: counts and every question, no percentage.
  await page.getByRole('button', { name: 'Stop here and see the result so far' }).click();
  await expect(page).toHaveURL(/\/result$/);
  await expect(page.getByRole('heading', { name: 'How it went' })).toBeVisible();
  const text = await page.locator('main').innerText();
  expect(text).toMatch(/2 fully right/);   // the second answer got there with the hint, which is part of the first time through
  expect(text, 'counts, never a score').not.toMatch(/%|score/i);
  await expect(page.getByLabel('Question o3')).toContainText(Q('o3').model.hindi);
  await expect(page.getByLabel('Question o1')).toContainText('Got it');

  // The finished quiz is on her page, and a quiz that has ended is not reopened.
  await page.goto(`${BASE}/hinditutor?tab=quiz`);
  await expect(page.getByRole('link', { name: /Quiz result/ })).toBeVisible();
  await page.goto(`${BASE}/hinditutor/q/${attemptId}`);
  await expect(page).toHaveURL(/\/result$/);

  // Another parent cannot open it.
  const other = await browser.newContext(); const op = await other.newPage();
  await db(async (sql) => { await sql`DELETE FROM rp.ht_login_code`; });
  await admin.goto('/ops/hinditutor/parents');
  await admin.getByLabel("Parent's email").fill('ht.quiz.other@example.com'); await admin.getByRole('button', { name: 'Add to the list' }).click();
  await signIn(op, 'ht.quiz.other@example.com');
  await expect(op.getByRole('heading', { name: 'Who is learning?' })).toBeVisible();
  await op.goto(`${BASE}/hinditutor/q/${attemptId}/result`);
  await expect(op.getByRole('heading', { name: 'Quiz not found' })).toBeVisible();
  await other.close();

  // Operations: the attempt is listed, and opens with every answer and whether the model was asked.
  await admin.goto('/ops/hinditutor/quiz');
  await expect(admin.getByRole('heading', { name: 'Lesson quizzes' })).toBeVisible();
  await expect(admin.getByRole('row', { name: /Tara.*ht\.quiz\.parent@example\.com.*Finished/ })).toBeVisible();
  await admin.getByRole('row', { name: /Tara/ }).getByRole('link', { name: 'Open' }).click();
  await expect(admin.getByRole('heading', { name: /Tara · / })).toBeVisible();
  await expect(admin.getByRole('table')).toContainText('a bird with a blue neck');
  await expect(admin.getByRole('heading', { name: 'What it cost' })).toBeVisible();
  await ctx.close();
});

test('she answers a quiz question by speaking: heard, shown, then marked', async ({ browser }) => {
  const ctx = await browser.newContext(); await ctx.addInitScript(QUICK_SPEECH); await ctx.addInitScript(FAKE_RECOGNISER);
  const page = await ctx.newPage();
  await signIn(page, PARENT);
  await page.getByRole('navigation', { name: 'Hindi Tutor sections' }).getByRole('link', { name: 'School quiz' }).click();
  await page.getByRole('region', { name: 'Quiz for Tara' }).getByRole('button', { name: /(Start|Continue) the quiz/ }).click();
  await expect(page).toHaveURL(/\/hinditutor\/q\/[0-9a-f-]+$/);
  await page.getByRole('button', { name: 'Start the quiz' }).click();
  await page.getByRole('button', { name: 'Use the microphone instead' }).click();
  await expect(page.getByText('No recording is kept')).toBeVisible();
  await page.getByRole('button', { name: 'Allow voice' }).click();
  await page.evaluate((t) => { (window as unknown as { __heard: string[] }).__heard.push(t); }, 'अज्जू को झूठ बोलने और डींगे मारने की आदत थी');
  await page.getByRole('button', { name: 'Listen again' }).click();
  await expect(page.getByText('I heard:')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Not right, say it again' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'How it went' })).toContainText('You got it', { timeout: 30_000 });   // sent by itself after a few seconds
  await ctx.close();
});

test('a tick question can be answered by tapping an option', async ({ browser }) => {
  const ctx = await browser.newContext(); await ctx.addInitScript(QUICK_SPEECH);
  const page = await ctx.newPage();
  await signIn(page, PARENT);
  // Move the open attempt on to the tick question: answer the ten open questions by skipping them.
  await page.goto(`${BASE}/hinditutor?tab=quiz`);
  await page.getByRole('region', { name: 'Quiz for Tara' }).getByRole('button', { name: /the quiz/ }).click();
  await expect(page).toHaveURL(/\/hinditutor\/q\/[0-9a-f-]+$/);
  const id = page.url().split('/').pop()!;
  await db(async (sql) => {
    const [a] = await sql<{ progress: { order: string[] } }[]>`SELECT progress FROM rp.ht_quiz_attempt WHERE id = ${id}`;
    const st = a.progress as unknown as { order: string[]; index: number }; st.index = st.order.indexOf('t1');
    await sql`UPDATE rp.ht_quiz_attempt SET progress = ${sql.json(st as never)} WHERE id = ${id}`;
  });
  await page.reload();
  await page.getByRole('button', { name: /the quiz/ }).click();
  await expect(page.getByText('Tick the right answer')).toBeVisible();
  await page.getByRole('button', { name: /झूठी कहानियाँ/ }).click();
  await expect(page.getByRole('region', { name: 'How it went' })).toContainText('You got it', { timeout: 30_000 });
  await ctx.close();
});
