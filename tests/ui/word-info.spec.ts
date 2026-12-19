import { expect, test, type Page, type TestInfo } from '@playwright/test';

/**
 * Regression cover for quick word lookup (redesigned):
 *  - Tapping ANY word on touch opens the bottom sheet (max 55dvh) with six
 *    status chips (New .. Ignore), Save and More details — never straight
 *    into the annotation form. More details opens WordAnnotationDialog.
 *    Escape/backdrop dismiss and leave the reading position untouched.
 *  - Desktop click shows the interactive popover twin (same actions).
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
  const card = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: 'Info Reader' });
  await card.getByRole('button', { name: 'Open book: Info Reader' }).click();
  // Immersive reader opens chrome-free: entry is proven by the prose
  // itself, then Escape reveals the top chrome carrying the title heading
  // (same revealChrome pattern as mobile-reader.spec.ts).
  await expect(page.locator('[data-slot="reader-content"] span[data-start], [data-slot="reader-content"] span[data-word]').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Info Reader' })).toBeVisible();
}

const STATUS_CHIPS = ['New', 'Familiar', 'Learning', 'Solid', 'Known', 'Ignore'] as const;

async function expectSixChips(sheet: ReturnType<Page['locator']>) {
  const group = sheet.getByRole('group', { name: 'Learning status' });
  await expect(group).toBeVisible();
  for (const label of STATUS_CHIPS) {
    await expect(group.getByRole('button', { name: new RegExp(label) })).toBeVisible();
  }
  return group;
}

const isTouch = (testInfo: TestInfo) =>
  testInfo.project.name.includes('mobile') || testInfo.project.name.includes('phone');

test.beforeEach(async ({ page }) => {
  await page.addInitScript((seed) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(seed));
    localStorage.setItem('briklet-theme', 'dark');
  }, state);
});

test('touch tap on an annotated word shows the six-chip bottom sheet', async ({ page }, testInfo) => {
  test.skip(!isTouch(testInfo), 'touch-only interaction');
  await page.goto('/');
  await openReader(page);

  const scrollTopBefore = await page.locator('[data-slot="reader-scroll"]').evaluate((el) => (el as HTMLElement).scrollTop);
  const word = page.locator('span[data-start]', { hasText: 'Alpha' }).first();
  await word.tap();
  const popup = page.locator('[data-slot="word-info-popup"]');
  await expect(popup).toBeVisible();
  await expect(popup).toContainText('alpha');
  await expect(popup).toContainText('first letter');
  await expect(popup).toContainText('Familiar');

  // Bottom sheet geometry: anchored to the viewport bottom, at most 55dvh.
  const viewport = page.viewportSize()!;
  const box = (await popup.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
  const sheetMaxHeight = await popup.evaluate((el) => Number.parseFloat(getComputedStyle(el).maxHeight));
  expect(box.height).toBeLessThanOrEqual(sheetMaxHeight + 1);
  expect(Math.round(box.y + box.height)).toBeGreaterThanOrEqual(viewport.height - 1);

  // Six status chips incl. New and Ignore; Familiar is the pressed one.
  const group = await expectSixChips(popup);
  await expect(group.getByRole('button', { name: /Familiar/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(group.getByRole('button', { name: new RegExp('^Learning$') })).toHaveAttribute('aria-pressed', 'false');

  // The editor does NOT open on tap; only More details opens it.
  await expect(page.locator('[data-slot="dialog-content"]')).toHaveCount(0);

  // Picking a chip + Save persists the status and closes the sheet.
  await group.getByRole('button', { name: new RegExp('^Learning$') }).click();
  await expect(group.getByRole('button', { name: new RegExp('^Learning$') })).toHaveAttribute('aria-pressed', 'true');
  await popup.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(popup).toBeHidden();
  await expect.poll(() => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return saved.vocabulary?.alpha_en?.status;
  })).toBe('learning-2');

  // Opening/dismissing the sheet never moved the reading position.
  const scrollTopAfter = await page.locator('[data-slot="reader-scroll"]').evaluate((el) => (el as HTMLElement).scrollTop);
  expect(scrollTopAfter).toBe(scrollTopBefore);

  // Reopen and go through More details into the advanced dialog.
  await word.tap();
  await expect(popup).toBeVisible();
  await popup.getByRole('button', { name: /More details/ }).click();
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

  // Escape dismisses too, and the reader is still right there.
  await page.locator('span[data-start]', { hasText: 'Alpha' }).first().tap();
  await expect(popup).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popup).toBeHidden();
  await expect(page.locator('[data-slot="reader-content"]')).toBeVisible();
});

test('touch tap on an unannotated word still opens the editor', async ({ page }, testInfo) => {
  test.skip(!isTouch(testInfo), 'touch-only interaction');
  await page.goto('/');
  await openReader(page);

  // Source contract (ReadingView): the sheet is for annotated words; a word
  // with no annotation (or status ignore) goes straight to the editor.
  await page.locator('span[data-start]', { hasText: 'beta' }).first().tap();
  await expect(page.locator('[data-slot="dialog-content"]')).toBeVisible();
  await expect(page.locator('[data-slot="word-info-popup"]')).toHaveCount(0);
});

test('releasing a long press closes the ring and keeps the word selected', async ({ page }, testInfo) => {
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

  // Batch A (D1): lifting the finger without choosing a chip closes the
  // ring and keeps the pressed word as the unified selection — the old
  // ring-stays-open-for-a-tap path is retired. Nothing is graded.
  await word.dispatchEvent('pointerup', { ...point, pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, buttons: 0 });
  await expect(arc).toBeHidden();
  const bar = page.locator('[data-slot="word-selection-bar"]');
  await expect(bar).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return saved.vocabulary?.delta_en?.status ?? null;
  })).toBeNull();

  // Cancel is the explicit clear; the word still carries no status.
  await bar.getByRole('button', { name: 'Cancel' }).click();
  await expect(bar).toBeHidden();
  await expect.poll(() => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return saved.vocabulary?.delta_en?.status ?? null;
  })).toBeNull();
});

test('desktop click on an annotated word opens the editor, not the touch sheet', async ({ page }, testInfo) => {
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

  // Batch A (§3.3): the parent block is always visible directly under
  // Learning status — never hidden inside "More details" any more.
  const picker = dialog.getByRole('button', { name: 'Parent vocabulary item', exact: true });
  await expect(picker).toBeVisible();
  await expect(picker).toContainText('Choose a base form');
  await picker.click();

  // The whole vocabulary is never dumped: results only appear once filtered.
  const options = page.locator('[data-slot="parent-word-option"]');
  await expect(options).toHaveCount(0);
  await page.getByLabel('Search your vocabulary...').fill('hab');
  await expect(options).toHaveCount(1);

  await page.locator('[data-slot="parent-word-option"]', { hasText: 'haben' }).click();
  await expect(options).toHaveCount(0);
  await expect(picker).toContainText('haben');

  // Batch A (§3.3): a new encountered form with a distinct parent defaults
  // to "Attach to parent" (records the form on the parent, no child card).
  // This test's intent is the saved parent LINK, so take the explicit
  // separate-card opt-in; the attach default is covered in brk-04.
  await dialog.locator('[data-save-mode="separate"]').click();
  await expect(dialog.locator('[data-save-mode="separate"]')).toHaveAttribute('aria-checked', 'true');

  await dialog.locator('#translation').fill('second letter');
  await dialog.getByRole('button', { name: 'Familiar' }).click();
  await dialog.getByRole('button', { name: /Save Annotation/ }).click();
  await expect(dialog).toBeHidden();

  await expect.poll(() => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return saved.vocabulary?.beta_en?.parentWord;
  })).toBe('haben');
  await expect.poll(() => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return saved.vocabulary?.beta_en?.parentId;
  })).toBe('h');
});

test('mobile parent word picker filters in a sheet and clears', async ({ page }, testInfo) => {
  test.skip(!isTouch(testInfo), 'touch-only sheet');
  await page.goto('/');
  await openReader(page);

  await page.locator('span[data-start]', { hasText: 'beta' }).first().tap();
  const dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog).toBeVisible();

  const picker = dialog.getByRole('button', { name: 'Parent vocabulary item', exact: true });
  await picker.click();

  await page.getByLabel('Search your vocabulary...').fill('hat');
  const options = page.locator('[data-slot="parent-word-option"]');
  await expect(options).toHaveCount(1);
  await page.locator('[data-slot="parent-word-option"]', { hasText: 'hatte' }).click();
  await expect(picker).toContainText('hatte');

  // Clearing preserves the old behavior (empty = no parent).
  await picker.click();
  await page.getByRole('button', { name: 'Clear parent vocabulary item' }).click();
  await expect(picker).toContainText('Choose a base form');
});
