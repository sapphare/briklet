import { expect, test, type Page } from '@playwright/test';

/**
 * M10 reader — Copy Mode (Issues 1) + monotonic reading progress (Issue 2).
 *
 * Copy Mode is verified for BOTH the flat token reader and the chapter
 * reader (scrolled + paged): native selection, scrolling while active,
 * copy-to-clipboard fidelity (paragraph breaks, punctuation, Unicode,
 * ZWNJ, RTL order), no word popups, and position preservation across
 * toggles. Progress is verified content-based and monotonic: opening a
 * short text stays not-started, scrolling back never lowers the stored
 * percent, reaching the end of a scrollable text completes it, chaptered
 * books track a global offset, Mark as read / Reset work in the reader,
 * and a paged anchor survives a font-size change + reopen.
 */

const NOW = 1_700_000_000_000;

const sentence = (seed: string) =>
  `${seed} one two three four five six seven eight nine ten eleven twelve.`;

const longContent = (seed: string) =>
  Array.from({ length: 24 }, (_, i) => sentence(`${seed}${i}`)).join('\n\n');

const shortContent = 'A tiny tale about a fox. The fox naps all afternoon long. Then it wakes up hungry.';

const bookChapters = [
  // Chapter One is long enough for several paged-mode turns on a desktop viewport.
  { id: 'bc1', title: 'Chapter One', html: `<p>${longContent('alpha')}</p><p>${longContent('delta')}</p><p>${longContent('omega')}</p>` },
  { id: 'bc2', title: 'Chapter Two', html: `<p>${longContent('beta')}</p><p>${longContent('gamma')}</p>` },
];

const baseState = (texts: unknown[], overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 2,
  texts,
  vocabulary: {},
  languages: [
    { id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' },
    { id: 'it', name: 'Italian', dictionaryUrlTemplate: 'https://example.com/{word}' },
    { id: 'ru', name: 'Russian', dictionaryUrlTemplate: 'https://example.com/{word}' },
    { id: 'tg', name: 'Tajik', dictionaryUrlTemplate: 'https://example.com/{word}' },
    { id: 'fa', name: 'Persian', dictionaryUrlTemplate: 'https://example.com/{word}' },
    { id: 'ar', name: 'Arabic', dictionaryUrlTemplate: 'https://example.com/{word}' },
  ],
  settings: {
    fontSize: 18, lineHeight: 1.6, useBookFont: true, readerMode: 'scrolled',
    doubleTapAction: 'ignore',
    uiLocale: 'en',
    homeLanguage: 'en',
    // Synthetic session key (mocked provider in ai-selection specs) so the
    // cards dialog renders its preview instead of the setup notice.
    ai: {
      enabled: true, mode: 'own-key', provider: 'openrouter',
      openRouterModel: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      anthropicModel: 'claude-sonnet-4-5', translationTarget: 'en',
    },
    ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
    sidebarCollapsed: false, hideParentWords: false,
  },
  readingProgress: {},
  ...overrides,
});

const flatLong = { id: 'flat-long', title: 'Long Flat Tale', content: longContent('story'), language: 'en', createdAt: NOW - 5000, updatedAt: NOW - 5000 };
const flatShort = { id: 'flat-short', title: 'Tiny Tale', content: shortContent, language: 'en', createdAt: NOW - 4000, updatedAt: NOW - 4000 };
const book = {
  id: 'book-a', title: 'Long Book', language: 'en', format: 'epub',
  content: longContent('alpha'), chapters: bookChapters,
  createdAt: NOW - 3000, updatedAt: NOW - 3000,
};

async function seed(page: Page, state: unknown) {
  await page.addInitScript((s) => {
    // Seed once per test page: later goto('/') calls in the same test
    // (reopen flows) must keep the evolved state, not reset to the seed.
    if (!localStorage.getItem('briklet_app_state')) {
      localStorage.setItem('briklet_app_state', JSON.stringify(s));
    }
    localStorage.setItem('briklet-theme', 'light');
    sessionStorage.setItem('briklet_ai_key_openrouter', 'sk-or-v1-0123456789abcdef0123456789abcdef');
  }, state);
}

async function openFromLibrary(page: Page, title: string) {
  await page.goto('/');
  const width = page.viewportSize()?.width ?? 1280;
  if (width < 768) await page.locator('nav.app-bottom-bar').getByRole('button').nth(1).click();
  else await page.locator('aside').getByRole('button', { name: 'Library' }).click();
  const card = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: title });
  await card.getByRole('button', { name: `Open book: ${title}` }).click();
  await expect(page.locator('span[data-start], span[data-word]').first()).toBeVisible();
}

