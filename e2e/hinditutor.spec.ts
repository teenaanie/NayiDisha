import postgres from 'postgres';
import { test, expect } from './fixtures';
import { E2E_DATABASE_URL, E2E_PORT } from './env';

/**
 * Hindi Tutor, end to end through the browser: operations keep the list of parents; a parent signs in with an emailed code, adds a
 * child, she gets ready with the phrases, has a five-minute conversation with the coach, and gets a report with a parent view and a
 * note under each of her lines. Emails go to a local table (MAIL_PROVIDER=outbox), never to a real inbox.
 */
const BASE = `http://127.0.0.1:${E2E_PORT}`;
const PARENT = 'ht.parent@example.com';
const OTHER = 'ht.other@example.com';
const STRANGER = 'ht.stranger@example.com';

async function db<T>(fn: (sql: postgres.Sql) => Promise<T>): Promise<T> { const sql = postgres(E2E_DATABASE_URL, { max: 1 }); try { return await fn(sql); } finally { await sql.end(); } }
const codeOf = (email: string) => db(async (sql) => { const [m] = await sql<{ subject: string }[]>`SELECT subject FROM rp.mail_outbox WHERE to_email = ${email} ORDER BY created_at DESC LIMIT 1`; return m?.subject.match(/\d{6}/)?.[0] ?? ''; });
const mailCount = (email: string) => db(async (sql) => (await sql`SELECT 1 FROM rp.mail_outbox WHERE to_email = ${email}`).length);

const QUICK_SPEECH = () => {
  // The coach's voice finishes at once, so the test does not wait for real speech.
  if ('speechSynthesis' in window) window.speechSynthesis.speak = (u: SpeechSynthesisUtterance) => { setTimeout(() => u.onend?.(new Event('end') as SpeechSynthesisEvent), 30); };
};

const FAKE_RECOGNISER = () => {
  const w = window as unknown as { __heard: string[]; SpeechRecognition: unknown; webkitSpeechRecognition: unknown };
  w.__heard = [];
  class Fake {
    lang = 'en-IN'; continuous = false; interimResults = false;
    onresult: ((e: unknown) => void) | null = null; onend: (() => void) | null = null; onerror: ((e: unknown) => void) | null = null;
    private timers: ReturnType<typeof setTimeout>[] = [];
    private emit(text: string, final: boolean) { const r: any = [{ transcript: text, confidence: final ? 0.9 : 0 }]; r.isFinal = final; this.onresult?.({ results: [r] }); }
    start() {
      const phrase = w.__heard.shift();
      if (!phrase) return;
      const words = phrase.split(' ');
      this.timers.push(setTimeout(() => this.emit(words.slice(0, Math.ceil(words.length / 2)).join(' '), false), 120));
      this.timers.push(setTimeout(() => this.emit(phrase, true), 350));
    }
    stop() { this.timers.forEach(clearTimeout); setTimeout(() => this.onend?.(), 20); }
    abort() { this.stop(); }
  }
  w.SpeechRecognition = Fake; w.webkitSpeechRecognition = Fake;
};


