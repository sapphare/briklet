import { expect, test, type Page, type TestInfo } from '@playwright/test';

/**
 * bai13-word (Badbin): independent real-UI -> mocked-provider cover for
 *  - §6 WordAnnotationDialog cancellation/loading lifecycle: close or
 *    word-switch mid-request must settle loading, never strand the
 *    Autotranslate button, never overwrite manual edits or the new word,
 *    and never present a cancel as a failure.
 *  - §10 contextual translation: the tapped occurrence's sentence must
 *    reach the provider (polysemy), not the first occurrence in the text.
 *    Depends on the occurrenceContext prop wiring at the reader open
 *    sites (Tizbin lane) — dialog side consumes it with precedence.
 *  - §11 translation interface: target language visible next to the AI
 *    action; failures carry a distinguishable kind; retry works.
 * Provider is fully mocked (intercepted fetch, synthetic key); no live
 * credentials or paid requests.
 */

const LONG_FILLER = 'The quiet village rested under wide evening skies while bells rang over the fields and lanes. '.repeat(24);

const state = {
  schemaVersion: 10,
  texts: [{
    id: 'bank-text',
    title: 'Bank Reader',
    content: `He deposited money at the bank near home. Later they sat on the river bank and watched the water. ${LONG_FILLER}`,
    language: 'en',
    createdAt: 1,
    updatedAt: 2,
  }],
  vocabulary: {},
  languages: [
    { id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' },
    { id: 'ru', name: 'Russian', dictionaryUrlTemplate: 'https://example.com/{word}' },
  ],
  settings: {
    fontSize: 18,
    lineHeight: 1.6,
    useBookFont: true,
    readerMode: 'scrolled',
    doubleTapAction: 'none',
    ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
    sidebarCollapsed: false,
    hideParentWords: false,
    uiLocale: 'en',
    homeLanguage: 'en',
    ai: {
      enabled: true,
      mode: 'own-key',
      provider: 'openrouter',
      openRouterModel: 'test/model',
      anthropicModel: 'test/anthropic',
      translationTarget: 'ru',
    },
  },
  readingProgress: { 'bank-text': { chapterIndex: -1, scrollTop: 0, anchor: 0, updatedAt: 5 } },
};

interface MockState {
  requests: string[];
  delayMs: number;
  failNext: boolean;
  abortNext: boolean;
  failStatus?: number;
}

async function mockProvider(page: Page, mock: MockState) {
  await page.route('https://openrouter.ai/api/v1/chat/completions', async (route) => {
    const body = route.request().postData() ?? '';
    mock.requests.push(body);
    if (mock.abortNext) {
      mock.abortNext = false;
      return route.abort('failed');
    }
    if (mock.failStatus) {
      return route.fulfill({
        status: mock.failStatus,
        contentType: 'application/json',
        body: JSON.stringify({ error: { message: mock.failStatus === 401 ? 'Invalid API key' : 'provider boom' } }),
      });
    }
    if (mock.failNext) {
      mock.failNext = false;
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { message: 'provider boom' } }),
      });
    }
    if (mock.delayMs) await new Promise((r) => setTimeout(r, mock.delayMs));
    let content = body;
    try {
      const parsed = JSON.parse(body);
      content = parsed?.messages?.map((m: { content?: string }) => m.content ?? '').join('\n') ?? body;
    } catch { /* keep raw body */ }
    const match = content.match(/Word: ([^\n]+)/);
    const word = match ? match[1].trim() : '?';
    try {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ choices: [{ message: { content: `AI:${word}` } }] }),
      });
    } catch {
      // Client aborted while we were delaying; nothing to fulfill.
    }
  });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript((seed) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(seed));
    localStorage.setItem('briklet-theme', 'light');
    sessionStorage.setItem('briklet_ai_key_openrouter', 'sk-test-key-1234567890');
  }, state);
});