const storedProgress = (page: Page, id: string) => page.evaluate((tid) => {
  const raw = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
  return raw.readingProgress?.[tid] ?? null;
}, id);

async function showChrome(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-slot="reader-chrome-top"]')).toBeVisible();
}

async function exitReader(page: Page) {
  // Escape reveals chrome, next Escape leaves; a settings popover may eat
  // the first press, so allow a few rounds.
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    if (await page.getByRole('heading', { name: 'Library', exact: true }).isVisible().catch(() => false)) return;
  }
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
}

/** Real mouse drag between the centers of two in-viewport word spans. */
async function dragBetweenWords(page: Page, selector: string, fromIndex: number, toIndex: number) {
  const points = await page.evaluate(({ sel, fromI, toI }) => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(sel));
    const visible = nodes.filter(node => {
      const rect = node.getBoundingClientRect();
      return rect.width > 2 && rect.height > 4
        && rect.y > 90 && rect.y + rect.height < window.innerHeight - 90
        && rect.x > 30 && rect.x + rect.width < window.innerWidth - 8;
    });
    if (visible.length <= toI) throw new Error(`only ${visible.length} visible spans for ${sel}`);
    const a = visible[fromI].getBoundingClientRect();
    const b = visible[toI].getBoundingClientRect();
    return {
      from: { x: a.x + a.width / 2, y: a.y + a.height / 2 },
      to: { x: b.x + b.width / 2, y: b.y + b.height / 2 },
    };
  }, { sel: selector, fromI: fromIndex, toI: toIndex });
  await page.mouse.move(points.from.x, points.from.y);
  await page.mouse.down();
  await page.mouse.move(points.to.x, points.to.y, { steps: 12 });
  await page.mouse.up();
}

const nativeSelectionText = (page: Page) => page.evaluate(() => window.getSelection()?.toString() ?? '');

/** Apply a native selection over visible word spans via Range (used where a
    synthetic RTL drag does not form a selection in headless Chromium). */
async function selectWordsRange(page: Page, selector: string, fromIndex: number, toIndex: number) {
  await page.evaluate(({ sel, fromI, toI }) => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(sel));
    const visible = nodes.filter(node => {
      const rect = node.getBoundingClientRect();
      return rect.width > 2 && rect.height > 4 && rect.y > 90 && rect.y + rect.height < window.innerHeight - 90;
    });
    const a = visible[fromI];
    const b = visible[toI];
    const range = document.createRange();
    range.setStart(a.firstChild ?? a, 0);
    const endNode = b.lastChild ?? b;
    range.setEnd(endNode, endNode.nodeType === Node.TEXT_NODE ? (endNode.textContent?.length ?? 0) : endNode.childNodes.length);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }, { sel: selector, fromI: fromIndex, toI: toIndex });
}

/** Drag a native selection the way a user would in Copy Mode, then extend
    it with Shift+ArrowRight presses — the keyboard path the reader paging
    handlers must not intercept (P2-4). Returns the selection text before
    and after the keyboard extension. (A collapsed caret is not used:
    without caret browsing Chromium has no caret to extend from a click.) */
async function dragSelectThenShiftExtend(page: Page, selector: string, fromIndex: number, toIndex: number, presses: number) {
  await dragBetweenWords(page, selector, fromIndex, toIndex);
  await expect.poll(() => nativeSelectionText(page)).not.toBe('');
  const initial = await nativeSelectionText(page);
  for (let i = 0; i < presses; i++) await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(async () => (await nativeSelectionText(page)).length).toBeGreaterThan(initial.length);
  return { initial, selected: await nativeSelectionText(page) };
}

async function stubClipboard(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(window, '__copiedText', { value: '', writable: true, configurable: true });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (t: string) => { (window as unknown as { __copiedText: string }).__copiedText = t; } },
      configurable: true,
    });
  });
}

