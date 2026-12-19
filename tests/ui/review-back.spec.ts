import { expect, test, type Page } from '@playwright/test';

/**
 * Regression cover for the Review batch:
 *  - the swipe affordance is an icon only (no on-card "CORRECT"/"INCORRECT"),
 *    clear of the vocabulary, while the bottom buttons keep their labels;
 *  - Back (system/browser) walks the real navigation history out of Review —
 *    Home → Review → Back → Home, Vocabulary → Review → Back → Vocabulary — and
 *    never grades a card, advances the deck or leaks a drag transform.
 */

// No dueAt: never-reviewed words are always due, so every seeded card is dealt
// without touching the "Only due cards" switch.
const vocab = {
  alpha_en: { id: 'a', word: 'alpha', translation: 'first', tags: [], status: 'learning-1', language: 'en', createdAt: 10, updatedAt: 10 },
  beta_en: { id: 'b', word: 'beta', translation: 'second', tags: [], status: 'known', language: 'en', createdAt: 20, updatedAt: 20 },
  gamma_de: { id: 'c', word: 'gamma', translation: 'dritter', tags: [], status: 'learning-2', language: 'de', createdAt: 30, updatedAt: 30 },
};

const state = {
  schemaVersion: 2,
  texts: [{
    id: 'rev-flat',
    title: 'Review Reader',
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

/** The system/browser Back button — Android hardware Back, Chrome's back arrow. */
async function pressBack(page: Page) {
  await page.evaluate(() => window.history.back());
}

function savedVocabulary(page: Page) {
  return page.evaluate(() => {
    const blob = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return blob.vocabulary ?? {};
  });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript((seed) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(seed));
    localStorage.setItem('briklet-theme', 'dark');
  }, state);
});

