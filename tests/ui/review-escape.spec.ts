import { expect, test, type Page } from '@playwright/test';

/**
 * Regression cover for Escape in Review (briklet-brk-review-escape-fix):
 *  (a) Escape after clicking Back with remaining undo history exits to setup
 *      (Back blurs on click, so focus is no longer trapped on the button);
 *  (b) Escape on the completion screen exits to setup (the keydown listener
 *      stays attached while isReviewing even when currentWord is undefined);
 *  (c) Escape with a session button focused via keyboard still exits, while
 *      Escape inside a text field is still ignored (typing guard);
 *  (d) Space / ← / → still flip and grade, including immediately after Back.
 */

const TRANSLATIONS: Record<string, string> = {
  alpha: 'first',
  beta: 'second',
  gamma: 'third',
};

const state = {
  schemaVersion: 10,
  texts: [{
    id: 'rev-escape',
    title: 'Review Escape Reader',
    // delta is deliberately unannotated: clicking/tapping it opens the word
    // editor dialog directly on every input type (dialog Escape regression).
    content: 'Alpha beta gamma delta.',
    language: 'en',
    createdAt: 1,
    updatedAt: 1,
  }],
  vocabulary: {
    alpha_en: { id: 'e-a', word: 'alpha', translation: 'first', tags: [], status: 'learning-1', language: 'en', createdAt: 10, updatedAt: 10 },
    beta_en: { id: 'e-b', word: 'beta', translation: 'second', tags: [], status: 'learning-1', language: 'en', createdAt: 20, updatedAt: 20 },
    gamma_en: { id: 'e-c', word: 'gamma', translation: 'third', tags: [], status: 'learning-1', language: 'en', createdAt: 30, updatedAt: 30 },
  },
  languages: [
    { id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' },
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
    localStorage.setItem('briklet_app_state', JSON.stringify(seed));
    localStorage.setItem('briklet-theme', 'light');
  }, state);
});

const card = (page: Page) => page.locator('[data-slot="review-card-swipe"]');
const session = (page: Page) => page.locator('[data-slot="review-session"]');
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
  await expect(session(page).getByText('0 / 3')).toBeVisible();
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
  if (await session(page).count() === 0) return '';
  return (await session(page).evaluate((el) => el.textContent ?? '')).replace(/\s+/g, ' ');
}

async function expectCounter(page: Page, done: number, total: number) {
  await expect.poll(() => counterText(page), { timeout: 10_000 }).toContain(`${done} / ${total}`);
}

async function expectSetup(page: Page) {
  // Setup always renders the review hero. After grading every card it shows the
  // "nothing due" recovery state instead of the Start button, so don't require
  // Start here — the session/card/completion surfaces must all be gone.
  await expect(page.locator('[data-slot="review-hero"]')).toBeVisible();
  await expect(session(page)).toHaveCount(0);
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Review Complete!' })).toHaveCount(0);
}

async function gradeWithKey(page: Page, key: string) {
  await page.keyboard.press(key);
  // Outgoing flight lock lasts 340ms; leave room for the next card to settle.
  await page.waitForTimeout(550);
}

test('Esc after clicking Back with undo history left exits to setup', async ({ page }) => {
  test.setTimeout(180_000);
  await openSession(page);

  await gradeWithKey(page, 'ArrowRight');
  await expectCounter(page, 1, 3);
  await gradeWithKey(page, 'ArrowRight');
  await expectCounter(page, 2, 3);

  // One Back leaves one graded card on the undo stack, so Back is still live.
  await backButton(page).click();
  await expectCounter(page, 1, 3);
  await expect(backButton(page)).toBeEnabled();
  // Back blurs on click; focus must not remain parked on the button.
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-slot') ?? ''))
    .not.toBe('review-back');

  await page.keyboard.press('Escape');
  await expectSetup(page);
});

test('Esc on the completion screen exits to setup', async ({ page }) => {
  test.setTimeout(180_000);
  await openSession(page);

  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Space');
    await gradeWithKey(page, 'ArrowRight');
    if (i < 2) await expectCounter(page, i + 1, 3);
  }

  await expect(page.getByRole('heading', { name: 'Review Complete!' })).toBeVisible({ timeout: 10_000 });
  await expect(card(page)).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expectSetup(page);
});