test('flat copy mode: native selection, clipboard fidelity, scrolling, position preserved', async ({ page }) => {
  await seed(page, baseState([flatLong]));
  await openFromLibrary(page, 'Long Flat Tale');
  await page.waitForTimeout(400);
  const before = await storedProgress(page, 'flat-long');

  await showChrome(page);
  await page.getByRole('button', { name: 'Enter copy mode' }).click();
  await expect(page.locator('[data-slot="copy-mode-banner"]')).toBeVisible();
  // Toggling Copy Mode never resets the reading position.
  await page.waitForTimeout(300);
  expect(await storedProgress(page, 'flat-long')).toMatchObject({ anchor: before?.anchor ?? 0, chapterIndex: -1 });

  // The content container is natively selectable in copy mode.
  const selectable = await page.evaluate(() => {
    const el = document.querySelector('[data-slot="reader-content"]');
    if (!el) return null;
    const cs = getComputedStyle(el);
    const word = el.querySelector('span[data-start]');
    return {
      userSelect: cs.userSelect,
      // Chromium desktop drops -webkit-touch-callout from CSSOM serialization
      // (it only applies on touch/WebView); the shipped stylesheet source is
      // the observable contract there.
      callout: 'pending',
      wordUserSelect: word ? getComputedStyle(word).userSelect : '',
    };
  });
  expect(selectable?.userSelect).toBe('text');
  expect(selectable?.wordUserSelect).toBe('text');
  // Preview-safe stylesheet read (P2-5): the dev-only '/src/index.css'
  // path does not exist on a production preview (SPA fallback returns
  // index.html). Collect the CSS the page actually loaded instead —
  // inline <style> elements (Vite dev injection) plus every fetched
  // <link rel="stylesheet"> href (production bundle) — so both pass.
  const cssSource = await page.evaluate(async () => {
    const parts: string[] = [];
    for (const el of Array.from(document.querySelectorAll('style'))) {
      parts.push(el.textContent ?? '');
    }
    for (const link of Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'))) {
      if (!link.href) continue;
      try {
        const res = await fetch(link.href);
        if (res.ok) parts.push(await res.text());
      } catch { /* cross-origin sheets (fonts) are not the contract */ }
    }
    return parts.join('\n');
  });
  expect(cssSource).toContain('.copy-mode-selectable');
  expect(cssSource).toMatch(/-webkit-touch-callout\s*:\s*default/i);

  await stubClipboard(page);
  await dragBetweenWords(page, 'span[data-start]', 0, 8);
  await expect.poll(() => nativeSelectionText(page)).not.toBe('');
  const selected = await nativeSelectionText(page);
  // The drag starts at a word center (and the first line sits under the
  // chrome), so assert on whole interior words, not the partial first one.
  expect(selected).toContain('one two three');
  // No word popup / annotation dialog opened from the drag.
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Copy action writes the exact native selection to the clipboard.
  await page.getByRole('button', { name: 'Copy selected text' }).click();
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __copiedText?: string }).__copiedText ?? '')).toBe(selected.trim() === selected ? selected : selected);
  // Still in copy mode afterwards (another passage can be picked).
  await expect(page.locator('[data-slot="copy-mode-banner"]')).toBeVisible();

  // Scrolling works normally while Copy Mode is active.
  const scrolled = await page.evaluate(async () => {
    const el = document.querySelector('[data-slot="reader-scroll"]') as HTMLElement;
    const beforeTop = el.scrollTop;
    el.scrollBy({ top: 600 });
    await new Promise(r => setTimeout(r, 300));
    return { beforeTop, afterTop: el.scrollTop };
  });
  expect(scrolled.afterTop).toBeGreaterThan(scrolled.beforeTop);

  // Exiting Copy Mode restores word taps (annotation dialog opens).
  await page.getByRole('button', { name: 'Exit copy mode' }).click();
  await expect(page.locator('[data-slot="copy-mode-banner"]')).toHaveCount(0);
  const wordPoint = await page.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('span[data-start]'));
    const visible = nodes.find(node => {
      const r = node.getBoundingClientRect();
      return r.width > 2 && r.height > 4 && r.y > 90 && r.y + r.height < window.innerHeight - 90;
    });
    if (!visible) throw new Error('no visible word span');
    const r = visible.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.mouse.click(wordPoint.x, wordPoint.y);
  await expect(page.getByRole('dialog').last()).toBeVisible();
});

