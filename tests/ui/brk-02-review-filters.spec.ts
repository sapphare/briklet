import { expect, test, type Page } from '@playwright/test';

/**
 * BRK-02 acceptance (RECONCILED D5, BATCH-A-UX §2): the shared selector
 * drives badge, hero, metrics and the dealt session from ONE filter set.
 *
 * Fixture mirrors the A1 unit acceptance numbers exactly: 87 German +
 * 20 Spanish LEARNING cards due now, plus future-due learning cards,
 * due known/new German cards, and ignored distractors (never counted).
 *
 *  - Spanish + Learning: badge and hero 20 (never the capped `99+`),
 *    metrics Due 20 / All matching 23, session deals exactly the 20;
 *  - filter/policy/status changes recount badge + hero immediately;
 *  - a smaller session limit (10) slices only the dealt deck;
 *  - filters persist across a full page reload;
 *  - grading, adding and deleting words update the counts at once;
 *  - an unknown persisted language coerces to `all`;
 *  - Clear All Data resets the filters with the rest of the state.
 */

const NOW = Date.now();
const DAY_MS = 24 * 60 * 60 * 1000;
const LEARNING = ['learning-1', 'learning-2', 'learning-3'] as const;

type FixtureEntry = Record<string, unknown>;

function entry(word: string, language: string, status: string, dueAt?: number): FixtureEntry {
  return {
    id: `id-${word}`,
    word,
    language,
    translation: `t-${word}`,
    tags: [],
    status,
    createdAt: NOW - 1000,
    updatedAt: NOW - 1000,
    ...(dueAt === undefined ? {} : { dueAt }),
  };
}

function buildVocabulary(): Record<string, FixtureEntry> {
  const vocabulary: Record<string, FixtureEntry> = {};
  const add = (e: FixtureEntry) => {
    vocabulary[`${String(e.word).toLowerCase()}_${String(e.language)}`] = e;
  };
  for (let i = 1; i <= 87; i += 1) {
    add(entry(`dewort${String(i).padStart(3, '0')}`, 'de', LEARNING[i % 3], i % 3 === 0 ? undefined : NOW - 1000 * i));
  }
  for (let i = 1; i <= 20; i += 1) {
    add(entry(`espalabra${String(i).padStart(3, '0')}`, 'es', LEARNING[i % 3], NOW - 5000 * i));
  }
  for (let i = 1; i <= 5; i += 1) add(entry(`deignoriert${i}`, 'de', 'ignore', NOW - 1000));
  for (let i = 1; i <= 2; i += 1) add(entry(`esimo${i}`, 'es', 'ignore', NOW - 1000));
  for (let i = 1; i <= 10; i += 1) add(entry(`dezukunft${i}`, 'de', LEARNING[i % 3], NOW + DAY_MS));
  for (let i = 1; i <= 3; i += 1) add(entry(`esfuturo${i}`, 'es', LEARNING[i % 3], NOW + DAY_MS));
  for (let i = 1; i <= 4; i += 1) add(entry(`debekannt${i}`, 'de', 'known', NOW - 1000));
  for (let i = 1; i <= 2; i += 1) add(entry(`deneu${i}`, 'de', 'new', undefined));
  return vocabulary;
}

const state = {
  schemaVersion: 11,
  texts: [{
    id: 'brk02-text',
    title: 'BRK02 Reader',
    content: 'El texto tiene una palabra nueva newword para guardar en vocabulario.',
    language: 'es',
    createdAt: 1,
    updatedAt: 1,
  }],
  vocabulary: buildVocabulary(),
  languages: [
    { id: 'de', name: 'German' },
    { id: 'es', name: 'Spanish' },
  ],
  settings: {
    fontSize: 18,
    lineHeight: 1.6,
    useBookFont: true,
    readerMode: 'scrolled',
    doubleTapAction: 'ignore',
    ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
    sidebarCollapsed: false,
    reviewPolicyByLanguage: {},
    homeLanguage: 'en',
  },
  preferences: {
    libraryLanguage: 'all',
    libraryCompletion: 'all',
    vocabularyLanguage: 'all',
    vocabularyStatus: 'all',
    reviewLanguage: 'all',
    reviewStatus: 'all',
    reviewDueOnly: true,
    reviewSessionLimit: 20,
    statsLanguage: 'all',
  },
  readingProgress: {},
};

