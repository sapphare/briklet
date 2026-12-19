import { expect, test, type Page } from '@playwright/test';

/**
 * Unified Library (rulings 1/2, Phase 2): one bookshelf grid (default) +
 * compact list with a persisted layout toggle on EVERY platform. The old
 * Android-only compact card and its per-card Start/Continue CTA row are
 * gone: the whole card is the tap target (stretched "Open book:" button),
 * secondary actions live in a 44px overflow menu inside the card bounds
 * (O13). Card 25: the cover never carries a format badge (format stays in the
 * metadata line), and reading state ("Reading: ...") is explicit and separate
 * from vocabulary coverage ("Vocabulary" + percent + bar).
 *
 * Synthetic state only: no real library or vocabulary.
 */

const CONTENT = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu.';
const ONE_PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const state = {
  schemaVersion: 2,
  texts: [
    {
      id: 'words-only', title: 'Started By Words', content: CONTENT, language: 'en',
      createdAt: 1, updatedAt: 1,
    },
    {
      id: 'with-position', title: 'Has Position', content: 'omega psi chi phi upsilon tau sigma estrada', language: 'en',
      createdAt: 2, updatedAt: 2,
    },
    {
      id: 'fresh', title: 'Fresh Text', content: 'sigma tau upsilon phi chi psi omega', language: 'en',
      createdAt: 3, updatedAt: 3,
    },
  ],
  // One classified word covers "alpha" wherever it appears, so words-only has
  // vocabulary coverage without ever having been opened. with-position has a
  // saved reading position (anchor 21 of 43 chars, about 49%) but no classified
  // words. The completion chip is gone: coverage never claims a reading state.
  vocabulary: {
    alpha_en: {
      id: 'v1', word: 'alpha', translation: 'first', tags: [], status: 'learning-1',
      language: 'en', sourceTextId: 'words-only', createdAt: 1, updatedAt: 1,
    },
  },
  languages: [{ id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' }],
  settings: {
    fontSize: 18, lineHeight: 1.6, useBookFont: true, readerMode: 'paged',
    doubleTapAction: 'ignore', ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
    sidebarCollapsed: false, hideParentWords: false,
  },
  readingProgress: {
    'with-position': { chapterIndex: 0, scrollTop: 0, anchor: 21, updatedAt: 5 },
  },
};

const seed = (uiLocale: 'en' | 'ru' = 'en') => ({
  ...state,
  settings: { ...state.settings, uiLocale },
});

/** 100 unique words, 98 classified: an unopened book at 98% coverage. */
const HIGH_WORDS = Array.from({ length: 100 }, (_, i) =>
  `w${String.fromCharCode(97 + Math.floor(i / 26))}${String.fromCharCode(97 + (i % 26))}`);
const highVocabulary = Object.fromEntries(HIGH_WORDS.slice(0, 98).map((word, i) => [
  `${word}_en`,
  {
    id: `hv${i}`, word, translation: 'x', tags: [], status: 'learning-1',
    language: 'en', sourceTextId: 'unopened-high', createdAt: 1, updatedAt: 1,
  },
]));

/** Format, cover and reading-state matrix: plain/EPUB/FB2, real/missing covers. */
const labelState = {
  schemaVersion: 2,
  texts: [
    {
      id: 'epub-cover', title: 'EPUB With Cover', content: 'alpha beta gamma', language: 'en',
      format: 'epub', coverUrl: ONE_PX, createdAt: 4, updatedAt: 4,
    },
    {
      id: 'fb2-missing', title: 'FB2 Without Cover', content: 'delta epsilon zeta', language: 'en',
      format: 'fb2', createdAt: 3, updatedAt: 3,
    },
    {
      id: 'plain-cover', title: 'Plain With Cover', content: 'eta theta iota', language: 'en',
      coverUrl: ONE_PX, createdAt: 2, updatedAt: 2,
    },
    {
      id: 'unopened-high', title: 'Unopened High', content: HIGH_WORDS.join(' '), language: 'en',
      format: 'epub', createdAt: 1, updatedAt: 1,
    },
    {
      id: 'opened-zero', title: 'Opened Zero', content: 'one two three four five six seven eight',
      language: 'en', format: 'fb2', createdAt: 0, updatedAt: 0,
    },
  ],
  vocabulary: highVocabulary,
  languages: [{ id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' }],
  settings: {
    fontSize: 18, lineHeight: 1.6, useBookFont: true, readerMode: 'paged',
    doubleTapAction: 'ignore', ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
    sidebarCollapsed: false, hideParentWords: false,
  },
  readingProgress: {
    'opened-zero': { chapterIndex: -1, scrollTop: 8, anchor: 20, updatedAt: 5 },
  },
};

const NAV = { en: /^Library/, ru: /^Библиотека/ };
const HOME = { en: /^Home/, ru: /^Главная/ };

async function bootWith(
  page: Page,
  blob: object,
  uiLocale: 'en' | 'ru' = 'en',
  { android = true, view = 'library' as 'library' | 'home' } = {},
) {
  if (android) await page.addInitScript(() => { (window as unknown as { androidBridge: object }).androidBridge = {}; });
  await page.addInitScript((data) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(data));
    localStorage.setItem('briklet-theme', 'dark');
  }, { ...blob, settings: { ...(blob as { settings: object }).settings, uiLocale } });
  await page.goto('/');
  const width = page.viewportSize()?.width ?? 390;
  const mobile = width < 768;
  const scope = mobile ? page.locator('nav.app-bottom-bar') : page.locator('aside');
  if (view === 'home') {
    await scope.getByRole('button', { name: HOME[uiLocale] }).click();
    await expect(page.getByRole('heading', { name: /Your reading|Ваше чтение/ })).toBeVisible();
    return;
  }
  await scope.getByRole('button', { name: NAV[uiLocale] }).click();
  await expect(page.getByRole('heading', { name: uiLocale === 'ru' ? 'Библиотека' : 'Library', level: 1 })).toBeVisible();
}

const boot = (page: Page, uiLocale: 'en' | 'ru' = 'en', android = true) =>
  bootWith(page, seed(uiLocale), uiLocale, { android });

const gridCards = (page: Page) => page.locator('[data-slot="library-card-grid"]');
const listCards = (page: Page) => page.locator('[data-slot="library-card-list"]');
const cards = (page: Page) => page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]');
const cardFor = (page: Page, title: string) => cards(page).filter({ hasText: title });

async function controlHeight(locator: ReturnType<Page['locator']>) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return Math.round(box!.height);
}

