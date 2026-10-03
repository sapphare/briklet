import { expect, test, type Page } from '@playwright/test';

/**
 * Persistence batch: per-screen list filters that survive navigation and
 * restart, a Library word-processing (completion) filter, reading positions
 * that resume from a stable text anchor, and the rule that reading position and
 * word-processing status stay independent.
 */

const LONG_TEXT = Array.from({ length: 1400 }, (_, i) =>
  ['alpha', 'beta', 'gamma', 'delta'][i % 4],
).join(' ');

const state = {
  schemaVersion: 2,
  texts: [
    {
      id: 'de-long', title: 'German Long Text', content: LONG_TEXT, language: 'de',
      createdAt: 1, updatedAt: 1,
    },
    {
      id: 'de-done', title: 'German Finished Text', content: 'alpha beta', language: 'de',
      createdAt: 2, updatedAt: 2,
    },
    {
      id: 'de-book', title: 'German Chapter Book', content: 'alpha beta gamma delta', language: 'de',
      format: 'epub', chapters: [{ id: 'c1', title: 'Chapter One', html: `<p>${LONG_TEXT}</p>` }],
      createdAt: 3, updatedAt: 3,
    },
    {
      id: 'fa-fresh', title: 'Persian Fresh Text', content: 'gamma delta', language: 'fa',
      createdAt: 4, updatedAt: 4,
    },
  ],
  // alpha + beta are classified, gamma + delta are not: the two German long
  // texts are therefore "In progress", de-done ("alpha beta") is "Finished" and
  // the Persian text (no Persian vocabulary) is "Not started".
  vocabulary: {
    alpha_de: { id: 'v1', word: 'alpha', translation: 'first', tags: [], status: 'learning-1', language: 'de', createdAt: 1, updatedAt: 1 },
    beta_de: { id: 'v2', word: 'beta', translation: 'second', tags: [], status: 'learning-2', language: 'de', createdAt: 2, updatedAt: 2 },
  },
  languages: [
    { id: 'de', name: 'German', dictionaryUrlTemplate: 'https://example.com/{word}' },
    { id: 'fa', name: 'Persian', dictionaryUrlTemplate: 'https://example.com/{word}' },
  ],
  settings: {
    fontSize: 18,
    lineHeight: 1.6,
    useBookFont: true,
    readerMode: 'scrolled',
    doubleTapAction: 'ignore',
    ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
    sidebarCollapsed: false,
    hideParentWords: false,
  },
  readingProgress: {},
};

async function clickNav(page: Page, name: RegExp) {
  const sidebarButton = page.locator('aside').getByRole('button', { name });
  if (await sidebarButton.isVisible()) {
    await sidebarButton.click();
    return;
  }
  await page.locator('nav.app-bottom-bar').getByRole('button', { name }).click();
}

/** Pick a value from a Select identified by its accessible name. */
async function pickOption(page: Page, triggerLabel: string, option: string) {
  await page.locator(`[data-slot="select-trigger"][aria-label="${triggerLabel}"]`).click();
  await page.locator('[data-slot="select-item"]').filter({ hasText: option }).first().click();
}

/** The restored top word is on the anchor's line: never past it, and at most a
    line earlier (lines hold well under 120 characters at these font sizes). */
async function expectSameLine(page: Page, wordSelector: string, anchor: number) {
  const top = await topWordOffset(page, wordSelector);
  expect(top).toBeLessThanOrEqual(anchor);
  expect(anchor - top).toBeLessThan(120);
}

const cards = (page: Page) => page.locator('[data-slot="card"]');
const cardFor = (page: Page, title: string) => cards(page).filter({ hasText: title });
const cardTitles = (page: Page) => cards(page).locator('h3');

/** The app state as actually persisted (localStorage mirror). */
const savedState = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}'));

