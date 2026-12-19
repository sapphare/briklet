import { expect, test, type Page } from '@playwright/test';

/**
 * Review Back / undo last answer (briklet-brk-review-undo-verify,
 * spec: brk-initiative/review-undo-spec.md).
 *
 * Pins the exact-restore contract: a grade (button, swipe, or keyboard)
 * pushes an exact pre-grade snapshot (live vocabulary entry via
 * structuredClone, gamification, queue, counters, flipped state); Back
 * pops it and restores wholesale — fields absent before the grade stay
 * absent, no phantom XP/goal/streak survives, the outgoing flight is
 * cleared, and the restored card can be re-graded (or tapped, R3) at
 * once. Multi-step Back unwinds in reverse; the completion screen's
 * "Back to previous card" rescues a wrongly graded final card.
 *
 * Card-face reads use the FACING face only: since the D4 visual change
 * both faces stay mounted and the non-facing wrapper is aria-hidden.
 */

// No dueAt / SRS fields at seed time: the exact-restore assertions below
// rely on those fields being ABSENT pre-grade and staying absent post-undo.
const TRANSLATIONS: Record<string, string> = {
  alpha: 'first',
  beta: 'second',
  gamma: 'third',
  delta: 'fourth',
};

const state = {
  schemaVersion: 10,
  texts: [{
    id: 'rev-undo',
    title: 'Review Undo Reader',
    content: 'Alpha beta gamma delta.',
    language: 'en',
    createdAt: 1,
    updatedAt: 1,
  }],
  vocabulary: {
    alpha_en: { id: 'u-a', word: 'alpha', translation: 'first', tags: [], status: 'learning-1', language: 'en', createdAt: 10, updatedAt: 10 },
    beta_en: { id: 'u-b', word: 'beta', translation: 'second', tags: [], status: 'known', language: 'en', createdAt: 20, updatedAt: 20 },
    gamma_de: { id: 'u-c', word: 'gamma', translation: 'third', tags: [], status: 'learning-2', language: 'de', createdAt: 30, updatedAt: 30 },
    delta_en: { id: 'u-d', word: 'delta', translation: 'fourth', tags: [], status: 'learning-1', language: 'en', createdAt: 40, updatedAt: 40 },
  },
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
    uiLocale: 'en',
    homeLanguage: 'en',
    ai: {
      enabled: false,
      mode: 'own-key',
      provider: 'openrouter',
      openRouterModel: 'test/model',
      anthropicModel: 'test/anthropic',
      translationTarget: 'en',
    },
    atmosphere: { mode: 'neutral', customImage: null, intensity: 60, darkness: 60 },
  },
  readingProgress: {},
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript((seed) => {
    if (!sessionStorage.getItem('briklet-review-undo-seeded')) {
      sessionStorage.setItem('briklet-review-undo-seeded', '1');
      localStorage.setItem('briklet_app_state', JSON.stringify(seed));
    }
    localStorage.setItem('briklet-theme', 'light');
  }, state);
});

const isDesktop = () => test.info().project.name === 'desktop-chromium';
const card = (page: Page) => page.locator('[data-slot="review-card-swipe"]');
const backButton = (page: Page) => page.locator('[data-slot="review-back"]');

async function clickNav(page: Page, name: RegExp) {
  const scoped = [
    page.locator('aside').getByRole('button', { name }),
    page.locator('nav.app-bottom-bar').getByRole('button', { name }),
  ];
  const globalVisible = page.getByRole('button', { name }).filter({ visible: true });
  await expect.poll(async () => {
    for (const c of scoped) {
      if (await c.first().isVisible().catch(() => false)) return true;
    }
    return (await globalVisible.count().catch(() => 0)) > 0;
  }, { timeout: 30_000 }).toBe(true);
  for (const c of scoped) {
    const loc = c.first();
    if (await loc.isVisible().catch(() => false)) {
      await loc.click();
      return;
    }
  }
  await globalVisible.first().click();
}