/** The overflow trigger must be at least 44px and fully inside its card. */
async function expectOverflowInsideCard(page: Page, title: string) {
  const card = cardFor(page, title);
  await card.scrollIntoViewIfNeeded();
  const options = card.getByRole('button', { name: new RegExp(`Options for ${title}|Действия для`, 'i') });
  await options.scrollIntoViewIfNeeded();
  const [cardBox, optBox] = await Promise.all([card.boundingBox(), options.boundingBox()]);
  expect(cardBox).not.toBeNull();
  expect(optBox).not.toBeNull();
  expect(Math.round(optBox!.width)).toBeGreaterThanOrEqual(44);
  expect(Math.round(optBox!.height)).toBeGreaterThanOrEqual(44);
  expect(optBox!.x).toBeGreaterThanOrEqual(Math.floor(cardBox!.x));
  expect(Math.round(optBox!.x + optBox!.width)).toBeLessThanOrEqual(Math.round(cardBox!.x + cardBox!.width));
  return options;
}

test.describe('unified library grid', () => {
  test.use({ viewport: { width: 345, height: 740 } });

  test('bookshelf grid by default, no CTA row, whole card opens the book', async ({ page }) => {
    await boot(page);
    await expect(gridCards(page)).toHaveCount(3);
    await expect(page.getByRole('button', { name: /Bookshelf layout/ })).toHaveAttribute('aria-pressed', 'true');

    // No per-card Start/Continue CTA anywhere on the unified card.
    for (const card of await cards(page).all()) {
      await expect(card.getByRole('button', { name: /Start Reading|Continue|Начать чтение|Продолжить/ })).toHaveCount(0);
    }

    // Toolbar targets stay touch-safe on phones.
    expect(await controlHeight(page.getByPlaceholder('Search texts...'))).toBeGreaterThanOrEqual(44);
    expect(await controlHeight(page.getByRole('button', { name: 'Filters' }))).toBeGreaterThanOrEqual(44);
    expect(await controlHeight(page.getByRole('button', { name: /Bookshelf layout/ }))).toBeGreaterThanOrEqual(44);

    // Whole-card tap (stretched button) opens the reader.
    await cardFor(page, 'Fresh Text').getByRole('button', { name: 'Open book: Fresh Text' }).click();
    await expect(page.locator('[data-slot="reader-scroll"], [data-slot="reader-page"]').first()).toBeVisible();
  });

  test('reading is explicit and separate from vocabulary coverage', async ({ page }) => {
    await boot(page);
    const started = cardFor(page, 'Started By Words');
    await expect(started.locator('[data-slot="reading-position"]')).toHaveText('Reading: Not started');
    await expect(started.locator('[data-slot="vocabulary-coverage-label"]')).toHaveText('Vocabulary');
    await expect(started.getByRole('progressbar')).toHaveAttribute('aria-label', 'Vocabulary coverage: 8%');
    // The old completion chip is gone: coverage never labels the book as read.
    await expect(started.locator('[data-slot="word-status"]')).toHaveCount(0);
    await expect(started).not.toContainText('In progress');
    await expect(started).not.toContainText('Finished');

    // A real saved anchor shows its own percent, independent of coverage.
    const positioned = cardFor(page, 'Has Position');
    await expect(positioned.locator('[data-slot="reading-position"]')).toHaveText(/^Reading: \d+%$/);
    await expect(positioned.locator('[data-slot="reading-position"]')).not.toContainText('Not started');
    await expect(positioned.getByRole('progressbar')).toHaveAttribute('aria-label', 'Vocabulary coverage: 0%');

    const fresh = cardFor(page, 'Fresh Text');
    await expect(fresh.locator('[data-slot="reading-position"]')).toHaveText('Reading: Not started');
    await expect(fresh.getByRole('progressbar')).toHaveAttribute('aria-label', 'Vocabulary coverage: 0%');
  });

  test('overflow menu is 44px inside the card and does not open the book', async ({ page }) => {
    await boot(page);
    const options = await expectOverflowInsideCard(page, 'Has Position');
    await options.click();
    await expect(page.locator('[data-slot="reader-scroll"], [data-slot="reader-page"]')).toHaveCount(0);
    const items = page.locator('[data-slot="dropdown-menu-item"]');
    // Has Position is in progress: Edit, Change cover, Mark as read,
    // Reset reading progress, Delete — every row keeps a 44px touch target.
    await expect(items).toHaveCount(5);
    await expect(items.filter({ hasText: 'Mark as read' })).toHaveCount(1);
    await expect(items.filter({ hasText: 'Reset reading progress' })).toHaveCount(1);
    for (let i = 0; i < 5; i += 1) {
      await expect.poll(async () => controlHeight(items.nth(i))).toBeGreaterThanOrEqual(44);
    }
    // Edit still opens the existing dialog, and the book stays closed.
    await items.first().click();
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 8000 });
  });

  test('card menu marks a text as read and resets its reading progress', async ({ page }) => {
    await boot(page);
    const card = cardFor(page, 'Fresh Text');
    await expect(card.locator('[data-slot="reading-position"]')).toHaveText('Reading: Not started');
    const items = page.locator('[data-slot="dropdown-menu-item"]');
    const openMenu = async () => {
      const options = await expectOverflowInsideCard(page, 'Fresh Text');
      await options.click();
      await expect(page.locator('[data-slot="dropdown-menu-content"]')).toBeVisible();
    };
    const readerOpen = () => page.locator('[data-slot="reader-scroll"], [data-slot="reader-page"]').count();

    // Never opened: Mark as read is offered, Reset is not (no entry to clear).
    await openMenu();
    await expect(items).toHaveCount(4);
    await expect(items.filter({ hasText: 'Mark as read' })).toHaveCount(1);
    await expect(items.filter({ hasText: 'Reset reading progress' })).toHaveCount(0);
    for (let i = 0; i < 4; i += 1) {
      await expect.poll(async () => controlHeight(items.nth(i))).toBeGreaterThanOrEqual(44);
    }
    await items.filter({ hasText: 'Mark as read' }).click();
    await expect(card.locator('[data-slot="reading-position"]')).toHaveText('Reading: Completed');
    await expect(page.getByText('Marked as read', { exact: true })).toBeVisible();
    expect(await readerOpen()).toBe(0);

    // Completed: Mark as read hides, Reset appears.
    await openMenu();
    await expect(items).toHaveCount(4);
    await expect(items.filter({ hasText: 'Mark as read' })).toHaveCount(0);
    await expect(items.filter({ hasText: 'Reset reading progress' })).toHaveCount(1);
    await items.filter({ hasText: 'Reset reading progress' }).click();
    await expect(card.locator('[data-slot="reading-position"]')).toHaveText('Reading: Not started');
    await expect(page.getByText('Reading progress reset', { exact: true })).toBeVisible();
    expect(await readerOpen()).toBe(0);

    // Reset removed the entry: Mark as read returns, Reset disappears.
    await openMenu();
    await expect(items).toHaveCount(4);
    await expect(items.filter({ hasText: 'Mark as read' })).toHaveCount(1);
    await expect(items.filter({ hasText: 'Reset reading progress' })).toHaveCount(0);
  });

  test('layout toggle switches to the compact list', async ({ page }) => {
    await boot(page);
    await page.getByRole('button', { name: /List layout/ }).click();
    await expect(listCards(page)).toHaveCount(3);
    await expect(gridCards(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /List layout/ })).toHaveAttribute('aria-pressed', 'true');
    // List cards keep the same explicit reading/vocabulary separation and 44px overflow.
    const started = cardFor(page, 'Started By Words');
    await expect(started.locator('[data-slot="reading-position"]')).toHaveText('Reading: Not started');
    await expect(started.locator('[data-slot="vocabulary-coverage-label"]')).toHaveText('Vocabulary');
    await expectOverflowInsideCard(page, 'Started By Words');
    // Toggling back restores the grid.
    await page.getByRole('button', { name: /Bookshelf layout/ }).click();
    await expect(gridCards(page)).toHaveCount(3);
  });
});

