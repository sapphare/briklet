import { expect, test, type Page } from '@playwright/test';

/**
 * data13 #3 (open recency + resume) and #1 (shared counts excluding ignore):
 *  - Opening/reopening a text — even unchanged at 0%, with 100% vocabulary
 *    coverage, or with a rapid exit + reload — immediately puts it first in
 *    Home Recently Opened + Continue Reading, position preserved.
 *  - Plain and imported chaptered texts restore the saved position after a
 *    rapid exit and reload (no forced refresh, no 400ms debounce loss).
 *  - The same rapid restore holds when the exit is browser-History Back
 *    (popstate captures before unmount) instead of the reader's Escape.
 *  - Home / Vocabulary / Stats totals exclude ignored records everywhere;
 *    ignored records, the Vocabulary filter and its dedicated count stay.
 */

const NOW = 1_700_000_000_000;
const longPara = (seedWord: string) =>
  Array.from({ length: 60 }, (_, i) => `${seedWord} word${i} alpha beta gamma delta epsilon zeta`).join(' ');

function entry(word: string, status: string, i: number) {
  return [`${word}_en`, {
    id: `v-${word}`, word, translation: `${word} gloss`, tags: [], status,
    language: 'en', createdAt: NOW - 100000 + i, updatedAt: NOW - 100000 + i,
  }];
}

const texts = [
  { id: 'flat-a', title: 'Alpha Flat', content: longPara('alpha'), language: 'en', createdAt: NOW - 5000, updatedAt: NOW - 5000 },
  { id: 'flat-b', title: 'Beta Flat', content: longPara('beta'), language: 'en', createdAt: NOW - 4000, updatedAt: NOW - 4000 },
  {
    id: 'book-a', title: 'Gamma Book', language: 'en', format: 'epub', content: longPara('gamma'),
    chapters: [
      { id: 'bc-1', title: 'Book Chapter One', html: `<p>${longPara('gamma')}</p>` },
      { id: 'bc-2', title: 'Book Chapter Two', html: `<p>${longPara('delta')}</p>` },
    ],
    createdAt: NOW - 3000, updatedAt: NOW - 3000,
  },
];

const baseState = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 2,
  texts,
  vocabulary: Object.fromEntries([
    entry('alpha', 'known', 0), entry('beta', 'learning-1', 1), entry('gamma', 'learning-2', 2),
    entry('delta', 'learning-3', 3), entry('epsilon', 'known', 4), entry('zeta', 'ignore', 5),
    entry('gone', 'ignore', 6),
  ]),
  languages: [{ id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' }],
  settings: {
    fontSize: 18, lineHeight: 1.6, useBookFont: true, readerMode: 'scrolled',
    doubleTapAction: 'ignore',
    ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
    sidebarCollapsed: false, hideParentWords: false,
  },
  readingProgress: {},
  ...overrides,
});

async function seed(page: Page, state: unknown) {
  await page.addInitScript((s) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(s));
    localStorage.setItem('briklet-theme', 'light');
  }, state);
}

const savedProgress = (page: Page) => page.evaluate(() => {
  const raw = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
  return raw.readingProgress ?? {};
});

async function clickNav(page: Page, name: RegExp) {
  const sidebar = page.locator('aside').getByRole('button', { name });
  if (await sidebar.isVisible()) { await sidebar.click(); return; }
  await page.locator('nav.app-bottom-bar').getByRole('button', { name }).click();
}

async function openFromLibrary(page: Page, title: string) {
  await clickNav(page, /^Library/);
  const card = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: title });
  await card.getByRole('button', { name: `Open book: ${title}` }).click();
  await expect(page.locator('span[data-start], span[data-word]').first()).toBeVisible();
}

async function exitReader(page: Page) {
  // Escape reveals the overlay chrome; the next Escape returns to Library.
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-slot="reader-chrome-top"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
}

async function goHome(page: Page) {
  await page.getByRole('button', { name: /^Home/ }).first().click();
}

const continueTitle = (page: Page) => page.locator('[data-slot="continue-reading"] h2').textContent();

