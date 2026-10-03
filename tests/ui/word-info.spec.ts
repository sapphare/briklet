import { expect, test, type Page, type TestInfo } from '@playwright/test';

/**
 * Regression cover for the Reading View / mobile batch:
 *  - Touch has no hover, so tapping an ANNOTATED word shows the compact info
 *    popup; tapping the popup opens the editor; tapping outside dismisses.
 *  - The Parent word dropdown was replaced by a searchable picker (desktop
 *    popover, mobile sheet) that only ever renders filtered results.
 */

const state = {
  schemaVersion: 2,
  texts: [{
    id: 'info-flat',
    title: 'Info Reader',
    content: 'Alpha beta gamma delta.',
    language: 'en',
    createdAt: 1,
    updatedAt: 1,
  }],
  vocabulary: {
    alpha_en: { id: 'a', word: 'alpha', translation: 'first letter', tags: [], status: 'learning-1', language: 'en', createdAt: 1, updatedAt: 1 },
    haben_en: { id: 'h', word: 'haben', translation: 'to have', tags: [], status: 'learning-2', language: 'en', createdAt: 2, updatedAt: 2 },
    hast_en: { id: 'h2', word: 'hast', translation: 'you have', tags: [], status: 'learning-2', language: 'en', createdAt: 3, updatedAt: 3 },
    hatte_en: { id: 'h3', word: 'hatte', translation: 'had', tags: [], status: 'learning-2', language: 'en', createdAt: 4, updatedAt: 4 },
  },
  languages: [{ id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' }],
  settings: {
    fontSize: 18,
    lineHeight: 1.6,
    useBookFont: true,
    readerMode: 'paged',
    doubleTapAction: 'none',
    ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
    sidebarCollapsed: false,
    hideParentWords: false,
  },
  readingProgress: { 'info-flat': { chapterIndex: -1, scrollTop: 0, updatedAt: 5 } },
};

async function clickNav(page: Page, name: RegExp) {
  const sidebarButton = page.locator('aside').getByRole('button', { name });
  if (await sidebarButton.isVisible()) {
    await sidebarButton.click();
    return;
  }
  await page.locator('nav.app-bottom-bar').getByRole('button', { name }).click();
}

async function openReader(page: Page) {
  await clickNav(page, /^Library/);
  const card = page.locator('[data-slot="card"]').filter({ hasText: 'Info Reader' });
  await card.getByRole('button', { name: /Start Reading|Continue/ }).click();
  await expect(page.getByRole('heading', { name: 'Info Reader' })).toBeVisible();
}

const isTouch = (testInfo: TestInfo) =>
  testInfo.project.name.includes('mobile') || testInfo.project.name.includes('phone');

test.beforeEach(async ({ page }) => {
  await page.addInitScript((seed) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(seed));
    localStorage.setItem('briklet-theme', 'dark');
  }, state);
});

test('touch tap on an annotated word shows the compact info popup', async ({ page }, testInfo) => {
  test.skip(!isTouch(testInfo), 'touch-only interaction');
  await page.goto('/');
  await openReader(page);

  const word = page.locator('span[data-start]', { hasText: 'Alpha' }).first();
  await word.tap();
  const popup = page.locator('[data-slot="word-info-popup"]');
  await expect(popup).toBeVisible();
  await expect(popup).toContainText('alpha');
  await expect(popup).toContainText('first letter');
  await expect(popup).toContainText('Familiar');

  // Never clipped off-screen.
  const viewport = page.viewportSize()!;
  const box = (await popup.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);

  // The editor does NOT open on the first tap.
  await expect(page.locator('[data-slot="dialog-content"]')).toHaveCount(0);

  // A second, separate tap on the popup opens the editor.
  await popup.tap();
  await expect(popup).toBeHidden();
  const dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Alpha');
});

test('tapping outside the info popup dismisses it without opening the editor', async ({ page }, testInfo) => {
  test.skip(!isTouch(testInfo), 'touch-only interaction');
  await page.goto('/');
  await openReader(page);

  await page.locator('span[data-start]', { hasText: 'Alpha' }).first().tap();
  const popup = page.locator('[data-slot="word-info-popup"]');
  await expect(popup).toBeVisible();

  await page.locator('[data-slot="word-info-backdrop"]').tap({ position: { x: 5, y: 5 } });
  await expect(popup).toBeHidden();
  await expect(page.locator('[data-slot="dialog-content"]')).toHaveCount(0);
});