test('Esc exits with a session button focused by keyboard; Escape in a text field is ignored', async ({ page }) => {
  test.setTimeout(180_000);
  await openSession(page);

  // Typing guard intact: Escape inside a focused text field must not exit.
  await page.evaluate(() => {
    const input = document.createElement('input');
    input.id = 'review-escape-probe';
    input.type = 'text';
    document.body.appendChild(input);
    input.focus();
  });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  await expect(session(page)).toBeVisible();
  await expect(card(page)).toBeVisible();
  await page.evaluate(() => document.getElementById('review-escape-probe')?.remove());

  // Move focus onto a session button using only the keyboard (Tab).
  let focusedSessionButton = false;
  for (let i = 0; i < 60 && !focusedSessionButton; i++) {
    await page.keyboard.press('Tab');
    focusedSessionButton = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return !!el && el.tagName === 'BUTTON' && !!el.closest('[data-slot="review-session"]');
    });
  }
  expect(focusedSessionButton).toBe(true);

  // A focused button must not swallow Escape.
  await page.keyboard.press('Escape');
  await expectSetup(page);
});

test('Space, ← and → still flip and grade, including right after clicking Back', async ({ page }) => {
  test.setTimeout(180_000);
  await openSession(page);

  const first = await frontWord(page);
  expect(Object.keys(TRANSLATIONS)).toContain(first);

  // Space flips the card; ArrowRight grades it while flipped.
  await page.keyboard.press('Space');
  await expectFacing(page, TRANSLATIONS[first]);
  await gradeWithKey(page, 'ArrowRight');
  await expectCounter(page, 1, 3);

  const second = await frontWord(page);
  expect(second).not.toBe(first);
  expect(second).not.toBe(TRANSLATIONS[first]);
  // ArrowRight grades the next (unflipped) card.
  await gradeWithKey(page, 'ArrowRight');
  await expectCounter(page, 2, 3);

  const third = Object.keys(TRANSLATIONS).find((w) => w !== first && w !== second)!;

  // Back blurs on click and restores the second card unflipped, with one undo
  // still left. Keyboard shortcuts must work immediately without re-focusing.
  await backButton(page).click();
  await expectCounter(page, 1, 3);
  await expect(backButton(page)).toBeEnabled();
  await expectFacing(page, second);
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-slot') ?? ''))
    .not.toBe('review-back');

  await page.keyboard.press('Space');
  await expectFacing(page, TRANSLATIONS[second]);

  // ArrowLeft grades the flipped card incorrect and requeues it; next head is third.
  await gradeWithKey(page, 'ArrowLeft');
  await expectCounter(page, 1, 3);
  await expectFacing(page, third);

  // ArrowRight grades third correct; second returns as the head, still unflipped.
  await gradeWithKey(page, 'ArrowRight');
  await expectCounter(page, 2, 3);
  await expectFacing(page, second);
});

test('Esc stops the session without undoing again: restart is a fresh 0 / 2 deck with Back disabled', async ({ page }) => {
  test.setTimeout(180_000);
  await openSession(page);

  // Two settled grades -> two undo entries.
  await gradeWithKey(page, 'ArrowRight');
  await expectCounter(page, 1, 3);
  const secondGraded = await frontWord(page); // the card graded second
  await gradeWithKey(page, 'ArrowRight');
  await expectCounter(page, 2, 3);

  // Back once: Back stays enabled (one entry left), the second graded card returns.
  await backButton(page).click();
  await expectCounter(page, 1, 3);
  await expect(backButton(page)).toBeEnabled();
  await expectFacing(page, secondGraded);

  // Esc leaves the session to setup; it must NOT pop the remaining undo entry.
  await page.keyboard.press('Escape');
  await expectSetup(page);

  // Restarting starts from zero progress and an empty undo stack. Only the
  // restored second card and the never-graded third card are due again
  // (alpha's grade persisted, so the deck is 2, not 3): if Escape had popped
  // the remaining undo entry too, alpha would be due as well -> 0 / 3.
  await page.getByRole('button', { name: 'Start Review Session' }).click();
  await expect(card(page)).toBeVisible();
  await expectCounter(page, 0, 2);
  await expect(backButton(page)).toBeDisabled();
});

// --- Android hardware Back (real Capacitor backButton callback) -----------

const readerContent = (page: Page) => page.locator('[data-slot="reader-content"]');
const chromeTop = (page: Page) => page.locator('[data-slot="reader-chrome-top"]');
const dialog = (page: Page) => page.locator('[data-slot="dialog-content"]');
const isTouch = () => test.info().project.name !== 'desktop-chromium';

/**
 * Fake the Capacitor Android bridge so @capacitor/app's real listener
 * registration works: App.addListener('backButton', cb) is captured and
 * `window.__androidBack.fire()` invokes the registered native callbacks,
 * exactly as the Android side would.
 */