async function openSession(page: Page) {
  await page.goto('/');
  await clickNav(page, /^Review/);
  await page.getByRole('button', { name: 'Start Review Session' }).click();
  await expect(card(page)).toBeVisible();
  await page.waitForTimeout(450);
  // Let the boot/seed persistence settle so snapshots read stable state.
  await page.waitForTimeout(900);
}

/** Facing-face word/translation (non-facing face is aria-hidden since D4). */
async function frontWord(page: Page): Promise<string> {
  return page.evaluate(() => {
    const wrap = document.querySelector('[data-slot="review-card-swipe"]');
    if (!wrap) return '';
    const h2s = [...wrap.querySelectorAll('h2')];
    const facing = h2s.find((h) => {
      let el: HTMLElement | null = h;
      while (el && el !== wrap) {
        if (el.getAttribute('aria-hidden') === 'true') return false;
        el = el.parentElement;
      }
      return true;
    }) ?? h2s[0];
    return facing?.textContent?.trim().toLowerCase() ?? '';
  });
}

async function expectFacing(page: Page, expected: string) {
  await expect.poll(() => frontWord(page), { timeout: 10_000 }).toBe(expected);
}

async function counterText(page: Page): Promise<string> {
  if (await page.locator('[data-slot="review-session"]').count() === 0) return '';
  return (await page.locator('[data-slot="review-session"]').evaluate((el) => el.textContent ?? '')).replace(/\s+/g, ' ');
}

async function expectCounter(page: Page, done: number, total: number) {
  await expect.poll(() => counterText(page), { timeout: 10_000 }).toContain(`${done} / ${total}`);
}

async function expectCardSettled(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const el = document.querySelector('[data-slot="review-card-swipe"]');
    return el ? getComputedStyle(el).transform : 'missing';
  }), { timeout: 8_000 }).toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
}

type SavedState = {
  vocabulary: Record<string, Record<string, unknown>>;
  gamification?: unknown;
};

async function savedState(page: Page): Promise<SavedState> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}') as SavedState);
}

const wordKey = (word: string): string => (word === 'gamma' ? 'gamma_de' : `${word}_en`);

/** Exact-restore assertion: deep-equal entry AND originally-absent SRS
 *  fields still absent (a partial merge would leave graded fields behind). */
function expectExactEntry(restored: Record<string, unknown> | undefined, snapshot: Record<string, unknown>, label: string) {
  expect(restored, `${label}: entry present`).toBeTruthy();
  expect(restored).toEqual(snapshot);
  for (const field of ['dueAt', 'interval', 'easeFactor', 'repetitions', 'lastReviewedAt']) {
    if (!(field in snapshot)) {
      expect(field in (restored ?? {}), `${label}: ${field} stays absent`).toBe(false);
    }
  }
}

async function expectEntryRestored(page: Page, word: string, snapshot: Record<string, unknown>) {
  await expect.poll(async () => {
    const saved = await savedState(page);
    const entry = saved.vocabulary[wordKey(word)];
    try {
      expectExactEntry(entry, snapshot, word);
      return true;
    } catch {
      return false;
    }
  }, { timeout: 15_000 }).toBe(true);
}

async function tapCard(page: Page) {
  const box = (await card(page).boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  if (isDesktop()) await page.mouse.click(x, y);
  else await page.touchscreen.tap(x, y);
}

const gradeCorrect = (page: Page) => page.getByRole('button', { name: 'Correct', exact: true }).click();
const gradeIncorrect = (page: Page) => page.getByRole('button', { name: 'Incorrect', exact: true }).click();

async function expectBackEnabled(page: Page) {
  const btn = backButton(page);
  await expect(btn).toBeVisible();
  await expect(btn).toBeEnabled();
  await expect(btn).toHaveAttribute('aria-label', 'Back to previous card');
  const box = await btn.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.height).toBeGreaterThanOrEqual(44);
}