test('Back out of Review returns to the view it was opened from', async ({ page }) => {
  await page.goto('/');

  // Home → Review → Back → Home, via the browser's own Back button.
  await clickNav(page, /^Review/);
  await expect(page.getByRole('button', { name: 'Start Review Session' })).toBeVisible();

  await page.goBack();
  // Phase 1: shell h2 gone; each screen's own h1 owns the title (the brand
  // h1 in the desktop rail is a second level-1 heading there, so name it).
  await expect(page.locator('main h1').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start Review Session' })).toHaveCount(0);

  // Vocabulary → Review → Back → Vocabulary (the previous view, never Home).
  await clickNav(page, /^Vocabulary/);
  await expect(page.locator('[data-slot="vocab-row"]')).toHaveCount(3);

  await clickNav(page, /^Review/);
  await expect(page.getByRole('button', { name: 'Start Review Session' })).toBeVisible();

  await pressBack(page);
  await expect(page.getByRole('heading', { name: 'Vocabulary', level: 1 })).toBeVisible();
  await expect(page.locator('[data-slot="vocab-row"]')).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Start Review Session' })).toHaveCount(0);
});

test('Back during a live session leaves Review without grading or advancing the deck', async ({ page }) => {
  await page.goto('/');
  await clickNav(page, /^Vocabulary/);
  await clickNav(page, /^Review/);
  await page.getByRole('button', { name: 'Start Review Session' }).click();

  const session = page.locator('[data-slot="review-session"]');
  await expect(session).toBeVisible();
  await expect(session.getByText('0 / 3')).toBeVisible();

  // One press leaves the whole surface — no session entry to step through, and
  // the chrome comes back because the session is really gone (the old bug
  // re-mounted the chrome around a still-live session and shrank the card).
  await pressBack(page);
  await expect(session).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Vocabulary', level: 1 })).toBeVisible();
  await expect(page.locator('[data-slot="vocab-row"]')).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Start Review Session' })).toHaveCount(0);

  // Nothing was graded: no ladder move and no SRS schedule written (the wait
  // clears the persistence debounce, so a stray save would have landed).
  await page.waitForTimeout(900);
  const saved = await savedVocabulary(page);
  expect(saved.alpha_en.status).toBe('learning-1');
  expect(saved.beta_en.status).toBe('known');
  expect(saved.gamma_de.status).toBe('learning-2');
  expect(saved.alpha_en.dueAt).toBeUndefined();
  expect(saved.alpha_en.lastReviewedAt).toBeUndefined();
});

test('leaving a session mid-drag never carries the transform into the next one', async ({ page }) => {
  await page.goto('/');
  await clickNav(page, /^Review/);
  await page.getByRole('button', { name: 'Start Review Session' }).click();

  const card = page.locator('[data-slot="review-card-swipe"]');
  await expect(card).toBeVisible();
  const box = (await card.boundingBox())!;
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  // Drag part way — past the 12px arming distance, below the 84px threshold —
  // and leave the session while the pointer is still down.
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  await page.mouse.move(centre.x + 50, centre.y, { steps: 5 });
  await expect(card).not.toHaveCSS('transform', 'none');

  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Start Review Session' })).toBeVisible();

  // The next session opens on an untransformed card.
  await page.getByRole('button', { name: 'Start Review Session' }).click();
  await expect(page.locator('[data-slot="review-card-swipe"]')).toHaveCSS('transform', 'none');
});

test('the swipe affordance is an icon only, kept off the vocabulary', async ({ page }) => {
  test.skip(!test.info().project.name.includes('mobile') && !test.info().project.name.includes('phone'), 'swipe is a touch gesture');

  await page.goto('/');
  await clickNav(page, /^Review/);
  await page.getByRole('button', { name: 'Start Review Session' }).click();

  const card = page.locator('[data-slot="review-card-swipe"]');
  await expect(card).toBeVisible();

  // The bottom grade buttons keep their words.
  await expect(page.getByRole('button', { name: 'Correct', exact: true })).toHaveText('Correct');
  await expect(page.getByRole('button', { name: 'Incorrect', exact: true })).toHaveText('Incorrect');

  const correct = page.locator('[data-slot="swipe-correct"]');
  const incorrect = page.locator('[data-slot="swipe-incorrect"]');
  await expect(correct).toHaveCSS('opacity', '0');
  await expect(incorrect).toHaveCSS('opacity', '0');

  const box = (await card.boundingBox())!;
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  // Dragging right reveals the tinted green affordance: a check icon, no words.
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  await page.mouse.move(centre.x + 60, centre.y, { steps: 6 });
  await expect(correct).toHaveCSS('opacity', '1');
  const tint = await correct.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(tint).not.toBe('rgba(0, 0, 0, 0)');

  // Nothing on the swipe surface spells out the grade any more.
  const cardText = await card.evaluate((el) => el.textContent ?? '');
  expect(cardText).not.toMatch(/correct|incorrect/i);
  await expect(correct.locator('svg')).toHaveCount(1);

  // The icon sits below the word — it never competes with the vocabulary text.
  // Both faces stay mounted since the D4 deck change (the non-facing face is
  // aria-hidden), so read the FACING face's heading rect via evaluate.
  const wordBox = await card.evaluate((wrap) => {
    const h2s = [...wrap.querySelectorAll('h2')];
    const facing = h2s.find((h) => {
      let el: HTMLElement | null = h;
      while (el && el !== wrap) {
        if (el.getAttribute('aria-hidden') === 'true') return false;
        el = el.parentElement;
      }
      return true;
    }) ?? h2s[0];
    const r = facing?.getBoundingClientRect();
    return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
  }) as { x: number; y: number; width: number; height: number };
  const iconBox = (await correct.locator('svg').boundingBox())!;
  const overlaps =
    iconBox.x < wordBox.x + wordBox.width &&
    wordBox.x < iconBox.x + iconBox.width &&
    iconBox.y < wordBox.y + wordBox.height &&
    wordBox.y < iconBox.y + iconBox.height;
  expect(overlaps).toBe(false);

  // Dragging left reveals the red X, again with no words.
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.move(centre.x - 60, centre.y, { steps: 6 });
  await expect(incorrect).toHaveCSS('opacity', '1');
  await expect(incorrect.locator('svg')).toHaveCount(1);
  expect(await incorrect.evaluate((el) => el.textContent ?? '')).toBe('');
});

test('unified practice copy: every platform shows the one merged disclaimer', async ({ page }) => {
  await page.goto('/');
  await clickNav(page, /^Review/);
  await expect(page.getByRole('button', { name: 'Start Review Session' })).toBeVisible();

  // Collapsed disclosure below the settings; the prior platform-split copy
  // (review.practiceDescription) is retired on every platform (Decision 2).
  await page.getByRole('button', { name: /Practice with AI/ }).click();
  await expect(page.getByText('Practice only. Does not affect review progress, XP or streak.')).toBeVisible();
  await expect(page.getByText('Short vocabulary practice. This does not change your review progress.')).toHaveCount(0);
});

test('unified practice copy: Android bridge shows the same single disclaimer', async ({ page }) => {
  await page.addInitScript(() => { (window as unknown as { androidBridge: object }).androidBridge = {}; });
  await page.goto('/');
  await clickNav(page, /^Review/);
  await expect(page.getByRole('button', { name: 'Start Review Session' }).first()).toBeVisible();
  await page.getByRole('button', { name: /Practice with AI/ }).click();
  await expect(page.getByText('Practice only. Does not affect review progress, XP or streak.')).toBeVisible();
  await expect(page.getByText('Short vocabulary practice. This does not change your review progress.')).toHaveCount(0);
});