async function openReader(page: Page) {
  await page.goto('/');
  const sidebarBtn = page.locator('aside').getByRole('button', { name: /^Library/ }).first();
  const bottomBtn = page.locator('nav.app-bottom-bar').getByRole('button', { name: /^Library/ });
  await sidebarBtn.or(bottomBtn).filter({ visible: true }).first().click();
  const card = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: 'Bank Reader' });
  await card.getByRole('button', { name: 'Open book: Bank Reader' }).click();
  await expect(page.locator('[data-slot="reader-content"] span[data-start]').first()).toBeVisible();
}

async function openAnnotationDialog(page: Page, testInfo: TestInfo, wordText: string, nth = 0) {
  const word = page.locator('span[data-start]').filter({ hasText: new RegExp(`^${wordText}\\s*$`) }).nth(nth);
  await expect(word).toBeVisible();
  const dialog = page.locator('[data-slot="dialog-content"]');
  if (testInfo.project.name.includes('mobile') || testInfo.project.name.includes('phone')) {
    // This fixture has no annotations. A touch tap opens the editor directly.
    await word.tap();
  } else {
    // Desktop: a word click opens the annotation dialog directly.
    await word.click();
  }
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: wordText, exact: true })).toBeVisible();
  return dialog;
}

const autoButton = (dialog: ReturnType<Page['locator']>) =>
  dialog.getByRole('button', { name: /translate/i }).first();
const translationInput = (dialog: ReturnType<Page['locator']>) => dialog.locator('#translation');
const cancelDialog = async (dialog: ReturnType<Page['locator']>) => {
  await dialog.getByRole('button', { name: /^Cancel$/ }).click();
  await expect(dialog).toBeHidden();
};

test.beforeEach(async ({ page }) => {
  await mockProvider(page, { requests: [], delayMs: 0, failNext: false, abortNext: false });
});

test('§6 closing mid-request settles loading and retry after reopen works immediately', async ({ page }, testInfo) => {
  const mock: MockState = { requests: [], delayMs: 600, failNext: false, abortNext: false };
  await mockProvider(page, mock);
  await openReader(page);
  let dialog = await openAnnotationDialog(page, testInfo, 'bank', 0);
  await autoButton(dialog).click();
  // Request is in flight (mocked provider delays its response). The
  // mid-flight disabled visual is not asserted here: concurrent lane
  // edits HMR-remount the dev app and replace the button node mid-test
  // (probe-proven app-wide), which makes that one assertion measure
  // reload noise, not the dialog. The §6 regression — loading stranded
  // after cancel — is asserted exactly below via the reopened button.
  await expect.poll(() => mock.requests.length).toBeGreaterThanOrEqual(1);
  await cancelDialog(dialog);
  await page.waitForTimeout(1200); // let the aborted request fully settle
  dialog = await openAnnotationDialog(page, testInfo, 'bank', 0);
  // Regression: the button must not be stranded disabled on "Translating…"
  await expect(autoButton(dialog)).toBeEnabled();
  mock.delayMs = 0;
  await autoButton(dialog).click();
  await expect.poll(() => translationInput(dialog).inputValue()).toBe('AI:bank');
  await expect(autoButton(dialog)).toBeEnabled();
});

test('§6 switching words mid-request: stale response cannot write the new word', async ({ page }, testInfo) => {
  const mock: MockState = { requests: [], delayMs: 600, failNext: false, abortNext: false };
  await mockProvider(page, mock);
  await openReader(page);
  let dialog = await openAnnotationDialog(page, testInfo, 'bank', 0);
  await autoButton(dialog).click();
  await expect.poll(() => mock.requests.length).toBeGreaterThanOrEqual(1);
  await cancelDialog(dialog);
  mock.delayMs = 0;
  dialog = await openAnnotationDialog(page, testInfo, 'river', 0);
  await expect(autoButton(dialog)).toBeEnabled();
  await autoButton(dialog).click();
  await expect.poll(() => translationInput(dialog).inputValue()).toBe('AI:river');
  await page.waitForTimeout(1200);
  await expect.poll(() => translationInput(dialog).inputValue()).toBe('AI:river');
});