async function openText(page: Page, title: string) {
  await clickNav(page, /^Library/);
  await cardFor(page, title).getByRole('button', { name: /Start Reading|Continue/ }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

/**
 * Character offset (in the rendered text) of the word currently at the top of
 * the reader — the same quantity the app saves as the reading anchor.
 *
 * The anchor is the FIRST VISIBLE word, i.e. the start of the top line, so a
 * restore after a reflow can legitimately land a few words before the saved
 * offset (the anchor word is then mid-line). `expectSameLine` below encodes
 * that contract.
 */
const topWordOffset = (page: Page, wordSelector: string) =>
  page.evaluate((selector) => {
    const scroller = document.querySelector('[data-slot="reader-scroll"]') as HTMLElement | null;
    const container = document.querySelector('[data-slot="reader-content"]') as HTMLElement | null;
    if (!scroller || !container) return -1;
    const top = scroller.getBoundingClientRect().top;
    const word = [...container.querySelectorAll<HTMLElement>(selector)]
      .find((el) => el.getBoundingClientRect().bottom > top);
    if (!word) return -1;
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    let offset = 0;
    let node = walker.nextNode();
    while (node) {
      if (word.contains(node)) return offset;
      offset += (node as Text).data.length;
      node = walker.nextNode();
    }
    return -1;
  }, wordSelector);

/** Scroll the reader to an absolute pixel offset and let the save debounce land. */
async function scrollReaderTo(page: Page, top: number) {
  await page.locator('[data-slot="reader-scroll"]').evaluate((el, value) => {
    (el as HTMLElement).scrollTop = value;
  }, top);
}

async function readerScrollTop(page: Page) {
  return page.locator('[data-slot="reader-scroll"]').evaluate((el) => (el as HTMLElement).scrollTop);
}

test.beforeEach(async ({ page }) => {
  // Seed once per test, not on every navigation: the reload assertions below
  // must see the state the app itself persisted. sessionStorage is fresh per
  // test (new context) but survives reloads in the same tab.
  await page.addInitScript((seed) => {
    if (sessionStorage.getItem('briklet-seeded') === '1') return;
    sessionStorage.setItem('briklet-seeded', '1');
    localStorage.setItem('briklet_app_state', JSON.stringify(seed));
    localStorage.setItem('briklet-theme', 'dark');
  }, state);
});

test('Library keeps its language and status filters across navigation and restart', async ({ page }) => {
  await page.goto('/');
  await clickNav(page, /^Library/);
  await expect(cardTitles(page)).toHaveCount(4);

  await pickOption(page, 'Library language filter', 'German');
  await expect(cardTitles(page)).toHaveCount(3);
  await expect(cardFor(page, 'Persian Fresh Text')).toHaveCount(0);

  await pickOption(page, 'Library status filter', 'Finished');
  await expect(cardTitles(page)).toHaveCount(1);
  await expect(cardFor(page, 'German Finished Text')).toHaveCount(1);

  // Survives leaving the page and coming back.
  await clickNav(page, /^Vocabulary/);
  await clickNav(page, /^Library/);
  await expect(page.locator('[data-slot="select-trigger"][aria-label="Library language filter"]')).toContainText('German');
  await expect(page.locator('[data-slot="select-trigger"][aria-label="Library status filter"]')).toContainText('Finished');
  await expect(cardTitles(page)).toHaveCount(1);

  // Survives a full app restart (the debounced write must have landed first).
  await expect.poll(async () => (await savedState(page)).preferences?.libraryLanguage).toBe('de');
  await page.reload();
  await clickNav(page, /^Library/);
  await expect(page.locator('[data-slot="select-trigger"][aria-label="Library language filter"]')).toContainText('German');
  await expect(page.locator('[data-slot="select-trigger"][aria-label="Library status filter"]')).toContainText('Finished');
  await expect(cardTitles(page)).toHaveCount(1);
  await expect(cardFor(page, 'German Finished Text')).toHaveCount(1);

  // Transient search text is deliberately NOT persisted.
  await expect(page.getByPlaceholder('Search texts...')).toHaveValue('');
});

test('each screen remembers its own language filter', async ({ page }) => {
  await page.goto('/');

  await clickNav(page, /^Library/);
  await pickOption(page, 'Library language filter', 'German');
  await expect(cardTitles(page)).toHaveCount(3);

  await clickNav(page, /^Vocabulary/);
  await pickOption(page, 'Vocabulary language filter', 'Persian');
  await expect(page.locator('[data-slot="select-trigger"][aria-label="Vocabulary language filter"]')).toContainText('Persian');

  // Library still filters on German; Vocabulary still filters on Persian.
  await clickNav(page, /^Library/);
  await expect(page.locator('[data-slot="select-trigger"][aria-label="Library language filter"]')).toContainText('German');
  await expect(cardTitles(page)).toHaveCount(3);

  await clickNav(page, /^Vocabulary/);
  await expect(page.locator('[data-slot="select-trigger"][aria-label="Vocabulary language filter"]')).toContainText('Persian');

  // Vocabulary's status filter persists too, and independently of Library's.
  await pickOption(page, 'Vocabulary status filter', 'Learning');
  await clickNav(page, /^Library/);
  await expect(page.locator('[data-slot="select-trigger"][aria-label="Library status filter"]')).toContainText('All statuses');
  await clickNav(page, /^Vocabulary/);
  await expect(page.locator('[data-slot="select-trigger"][aria-label="Vocabulary status filter"]')).toContainText('Learning');
});

test('the completion filter selects by word-processing status and combines with language', async ({ page }) => {
  await page.goto('/');
  await clickNav(page, /^Library/);

  // Every card advertises its status, so the filter is never a mystery.
  await expect(cardFor(page, 'German Finished Text').locator('[data-slot="word-status"]')).toHaveAttribute('data-status', 'finished');
  await expect(cardFor(page, 'German Long Text').locator('[data-slot="word-status"]')).toHaveAttribute('data-status', 'in-progress');
  await expect(cardFor(page, 'Persian Fresh Text').locator('[data-slot="word-status"]')).toHaveAttribute('data-status', 'not-started');

  await pickOption(page, 'Library status filter', 'Finished');
  await expect(cardTitles(page)).toHaveCount(1);
  await expect(cardFor(page, 'German Finished Text')).toHaveCount(1);

  await pickOption(page, 'Library status filter', 'In progress');
  await expect(cardTitles(page)).toHaveCount(2);
  await expect(cardFor(page, 'Persian Fresh Text')).toHaveCount(0);

  await pickOption(page, 'Library status filter', 'Not started');
  await expect(cardTitles(page)).toHaveCount(1);
  await expect(cardFor(page, 'Persian Fresh Text')).toHaveCount(1);

  // Combining with the language filter (German has nothing "Not started").
  await pickOption(page, 'Library language filter', 'German');
  await expect(cardTitles(page)).toHaveCount(0);
  await expect(page.getByText('No texts match these filters')).toBeVisible();

  // …and the empty state can be cleared in one tap.
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(cardTitles(page)).toHaveCount(4);
});

test('reading to the end does not finish a text; only classifying its words does', async ({ page }) => {
  await page.goto('/');
  await openText(page, 'German Long Text');

  // Read all the way to the bottom of the text.
  const maxTop = await page.locator('[data-slot="reader-scroll"]').evaluate(
    (el) => (el as HTMLElement).scrollHeight - (el as HTMLElement).clientHeight,
  );
  expect(maxTop).toBeGreaterThan(200);
  await scrollReaderTo(page, maxTop);
  await expect.poll(async () => (await savedState(page)).readingProgress?.['de-long']?.scrollTop)
    .toBeGreaterThan(maxTop - 50);


  await page.getByRole('button', { name: 'Back to library' }).click();

  // The position was remembered, but the word-processing status is unchanged:
  // gamma + delta are still unclassified.
  await expect(cardFor(page, 'German Long Text').locator('[data-slot="word-status"]'))
    .toHaveAttribute('data-status', 'in-progress');
  await expect(cardFor(page, 'German Long Text')).toContainText('50%');
  await expect(page.locator('[data-slot="select-trigger"][aria-label="Library status filter"]'))
    .toContainText('All statuses');
});

test('a text reopens where the reader stopped, using a text anchor rather than pixels', async ({ page }) => {
  await page.goto('/');
  await openText(page, 'German Long Text');

  await scrollReaderTo(page, 1200);
  const savedScrollTop = await readerScrollTop(page);
  expect(savedScrollTop).toBeGreaterThan(200);

  await expect.poll(async () => (await savedState(page)).readingProgress?.['de-long']?.anchor).toBeGreaterThan(100);
  const anchor = (await savedState(page)).readingProgress['de-long'].anchor as number;
  expect(typeof anchor).toBe('number');

  // Leaving the reader must not clobber the position with a detached-DOM 0.
  await page.getByRole('button', { name: 'Back to library' }).click();
  const afterBack = (await savedState(page)).readingProgress['de-long'];
  expect(afterBack.anchor).toBe(anchor);
  expect(Math.abs(afterBack.scrollTop - savedScrollTop)).toBeLessThanOrEqual(5);

  // Reopening resumes at the same word (the word at the top is the saved one).
  await openText(page, 'German Long Text');
  await expect.poll(() => readerScrollTop(page)).toBeGreaterThan(200);
  await expectSameLine(page, 'span[data-start]', anchor);

  // Now reflow the text the way an orientation/viewport change does: the very
  // case pixel offsets cannot survive but a text anchor can. The reader is
  // closed first so nothing can scroll or re-measure behind our back — wait for
  // it to actually go, since it lingers through its exit animation.
  await page.getByRole('button', { name: 'Back to library' }).click();
  await expect(page.locator('[data-slot="reader-scroll"]')).toHaveCount(0);
  const viewport = page.viewportSize()!;
  await page.setViewportSize({
    width: Math.max(280, Math.floor(viewport.width * 0.6)),
    height: viewport.height,
  });
  await page.waitForTimeout(300);

  // The reflow alone must not move the saved position.
  const afterReflow = (await savedState(page)).readingProgress['de-long'];
  expect(afterReflow.anchor).toBe(anchor);
  expect(afterReflow.scrollTop).toBe(savedScrollTop);

  // Same word at the top, very different pixel offset: the reflow was absorbed
  // by the text anchor rather than by the raw scroll position.
  await openText(page, 'German Long Text');
  const scrollTopAfterReflow = await readerScrollTop(page);
  expect(scrollTopAfterReflow).toBeGreaterThan(savedScrollTop + 20);
  await expectSameLine(page, 'span[data-start]', anchor);

  // Persisted positions live per text: another book is unaffected.
  expect((await savedState(page)).readingProgress['de-done']).toBeUndefined();
});

test('a chapter book reopens in the chapter and at the position it was left', async ({ page }) => {
  await page.goto('/');
  await openText(page, 'German Chapter Book');

  await scrollReaderTo(page, 900);
  const savedScrollTop = await readerScrollTop(page);
  expect(savedScrollTop).toBeGreaterThan(200);
  await expect.poll(async () => (await savedState(page)).readingProgress?.['de-book']?.anchor)
    .toBeGreaterThan(100);

  const progress = (await savedState(page)).readingProgress['de-book'];
  expect(progress.chapterIndex).toBe(0);
  expect(Math.abs(progress.scrollTop - savedScrollTop)).toBeLessThanOrEqual(5);

  await page.getByRole('button', { name: 'Back to library' }).click();
  await openText(page, 'German Chapter Book');
  await expect.poll(() => readerScrollTop(page)).toBeGreaterThan(200);
  await expectSameLine(page, 'span[data-word]', progress.anchor);
});