test.beforeEach(async ({ page }) => {
  // Seed once per tab session: addInitScript re-runs on reload, and the
  // persistence assertions need the mutated localStorage to survive it.
  await page.addInitScript((seed) => {
    if (!sessionStorage.getItem('__brk02_seeded')) {
      localStorage.setItem('briklet_app_state', JSON.stringify(seed));
      sessionStorage.setItem('__brk02_seeded', '1');
    }
    localStorage.setItem('briklet-theme', 'light');
  }, state);
});

/** Facing-face heading text (both faces mounted since D4; the non-facing
 *  face wrapper is aria-hidden, so a bare h2 locator resolves twice). */
async function facingCardWord(session: ReturnType<Page['locator']>): Promise<string> {
  return session.evaluate((wrap) => {
    const h2s = [...wrap.querySelectorAll('h2')];
    const facing = h2s.find((h) => {
      let el: HTMLElement | null = h;
      while (el && el !== wrap) {
        if (el.getAttribute('aria-hidden') === 'true') return false;
        el = el.parentElement;
      }
      return true;
    }) ?? h2s[0];
    return facing?.textContent?.trim() ?? '';
  });
}

async function clickNav(page: Page, name: RegExp) {
  const sidebarButton = page.locator('aside').getByRole('button', { name });
  const bottomButton = page.locator('nav.app-bottom-bar').getByRole('button', { name });
  // Poll briefly: right after view transitions (e.g. Clear All Data) the
  // sidebar can be momentarily unlaid-out, and an instant isVisible check
  // falls through to the mobile bottom bar that never appears on desktop.
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (await sidebarButton.isVisible()) {
      await sidebarButton.click();
      return;
    }
    if (await bottomButton.isVisible()) {
      await bottomButton.click();
      return;
    }
    await page.waitForTimeout(200);
  }
  await sidebarButton.click();
}

async function visibleBadgeTexts(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-slot="due-badge"]')]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => el.textContent?.trim() ?? ''),
  );
}

async function expectBadge(page: Page, expected: string) {
  await expect.poll(async () => {
    const badges = await visibleBadgeTexts(page);
    return badges.length > 0 && badges.every((t) => t === expected) ? badges.join(',') : badges.join(',');
  }, { timeout: 10_000 }).toBe(expected);
}

const heroDeck = (page: Page) => page.locator('[data-slot="review-count-deck"]');
const metricDue = (page: Page) => page.locator('[data-slot="review-count-due"]');
const metricMatching = (page: Page) => page.locator('[data-slot="review-count-matching"]');