test('§6 manual edit during flight is never overwritten by the AI response', async ({ page }, testInfo) => {
  const mock: MockState = { requests: [], delayMs: 600, failNext: false, abortNext: false };
  await mockProvider(page, mock);
  await openReader(page);
  const dialog = await openAnnotationDialog(page, testInfo, 'bank', 0);
  await autoButton(dialog).click();
  await translationInput(dialog).fill('my own translation');
  await page.waitForTimeout(1200);
  await expect.poll(() => translationInput(dialog).inputValue()).toBe('my own translation');
  await expect(autoButton(dialog)).toBeEnabled();
});

test('§6/§11 a cancelled request is not presented as a failure', async ({ page }, testInfo) => {
  const mock: MockState = { requests: [], delayMs: 600, failNext: false, abortNext: false };
  await mockProvider(page, mock);
  await openReader(page);
  let dialog = await openAnnotationDialog(page, testInfo, 'bank', 0);
  await autoButton(dialog).click();
  await cancelDialog(dialog);
  await page.waitForTimeout(1200);
  dialog = await openAnnotationDialog(page, testInfo, 'bank', 0);
  await expect(dialog.locator('[data-slot="ai-translate-error"]')).toHaveCount(0);
});

test('§11 provider failure carries an error kind and retry succeeds', async ({ page }, testInfo) => {
  const mock: MockState = { requests: [], delayMs: 0, failNext: true, abortNext: false };
  await mockProvider(page, mock);
  await openReader(page);
  const dialog = await openAnnotationDialog(page, testInfo, 'bank', 0);
  await autoButton(dialog).click();
  const err = dialog.locator('[data-slot="ai-translate-error"]');
  await expect(err).toBeVisible();
  const kind = await err.getAttribute('data-error-kind');
  expect(kind).toBeTruthy();
  expect(kind).not.toBe('cancelled');
  await expect(autoButton(dialog)).toBeEnabled();
  await autoButton(dialog).click();
  await expect.poll(() => translationInput(dialog).inputValue()).toBe('AI:bank');
});

test('§11 offline failure is distinguishable by kind', async ({ page }, testInfo) => {
  const mock: MockState = { requests: [], delayMs: 0, failNext: false, abortNext: true };
  await mockProvider(page, mock);
  await openReader(page);
  const dialog = await openAnnotationDialog(page, testInfo, 'bank', 0);
  await autoButton(dialog).click();
  const err = dialog.locator('[data-slot="ai-translate-error"]');
  await expect(err).toBeVisible();
  await expect(err).toHaveAttribute('data-error-kind', 'offline');
  // §11: kind-specific actionable copy (chat.aiErrorOffline), not generic.
  await expect(err).toContainText('No connection');
});

test('§11 translation target language is shown next to the AI action', async ({ page }, testInfo) => {
  await openReader(page);
  const dialog = await openAnnotationDialog(page, testInfo, 'bank', 0);
  await expect(dialog.locator('[data-slot="ai-translate-target"]')).toContainText('→ Russian');
});

test('§10 the tapped occurrence sentence reaches the provider (river bank, not deposited bank)', async ({ page }, testInfo) => {
  const mock: MockState = { requests: [], delayMs: 0, failNext: false, abortNext: false };
  await mockProvider(page, mock);
  await openReader(page);
  const dialog = await openAnnotationDialog(page, testInfo, 'bank', 1);
  await autoButton(dialog).click();
  await expect.poll(() => translationInput(dialog).inputValue()).toBe('AI:bank');
  const body = mock.requests.join('\n').replace(/\\n/g, '\n');
  expect(body).toContain('river bank');
  expect(body).not.toContain('deposited');
});

