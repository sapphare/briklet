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
  // Wait for either navigation surface to mount after hydration.
  await page.locator('aside:visible, nav.app-bottom-bar:visible').getByRole('button', { name }).click();
}

/** Pick a value from a Select identified by its accessible name. */
async function pickOption(page: Page, triggerLabel: string, option: string) {
  const trigger = page.locator(`[data-slot="select-trigger"][aria-label="${triggerLabel}"]`);
  if (!(await trigger.isVisible())) {
    // Below md the Library filters collapse behind the Filters toggle
    // (#library-filters); open it so the trigger becomes visible. The
    // toggle may mount a beat after the first visibility probe, and it
    // must only be clicked while collapsed (aria-expanded="false").
    const toggle = page.locator('[aria-controls="library-filters"]');
    if (await toggle.getAttribute('aria-expanded').then(v => v !== 'true').catch(() => false)) {
      await toggle.click({ timeout: 5_000 }).catch(() => undefined);
    }
  }
  await trigger.click();
  await page.locator('[data-slot="select-item"]').filter({ hasText: option }).first().click();
}

/** The restored top word is on the anchor's line: never past it, and at most a
    line earlier (lines hold well under 120 characters at these font sizes). */
async function expectSameLine(page: Page, wordSelector: string, anchor: number) {
  // Restore may still be settling (anchor effect after layout); poll for
  // convergence to the contract rather than sampling mid-adjust.
  await expect.poll(() => topWordOffset(page, wordSelector)).toBeLessThanOrEqual(anchor);
  const top = await topWordOffset(page, wordSelector);
  expect(top).toBeGreaterThanOrEqual(0);
  expect(anchor - top).toBeLessThan(120);
}

// Unified library (Phase 2): grid/list card slots replace the legacy card.
const cards = (page: Page) => page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]');
const cardFor = (page: Page, title: string) => cards(page).filter({ hasText: title });
const cardTitles = (page: Page) => cards(page).locator('h3');

/** The app state as actually persisted (localStorage mirror). */
const savedState = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}'));

/** Reveal overlay chrome (Escape) so Back is clickable on web. */
async function revealChrome(page: Page) {
  const top = page.locator('[data-slot="reader-chrome-top"]');
  if (!(await top.isVisible())) await page.keyboard.press('Escape');
  await expect(top).toBeVisible();
}

async function openText(page: Page, title: string) {
  await clickNav(page, /^Library/);
  // Whole-card tap opens the book (stretched button, no CTA row).
  await cardFor(page, title).getByRole('button', { name: `Open book: ${title}` }).click();
  // Immersive web reader: title lives in the hidden chrome; word spans
  // prove the reader opened (flat data-start, chaptered data-word).
  await expect(page.locator('span[data-start], span[data-word]').first()).toBeVisible();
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
      // Mirror lib/readingAnchor.ts: injected chapter-title text is
      // display-only and does not count toward document offsets (the app
      // skips it when saving AND restoring, so measurements must too).
      const injected = !!(node as Text).parentElement?.closest('[data-injected-heading]');
      if (word.contains(node)) return offset;
      if (!injected) offset += (node as Text).data.length;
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
  await expect(page.locator('[data-slot="select-trigger"][aria-label="Library status filter"]')).toContainText('Vocabulary status');
  await clickNav(page, /^Vocabulary/);
  await expect(page.locator('[data-slot="select-trigger"][aria-label="Vocabulary status filter"]')).toContainText('Learning');
});

test('the completion filter selects by word-processing status and combines with language', async ({ page }) => {
  await page.goto('/');
  await clickNav(page, /^Library/);

  // The filter groups books by vocabulary coverage, independently of reading position.
  await expect(cardFor(page, 'German Finished Text').getByRole('progressbar')).toHaveAttribute('aria-label', 'Vocabulary coverage: 100%');
  await expect(cardFor(page, 'German Long Text').getByRole('progressbar')).toHaveAttribute('aria-label', 'Vocabulary coverage: 50%');
  await expect(cardFor(page, 'Persian Fresh Text').getByRole('progressbar')).toHaveAttribute('aria-label', 'Vocabulary coverage: 0%');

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


  await revealChrome(page);
  await page.getByRole('button', { name: 'Back to library' }).click();

  // The position was remembered, but the word-processing status is unchanged:
  // gamma + delta are still unclassified.
  await expect(cardFor(page, 'German Long Text').getByRole('progressbar')).toHaveAttribute('aria-label', 'Vocabulary coverage: 50%');
  await expect(cardFor(page, 'German Long Text')).toContainText('50%');
  await expect(page.locator('[data-slot="select-trigger"][aria-label="Library status filter"]'))
    .toContainText('Vocabulary status');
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
  await revealChrome(page);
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
  await revealChrome(page);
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
  // Saved scrollTop converges after the debounce write + layout settle;
  // the anchor above is the strict invariant, pixels may trail briefly.
  await expect.poll(async () => {
    const cur = (await savedState(page)).readingProgress?.['de-book']?.scrollTop ?? -99999;
    return Math.abs(cur - savedScrollTop);
  }).toBeLessThanOrEqual(5);

  await revealChrome(page);
  await page.getByRole('button', { name: 'Back to library' }).click();
  await openText(page, 'German Chapter Book');
  await expect.poll(() => readerScrollTop(page)).toBeGreaterThan(200);
  await expectSameLine(page, 'span[data-word]', progress.anchor);
});