/** Pick a Review settings select by its visible label (Language / Learning Status / Card Limit). */
async function pickReviewSelect(page: Page, label: 'Language' | 'Learning Status' | 'Card Limit', option: string) {
  const trigger = page.locator(
    `xpath=//*[normalize-space()="${label}"]/following::button[@data-slot="select-trigger"][1]`,
  );
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

const reviewTrigger = (page: Page, label: 'Language' | 'Learning Status' | 'Card Limit') =>
  page.locator(`xpath=//*[normalize-space()="${label}"]/following::button[@data-slot="select-trigger"][1]`);

async function gotoReview(page: Page) {
  await page.goto('/');
  await clickNav(page, /^Review/);
  await expect(page.locator('[data-slot="review-hero"]')).toBeVisible();
}

test('Spanish + Learning shows badge/hero 20 (not 99+), metrics 20/23, and deals exactly 20', async ({ page }) => {
  test.setTimeout(240_000);
  await gotoReview(page);

  // Unfiltered: 113 due cards, badge visually capped at 99+.
  await expectBadge(page, '99+');
  await expect(heroDeck(page)).toHaveText('113');

  await pickReviewSelect(page, 'Language', 'Spanish');
  await pickReviewSelect(page, 'Learning Status', 'Learning');

  await expectBadge(page, '20');
  await expect(heroDeck(page)).toHaveText('20');
  await expect(metricDue(page)).toHaveText('20');
  await expect(metricMatching(page)).toHaveText('23');
  await expect(reviewTrigger(page, 'Language')).toContainText('Spanish');
  await expect(reviewTrigger(page, 'Learning Status')).toContainText('Learning');

  await page.getByRole('button', { name: 'Start Review Session' }).click();
  const session = page.locator('[data-slot="review-session"]');
  await expect(session).toBeVisible();
  const seen: string[] = [];
  for (let i = 0; i < 20; i += 1) {
    await expect(session.getByText(`${i} / 20`)).toBeVisible();
    if (i > 0) {
      await expect.poll(async () => facingCardWord(session), { timeout: 5_000 }).not.toBe(seen[seen.length - 1]);
    }
    seen.push(await facingCardWord(session));
    await session.getByRole('button', { name: 'Correct', exact: true }).click();
    // Respect the 340ms grading lock: wait for the outgoing flight to clear.
    await expect(page.locator('[data-slot="review-card-outgoing"]')).toHaveCount(0, { timeout: 5_000 });
  }
  expect(new Set(seen).size).toBe(20);
  expect(seen.every((w) => /^espalabra\d{3}$/.test(w))).toBe(true);
  await expect(page.getByText('Review Complete!')).toBeVisible();
});

test('filter changes recount immediately, limit 10 deals 10, filters persist across reload', async ({ page }) => {
  test.setTimeout(240_000);
  await gotoReview(page);

  await pickReviewSelect(page, 'Language', 'Spanish');
  await expectBadge(page, '20');
  await expect(heroDeck(page)).toHaveText('20');

  await pickReviewSelect(page, 'Learning Status', 'Learning');
  await expect(metricDue(page)).toHaveText('20');
  await expect(metricMatching(page)).toHaveText('23');

  // Smaller chosen limit slices the dealt deck only; counts stay put.
  await pickReviewSelect(page, 'Card Limit', '10 cards');
  await expect(metricDue(page)).toHaveText('20');
  await expect(metricMatching(page)).toHaveText('23');
  await page.getByRole('button', { name: 'Start Review Session' }).click();
  const session = page.locator('[data-slot="review-session"]');
  await expect(session.getByText('0 / 10')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(session).toHaveCount(0);
  await pickReviewSelect(page, 'Card Limit', '20 cards').catch(() => undefined);

  // Wait for the debounced preference persist to land before reloading,
  // or boot reconciliation would restore the older IndexedDB preferences.
  await expect.poll(async () => page.evaluate(() => {
    const blob = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return blob.preferences?.reviewLanguage === 'es' && blob.preferences?.reviewStatus === 'learning';
  }), { timeout: 10_000 }).toBe(true);

  // Full reload: persisted filters restore the exact same deck picture.
  await page.reload();
  await clickNav(page, /^Review/);
  await expect(page.locator('[data-slot="review-hero"]')).toBeVisible();
  await expectBadge(page, '20');
  await expect(heroDeck(page)).toHaveText('20');
  await expect(metricDue(page)).toHaveText('20');
  await expect(metricMatching(page)).toHaveText('23');
  await expect(reviewTrigger(page, 'Language')).toContainText('Spanish');
  await expect(reviewTrigger(page, 'Learning Status')).toContainText('Learning');

  // Widening again recounts at once (all statuses in Spanish still due 20).
  await pickReviewSelect(page, 'Learning Status', 'All statuses');
  await expect(metricDue(page)).toHaveText('20');
  await expect(metricMatching(page)).toHaveText('23');
  await pickReviewSelect(page, 'Language', 'All languages');
  await expectBadge(page, '99+');
  await expect(heroDeck(page)).toHaveText('113');
});

test('grade, add and delete update counts immediately; unknown language coerces; Clear All resets filters', async ({ page }) => {
  test.setTimeout(300_000);
  await gotoReview(page);

  // Unknown persisted language (`fr` is not configured) coerces to `all`.
  await page.evaluate(() => {
    const blob = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    blob.preferences = { ...(blob.preferences ?? {}), reviewLanguage: 'fr' };
    localStorage.setItem('briklet_app_state', JSON.stringify(blob));
  });
  await page.reload();
  await clickNav(page, /^Review/);
  await expect(page.locator('[data-slot="review-hero"]')).toBeVisible();
  await expect(heroDeck(page)).toHaveText('113');
  await expect(reviewTrigger(page, 'Language')).toContainText('All languages');

  // Grade one Spanish learning card Correct: due drops 20 -> 19 at once.
  await pickReviewSelect(page, 'Language', 'Spanish');
  await pickReviewSelect(page, 'Learning Status', 'Learning');
  await expectBadge(page, '20');
  await page.getByRole('button', { name: 'Start Review Session' }).click();
  const session = page.locator('[data-slot="review-session"]');
  await expect(session.getByText('0 / 20')).toBeVisible();
  await session.getByRole('button', { name: 'Correct', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(session).toHaveCount(0);
  await expectBadge(page, '19');
  await expect(metricDue(page)).toHaveText('19');

  // Add a brand-new Spanish word from the reader as Familiar (learning-1):
  // Save stays disabled while status is `new`, so pick the chip first.
  // Under Spanish + Learning the due count rises straight back to 20.
  await clickNav(page, /^Library/);
  const card = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: 'BRK02 Reader' });
  await card.getByRole('button', { name: 'Open book: BRK02 Reader' }).click();
  const newword = page.locator('span[data-start]', { hasText: 'newword' }).first();
  await expect(newword).toBeVisible();
  if (test.info().project.name === 'desktop-chromium') {
    await newword.click();
  } else {
    await newword.tap();
  }
  const dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await dialog.locator('#translation').fill('new word');
  await dialog.getByRole('button', { name: 'Familiar' }).click();
  await dialog.getByRole('button', { name: /Save Annotation/ }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return saved.vocabulary?.newword_es?.translation ?? null;
  })).toBe('new word');

  // Leave the immersive reader first (mobile chrome hides the bottom nav).
  await page.goto('/');
  await clickNav(page, /^Review/);
  await expectBadge(page, '20');
  await expect(metricDue(page)).toHaveText('20');

  // Delete it from Vocabulary: the count returns to zero immediately.
  await clickNav(page, /^Vocabulary/);
  const search = page.getByPlaceholder('Search vocabulary...');
  await search.fill('newword');
  await expect(page.locator('[data-slot="vocab-row"]')).toHaveCount(1);
  await page.getByRole('button', { name: /Actions for newword/ }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(page.locator('[data-slot="vocab-row"]')).toHaveCount(0);
  await clickNav(page, /^Review/);
  await expectBadge(page, '19');
  await expect(metricDue(page)).toHaveText('19');

  // Clear All Data resets filters (and everything else) to defaults.
  // (Mobile reaches Settings via the header icon, not the dock.)
  await page.getByRole('button', { name: 'Settings', exact: true }).filter({ visible: true }).first().click();
  await page.getByRole('button', { name: 'Clear All Data', exact: true }).first().click();
  await expect(page.getByRole('dialog').last()).toBeVisible();
  await page.getByRole('button', { name: 'Delete Everything', exact: true }).click();
  await clickNav(page, /^Review/);
  await expect(reviewTrigger(page, 'Language')).toContainText('All languages');
  await expect(reviewTrigger(page, 'Learning Status')).toContainText('All statuses');
  await expect(page.getByRole('button', { name: 'Start Review Session' })).toHaveCount(0);
});
