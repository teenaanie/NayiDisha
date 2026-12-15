import { test, expect, allowVoice, identityCookie } from './fixtures';
import { E2E_PORT } from './env';

/**
 * The conversation coach, end to end through the browser, with a fake speech recogniser (the page
 * "hears" the phrases queued in window.__heard) and speech that finishes at once. Checks the owner's
 * decisions: voice first, what is heard is shown but cannot be edited, a line can be flagged, and
 * the manager and the NayiDisha team can read it (the notice says so).
 */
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

const SAID = [
  'I am studying computer applications in Pune because I like building small programs and solving problems',
  'My favourite subject is databases because it was practical and for example we built a small library system',
  'For my final year project I made a simple attendance app for my college and tested it with fifty students',
  'I was responsible for the database design and testing so I learned how important it is to plan before writing code',
];

test('a spoken conversation runs from the topic to a clean report', async ({ admin: page }) => {
  await page.addInitScript(FAKE_RECOGNISER);
  await page.goto('/converse');
  await expect(page.getByRole('heading', { name: 'Conversation practice' })).toBeVisible();
  // Topics are chosen from a list; nothing can be started until one is chosen, and choosing one shows what it covers.
  const picker = page.getByLabel('Choose a topic');
  await expect(picker.locator('option')).toHaveCount(9);   // the prompt and the eight published topics
  await expect(page.getByRole('link', { name: /^Start / })).toHaveCount(0);
  await picker.selectOption({ label: 'A problem I solved' });
  await expect(page.getByText('What it covers.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'A problem I solved' })).toBeVisible();
  await picker.selectOption({ label: 'Tell me about yourself' });
  await expect(page.getByRole('heading', { name: 'Tell me about yourself' })).toBeVisible();

  // Topic and pre-brief: what happens, that the text cannot be edited, who can read it, voice consent, a microphone check.
  await page.getByRole('link', { name: 'Start Tell me about yourself' }).click();
  await expect(page.getByText('cannot be edited').first()).toBeVisible();
  await expect(page.getByText('you, your manager and the NayiDisha team', { exact: true })).toBeVisible();
  // Consent is remembered per person, so another test may already have given it.
  await allowVoice(page);
  await page.getByRole('button', { name: 'Test my microphone' }).click();
  await expect(page.getByText('We can hear you')).toBeVisible({ timeout: 15_000 });
  await page.getByLabel('Degree or course').fill('BCA');
  await page.getByRole('button', { name: 'Start the conversation' }).click();
  await expect(page).toHaveURL(/\/converse\/s\/[0-9a-f-]+$/);

  // Maya opens; what the learner says is queued, then the conversation runs hands-free.
  const opening = /Hi, I'm Maya/;
  await expect(page.locator('.cv-partner').first()).toContainText(opening);
  await page.evaluate((phrases) => { (window as unknown as { __heard: string[] }).__heard.push(...phrases); }, SAID);
  await page.getByRole('button', { name: 'Start talking' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.join(' | '))).toMatch(opening);

  const you = page.locator('.cv-you');
  await expect(you).toHaveCount(4, { timeout: 90_000 });
  await expect(you.first()).toContainText('I am studying computer applications in Pune');
  await expect(you.first()).toContainText('spoken');
  // Each partner reply asks a question and is spoken aloud.
  const replies = page.locator('.cv-partner');
  await expect(replies).toHaveCount(5);
  await expect(replies.last()).toContainText('?');
  expect(await page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.length)).toBeGreaterThanOrEqual(5);
  // Voice mode has no box to edit the text in.
  await expect(page.locator('textarea')).toHaveCount(0);
  await expect(page.getByLabel('Your answer', { exact: true })).toHaveCount(0);

  // A wrong line can be flagged but not changed.
  await you.nth(1).getByRole('button', { name: 'That is not what I said' }).click();
  await expect(you.nth(1)).toContainText('left out of your feedback');

  await page.getByRole('button', { name: 'Finish and see my report' }).click();
  await expect(page).toHaveURL(/\/report$/);
  await expect(page.getByRole('heading', { name: 'Your skills' })).toBeVisible({ timeout: 120_000 });
  for (const h of ['What went well', 'What to work on', 'Words and phrases', 'Your numbers']) await expect(page.getByRole('heading', { name: h })).toBeVisible();
  const text = await page.locator('main').innerText();
  expect(text).toMatch(/\d+%/);
  expect(text, 'says the level is indicative').toMatch(/indicative practice feedback/);
  expect(text, 'says pronunciation is not assessed').toMatch(/Pronunciation is not assessed/);
  // Sentence tips arrive a moment after the report, under the learner's own line in the transcript.
  await expect(page.locator('.cv-tip').first()).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.cv-tip').first()).toContainText('Try:');
  // Speaking habits: measured in code from the spoken answers (fillers, and the rate of speech when the browser could time it).
  await expect(page.getByRole('heading', { name: 'How you speak' })).toBeVisible();
  expect(text, 'shows filler words, and no wait-before-answering note').toMatch(/Filler words/);
  expect(text).not.toMatch(/Time before you answer/);
  expect(text, 'says recognisers can hide um and uh').toMatch(/leaves out "um" and "uh"/);
  expect(text, 'mentions the flagged line').toMatch(/not what I said/);
  expect(text, 'no turn numbers').not.toMatch(/\bturns?\s+\d+/i);
  expect(text, 'no turn labels').not.toMatch(/\bT\d+\b/);

  // The finished conversation shows in the history with a link to the report.
  await page.goto('/converse/history');
  await expect(page.getByRole('row', { name: /Tell me about yourself.*Report ready/ })).toBeVisible();
});

test('typing works as a fallback, and a report is private to its owner', async ({ admin: page, browser }) => {
  await page.addInitScript(FAKE_RECOGNISER);
  await page.goto('/converse/t/CV_STUDY');
  await page.getByRole('button', { name: 'Start the conversation' }).click();
  await expect(page).toHaveURL(/\/converse\/s\/[0-9a-f-]+$/);
  const url = page.url();
  await page.getByRole('button', { name: 'Start talking' }).click();
  // With voice allowed the conversation starts in voice mode; without it, it is already in typing mode.
  const typeInstead = page.getByRole('button', { name: 'Type instead' });
  if (await typeInstead.isVisible()) await typeInstead.click();
  await page.getByLabel('Your answer').fill('I study computer applications at a college in Pune and I like it a lot');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('.cv-you').first()).toContainText('computer applications');
  await expect(page.locator('.cv-partner')).toHaveCount(2);
  await page.getByRole('button', { name: /Hear Maya's message again/ }).first().click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.length)).toBeGreaterThanOrEqual(2);

  // Another learner cannot open this conversation or its report.
  const other = await browser.newContext();
  await other.addCookies([identityCookie('CAN-001', 'CANDIDATE')]);
  const p2 = await other.newPage();
  const id = url.split('/').pop();
  await p2.goto(`http://127.0.0.1:${E2E_PORT}/converse/s/${id}`);
  await expect(p2.getByRole('heading', { name: 'Conversation not found' })).toBeVisible();
  await p2.goto(`http://127.0.0.1:${E2E_PORT}/converse/s/${id}/report`);
  await expect(p2.getByRole('heading', { name: 'Report not found' })).toBeVisible();
  await other.close();
});