async function recentOrder(page: Page) {
  return page.getByRole('button', { name: /^Open book:/ }).evaluateAll(
    (els) => els.map((e) => e.getAttribute('aria-label')?.replace(/^Open book:\s*/, '')),
  );
}

async function labeledValue(page: Page, label: string) {
  return page.evaluate((labelText) => {
    const els = [...document.querySelectorAll('div,section')];
    const hits = els.filter((e) => {
      const direct = [...e.querySelectorAll(':scope > div, :scope > p, :scope > span')].map((c) => c.textContent?.trim());
      return direct.includes(labelText);
    });
    // Prefer the bucket that also carries a numeric value (a hidden filter
    // option labelled the same way must not win).
    const hit = hits.find((e) => /(^|\D)\d+(\D|$)/.test(e.textContent ?? '')) ?? hits[0];
    return hit?.textContent ?? '';
  }, label);
}

test('shared counts exclude ignored on Home, Vocabulary and Stats', async ({ page }) => {
  // Counted: alpha+epsilon known, beta/gamma/delta learning, eta new = 6.
  // Ignored: zeta + gone = 2 (records preserved, dedicated count only).
  const state = baseState({
    vocabulary: {
      ...Object.fromEntries([
        entry('alpha', 'known', 0), entry('beta', 'learning-1', 1), entry('gamma', 'learning-2', 2),
        entry('delta', 'learning-3', 3), entry('epsilon', 'known', 4), entry('eta', 'new', 5),
        entry('zeta', 'ignore', 6), entry('gone', 'ignore', 7),
      ]),
    },
  });
  await seed(page, state);
  await page.goto('/');

  // Home LearningSummary: Total Words 6 / In Learning 3 / Known 2.
  const homeCards = await page.evaluate(() => {
    const section = document.querySelector('section[aria-labelledby="home-learning-title"]');
    return section ? section.textContent : '';
  });
  expect(homeCards).toContain('6');
  expect(homeCards).toContain('3');
  expect(homeCards).toContain('2');

  // Vocabulary: summary total excludes ignored; dedicated Ignored = 2;
  // ignored rows hidden by default, shown by the filter, records intact.
  await clickNav(page, /^Vocabulary/);
  await expect(page.getByText('Show Ignored')).toBeVisible();
  await expect(page.getByText('zeta gloss')).toHaveCount(0);
  expect(await labeledValue(page, 'Total Words')).toContain('6');
  expect(await labeledValue(page, 'Ignored')).toContain('2');
  await page.getByText('Show Ignored').click();
  await expect(page.getByText('zeta gloss')).toBeVisible();
  await expect.poll(async () => page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return raw.vocabulary?.zeta_en?.status;
  })).toBe('ignore');

  // Stats: KPI total/known/learning use the same counted set; the
  // distribution percentages are of the categorized total (2 known + 3
  // learning → 40% / 60%), ignored nowhere.
  await clickNav(page, /^Statistics/);
  await expect(page.locator('[data-slot="stats-kpi-card"]')).toHaveCount(4);
  const kpis = await page.locator('[data-slot="stats-kpi-card"]').evaluateAll(
    (els) => els.map((e) => e.textContent?.replace(/\s+/g, ' ')),
  );
  const byLabel = (label: string) => kpis.find((c) => c?.includes(label)) ?? '';
  expect(byLabel('Total Words')).toContain('6');
  expect(byLabel('Known')).toContain('2');
  expect(byLabel('Learning')).toContain('3');
  await expect(page.getByText('40%').first()).toBeVisible();
  await expect(page.getByText('60%').first()).toBeVisible();
});

test('first open at 0% with full coverage still lands first on Home', async ({ page }) => {
  // flat-a words are all annotated known/learning/ignore → coverage is high;
  // it has NO readingProgress entry until opened.
  await seed(page, baseState());
  await page.goto('/');
  await expect(page.locator('[data-slot="continue-reading"]')).toHaveCount(0);

  await openFromLibrary(page, 'Alpha Flat');
  await exitReader(page);
  await goHome(page);

  await expect(page.locator('[data-slot="continue-reading"]')).toBeVisible();
  expect(await continueTitle(page)).toBe('Alpha Flat');
  expect((await recentOrder(page))[0]).toBe('Alpha Flat');
});