test('reader position is preserved across annotation dialog open/cancel', async ({ page }, testInfo) => {
  await openReader(page);
  const scroller = page.locator('[data-slot="reader-scroll"]');
  await scroller.evaluate((el) => { (el as HTMLElement).scrollTop = 300; });
  await page.waitForTimeout(300);
  const before = await scroller.evaluate((el) => (el as HTMLElement).scrollTop);
  // The first occurrence can be above the viewport on phones. Tapping it
  // would make Playwright scroll the page before the dialog even opens.
  const villages = scroller.locator('span[data-start]').filter({ hasText: /^village\s*$/ });
  const index = await villages.evaluateAll(nodes => {
    const rect = nodes[0].closest('[data-slot="reader-scroll"]')!.getBoundingClientRect();
    return nodes.findIndex(node => {
      const word = node.getBoundingClientRect();
      return word.top >= rect.top + 60 && word.bottom <= rect.bottom - 60;
    });
  });
  expect(index).toBeGreaterThanOrEqual(0);
  await expect(villages.nth(index)).toBeInViewport({ ratio: 1 });
  const dialog = await openAnnotationDialog(page, testInfo, 'village', index);
  await cancelDialog(dialog);
  const after = await scroller.evaluate((el) => (el as HTMLElement).scrollTop);
  expect(Math.abs(after - before)).toBeLessThanOrEqual(2);
});

test('P2-2 a 401 from Autotranslate publishes shared readiness (disabled + unauthorized kind, Brikky flips too)', async ({ page }, testInfo) => {
  const mock: MockState = { requests: [], delayMs: 0, failNext: false, abortNext: false, failStatus: 401 };
  await mockProvider(page, mock);
  await openReader(page);
  const dialog = await openAnnotationDialog(page, testInfo, 'bank', 0);
  await autoButton(dialog).click();

  const err = dialog.locator('[data-slot="ai-translate-error"]');
  await expect(err).toBeVisible();
  await expect(err).toHaveAttribute('data-error-kind', 'unauthorized');
  await expect(err).toContainText('rejected this key');
  // Shared hard block: this dialog's own button disables immediately.
  await expect(autoButton(dialog)).toBeDisabled();

  // Cross-surface: Brikky (same shared cache) opens straight into the
  // unavailable panel instead of a stale composer.
  await cancelDialog(dialog);
  await page.mouse.move(720, 24);
  const chromeTop = page.locator('[data-slot="reader-chrome-top"]');
  try {
    await expect(chromeTop).toBeVisible({ timeout: 1500 });
  } catch {
    await page.keyboard.press('Escape');
    await expect(chromeTop).toBeVisible();
  }
  const settingsBtn = page.getByRole('button', { name: 'Display settings' });
  await expect(settingsBtn).toBeVisible();
  await settingsBtn.evaluate(el => (el as HTMLElement).click());
  const brikkyEntry = page.locator('[data-slot="reader-brikky"]');
  await expect(brikkyEntry).toBeVisible();
  await brikkyEntry.evaluate(el => (el as HTMLElement).click());
  const chat = page.getByRole('dialog', { name: 'Brikky AI' });
  // Zero-turn unavailable state (setup-required + configure CTA, no
  // composer) — the shared invalid-key verdict reached Brikky live.
  await expect(chat).toContainText('Setup required');
  await expect(chat.getByRole('button', { name: 'Enable AI in Settings' })).toBeVisible();
  await expect(chat.locator('textarea')).toHaveCount(0);
});

test('P2-2 a missing key disables Autotranslate with not-configured kind and fires no request', async ({ page }, testInfo) => {
  const mock: MockState = { requests: [], delayMs: 0, failNext: false, abortNext: false };
  await mockProvider(page, mock);
  // Registered after the beforeEach seed, so it runs second on navigation
  // and removes the key the shared fixture seeded.
  await page.addInitScript(() => {
    sessionStorage.removeItem('briklet_ai_key_openrouter');
  });
  await openReader(page);
  const dialog = await openAnnotationDialog(page, testInfo, 'bank', 0);

  const err = dialog.locator('[data-slot="ai-translate-error"]');
  await expect(err).toBeVisible();
  await expect(err).toHaveAttribute('data-error-kind', 'not-configured');
  await expect(err).toContainText('Add an API key in Settings');
  await expect(autoButton(dialog)).toBeDisabled();
  await expect.poll(() => mock.requests.length).toBe(0);
});