for (const width of [320, 360, 390]) {
  for (const locale of ['en', 'ru'] as const) {
    test(`narrow ${width} ${locale}: cards and overflow stay inside bounds`, async ({ page }) => {
      await page.setViewportSize({ width, height: 780 });
      await boot(page, locale);
      await expect(cardFor(page, 'Fresh Text')).toBeVisible();

      await expect.poll(() => page.evaluate(() => {
        const surface = document.querySelector('[data-slot="page-layout"]');
        return surface ? surface.scrollWidth - surface.clientWidth : 0;
      })).toBeLessThanOrEqual(0);

      for (const card of await cards(page).all()) {
        const box = await card.boundingBox();
        expect(Math.round(box!.x)).toBeGreaterThanOrEqual(0);
        expect(Math.round(box!.x + box!.width)).toBeLessThanOrEqual(width);
      }
      // O13: the 320px trigger regression (12px past the card edge) stays fixed.
      await expectOverflowInsideCard(page, 'Fresh Text');
      await expect(cardFor(page, 'Started By Words')).toContainText(locale === 'ru' ? 'Словарь' : 'Vocabulary');
      await expect(cardFor(page, 'Started By Words')).toContainText(locale === 'ru' ? 'Чтение: Не начато' : 'Reading: Not started');
      await expect(cardFor(page, 'Fresh Text').getByRole('button', { name: /Start Reading|Continue|Начать чтение|Продолжить/ })).toHaveCount(0);
    });
  }
}