test('reopening an unchanged text bumps recency without moving its position', async ({ page }) => {
  const seedProgress = {
    'flat-a': { chapterIndex: -1, scrollTop: 480, anchor: 300, updatedAt: NOW - 10000 },
    'flat-b': { chapterIndex: -1, scrollTop: 240, anchor: 150, updatedAt: NOW - 1000 },
  };
  await seed(page, baseState({ readingProgress: seedProgress }));
  await page.goto('/');
  expect(await continueTitle(page)).toBe('Beta Flat');

  await openFromLibrary(page, 'Alpha Flat');
  await exitReader(page); // no scroll, no navigation inside the reader

  // Persist is debounced (~500ms): poll the mirror until the touch lands.
  await expect.poll(async () => (await savedProgress(page))['flat-a']?.updatedAt ?? 0, { timeout: 5000 })
    .toBeGreaterThan(NOW - 10000);
  const progress = await savedProgress(page);
  expect(progress['flat-a'].anchor).toBe(300);
  expect(progress['flat-a'].scrollTop).toBe(480);

  await goHome(page);
  expect(await continueTitle(page)).toBe('Alpha Flat');
  expect((await recentOrder(page))[0]).toBe('Alpha Flat');
});

test('flat rapid exit + reload restores position and recency', async ({ page }) => {
  await seed(page, baseState());
  await page.goto('/');
  await openFromLibrary(page, 'Beta Flat');

  // Scroll deep and leave inside the 400ms save debounce window.
  await page.locator('[data-slot="reader-scroll"]').evaluate((el) => { el.scrollTop = 900; });
  await page.waitForTimeout(50);
  await exitReader(page);
  await expect.poll(async () => (await savedProgress(page))['flat-b']?.anchor ?? -1, { timeout: 5000 }).toBeGreaterThan(0);
  const beforeReload = await savedProgress(page);
  const savedAnchor = beforeReload['flat-b'].anchor as number;

  await page.reload();
  await page.waitForTimeout(1200);
  await goHome(page);
  expect(await continueTitle(page)).toBe('Beta Flat');

  await openFromLibrary(page, 'Beta Flat');
  // The saved anchor word is back near the top of the viewport.
  const top = await page.evaluate((anchor) => {
    const spans = [...document.querySelectorAll('span[data-start]')];
    const el = spans.find((s) => Number(s.getAttribute('data-start')) === anchor);
    return el ? el.getBoundingClientRect().top : -1;
  }, savedAnchor);
  expect(top).toBeGreaterThanOrEqual(-5);
  expect(top).toBeLessThan(200);
});

test('chaptered open+exit bumps recency; rapid scroll exit + reload restores', async ({ page }) => {
  const seedProgress = {
    'book-a': { chapterIndex: 1, scrollTop: 300, anchor: 120, pageIndex: 0, updatedAt: NOW - 10000 },
    'flat-a': { chapterIndex: -1, scrollTop: 100, anchor: 60, updatedAt: NOW - 1000 },
  };
  await seed(page, baseState({ readingProgress: seedProgress }));
  await page.goto('/');
  expect(await continueTitle(page)).toBe('Alpha Flat');

  // Open the imported book and exit without navigating: recency bumps,
  // saved chapter/anchor are untouched (dirty-gated leave-save).
  await openFromLibrary(page, 'Gamma Book');
  await exitReader(page);
  await expect.poll(async () => (await savedProgress(page))['book-a']?.updatedAt ?? 0, { timeout: 5000 })
    .toBeGreaterThan(NOW - 10000);
  let progress = await savedProgress(page);
  expect(progress['book-a'].chapterIndex).toBe(1);
  expect(progress['book-a'].anchor).toBe(120);

  await goHome(page);
  expect(await continueTitle(page)).toBe('Gamma Book');

  // Reopen, scroll rapidly, exit inside the debounce, reload, reopen:
  // the restored first-visible word matches the last saved anchor line.
  await openFromLibrary(page, 'Gamma Book');
  await page.locator('[data-slot="reader-scroll"]').evaluate((el) => { el.scrollTop += 700; });
  await page.waitForTimeout(50);
  await exitReader(page);
  await expect.poll(async () => (await savedProgress(page))['book-a']?.anchor ?? 0, { timeout: 5000 }).toBeGreaterThan(120);
  progress = await savedProgress(page);
  const savedAnchor = progress['book-a'].anchor as number;
  expect(savedAnchor).toBeGreaterThan(120);

  await page.reload();
  await page.waitForTimeout(1200);
  await openFromLibrary(page, 'Gamma Book');
  const top = await page.evaluate((anchor) => {
    const spans = [...document.querySelectorAll('span[data-word]')];
    const el = spans.find((s) => Number(s.getAttribute('data-word')) === anchor);
    return el ? el.getBoundingClientRect().top : -1;
  }, savedAnchor);
  expect(top).toBeGreaterThanOrEqual(-40);
  expect(top).toBeLessThan(220);
});

