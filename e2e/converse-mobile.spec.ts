import { test, expect, allowVoice } from './fixtures';

/**
 * The learner screens on a phone-sized screen (an emulated 390 x 844 touch device, Chromium). This checks the layout,
 * not real phones: iPhone Safari and Android Chrome still need a real trial, especially for the microphone.
 */
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const noSideways = (page: import('@playwright/test').Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test('the learner screens fit a phone: nothing scrolls sideways, buttons are big enough, the chat comes first', async ({ admin: page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __heard: string[]; SpeechRecognition: unknown; webkitSpeechRecognition: unknown };
    w.__heard = [];
    class Fake { lang = ''; continuous = false; interimResults = false; onresult: ((e: unknown) => void) | null = null; onend: (() => void) | null = null; onerror: ((e: unknown) => void) | null = null; start() {} stop() { setTimeout(() => this.onend?.(), 10); } abort() { this.stop(); } }
    w.SpeechRecognition = Fake; w.webkitSpeechRecognition = Fake;
  });
  await page.goto('/converse');
  expect(await noSideways(page), 'home').toBe(true);
  await page.getByLabel('Choose a topic').selectOption({ label: 'Tell me about yourself' });
  expect(await noSideways(page), 'home with a topic chosen').toBe(true);
  const start = page.getByRole('link', { name: 'Start Tell me about yourself' });
  await expect(start).toBeVisible();
  expect((await start.boundingBox())!.height, 'tap target height').toBeGreaterThanOrEqual(36);

  // A different topic from the other tests: a conversation left unfinished here would otherwise be resumed by them.
  await page.goto('/converse/t/CV_CHALLENGE');
  expect(await noSideways(page), 'pre-brief').toBe(true);
  // Consent is remembered per person, so another test may already have given it.
  await allowVoice(page);
  const go = page.getByRole('button', { name: 'Start the conversation' });
  expect((await go.boundingBox())!.height).toBeGreaterThanOrEqual(36);
  await go.click();
  await expect(page).toHaveURL(/\/converse\/s\/[0-9a-f-]+$/);
  await expect(page.locator('.cv-partner').first()).toContainText("Hi, I'm Maya");
  expect(await noSideways(page), 'conversation').toBe(true);

  // The chat is above the notes and the Finish button, so the learner sees the conversation without scrolling past them.
  const chat = (await page.locator('.cv-chatcard').boundingBox())!, notes = (await page.getByText('Your conversation', { exact: true }).boundingBox())!;
  expect(chat.y, 'chat card is above the notes card').toBeLessThan(notes.y);
  await page.getByRole('button', { name: 'Start talking' }).click();
  // Hands-free: there is no microphone button to press or stop, and Finish sits in the conversation box itself.
  await expect(page.getByRole('button', { name: /Speak your answer|Stop and send/ })).toHaveCount(0);
  const fin = page.locator('.cv-chatcard').getByRole('button', { name: 'Finish and see my report' });
  await expect(fin).toBeVisible();
  const fb = (await fin.boundingBox())!;
  expect(fb.height, 'finish button is a comfortable tap target').toBeGreaterThanOrEqual(36);
  await page.getByRole('button', { name: 'Type instead' }).click();
  await page.getByLabel('Your answer').fill('I am studying computer applications in Pune and I like building small programs');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('.cv-you').first()).toBeVisible();
  expect(await noSideways(page), 'conversation after a turn').toBe(true);
});