test('Correct (while flipped) -> Back restores word, flipped state, counters, exact entry and gamification; re-grade works', async ({ page }) => {
  test.setTimeout(300_000);
  await openSession(page);
  await expectCounter(page, 0, 4);
  const word = await frontWord(page);
  expect(Object.keys(TRANSLATIONS)).toContain(word);

  // Back is disabled before any grade, with a real 44px target once live.
  await expect(backButton(page)).toBeDisabled();

  const before = await savedState(page);
  const snapshotEntry = before.vocabulary[wordKey(word)];
  const snapshotGamification = before.gamification;

  await tapCard(page);
  await expectFacing(page, TRANSLATIONS[word]);
  await gradeCorrect(page);
  await page.waitForTimeout(700);
  await expectCounter(page, 1, 4);
  await expectBackEnabled(page);

  // The grade really landed before we undo it.
  const graded = await savedState(page);
  expect(graded.vocabulary[wordKey(word)]?.lastReviewedAt).toBeTruthy();

  await backButton(page).click();
  await page.waitForTimeout(500);
  await expectCounter(page, 0, 4);
  // Restored in its flipped/answer state, ready to answer again.
  await expectFacing(page, TRANSLATIONS[word]);
  await expectCardSettled(page);
  await expectEntryRestored(page, word, snapshotEntry);
  await expect.poll(async () => {
    try {
      expect((await savedState(page)).gamification ?? null).toEqual(snapshotGamification ?? null);
      return true;
    } catch {
      return false;
    }
  }, { timeout: 15_000 }).toBe(true);

  // Immediate re-grade (opposite answer) applies cleanly.
  await gradeIncorrect(page);
  await page.waitForTimeout(700);
  await expectCounter(page, 0, 4); // incorrect requeues: done-count unchanged
  await expect.poll(async () => (await frontWord(page)) !== TRANSLATIONS[word], { timeout: 10_000 }).toBe(true);
  const regraded = await savedState(page);
  expect(regraded.vocabulary[wordKey(word)]?.lastReviewedAt).toBeTruthy();
});

test('Incorrect -> Back restores queue order and exact entry; unflipped state preserved', async ({ page }) => {
  test.setTimeout(300_000);
  await openSession(page);
  const word = await frontWord(page);
  const before = await savedState(page);
  const snapshotEntry = before.vocabulary[wordKey(word)];
  const snapshotGamification = before.gamification;

  await gradeIncorrect(page);
  await page.waitForTimeout(700);
  await expectCounter(page, 0, 4);
  await expect.poll(async () => (await frontWord(page)) !== word, { timeout: 10_000 }).toBe(true);
  await expectBackEnabled(page);

  await backButton(page).click();
  await page.waitForTimeout(500);
  await expectCounter(page, 0, 4);
  await expectFacing(page, word); // graded unflipped -> restored unflipped
  await expectEntryRestored(page, word, snapshotEntry);
  await expect.poll(async () => {
    try {
      expect((await savedState(page)).gamification ?? null).toEqual(snapshotGamification ?? null);
      return true;
    } catch {
      return false;
    }
  }, { timeout: 15_000 }).toBe(true);

  // First tap after Back flips normally (suppression cleared, R3 intact).
  await tapCard(page);
  await expectFacing(page, TRANSLATIONS[word]);
});

test('multi-step Back unwinds two Correct grades in reverse order and persists after reload', async ({ page }) => {
  test.setTimeout(300_000);
  await openSession(page);
  const initial = await savedState(page);
  const first = await frontWord(page);

  await gradeCorrect(page);
  await page.waitForTimeout(700);
  await expectCounter(page, 1, 4);
  const second = await frontWord(page);
  expect(second).not.toBe(first);

  await gradeCorrect(page);
  await page.waitForTimeout(700);
  await expectCounter(page, 2, 4);

  await backButton(page).click();
  await page.waitForTimeout(500);
  await expectFacing(page, second);
  await expectCounter(page, 1, 4);
  await backButton(page).click();
  await page.waitForTimeout(500);
  await expectFacing(page, first);
  await expectCounter(page, 0, 4);

  await expectEntryRestored(page, first, initial.vocabulary[wordKey(first)]);
  await expectEntryRestored(page, second, initial.vocabulary[wordKey(second)]);

  // After the persistence debounce + a full reload, restored entries stick.
  await page.waitForTimeout(1_200);
  await page.reload();
  await page.waitForTimeout(1_200);
  const reloaded = await savedState(page);
  expectExactEntry(reloaded.vocabulary[wordKey(first)], initial.vocabulary[wordKey(first)], `${first} after reload`);
  expectExactEntry(reloaded.vocabulary[wordKey(second)], initial.vocabulary[wordKey(second)], `${second} after reload`);
});