async function installAndroidHardwareBackMock(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.androidBridge = {};
    let nextId = 1;
    const listeners = new Map<string, () => void>();
    const cap = (w.Capacitor ?? {}) as Record<string, unknown>;
    cap.PluginHeaders = [
      {
        name: 'App',
        methods: [
          { name: 'addListener', rtype: 'callback' },
          { name: 'removeListener', rtype: 'callback' },
          { name: 'exitApp', rtype: 'promise' },
        ],
      },
    ];
    cap.nativeCallback = (
      plugin: string,
      method: string,
      options: { eventName?: string; callbackId?: string } | null,
      callback: () => void,
    ) => {
      if (plugin === 'App' && method === 'addListener' && options && typeof options === 'object') {
        const id = String(nextId++);
        listeners.set(id, callback);
        return id;
      }
      if (plugin === 'App' && method === 'removeListener' && options && typeof options === 'object' && options.callbackId) {
        listeners.delete(String(options.callbackId));
        return undefined;
      }
      return undefined;
    };
    cap.nativePromise = async (plugin: string, method: string) => {
      if (plugin === 'App' && method === 'exitApp') return undefined;
      throw new Error(`unmocked native call ${plugin}.${method}`);
    };
    w.Capacitor = cap;
    w.__androidBack = { fire: () => { for (const cb of [...listeners.values()]) cb(); } };
  });
}

async function openReader(page: Page) {
  await clickNav(page, /^Library/);
  const bookCard = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: 'Review Escape Reader' });
  await bookCard.getByRole('button', { name: 'Open book: Review Escape Reader' }).click();
  await expect(readerContent(page).locator('span[data-start], span[data-word]').first()).toBeVisible({ timeout: 15_000 });
}

const fireAndroidBack = (page: Page) => page.evaluate(() => {
  (window as unknown as { __androidBack: { fire: () => void } }).__androidBack.fire();
});

/** Click (desktop) or tap (touch) the first prose instance of a word. */
async function activateWord(page: Page, word: string) {
  const target = readerContent(page).locator('span[data-start], span[data-word]', { hasText: new RegExp(`\\b${word}\\b`, 'i') }).first();
  await target.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  if (isTouch()) await target.tap();
  else await target.click();
}

test('Android hardware Back exits an active review session (native backButton callback)', async ({ page }) => {
  test.setTimeout(180_000);
  await installAndroidHardwareBackMock(page);
  await openSession(page);
  await expectCounter(page, 0, 3);

  // One graded card, undo once, so a previously focused Back button is in play.
  await gradeWithKey(page, 'ArrowRight');
  await expectCounter(page, 1, 3);
  await backButton(page).click();
  await expectCounter(page, 0, 3);

  await fireAndroidBack(page);
  await expectSetup(page);
});

test('Android hardware Back dismisses an open dialog via Escape, then walks back to Library', async ({ page }) => {
  test.setTimeout(180_000);
  await installAndroidHardwareBackMock(page);
  await page.goto('/');
  await openReader(page);

  // Unannotated delta opens the word editor dialog on click and on tap.
  await activateWord(page, 'delta');
  await expect(dialog(page)).toBeVisible({ timeout: 10_000 });

  // Hardware Back -> App dispatches Escape on the dialog -> dialog closes,
  // the reader stays put.
  await fireAndroidBack(page);
  await expect(dialog(page)).toHaveCount(0, { timeout: 10_000 });
  await expect(readerContent(page)).toBeVisible();

  // Next hardware Back with no overlay walks the app trail back to Library.
  await fireAndroidBack(page);
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible({ timeout: 10_000 });
});

// --- Quick regression: reader Escape reveal/exit, dialog Escape -----------

test('regression: Escape reveals reader chrome, Escape closes the word dialog in place, and the reader exits to Library', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/');
  await openReader(page);

  // Immersive reader opens chrome-free; Escape reveals the overlay chrome.
  await expect(chromeTop(page)).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(chromeTop(page)).toBeVisible();

  // A dialog over the reader closes on Escape, leaving the reader open.
  await activateWord(page, 'delta');
  await expect(dialog(page)).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0, { timeout: 10_000 });
  await expect(readerContent(page)).toBeVisible();

  // The revealed chrome still offers the Back button out to Library; if the
  // dialog's Escape left chrome hidden on a narrow viewport, reveal it first.
  if (!(await chromeTop(page).isVisible().catch(() => false))) {
    await page.keyboard.press('Escape');
    await expect(chromeTop(page)).toBeVisible();
  }
  const backBtn = page.getByRole('button', { name: /Back to library|Back/ }).filter({ visible: true }).first();
  if (await backBtn.isVisible().catch(() => false)) {
    await backBtn.click();
  } else {
    await page.keyboard.press('Escape');
  }
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible({ timeout: 10_000 });
});