test('no Android bridge: the same unified grid (no platform-split card) at 345', async ({ page }) => {
  await page.setViewportSize({ width: 345, height: 740 });
  await boot(page, 'en', false);
  await expect(gridCards(page)).toHaveCount(3);
  const card = cardFor(page, 'Started By Words');
  await expect(card).toContainText('Vocabulary');
  await expect(card).not.toContainText('Progress');
  await expect(card.locator('[data-slot="reading-position"]')).toHaveText('Reading: Not started');
  await expect(card.getByRole('button', { name: /Start Reading|Continue/ })).toHaveCount(0);
  await card.getByRole('button', { name: 'Open book: Started By Words' }).click();
  await expect(page.locator('[data-slot="reader-scroll"], [data-slot="reader-page"]').first()).toBeVisible();
});

test.describe('card 25: cover labels and reading vs vocabulary', () => {
  test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

  test('unopened 98% coverage never reads as opened', async ({ page }) => {
    await bootWith(page, labelState);
    const card = cardFor(page, 'Unopened High');
    await card.scrollIntoViewIfNeeded();
    await expect(card.locator('[data-slot="reading-position"]')).toHaveText('Reading: Not started');
    await expect(card.getByRole('progressbar')).toHaveAttribute('aria-label', 'Vocabulary coverage: 98%');
    await expect(card.locator('[data-slot="vocabulary-coverage-label"]')).toHaveText('Vocabulary');
    await expect(card).not.toContainText('Finished');
    await expect(card).not.toContainText('In progress');
    await expect(card.locator('[data-slot="word-status"]')).toHaveCount(0);
  });

  test('opened book at 0% vocabulary keeps its real reading position', async ({ page }) => {
    await bootWith(page, labelState);
    const card = cardFor(page, 'Opened Zero');
    await card.scrollIntoViewIfNeeded();
    await expect(card.locator('[data-slot="reading-position"]')).toHaveText(/^Reading: \d+%$/);
    await expect(card.locator('[data-slot="reading-position"]')).not.toContainText('Not started');
    await expect(card.getByRole('progressbar')).toHaveAttribute('aria-label', 'Vocabulary coverage: 0%');
    await expect(card.locator('[data-slot="word-status"]')).toHaveCount(0);
  });

  test('format lives in metadata, never on the cover, in both layouts and Home', async ({ page }) => {
    await bootWith(page, labelState);

    const checkCard = async (title: string, format: string) => {
      const card = cardFor(page, title);
      await card.scrollIntoViewIfNeeded();
      const cover = card.locator('[data-slot="cover-image"], [data-slot="cover-placeholder"]').first();
      await expect(cover).not.toContainText(format);
      await expect(card.locator('[data-slot="card-metadata"]')).toContainText(format);
    };

    // Grid: real covers and the missing-cover placeholder.
    await checkCard('EPUB With Cover', 'EPUB');
    await checkCard('FB2 Without Cover', 'FB2');
    await checkCard('Plain With Cover', 'Text');

    // List: same rule.
    await page.getByRole('button', { name: /List layout/ }).click();
    await expect(listCards(page)).toHaveCount(5);
    await checkCard('EPUB With Cover', 'EPUB');
    await checkCard('FB2 Without Cover', 'FB2');
    await checkCard('Plain With Cover', 'Text');

    // Home: continue card and recent tiles keep format in metadata only.
    await page.getByRole('button', { name: /Bookshelf layout/ }).click();
    await page.locator('aside').getByRole('button', { name: HOME.en }).click();
    await expect(page.getByRole('heading', { name: /Your reading/ })).toBeVisible();

    const continueCard = page.locator('[data-slot="continue-reading"]');
    await expect(continueCard.locator('[data-slot="card-metadata"]')).toContainText('FB2');
    await expect(continueCard.locator('[data-slot="cover-placeholder"], [data-slot="cover-image"]').first()).not.toContainText('FB2');

    const recentSection = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Recently Opened' }) });
    await expect(recentSection.locator('[data-slot="card-metadata"]').first()).toContainText(/FB2|EPUB|Text/);
    await expect(recentSection.locator('[data-slot="cover-placeholder"], [data-slot="cover-image"]').first()).not.toContainText(/EPUB|FB2|TEXT/);

    // No cover anywhere on Home carries a format label.
    for (const cover of await page.locator('[data-slot="cover-placeholder"], [data-slot="cover-image"]').all()) {
      await expect(cover).not.toContainText(/^(TEXT|EPUB|FB2)$/);
    }
  });
});