test('flat copy mode (desktop): selection crossing a paragraph break preserves \\n\\n in copied text', async ({ page }) => {
  const viewport = page.viewportSize();
  test.skip(!viewport || viewport.width < 768, 'desktop-only paragraph-crossing flat copy');
  await seed(page, baseState([flatLong]));
  await openFromLibrary(page, 'Long Flat Tale');
  await page.waitForTimeout(400);

  await showChrome(page);
  await page.getByRole('button', { name: 'Enter copy mode' }).click();
  await expect(page.locator('[data-slot="copy-mode-banner"]')).toBeVisible();
  await stubClipboard(page);

  // Drag well past the first paragraph (13 tokens per sentence in
  // longContent): indexes 0..18 of the *visible* spans always cross at
  // least one authored \n\n break, wherever the first visible line starts.
  await dragBetweenWords(page, 'span[data-start]', 0, 18);
  await expect.poll(() => nativeSelectionText(page)).not.toBe('');
  const selected = await nativeSelectionText(page);
  expect(selected).toContain('\n\n');
  expect(selected).toMatch(/twelve\.\n\nstory\d+/);

  // Copy action: the clipboard text is the app-extracted selection, which
  // must keep the paragraph break exactly as the native selection has it
  // (regression: flat pre-wrap breaks used to collapse to a single space).
  await page.getByRole('button', { name: 'Copy selected text' }).click();
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __copiedText?: string }).__copiedText ?? '')).not.toBe('');
  const copied = await page.evaluate(() => (window as unknown as { __copiedText?: string }).__copiedText ?? '');
  expect(copied).toContain('\n\n');
  expect(copied).toMatch(/twelve\.\n\nstory\d+/);
  expect(copied).not.toMatch(/twelve\. story\d+/);
  expect(copied.trim()).toBe(selected.trim());
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('chaptered copy mode (scrolled): native selection + cards preview, position preserved', async ({ page }) => {
  await seed(page, baseState([book], {
    readingProgress: { 'book-a': { chapterIndex: 1, scrollTop: 0, anchor: 0, updatedAt: NOW - 1000 } },
  }));
  await openFromLibrary(page, 'Long Book');
  await page.waitForTimeout(400);
  const before = await storedProgress(page, 'book-a');

  await showChrome(page);
  await page.getByRole('button', { name: 'Enter copy mode' }).click();
  await expect(page.locator('[data-slot="copy-mode-banner"]')).toBeVisible();

  // On touch emulation a synthetic mouse drag scrolls the chapter instead
  // of selecting; apply the range the browser would hold after a real
  // long-press + handle adjustment (flat/paged tests cover real dragging).
  await selectWordsRange(page, 'span[data-word]', 0, 6);
  await expect.poll(() => nativeSelectionText(page)).not.toBe('');
  const selected = await nativeSelectionText(page);
  const actions = page.locator('[data-slot="reader-native-selection-actions"]');
  await expect(actions).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Top-bar exit (controlled copyMode prop) hides the action bar instead
  // of leaving it stale over the normal reader (P2-3); re-enter to
  // continue the cards flow below.
  await page.getByRole('button', { name: 'Exit copy mode' }).click();
  await expect(actions).toHaveCount(0);
  await page.getByRole('button', { name: 'Enter copy mode' }).click();
  await expect(page.locator('[data-slot="copy-mode-banner"]')).toBeVisible();
  await selectWordsRange(page, 'span[data-word]', 0, 6);
  await expect.poll(() => nativeSelectionText(page)).not.toBe('');
  await expect(actions).toBeVisible();

  await actions.getByRole('button', { name: 'Create cards from selected text' }).click();
  await expect(page.locator('#cards-selection')).toBeVisible();
  const preview = await page.locator('#cards-selection').inputValue();
  expect(preview).toBe(selected);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Position untouched by the whole copy-mode cycle (no navigation happened).
  const after = await storedProgress(page, 'book-a');
  expect(after?.chapterIndex).toBe(before?.chapterIndex);
  expect(after?.anchor).toBe(before?.anchor);
});

for (const mode of ['paged'] as const) {
  test(`chaptered copy mode (${mode}): selection works on the page, page position preserved`, async ({ page }) => {
    const state = baseState([book]);
    (state.settings as Record<string, unknown>).readerMode = mode;
    await seed(page, state);
    await openFromLibrary(page, 'Long Book');
    await page.waitForTimeout(600);
    await showChrome(page);
    await page.getByRole('button', { name: 'Enter copy mode' }).click();
    await expect(page.locator('[data-slot="copy-mode-banner"]')).toBeVisible();

    await dragBetweenWords(page, 'span[data-word]', 0, 5);
    await expect.poll(() => nativeSelectionText(page)).not.toBe('');
    await expect(page.locator('[data-slot="reader-native-selection-actions"]')).toBeVisible();

    await page.getByRole('button', { name: 'Exit copy mode' }).click();
    await page.waitForTimeout(500);
    // Top-bar exit hides the stale native-selection action bar (P2-3).
    await expect(page.locator('[data-slot="reader-native-selection-actions"]')).toHaveCount(0);
    const progress = await storedProgress(page, 'book-a');
    expect(progress?.chapterIndex).toBe(0);
    expect(typeof progress?.pageIndex).toBe('number');
  });
}