test('flat rapid browser back + reopen restores position and recency', async ({ page }) => {
  await seed(page, baseState());
  await page.goto('/');
  await openFromLibrary(page, 'Beta Flat');

  // Scroll deep and leave via browser Back inside the 400ms save debounce
  // window: popstate must capture the live anchor before the reader
  // unmounts (data13 #3 follow-up), not the stale debounced position.
  await page.locator('[data-slot="reader-scroll"]').evaluate((el) => { el.scrollTop = 900; });
  await page.waitForTimeout(50);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
  await expect.poll(async () => (await savedProgress(page))['flat-b']?.anchor ?? -1, { timeout: 5000 }).toBeGreaterThan(0);
  const savedAnchor = (await savedProgress(page))['flat-b'].anchor as number;

  await page.reload();
  await page.waitForTimeout(1200);
  await goHome(page);
  expect(await continueTitle(page)).toBe('Beta Flat');

  await openFromLibrary(page, 'Beta Flat');
  const top = await page.evaluate((anchor) => {
    const spans = [...document.querySelectorAll('span[data-start]')];
    const el = spans.find((s) => Number(s.getAttribute('data-start')) === anchor);
    return el ? el.getBoundingClientRect().top : -1;
  }, savedAnchor);
  expect(top).toBeGreaterThanOrEqual(-5);
  expect(top).toBeLessThan(200);
});

test('chaptered rapid browser back + reopen restores position', async ({ page }) => {
  const seedProgress = {
    'book-a': { chapterIndex: 1, scrollTop: 300, anchor: 120, pageIndex: 0, updatedAt: NOW - 10000 },
    'flat-a': { chapterIndex: -1, scrollTop: 100, anchor: 60, updatedAt: NOW - 1000 },
  };
  await seed(page, baseState({ readingProgress: seedProgress }));
  await page.goto('/');
  await openFromLibrary(page, 'Gamma Book');

  // Same rapid window as the flat case: scroll, then browser Back well
  // inside the debounce. The chaptered capture must run (dirty-gated)
  // while connected, so the saved anchor moves past the seed (120).
  await page.locator('[data-slot="reader-scroll"]').evaluate((el) => { el.scrollTop += 700; });
  await page.waitForTimeout(50);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
  await expect.poll(async () => (await savedProgress(page))['book-a']?.anchor ?? 0, { timeout: 5000 }).toBeGreaterThan(120);
  const savedAnchor = (await savedProgress(page))['book-a'].anchor as number;

  await page.reload();
  await page.waitForTimeout(1200);
  await openFromLibrary(page, 'Gamma Book');
  const top = await page.evaluate((anchor) => {
    const spans = [...document.querySelectorAll('span[data-word]')];
    const el = spans.find((s) => Number(s.getAttribute('data-word')) === anchor);
    return el ? el.getBoundingClientRect().top : -1;
  }, savedAnchor);
  expect(top).toBeGreaterThanOrEqual(-40);
  expect(top).toBeLessThan(220);
});