test('touch tap on an unannotated word still opens the editor', async ({ page }, testInfo) => {
  test.skip(!isTouch(testInfo), 'touch-only interaction');
  await page.goto('/');
  await openReader(page);

  await page.locator('span[data-start]', { hasText: 'beta' }).first().tap();
  await expect(page.locator('[data-slot="dialog-content"]')).toBeVisible();
  await expect(page.locator('[data-slot="word-info-popup"]')).toHaveCount(0);
});

test('releasing a long press keeps the ring open and ignores the release click', async ({ page }, testInfo) => {
  test.skip(!isTouch(testInfo), 'touch long press');
  await page.goto('/');
  await openReader(page);

  const word = page.locator('span[data-start]', { hasText: 'Delta' }).first();
  const rect = (await word.boundingBox())!;
  const point = { clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2 };
  await word.dispatchEvent('pointerdown', { ...point, pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1 });
  await page.waitForTimeout(550);
  const arc = page.locator('[data-slot="word-status-arc"]');
  await expect(arc).toBeVisible();

  // Lifting the finger makes the browser synthesize a click on the topmost
  // element at that point (the backdrop). That release must do nothing.
  await page.getByRole('button', { name: 'Close status choices' }).dispatchEvent('click');
  await expect(arc).toBeVisible();

  // The menu closes only on a NEW interaction: tap an option, or tap outside.
  await arc.getByRole('menuitemradio', { name: 'Known' }).click();
  await expect(arc).toBeHidden();
  await expect.poll(() => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return saved.vocabulary?.delta_en?.status;
  })).toBe('known');
});

test('desktop click on an annotated word opens the editor, not the touch popup', async ({ page }, testInfo) => {
  test.skip(isTouch(testInfo), 'desktop-only contract');
  await page.goto('/');
  await openReader(page);

  await page.locator('span[data-start]', { hasText: 'Alpha' }).first().click();
  await expect(page.locator('[data-slot="dialog-content"]')).toBeVisible();
  await expect(page.locator('[data-slot="word-info-popup"]')).toHaveCount(0);
});

test('desktop parent word picker searches, selects and saves', async ({ page }, testInfo) => {
  test.skip(isTouch(testInfo), 'desktop popover');
  await page.goto('/');
  await openReader(page);

  await page.locator('span[data-start]', { hasText: 'beta' }).first().click();
  const dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /More details/ }).click();

  const picker = dialog.getByRole('button', { name: 'Parent word', exact: true });
  await expect(picker).toContainText('Base form / lemma');
  await picker.click();

  // The whole vocabulary is never dumped: results only appear once filtered.
  const options = page.locator('[data-slot="parent-word-option"]');
  await expect(options).toHaveCount(0);
  await page.getByLabel('Search your vocabulary...').fill('hab');
  await expect(options).toHaveCount(1);

  await page.locator('[data-slot="parent-word-option"]', { hasText: 'haben' }).click();
  await expect(options).toHaveCount(0);
  await expect(picker).toContainText('haben');

  await dialog.locator('#translation').fill('second letter');
  await dialog.getByRole('button', { name: 'Familiar' }).click();
  await dialog.getByRole('button', { name: /Save Annotation/ }).click();
  await expect(dialog).toBeHidden();

  await expect.poll(() => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return saved.vocabulary?.beta_en?.parentWord;
  })).toBe('haben');
});

test('mobile parent word picker filters in a sheet and clears', async ({ page }, testInfo) => {
  test.skip(!isTouch(testInfo), 'touch-only sheet');
  await page.goto('/');
  await openReader(page);

  await page.locator('span[data-start]', { hasText: 'beta' }).first().tap();
  const dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /More details/ }).click();

  const picker = dialog.getByRole('button', { name: 'Parent word', exact: true });
  await picker.click();

  await page.getByLabel('Search your vocabulary...').fill('hat');
  const options = page.locator('[data-slot="parent-word-option"]');
  await expect(options).toHaveCount(1);
  await page.locator('[data-slot="parent-word-option"]', { hasText: 'hatte' }).click();
  await expect(picker).toContainText('hatte');

  // Clearing preserves the old behavior (empty = no parent).
  await picker.click();
  await page.getByRole('button', { name: 'Clear parent word' }).click();
  await expect(picker).toContainText('Base form / lemma');
});