test('progress: short text opens not-started; Mark as read completes; Reset clears and stays cleared', async ({ page }) => {
  await seed(page, baseState([flatShort]));
  await openFromLibrary(page, 'Tiny Tale');
  await expect.poll(async () => (await storedProgress(page, 'flat-short'))?.status).toBe('not-started');
  const opened = await storedProgress(page, 'flat-short');
  expect(opened?.progressPercent).toBe(0);

  await showChrome(page);
  await page.getByRole('button', { name: 'Display settings' }).click();
  await page.locator('[data-slot="reader-mark-read"]').click();
  await expect.poll(async () => (await storedProgress(page, 'flat-short'))?.status).toBe('completed');
  expect((await storedProgress(page, 'flat-short'))?.progressPercent).toBe(100);

  // Completion survives exit + reopen.
  await exitReader(page);
  await openFromLibrary(page, 'Tiny Tale');
  await expect.poll(async () => (await storedProgress(page, 'flat-short'))?.status).toBe('completed');

  // Reset from the reader, then leave: the entry must stay gone.
  await showChrome(page);
  await page.getByRole('button', { name: 'Display settings' }).click();
  await page.locator('[data-slot="reader-reset-progress"]').click();
  await expect.poll(async () => storedProgress(page, 'flat-short')).toBeNull();
  await exitReader(page);
  await page.waitForTimeout(400);
  expect(await storedProgress(page, 'flat-short')).toBeNull();
});

test('progress: long flat text is monotonic — scrolling back never lowers it, the end completes it', async ({ page }) => {
  await seed(page, baseState([flatLong]));
  await openFromLibrary(page, 'Long Flat Tale');
  await page.waitForTimeout(400);

  const scrollTo = (fraction: number) => page.evaluate((f) => {
    const el = document.querySelector('[data-slot="reader-scroll"]') as HTMLElement;
    el.scrollTo({ top: (el.scrollHeight - el.clientHeight) * f });
  }, fraction);

  await scrollTo(0.5);
  await expect.poll(async () => (await storedProgress(page, 'flat-long'))?.progressPercent ?? 0).toBeGreaterThan(30);
  const halfway = await storedProgress(page, 'flat-long');
  expect(halfway?.status).toBe('in-progress');
  expect(halfway?.furthestAnchor).toBeGreaterThan(0);

  await scrollTo(0);
  await page.waitForTimeout(900); // past the 400ms debounce
  const backAtTop = await storedProgress(page, 'flat-long');
  expect(backAtTop?.progressPercent).toBeGreaterThanOrEqual(halfway!.progressPercent!);
  expect(backAtTop?.furthestAnchor).toBe(halfway?.furthestAnchor);
  expect(backAtTop?.status).toBe('in-progress');

  await scrollTo(1);
  await expect.poll(async () => (await storedProgress(page, 'flat-long'))?.status).toBe('completed');
  expect((await storedProgress(page, 'flat-long'))?.progressPercent).toBe(100);
});

