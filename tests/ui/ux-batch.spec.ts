import { expect, test, type Page } from '@playwright/test';

/**
 * Regression cover for the mobile/web UX batch:
 *  - Vocabulary renders ONE list (batched) and the summary follows the
 *    Language filter; Statistics has the same language selector.
 *  - Review flashcards answer by swipe (right = correct, left = incorrect).
 *  - A long press can be dragged straight onto a status chip (no second tap).
 */

const FUTURE = Date.now() + 30 * 24 * 60 * 60 * 1000;

const vocab = {
  alpha_en: { id: 'a', word: 'alpha', translation: 'first', tags: [], status: 'learning-1', language: 'en', dueAt: FUTURE, createdAt: 10, updatedAt: 10 },
  beta_en: { id: 'b', word: 'beta', translation: 'second', tags: [], status: 'known', language: 'en', dueAt: FUTURE, createdAt: 20, updatedAt: 20 },
  gamma_de: { id: 'c', word: 'gamma', translation: 'dritter', tags: [], status: 'learning-2', language: 'de', dueAt: FUTURE, createdAt: 30, updatedAt: 30 },
};

const state = {
  schemaVersion: 2,
  texts: [{
    id: 'ux-flat',
    title: 'UX Reader',
    content: 'Alpha beta gamma delta.',
    language: 'en',
    createdAt: 1,
    updatedAt: 1,
  }],
  vocabulary: vocab,
  languages: [
    { id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' },
    { id: 'de', name: 'German', dictionaryUrlTemplate: 'https://example.com/de/{word}' },
  ],
  settings: {
    fontSize: 18,
    lineHeight: 1.6,
    useBookFont: true,
    readerMode: 'paged',
    doubleTapAction: 'ignore',
    ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
    sidebarCollapsed: false,
    hideParentWords: false,
  },
  readingProgress: {
    'ux-flat': { chapterIndex: -1, scrollTop: 0, updatedAt: 5 },
  },
};

async function clickNav(page: Page, name: RegExp) {
  const sidebarButton = page.locator('aside').getByRole('button', { name }).first();
  try {
    await expect(sidebarButton).toBeVisible({ timeout: 2500 });
    await sidebarButton.click();
    return;
  } catch {
    // Phone widths (or a slow first paint): the dock is the nav there.
    await page.locator('nav.app-bottom-bar').getByRole('button', { name }).first().click();
  }
}

/** Pick a value from one of the shared Select controls. */
async function pickOption(page: Page, trigger: ReturnType<Page['locator']>, name: string) {
  await trigger.click();
  await page.locator('[data-slot="select-item"]').filter({ hasText: name }).first().click();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript((seed) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(seed));
    localStorage.setItem('briklet-theme', 'dark');
  }, state);
});

test('Vocabulary renders one batched list and follows the language filter', async ({ page }) => {
  await page.goto('/');
  await clickNav(page, /^Vocabulary/);

  const rows = page.locator('[data-slot="vocab-row"]');
  await expect(rows).toHaveCount(3);

  await pickOption(page, page.locator('[data-slot="select-trigger"]').first(), 'German');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('gamma');

  await pickOption(page, page.locator('[data-slot="select-trigger"]').first(), 'All Languages');
  await expect(rows).toHaveCount(3);
});

test('Statistics follows the language selector', async ({ page }) => {
  await page.goto('/');
  await clickNav(page, /^Statistics/);

  const totalWords = page.locator('[data-slot="stats-kpi-card"]')
    .filter({ has: page.getByText('Total Words', { exact: true }) })
    .getByText(/^\d+$/);
  await expect(totalWords).toHaveText('3');

  // The header renders desktop and mobile action rows; only one is visible.
  const trigger = page.locator('[data-slot="select-trigger"]:visible').first();
  await pickOption(page, trigger, 'German');
  await expect(totalWords).toHaveText('1');

  await pickOption(page, trigger, 'English');
  await expect(totalWords).toHaveText('2');
});

test('a long vocabulary list renders in batches', async ({ page }) => {
  await page.addInitScript((seed) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(seed));
  }, {
    ...state,
    vocabulary: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [
      `word${i}_en`,
      {
        id: `w${i}`,
        word: `word${i}`,
        translation: `meaning ${i}`,
        tags: [],
        status: 'new',
        language: 'en',
        createdAt: i,
        updatedAt: i,
      },
    ])),
  });

  await page.goto('/');
  await clickNav(page, /^Vocabulary/);

  const rows = page.locator('[data-slot="vocab-row"]');
  await expect(rows).toHaveCount(50);

  const showMore = page.locator('[data-slot="vocab-show-more"]');
  await expect(showMore).toContainText('of 60');
  await showMore.click();
  await expect(rows).toHaveCount(60);
});