test('grading the last card -> completion screen -> Back to previous card restores the session', async ({ page }) => {
  test.setTimeout(300_000);
  await openSession(page);
  const initial = await savedState(page);
  let lastWord = '';
  for (let i = 0; i < 4; i++) {
    lastWord = await frontWord(page);
    await gradeCorrect(page);
    await page.waitForTimeout(700);
  }
  const backToPrevious = page.getByRole('button', { name: 'Back to previous card' });
  await expect(backToPrevious).toBeVisible({ timeout: 15_000 });

  await backToPrevious.click();
  await page.waitForTimeout(600);
  await expect(card(page)).toBeVisible();
  await expectFacing(page, lastWord);
  await expectCounter(page, 3, 4);
  await expectEntryRestored(page, lastWord, initial.vocabulary[wordKey(lastWord)]);

  // And it can be answered again straight away.
  await gradeIncorrect(page);
  await page.waitForTimeout(700);
  const regraded = await savedState(page);
  expect(regraded.vocabulary[wordKey(lastWord)]?.lastReviewedAt).toBeTruthy();
});

test('Back after a swipe grade clears the outgoing card; immediate tap flips and re-grade works', async ({ page }) => {
  test.setTimeout(300_000);
  await openSession(page);
  const word = await frontWord(page);
  const before = await savedState(page);
  const snapshotEntry = before.vocabulary[wordKey(word)];

  // Swipe right (mouse on desktop, touch drag on phones), release outside.
  const box = (await card(page).boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const vw = page.viewportSize()!.width;
  if (isDesktop()) {
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(vw - 4, cy, { steps: 25 });
    await page.mouse.up();
  } else {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 1 }] });
    for (let i = 1; i <= 12; i++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: cx + ((vw - 4 - cx) * i) / 12, y: cy, id: 1 }],
      });
      await page.waitForTimeout(25);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  await page.waitForTimeout(800);
  await expectCounter(page, 1, 4);
  await expectBackEnabled(page);

  await backButton(page).click();
  await page.waitForTimeout(500);
  await expectCounter(page, 0, 4);
  await expectFacing(page, word);
  await expect(page.locator('[data-slot="review-card-outgoing"]')).toHaveCount(0);
  await expectCardSettled(page);
  await expectEntryRestored(page, word, snapshotEntry);

  // One tap flips the restored card; Correct re-grades normally.
  await tapCard(page);
  await expectFacing(page, TRANSLATIONS[word]);
  await gradeCorrect(page);
  await page.waitForTimeout(700);
  await expectCounter(page, 1, 4);
});

test('keyboard grade -> Back restores (desktop)', async ({ page }) => {
  test.skip(!isDesktop(), 'keyboard grading is the desktop path');
  test.setTimeout(300_000);
  await openSession(page);
  const word = await frontWord(page);
  const before = await savedState(page);
  const snapshotEntry = before.vocabulary[wordKey(word)];

  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(700);
  await expectCounter(page, 1, 4);
  await expectBackEnabled(page);

  await backButton(page).click();
  await page.waitForTimeout(500);
  await expectFacing(page, word);
  await expectCounter(page, 0, 4);
  await expectEntryRestored(page, word, snapshotEntry);

  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(700);
  await expect.poll(async () => (await frontWord(page)) !== word, { timeout: 10_000 }).toBe(true);
});