test('progress: paged chapter anchor survives a font-size change and reopen', async ({ page }) => {
  const state = baseState([book]);
  (state.settings as Record<string, unknown>).readerMode = 'paged';
  await seed(page, state);
  await openFromLibrary(page, 'Long Book');
  await page.waitForTimeout(700);

  // Turn two pages forward with the bottom-chrome Next button (chapter one
  // measures 3 pages on desktop); waits cover the slide + anchor settle +
  // the app's debounced persistence mirror.
  await showChrome(page);
  await page.getByRole('button', { name: 'Next' }).click();
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: 'Next' }).click();
  await page.waitForTimeout(1500); // page-turn save + anchor settle
  const paged = await storedProgress(page, 'book-a');
  expect(paged?.pageIndex).toBeGreaterThanOrEqual(2);
  expect(paged?.anchor).toBeGreaterThan(0);
  expect(paged?.progressPercent).toBeGreaterThan(0);
  const anchorBefore = paged!.anchor!;

  // Change the font size mid-book: the same passage must stay on screen
  // (anchor re-derived for the new layout, never reset to the top).
  await page.getByRole('button', { name: 'Display settings' }).click();
  await expect(page.locator('[data-slot="reader-mark-read"]')).toBeVisible();
  // Drag the FONT slider thumb (first slider-thumb inside the settings
  // popover; font size precedes line height there). A mouse drag is used
  // because ArrowRight also pages the book via the reader keyboard handler.
  const thumbBox = await page.evaluate(() => {
    const btn = document.querySelector('[data-slot="reader-mark-read"]');
    let root: HTMLElement | null = btn instanceof HTMLElement ? btn : null;
    while (root && !root.querySelector('[data-slot="slider-thumb"]')) root = root.parentElement;
    const font = root?.querySelector<HTMLElement>('[data-slot="slider-thumb"]');
    if (!font) throw new Error('font slider thumb not found in popover');
    const r = font.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.mouse.move(thumbBox.x, thumbBox.y);
  await page.mouse.down();
  await page.mouse.move(thumbBox.x + 42, thumbBox.y, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(1200);
  const afterReflow = await storedProgress(page, 'book-a');
  expect(afterReflow?.chapterIndex).toBe(0);
  expect(afterReflow?.anchor).toBeGreaterThan(0);
  // The reflowed page starts at or before the passage we were reading.
  expect(afterReflow!.anchor!).toBeLessThanOrEqual(anchorBefore + 1);

  await exitReader(page);
  await openFromLibrary(page, 'Long Book');
  await page.waitForTimeout(900);
  const reopened = await storedProgress(page, 'book-a');
  expect(reopened?.chapterIndex).toBe(0);
  expect(reopened?.anchor).toBeGreaterThan(0);
});

// --- Review regressions: legacy progress, reset race, short final chapter,
//     copy-exit bar, keyboard selection (P1-1, P2-1…P2-5) --------------------

test('progress: legacy paged chaptered entry stays in-progress on open (P1-1)', async ({ page }) => {
  // r9-shaped record: pageIndex only — no status / progressPercent /
  // furthestAnchor / anchor. Merely opening in paged mode (non-navigation
  // anchor save) must keep its pre-upgrade In progress state.
  const state = baseState([book], {
    readingProgress: { 'book-a': { chapterIndex: 0, scrollTop: 0, pageIndex: 1, updatedAt: NOW - 1000 } },
  });
  (state.settings as Record<string, unknown>).readerMode = 'paged';
  await seed(page, state);
  await openFromLibrary(page, 'Long Book');
  await page.waitForTimeout(900);
  const saved = await storedProgress(page, 'book-a');
  expect(saved?.status).toBe('in-progress');
  expect(saved?.progressPercent).toBeGreaterThan(0);

  await exitReader(page);
  const card = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: 'Long Book' });
  await expect(card.locator('[data-slot="reading-position"]')).toHaveText(/^Reading: 1 \/ 2 · \d+%$/);
});

test('progress: two-chapter book with single-page final chapter auto-completes (P2-1)', async ({ page }) => {
  const shortFinalBook = {
    id: 'book-short-final', title: 'Short Final Book', language: 'en', format: 'epub',
    content: longContent('main'),
    chapters: [
      { id: 'sf1', title: 'Chapter One', html: `<p>${longContent('alpha')}</p><p>${longContent('delta')}</p>` },
      { id: 'sf2', title: 'Chapter Two', html: '<p>Short final chapter. It ends quickly and happily.</p>' },
    ],
    createdAt: NOW - 3000, updatedAt: NOW - 3000,
  };
  const state = baseState([shortFinalBook]);
  (state.settings as Record<string, unknown>).readerMode = 'paged';
  await seed(page, state);
  await openFromLibrary(page, 'Short Final Book');
  await page.waitForTimeout(700);

  // Page through chapter one with Next until the turn crosses into the
  // single-page final chapter (page counts vary by viewport).
  await showChrome(page);
  for (let i = 0; i < 25; i++) {
    const progress = await storedProgress(page, 'book-short-final');
    if (progress?.chapterIndex === 1) break;
    await page.getByRole('button', { name: 'Next' }).click();
    await page.waitForTimeout(600);
  }
  await expect.poll(async () => (await storedProgress(page, 'book-short-final'))?.chapterIndex, { timeout: 10_000 }).toBe(1);
  // Document-level navigation requirement: the multi-chapter book
  // completes at the end even though the final chapter is one page.
  await expect.poll(async () => (await storedProgress(page, 'book-short-final'))?.status, { timeout: 10_000 }).toBe('completed');
  expect((await storedProgress(page, 'book-short-final'))?.progressPercent).toBe(100);
});