test('flashcards answer by swipe', async ({ page }) => {
  test.skip(!test.info().project.name.includes('mobile') && !test.info().project.name.includes('phone'), 'swipe is a touch gesture');

  await page.goto('/');
  await clickNav(page, /^Review/);
  // Every seeded card is scheduled for the future, so include them all.
  await page.getByRole('switch').first().click();
  await page.getByRole('button', { name: 'Start Review Session' }).click();

  const card = page.locator('[data-slot="review-card-swipe"]');
  await expect(card).toBeVisible();
  const box = (await card.boundingBox())!;
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  const progress = page.locator('[data-slot="review-session"]').getByText(/\d+ \/ \d+/);

  // Left = incorrect: the card returns to the queue, so the counter stays put.
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  await page.mouse.move(centre.x - 120, centre.y, { steps: 10 });
  await page.mouse.up();
  await expect(progress).toHaveText('0 / 3');
  // Let the outgoing flight (and its 340ms grading lock) finish before the
  // next swipe: a release inside that window is dropped by design (see the
  // rapid-reswipe repro in batch-review-deck-home-verification-receipt.md).
  await expect(page.locator('[data-slot="review-card-outgoing"]')).toHaveCount(0);
  await page.waitForTimeout(450);

  // Right = correct: the card leaves the deck.
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  await page.mouse.move(centre.x + 120, centre.y, { steps: 10 });
  await page.mouse.up();
  await expect(progress).toHaveText('1 / 3');
});

test('Home Continue Reading card anchors the primary object', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop-chromium', 'desktop layout');

  await page.goto('/');
  const card = page.locator('[data-slot="continue-reading"]');
  await expect(card).toBeVisible();
  const button = page.getByRole('button', { name: /Continue Reading/ });
  await expect(button).toBeVisible();

  const cardBox = (await card.boundingBox())!;
  const trackBox = (await page.locator('[data-slot="continue-reading"] [data-slot="progress-track"]').first().boundingBox())!;
  const buttonBox = (await button.boundingBox())!;

  // Redesigned card: cover column + content; the progress bar spans the
  // content column and the button is its own full-height action below it.
  // Everything stays inside the card's padding box — no dead space past the
  // card's right edge, and the bar never collides with the button.
  expect(trackBox.width).toBeGreaterThan(300);
  expect(trackBox.x).toBeGreaterThan(cardBox.x);
  expect(trackBox.x + trackBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width - 16);
  expect(buttonBox.y).toBeGreaterThanOrEqual(trackBox.y + trackBox.height - 1);
  // Desktop Home uses the compact 40px action; touch sizes are covered in home-identity.
  expect(Math.round(buttonBox.height)).toBe(40);
  await expect(card).toContainText('%');
});

test('a long press drags straight onto a status chip', async ({ page }) => {
  test.skip(!test.info().project.name.includes('mobile') && !test.info().project.name.includes('phone'), 'long press is a touch gesture');

  await page.goto('/');
  await clickNav(page, /^Library/);
  await page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: 'UX Reader' })
    .getByRole('button', { name: 'Open book: UX Reader' }).click();
  await expect(page.getByRole('heading', { name: 'UX Reader' })).toBeVisible();

  const word = page.locator('span[data-start]', { hasText: 'Delta' }).first();
  const rect = (await word.boundingBox())!;
  const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };

  // Held down, then dragged onto Ignore and released — one continuous gesture.
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  await page.waitForTimeout(550);
  const arc = page.locator('[data-slot="word-status-arc"]');
  await expect(arc).toBeVisible();

  const chip = (await arc.getByRole('menuitemradio', { name: 'Ignore' })
    .locator('[data-slot="status-arc-chip"]').boundingBox())!;
  await page.mouse.move(chip.x + chip.width / 2, chip.y + chip.height / 2, { steps: 8 });
  await page.mouse.up();

  await expect(arc).toBeHidden();
  await expect.poll(() => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return saved.vocabulary?.delta_en?.status;
  })).toBe('ignore');
});

test('a long press released in place keeps the ring open', async ({ page }) => {
  test.skip(!test.info().project.name.includes('mobile') && !test.info().project.name.includes('phone'), 'long press is a touch gesture');

  await page.goto('/');
  await clickNav(page, /^Library/);
  await page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: 'UX Reader' })
    .getByRole('button', { name: 'Open book: UX Reader' }).click();
  await expect(page.getByRole('heading', { name: 'UX Reader' })).toBeVisible();

  const word = page.locator('span[data-start]', { hasText: 'Delta' }).first();
  const rect = (await word.boundingBox())!;
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(550);
  await page.mouse.up();

  await expect(page.locator('[data-slot="word-status-arc"]')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('briklet_app_state')!.includes('delta_en'))).toBe(false);
});