async function signIn(page: import('@playwright/test').Page, email: string) {
  await db(async (sql) => { await sql`DELETE FROM rp.ht_login_code`; });   // the half-minute wait between codes is the product's rule, not this test's
  await page.goto(`${BASE}/hinditutor`);
  await page.getByLabel("Parent's email address").fill(email);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await expect(page.getByLabel('Your code')).toBeVisible();
  await expect.poll(() => codeOf(email)).toMatch(/^\d{6}$/);
  await page.getByLabel('Your code').fill(await codeOf(email));
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('operations list the parents; only a listed parent gets a code; the sign-in screen is clean', async ({ admin, browser }) => {
  await admin.goto('/ops/hinditutor/parents');
  await expect(admin.getByRole('heading', { name: 'Hindi Tutor: parents' })).toBeVisible();
  for (const email of [PARENT, OTHER]) { await admin.getByLabel("Parent's email").fill(email); await admin.getByRole('button', { name: 'Add to the list' }).click(); await expect(admin.getByRole('cell', { name: email })).toBeVisible(); }
  // The seven days from the document are published as the course.
  await admin.getByRole('link', { name: 'Lessons' }).click();
  await expect(admin.getByRole('heading', { name: 'Hindi Tutor: lessons' })).toBeVisible();
  for (const t of ['Say hello and introduce yourself', 'Say how you feel', 'Talk about things she likes', 'Ask for something politely', 'Talk about school', 'Ask for help when she does not understand', 'Bring the week together']) await expect(admin.getByRole('cell', { name: t }).first()).toBeVisible();

  // Reviewing a lesson: every phrase and every line the coach may say, in all three forms, nothing hidden.
  await admin.getByRole('link', { name: 'Talk about things she likes' }).click();
  await expect(admin.getByRole('heading', { name: 'Hindi Tutor: review a lesson' })).toBeVisible();
  const lesson = admin.getByRole('article', { name: 'Day 3: Talk about things she likes' });
  await expect(lesson.getByText('मुझे ___ बहुत पसंद है, और मेरे दोस्तों को भी पसंद है।').first()).toBeVisible();
  await expect(lesson.getByText('Mujhe ___ bahut pasand hai, aur mere doston ko bhi pasand hai.').first()).toBeVisible();
  await expect(lesson.getByText('I like ___ a lot, and my friends like it too.').first()).toBeVisible();
  await expect(lesson.getByRole('region', { name: /Step 2: Practise/ })).toContainText('आपको क्या पसंद है? जैसे: संगीत, क्रिकेट, चॉकलेट।');
  await expect(lesson.getByRole('region', { name: /Step 2: Practise/ })).toContainText('full answer');
  await expect(lesson.getByRole('region', { name: /Step 2: Practise/ })).toContainText('at least 6 words');   // the longer-sentence rule is shown to the Hindi reader
  await expect(lesson.getByRole('region', { name: /Step 2: Practise/ })).toContainText('Model sentence');
  await expect(lesson.getByText('Wording in the report')).toBeVisible();
  // Start a new version from it: the editor opens with this lesson and the next version number, and saves as a draft.
  await admin.getByRole('link', { name: 'Start a new version from this' }).click();
  await expect(admin.getByLabel(/Paste a lesson/)).toHaveValue(/"version": "1\.1\.1"/);
  await expect(admin.getByLabel(/Paste a lesson/)).toHaveValue(/मुझे ___ बहुत पसंद है/);
  await admin.getByRole('button', { name: 'Save as a draft' }).click();
  await expect(admin.getByText('Saved as a draft.')).toBeVisible();
  await expect(admin.getByRole('row', { name: /Talk about things she likes.*1\.1\.1.*draft/ })).toBeVisible();
  await admin.getByRole('row', { name: /1\.1\.1.*draft/ }).getByRole('button', { name: 'Discard' }).click();
  await expect(admin.getByRole('row', { name: /1\.1\.1.*draft/ })).toHaveCount(0);
  // The whole course on one page, to proofread or print.
  await admin.getByRole('link', { name: 'Read the whole course (to proofread or print)' }).click();
  await expect(admin.getByRole('heading', { name: 'Hindi Tutor: the whole course' })).toBeVisible();
  await expect(admin.getByRole('article')).toHaveCount(7);
  await expect(admin.getByRole('article', { name: 'Day 6: Ask for help when she does not understand' })).toContainText('फिर से बोलिए, कृपया।');
  await expect(admin.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible();

  const ctx = await browser.newContext(); const page = await ctx.newPage();
  await page.goto(`${BASE}/hinditutor`);
  await expect(page.getByRole('heading', { name: 'Hindi Tutor' })).toBeVisible();
  await expect(page.locator('.nd-sidebar')).toHaveCount(0);     // a clean screen: no operations menu
  await expect(page.locator('.demo-banner')).toHaveCount(0);
  await page.getByLabel("Parent's email address").fill(STRANGER);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await expect(page.getByLabel('Your code')).toBeVisible();      // the same answer as for a listed parent
  expect(await mailCount(STRANGER)).toBe(0);                      // but nothing was sent
  await page.getByLabel('Your code').fill('123456'); await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('That code is not right or has expired')).toBeVisible();
  await ctx.close();
});

test('a parent signs in, adds a child, and she completes day 1 with a report and a note under each line', async ({ browser, admin }) => {
  const ctx = await browser.newContext(); await ctx.addInitScript(QUICK_SPEECH);
  const page = await ctx.newPage();
  await signIn(page, PARENT);
  await expect(page.getByRole('heading', { name: 'Who is learning?' })).toBeVisible();
  await page.getByLabel(/The name she likes to be called/).fill('Priya');
  await page.getByLabel(/Things she likes/).fill('music');
  await page.getByRole('button', { name: 'Add her' }).click();
  await expect(page.getByRole('region', { name: 'Profile Priya' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Profile Priya' }).locator('p', { hasText: 'Day 1: Say hello and introduce yourself' })).toBeVisible();

  // Getting ready: every phrase in Hindi, Roman Hindi and English, with a sound button; no clock yet.
  await page.getByRole('link', { name: "Start today's lesson" }).click();
  await expect(page.getByRole('heading', { name: 'Say hello and introduce yourself' })).toBeVisible();
  await expect(page.getByText('Main Hindi seekh rahi hoon.')).toBeVisible();
  await expect(page.getByText('I am learning Hindi.').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /Hear Namaste/ })).toBeVisible();
  await page.getByRole('button', { name: 'Start the conversation' }).click();
  await expect(page).toHaveURL(/\/hinditutor\/s\/[0-9a-f-]+$/);

  // The coach greets in all three forms; the answers are typed here (no microphone consent yet).
  await expect(page.locator('.ht-coach').first()).toContainText('नमस्ते! मैं दीदी हूँ');
  await expect(page.locator('.ht-coach').first()).toContainText('Namaste! Main Didi hoon');
  await expect(page.locator('.ht-coach').first()).toContainText('Hello! I am Didi');
  await page.getByRole('button', { name: 'Start talking' }).click();
  const sessionId = page.url().split('/').pop()!;
  const say = async (text: string, replies: number) => {
    await page.getByLabel(/Type your answer/).fill(text);
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.locator('.ht-coach')).toHaveCount(replies, { timeout: 30_000 });
  };
  await say('प्रिया', 2);
  await expect(page.locator('.ht-coach').last()).toContainText('नाम');
  await say('hmm', 3);                                              // nothing relevant: the line again, never "wrong"
  await expect(page.locator('.ht-coach').last()).toContainText('फिर से सुनिए');
  await say('मेरा नाम प्रिया है। मैं आपसे मिलकर खुश हूँ', 4);
  await say('मैं हिंदी सीख रही हूँ, क्योंकि मुझे हिंदी बोलना पसंद है', 5);
  await say('नमस्ते दीदी, आपका नाम क्या है', 6);
  await db(async (sql) => { await sql`UPDATE rp.ht_session SET started_at = now() - interval '280 seconds' WHERE state = 'active'`; });   // a quick learner is given another practice round until about four minutes: move the clock on
  await say('नमस्ते', 7);
  await expect(page.locator('.ht-coach').last()).toContainText('फिर मिलते हैं');
  await page.getByRole('button', { name: 'Finish and see the report' }).click();

  await expect(page).toHaveURL(/\/report$/);
  await expect(page.getByRole('heading', { name: 'Today I can…' })).toBeVisible();
  for (const h of ['Two things I did well', 'My next small step', 'Try it again', 'My progress', 'The conversation, and how it could be said']) await expect(page.getByRole('heading', { name: h })).toBeVisible();
  const text = await page.locator('main').innerText();
  expect(text, 'descriptive labels, not a score').toMatch(/On her own|With a hint|With a model/);
  expect(text, 'no score or percentage').not.toMatch(/%|score/i);
  await expect(page.getByText('One-minute activity:')).toBeHidden();       // the parent view is tucked away until opened
  await page.getByText('For my parent').click();
  await expect(page.getByText('One-minute activity:')).toBeVisible();
  await expect(page.locator('.ht-you').first()).toContainText('प्रिया');
  await expect(page.locator('.ht-you', { hasText: 'मेरा नाम प्रिया है' })).toContainText('✓');   // a tick for a full sentence

  // She is now on day 2, and the finished day is in the past lessons.
  await page.goto(`${BASE}/hinditutor`);
  await expect(page.getByRole('region', { name: 'Profile Priya' }).locator('p', { hasText: 'Day 2: Say how you feel' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'See the report' }).first()).toBeVisible();
  const reportUrl = (await page.getByRole('link', { name: 'See the report' }).first().getAttribute('href'))!;

  // Another parent can neither see the profile nor open the report.
  const other = await browser.newContext(); const op = await other.newPage();
  await signIn(op, OTHER);
  await expect(op.getByRole('heading', { name: 'Who is learning?' })).toBeVisible();
  await expect(op.getByText('Priya')).toHaveCount(0);
  await op.goto(`${BASE}${reportUrl}`);
  await expect(op.getByRole('heading', { name: 'Report not found' })).toBeVisible();
  await other.close();

  // Operations: the conversation is on the overview, can be opened (it was still live a moment ago), and shows cost call by call.
  await db(async (sql) => {
    const [t] = await sql<{ id: string }[]>`SELECT id FROM rp.tenant WHERE slug = 'nayidisha'`;
    for (const [feature, model, chars, secs, inp] of [['hindi.tts', 'bulbul:v3', 1000, 0, 0], ['hindi.stt', 'saaras:v3', 0, 3600, 0], ['hindi.coach', 'gemini-3.1-flash-lite', 0, 0, 1_000_000]] as const)
      await sql`INSERT INTO app.ai_usage (provider, model, feature, input_tokens, cached_tokens, output_tokens, characters, audio_seconds, ok, latency_ms, tenant_id, session_id, purpose) VALUES ('x', ${model}, ${feature}, ${inp}, 0, 0, ${chars}, ${secs}, true, 800, ${t.id}, ${sessionId}, 'live')`;
  });
  await admin.goto('/ops/hinditutor');
  await expect(admin.getByRole('row', { name: /Priya.*ht\.parent@example\.com.*Finished/ })).toBeVisible();
  await expect(admin.getByText('Per AI call')).toBeVisible();
  await admin.getByRole('row', { name: /Priya.*Finished/ }).getByRole('link', { name: 'Open' }).click();
  await expect(admin.getByRole('heading', { name: /Priya · Day 1/ })).toBeVisible();
  await expect(admin.getByRole('table', { name: 'Transcript' })).toContainText('मेरा नाम प्रिया है');
  await expect(admin.getByRole('table', { name: 'Transcript' })).toContainText('full answer');
  await expect(admin.getByRole('table', { name: 'Transcript' })).toContainText('no relevant answer');   // "hmm": measured, not guessed
  await expect(admin.getByRole('heading', { name: 'What it cost' })).toBeVisible();
  await expect(admin.getByRole('cell', { name: 'Coach voice' })).toBeVisible();
  await expect(admin.getByRole('cell', { name: 'Speech to text' })).toBeVisible();
  await expect(admin.getByText('Average per call')).toBeVisible();
  await admin.getByRole('link', { name: 'Cost', exact: true }).click();
  await expect(admin.getByRole('heading', { name: 'Hindi Tutor: cost' })).toBeVisible();
  await expect(admin.getByRole('row', { name: /Coach voice/ })).toBeVisible();

  // A signed-in parent is nobody on the operations pages: the list of parents is not shown.
  await page.goto(`${BASE}/ops/hinditutor/parents`);
  await expect(page.getByText('Parents who can sign in')).toHaveCount(0);
  await expect(page.getByText(OTHER)).toHaveCount(0);
  await ctx.close();
});

test('a child can answer by tapping a choice, and a short answer gets the whole sentence modelled', async ({ browser }) => {
  await db(async (sql) => { await sql`UPDATE rp.ht_child SET current_day = 3`; });
  const ctx = await browser.newContext(); await ctx.addInitScript(QUICK_SPEECH);
  const page = await ctx.newPage();
  await signIn(page, PARENT);
  await expect(page.getByRole('region', { name: 'Profile Priya' }).locator('p', { hasText: 'Day 3: Talk about things she likes' })).toBeVisible();
  await page.getByRole('link', { name: "Start today's lesson" }).click();
  await expect(page.getByText('Mujhe ___ pasand hai.')).toBeVisible();
  await expect(page.getByText('sangeet').first()).toBeVisible();      // the words to choose from
  await page.getByRole('button', { name: 'Start the conversation' }).click();
  await page.getByRole('button', { name: 'Start talking' }).click();
  const say = async (text: string, replies: number) => {
    await page.getByLabel(/Type your answer/).fill(text); await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.locator('.ht-coach')).toHaveCount(replies, { timeout: 30_000 });
  };
  await say('ठीक हूँ', 2);                                           // the greeting
  await say('मुझे चॉकलेट पसंद', 3);                                  // a short, relevant answer: accepted
  await expect(page.locator('.ht-coach').last()).toContainText('अब आप कहिए');
  await expect(page.locator('.ht-coach').last()).toContainText('मुझे चॉकलेट बहुत पसंद है, और मेरे दोस्तों को भी पसंद है।');   // the whole, longer sentence, with her word
  await expect(page.locator('.ht-coach').last()).toContainText('Mujhe chocolate bahut pasand hai, aur mere doston ko bhi pasand hai.');
  await say('मुझे चॉकलेट बहुत पसंद है, और मेरे दोस्तों को भी पसंद है', 4);
  // The next question offers two choices after a hint; tapping one answers.
  await say('hello', 5); await say('hmm', 6);
  await expect(page.getByRole('button', { name: /मुझे क्रिकेट पसंद नहीं है/ })).toBeVisible();
  await page.getByRole('button', { name: /मुझे क्रिकेट पसंद नहीं है/ }).click();
  await expect(page.locator('.ht-coach')).toHaveCount(7, { timeout: 30_000 });
  await db(async (sql) => { await sql`UPDATE rp.ht_session SET started_at = now() - interval '280 seconds' WHERE state = 'active'`; });   // a quick learner is given another practice round until about four minutes: move the clock on
  await say('मुझे संगीत बहुत पसंद है, और मेरे दोस्तों को भी पसंद है', 8);
  await page.getByRole('button', { name: 'Finish and see the report' }).click();
  await expect(page).toHaveURL(/\/report$/);
  await expect(page.locator('.ht-note').first()).toContainText('मुझे चॉकलेट बहुत पसंद है, और मेरे दोस्तों को भी पसंद है।');       // her sentence note: the model sentence with her word
  await expect(page.getByText('With a model').first()).toBeVisible();
  await ctx.close();
});