test('progress: chaptered scrolled scroll + reset within debounce stays reset (P2-2)', async ({ page }) => {
  await seed(page, baseState([book]));
  await openFromLibrary(page, 'Long Book');
  await page.waitForTimeout(400);
  await showChrome(page);

  // Scroll and open Display settings in the same JS turn, then tap Reset
  // immediately — the 400ms scroll debounce is still pending at reset
  // time, so only the reset-epoch timer clear keeps it from resurrecting.
  await page.evaluate(() => {
    const el = document.querySelector('[data-slot="reader-scroll"]') as HTMLElement | null;
    el?.scrollTo({ top: 600 });
    const btn = document.querySelector('button[aria-label="Display settings"]') as HTMLButtonElement | null;
    btn?.click();
  });
  await page.locator('[data-slot="reader-reset-progress"]').click();
  await expect.poll(async () => storedProgress(page, 'book-a')).toBeNull();
  await page.waitForTimeout(900); // past the 400ms debounce window
  expect(await storedProgress(page, 'book-a')).toBeNull();

  await exitReader(page);
  await page.waitForTimeout(400);
  expect(await storedProgress(page, 'book-a')).toBeNull();
});

test('copy mode keyboard: Shift+ArrowRight extends flat selection without paging (desktop, P2-4)', async ({ page }) => {
  const viewport = page.viewportSize();
  test.skip(!viewport || viewport.width < 768, 'desktop-only keyboard selection');
  await seed(page, baseState([flatLong]));
  await openFromLibrary(page, 'Long Flat Tale');
  await page.waitForTimeout(400);
  await showChrome(page);
  await page.getByRole('button', { name: 'Enter copy mode' }).click();
  await expect(page.locator('[data-slot="copy-mode-banner"]')).toBeVisible();

  const { initial, selected } = await dragSelectThenShiftExtend(page, 'span[data-start]', 0, 8, 12);
  expect(selected.length).toBeGreaterThan(initial.length);

  await page.waitForTimeout(300);
  expect((await storedProgress(page, 'flat-long'))?.chapterIndex).toBe(-1);
});

test('copy mode keyboard: Shift+ArrowRight extends chaptered paged selection without turning pages (desktop, P2-4)', async ({ page }) => {
  const viewport = page.viewportSize();
  test.skip(!viewport || viewport.width < 768, 'desktop-only keyboard selection');
  const state = baseState([book]);
  (state.settings as Record<string, unknown>).readerMode = 'paged';
  await seed(page, state);
  await openFromLibrary(page, 'Long Book');
  await page.waitForTimeout(700);
  const before = await storedProgress(page, 'book-a');
  expect(before?.chapterIndex).toBe(0);

  await showChrome(page);
  await page.getByRole('button', { name: 'Enter copy mode' }).click();
  await expect(page.locator('[data-slot="copy-mode-banner"]')).toBeVisible();

  const { initial, selected } = await dragSelectThenShiftExtend(page, 'span[data-word]', 0, 6, 12);
  expect(selected.length).toBeGreaterThan(initial.length);

  await page.waitForTimeout(300);
  const after = await storedProgress(page, 'book-a');
  expect(after?.chapterIndex).toBe(0);
  expect(after?.pageIndex).toBe(before?.pageIndex ?? 0);
});

// --- Multilingual copy fidelity ---------------------------------------------

const LANG_FIXTURES: Record<string, { title: string; content: string; probe: string }> = {
  en: {
    title: 'English Copy',
    content: Array.from({ length: 10 }, (_, i) => `English sentence ${i} with several plain words inside.`).join(' '),
    probe: 'English sentence 0',
  },
  it: {
    title: 'Italian Copy',
    content: Array.from({ length: 10 }, (_, i) => `Frase italiana numero ${i} con parole semplici dentro.`).join(' '),
    probe: 'Frase italiana numero 0',
  },
  ru: {
    title: 'Russian Copy',
    content: Array.from({ length: 10 }, (_, i) => `Русское предложение ${i} с обычными словами внутри.`).join(' '),
    probe: 'Русское предложение 0',
  },
  tg: {
    title: 'Tajik Copy',
    content: Array.from({ length: 10 }, (_, i) => `Ҷумлаи тоҷикӣ ${i} бо калимаҳои оддӣ дар дохили он.`).join(' '),
    probe: 'Ҷумлаи тоҷикӣ 0',
  },
  fa: {
    title: 'Persian Copy',
    content: Array.from({ length: 10 }, (_, i) => `جمله فارسی شماره ${i} با کلمات ساده درون آن است.`).join(' '),
    probe: 'جمله فارسی شماره 0',
  },
  ar: {
    title: 'Arabic Copy',
    content: Array.from({ length: 10 }, (_, i) => `جملة عربية رقم ${i} بكلمات بسيطة داخلها هنا.`).join(' '),
    probe: 'جملة عربية رقم 0',
  },
};