test('library layout choice persists across restart (settings.libraryLayout)', async ({ page }) => {
  await page.goto('/');
  await clickNav(page, /^Library/);

  // Default is the bookshelf grid (older saves without the field land here too).
  await expect(page.getByRole('button', { name: /Bookshelf layout/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-slot="library-card-grid"]').first()).toBeVisible();

  await page.getByRole('button', { name: /List layout/ }).click();
  await expect(page.getByRole('button', { name: /List layout/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-slot="library-card-list"]').first()).toBeVisible();
  await expect.poll(async () => (await savedState(page)).settings?.libraryLayout).toBe('list');

  // Restart: the persisted choice, not the default, decides the first render.
  await page.reload();
  await clickNav(page, /^Library/);
  await expect(page.getByRole('button', { name: /List layout/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-slot="library-card-list"]').first()).toBeVisible();
  await expect(page.locator('[data-slot="library-card-grid"]')).toHaveCount(0);

  // And back to grid, persisted the same way.
  await page.getByRole('button', { name: /Bookshelf layout/ }).click();
  await page.reload();
  await clickNav(page, /^Library/);
  await expect(page.getByRole('button', { name: /Bookshelf layout/ })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await savedState(page)).settings?.libraryLayout).toBe('grid');
});

test('a flat text reopens at the saved anchor after a full page reload', async ({ page }) => {
  await page.goto('/');
  await openText(page, 'German Long Text');
  await scrollReaderTo(page, 1200);
  const savedScrollTop = await readerScrollTop(page);
  expect(savedScrollTop).toBeGreaterThan(200);
  await expect.poll(async () => (await savedState(page)).readingProgress?.['de-long']?.anchor).toBeGreaterThan(100);
  const anchor = (await savedState(page)).readingProgress['de-long'].anchor as number;

  await page.reload();
  await openText(page, 'German Long Text');
  await expect.poll(() => readerScrollTop(page)).toBeGreaterThan(200);
  await expectSameLine(page, 'span[data-start]', anchor);
});

test('a chapter book reopens at the saved anchor after a full page reload', async ({ page }) => {
  await page.goto('/');
  await openText(page, 'German Chapter Book');
  await scrollReaderTo(page, 900);
  const savedScrollTop = await readerScrollTop(page);
  expect(savedScrollTop).toBeGreaterThan(200);
  await expect.poll(async () => (await savedState(page)).readingProgress?.['de-book']?.anchor).toBeGreaterThan(100);
  const progress = (await savedState(page)).readingProgress['de-book'];
  expect(progress.chapterIndex).toBe(0);

  await page.reload();
  await openText(page, 'German Chapter Book');
  await expect.poll(() => readerScrollTop(page)).toBeGreaterThan(200);
  await expectSameLine(page, 'span[data-word]', progress.anchor);
});

// --- Batch C: DATA-01 hydration guard + durable import/clear ----------------

/** The Settings entry wherever the current breakpoint puts it. */
async function openSettingsPage(page: Page) {
  const entry = page.getByRole('button', { name: 'Settings', exact: true }).filter({ visible: true }).first();
  await expect(entry).toBeVisible();
  await entry.click();
}

/** Titles currently stored in IndexedDB (the source of truth, not a mirror). */
async function idbTitles(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const value = await new Promise<unknown>((resolve, reject) => {
      const req = indexedDB.open('briklet-db', 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('state')) req.result.createObjectStore('state');
      };
      req.onsuccess = () => {
        const db = req.result;
        const get = db.transaction('state', 'readonly').objectStore('state').get('app');
        get.onsuccess = () => { resolve(get.result); db.close(); };
        get.onerror = () => reject(get.error);
      };
      req.onerror = () => reject(req.error);
    });
    const texts = (value as { texts?: Array<{ title: string }> } | null)?.texts ?? [];
    return texts.map((t) => t.title);
  });
}

test('DATA-01: premature pagehide/visibilitychange before hydration cannot overwrite IndexedDB with defaults', async ({ page }) => {
  // Boot once so the seeded state is really committed to IndexedDB.
  await page.goto('/');
  await clickNav(page, /^Library/);
  await expect(cardTitles(page)).toHaveCount(4);
  await expect.poll(() => idbTitles(page)).toContain('German Long Text');

  // Arm the trap for the NEXT load: no localStorage mirror (so the boot
  // snapshot is the factory defaults), mirror writes blocked, the document
  // reports "hidden", and pagehide/beforeunload/visibilitychange fire every
  // 10ms from before the app scripts run — straight through the hydration
  // window. flushPersist must stay gated on hydration or these flushes
  // would overwrite IndexedDB with the default sample state.
  await page.addInitScript(() => {
    if (sessionStorage.getItem('briklet-data01-trap') !== '1') return;
    localStorage.removeItem('briklet_app_state');
    const originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, k: string, v: string) {
      if (this === localStorage && k === 'briklet_app_state') return;
      return originalSetItem.call(this, k, v);
    };
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    const started = Date.now();
    const timer = setInterval(() => {
      window.dispatchEvent(new Event('pagehide'));
      window.dispatchEvent(new Event('beforeunload'));
      document.dispatchEvent(new Event('visibilitychange'));
      if (Date.now() - started > 2500) clearInterval(timer);
    }, 10);
  });
  await page.evaluate(() => sessionStorage.setItem('briklet-data01-trap', '1'));

  await page.reload();
  await clickNav(page, /^Library/);
  await expect(cardFor(page, 'German Long Text')).toBeVisible();
  // Let the trap interval and the post-hydration debounce both expire, then
  // prove IndexedDB still holds the seeded library, not the defaults.
  await page.waitForTimeout(800);
  await expect.poll(() => idbTitles(page)).toContain('German Long Text');
  expect(await idbTitles(page)).not.toContain('Sample: The North Wind and the Sun');
});

test('durable import survives an immediate reload (no debounce wait)', async ({ page }) => {
  await page.goto('/');
  await openSettingsPage(page);

  const importedTitle = 'Imported Durable Title';
  const payload = {
    schemaVersion: 10,
    texts: [{ id: 'imported-1', title: importedTitle, content: 'durable imported text', language: 'de', createdAt: 1, updatedAt: 2 }],
    vocabulary: {},
    languages: state.languages,
    settings: {
      fontSize: 18, lineHeight: 1.6, useBookFont: true, readerMode: 'scrolled',
      doubleTapAction: 'ignore',
      ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
      sidebarCollapsed: false, hideParentWords: false, uiLocale: 'en', homeLanguage: 'de',
      ai: { enabled: false, mode: 'own-key', provider: 'openrouter', openRouterModel: 'test/model', anthropicModel: 'test/anthropic', translationTarget: 'de' },
    },
    gamification: (await savedState(page)).gamification,
    readingProgress: {},
  };
  await page.locator('input[type="file"][accept=".json"]').setInputFiles({
    name: 'durable-import.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(payload), 'utf8'),
  });
  // The toast only appears after the durable write resolves; reloading
  // immediately must still boot the imported library.
  await expect(page.getByText('Backup imported successfully!', { exact: true })).toBeVisible();
  await page.reload();
  await clickNav(page, /^Library/);
  await expect(cardFor(page, importedTitle)).toBeVisible();
});

test('durable clear survives an immediate reload (no debounce wait)', async ({ page }) => {
  await page.goto('/');
  await openSettingsPage(page);

  await page.getByRole('button', { name: 'Clear All Data', exact: true }).first().click();
  await expect(page.locator('[role="dialog"]')).toBeVisible();
  await page.getByRole('button', { name: 'Delete Everything', exact: true }).click();
  await expect(page.getByText('All data cleared', { exact: true })).toBeVisible();

  // Reload inside the old 500ms debounce window: the seeded library must
  // stay gone (the reset state was awaited into IndexedDB before the toast).
  await page.reload();
  await expect.poll(async () =>
    ((await savedState(page)).texts ?? []).map((t: { id: string }) => t.id)).not.toContain('de-long');
  // Prove hydration actually landed (factory samples are the new library)
  // before asserting the seeded books are absent from the rendered cards.
  await expect.poll(() => idbTitles(page)).toContain('Sample: The North Wind and the Sun');
  await clickNav(page, /^Library/);
  await expect(cardFor(page, 'German Long Text')).toHaveCount(0);
});