test('she can answer by speaking: the recogniser\'s Hindi is shown as heard and sent when she pauses', async ({ browser }) => {
  await db(async (sql) => { await sql`UPDATE rp.ht_child SET current_day = 1`; await sql`DELETE FROM rp.ht_session`; });
  const ctx = await browser.newContext(); await ctx.addInitScript(QUICK_SPEECH); await ctx.addInitScript(FAKE_RECOGNISER);
  const page = await ctx.newPage();
  await signIn(page, PARENT);
  await page.getByRole('link', { name: "Start today's lesson" }).click();
  await page.getByRole('button', { name: 'Start the conversation' }).click();
  await expect(page).toHaveURL(/\/hinditutor\/s\/[0-9a-f-]+$/);
  // Voice needs her parent's consent once: the notice says who can read the words and that no recording is kept.
  await page.getByRole('button', { name: 'Use the microphone instead' }).click();
  await expect(page.getByText('No recording is kept')).toBeVisible();
  await page.getByRole('button', { name: 'Allow voice' }).click();
  await page.evaluate(() => { (window as unknown as { __heard: string[] }).__heard.push('प्रिया', 'मेरा नाम प्रिया है'); });
  await page.getByRole('button', { name: 'Start talking' }).click();
  // What she was heard to say is shown first, with a way to say it again, and goes by itself a few seconds later.
  await expect(page.getByText('I heard:')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Not right, say it again' })).toBeVisible();
  await expect(page.locator('.ht-you').first()).toContainText('प्रिया', { timeout: 30_000 });
  await expect(page.locator('.ht-you').first()).toContainText('spoken');
  await expect(page.locator('.ht-coach')).toHaveCount(2, { timeout: 30_000 });
  await ctx.close();
});