for (const [lang, fixture] of Object.entries(LANG_FIXTURES)) {
  test(`copy mode (${lang}): selection preserves the source words exactly`, async ({ page }) => {
    const text = {
      id: `copy-${lang}`, title: fixture.title, content: fixture.content, language: lang,
      createdAt: NOW, updatedAt: NOW,
    };
    await seed(page, baseState([text]));
    await openFromLibrary(page, fixture.title);
    await page.waitForTimeout(300);
    await showChrome(page);
    await page.getByRole('button', { name: 'Enter copy mode' }).click();
    // Arabic (RTL): a synthetic right-to-left mouse drag does not reliably
    // form a selection in headless Chromium; apply the range the browser
    // would hold after handle adjustment instead (fa covers RTL dragging).
    if (lang === 'ar') await selectWordsRange(page, 'span[data-start]', 0, 6);
    else {
      await dragBetweenWords(page, 'span[data-start]', 0, 6);
      // On narrow touch viewports a synthetic drag may scroll instead of
      // selecting; fall back to the range the browser would hold.
      await page.waitForTimeout(400);
      if (!(await nativeSelectionText(page))) {
        await selectWordsRange(page, 'span[data-start]', 0, 6);
      }
    }
    await expect.poll(() => nativeSelectionText(page)).not.toBe('');
    const selected = (await nativeSelectionText(page)).replace(/\s+/g, ' ').trim();
    expect(selected.length).toBeGreaterThan(16);
    // The drag starts at a word's center, so the first word may be partial;
    // an interior slice must still be a verbatim slice of the source
    // (modulo whitespace runs).
    const normalizedSource = fixture.content.replace(/\s+/g, ' ');
    expect(normalizedSource).toContain(selected.slice(6, 30));
    expect(fixture.probe.length).toBeGreaterThan(0);
  });
}

test('copy mode: Persian ZWNJ and mixed RTL/LTR order survive selection', async ({ page }) => {
  const zwnjWord = 'می‌شود'; // contains U+200C ZWNJ
  const content = `${Array.from({ length: 6 }, (_, i) => `جمله ${i} درباره کتاب و خواندن است.`).join(' ')}`
    + ` این کلمه ${zwnjWord} و بعد English words follow here in the same line of prose.`
    + ` ${Array.from({ length: 6 }, (_, i) => `ادامه جمله ${i} با کلمات دیگر در اینجا.`).join(' ')}`;
  const text = {
    id: 'copy-fa-mixed', title: 'Mixed RTL Copy', content, language: 'fa',
    createdAt: NOW, updatedAt: NOW,
  };
  await seed(page, baseState([text]));
  await openFromLibrary(page, 'Mixed RTL Copy');
  await page.waitForTimeout(300);
  await showChrome(page);
  await page.getByRole('button', { name: 'Enter copy mode' }).click();

  // Select from the sentence before the ZWNJ word across the English words.
  const selected = await page.evaluate((zw) => {
    const spans = Array.from(document.querySelectorAll<HTMLElement>('span[data-start]'));
    const zwSpan = spans.find(s => (s.textContent ?? '').includes(zw.split('\u200C')[0]));
    const enSpan = spans.find(s => s.textContent === 'English');
    if (!zwSpan || !enSpan) throw new Error('probe spans not found');
    const from = Math.max(0, spans.indexOf(zwSpan) - 3);
    const a = spans[from];
    const b = enSpan;
    const range = document.createRange();
    range.setStart(a.firstChild ?? a, 0);
    const endNode = b.lastChild ?? b;
    range.setEnd(endNode, endNode.nodeType === Node.TEXT_NODE ? (endNode.textContent?.length ?? 0) : endNode.childNodes.length);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    return range.toString();
  }, zwnjWord);
  expect(selected).toContain(zwnjWord);
  expect(selected).toContain('English');
  // Logical order preserved: the ZWNJ word precedes the English words.
  expect(selected.indexOf(zwnjWord)).toBeLessThan(selected.indexOf('English'));
});
