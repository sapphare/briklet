import { expect, test, type Page } from '@playwright/test';
import { isRtlLanguage } from '../../src/lib/rtl.ts';

/**
 * Android reader regression cover (faked Capacitor bridge, no emulator):
 *  - `isRtlLanguage` keeps its exact-match default (`fa-IR` is false);
 *    Android reader call sites opt in by primary subtag, so region-tagged
 *    books (`fa-IR`, `ar-EG`) read right-to-left there;
 *  - Android book search indexes text nodes separately, so the first word
 *    of a paragraph after a heading is found; other platforms keep the
 *    older merged-text index behaviour;
 *  - a fresh Android install starts at lineHeight 1.5 while any saved
 *    preference still wins;
 *  - the reading page opens with chrome hidden and only the quiet position
 *    indicator, a blank tap toggles the one toolbar, and a word tap never does;
 *  - German long compounds and Persian ZWNJ text never overflow the page;
 *  - paged mode (fa-IR and en): every page measured unclipped forward and
 *    back, search jumps both ways land in-viewport, reopen-restore follows
 *    the jump, and the RU paged bottom controls fit 345 without clipping;
 *  - Android RTL only: a ZWNJ-joined word is one token in the flat reader,
 *    the book word-wrapper and the search index (counts/offsets aligned,
 *    stored text and existing annotation keys untouched); web keeps the
 *    old split tokens, and its permanent header gets no Android classes.
 *
 * Limits: headless Chromium with `window.androidBridge` faked; real device
 * hyphenation dictionaries, safe-area insets and Capacitor Back are out of
 * scope here (see Shared/Briklet/android-flow-20261212/READER-QA.md).
 */

const flatEn = 'The harbour was quiet before dawn and the gulls were still asleep on the pilings. '.repeat(40);
const flatDe = 'Die Rechtsschutzversicherungsgesellschaften verhandelten über Donaudampfschifffahrtsgesellschaftskapitäne. '.repeat(20);
const flatFa = 'می\u200Cروم به خانه و کتاب می\u200Cخوانم. امروز ۱۲۳ نفر آمدند و ۴۵۶ کتاب آوردند. ABC 123. '.repeat(20);
// ZWNJ (U+200C) fixture: every sentence has 10 words, of which می‌روم (x2),
// کتاب‌های (x2) and می‌خوانم (x1) are joined by an internal ZWNJ.
const zwnjSentence = 'می\u200Cروم خانه. کتاب\u200Cهای من را می\u200Cخوانم و کتاب\u200Cهای تازه می\u200Cروم. ';
const flatFaZwnj = zwnjSentence.repeat(3);
const zwnjSentenceWords = ['می\u200Cروم', 'خانه', 'کتاب\u200Cهای', 'من', 'را', 'می\u200Cخوانم', 'و', 'کتاب\u200Cهای', 'تازه', 'می\u200Cروم'];
// Edge joins that must NOT merge: a leading ZWNJ, a doubled ZWNJ and a
// trailing ZWNJ are separators; کتاب‌های‌ام joins twice and stays one word.
const flatFaZwnjEdge = '\u200Cخانه می\u200Cروم، کتاب\u200Cهای\u200Cام را می\u200C\u200Cخوانم. خانه\u200C پایان\u200Cمی\u200Cروم امروز';
const flatFaZwnjEdgeWords = ['خانه', 'می\u200Cروم', 'کتاب\u200Cهای\u200Cام', 'را', 'می', 'خوانم', 'خانه', 'پایان\u200Cمی\u200Cروم', 'امروز'];
const bookFaZwnjChapters = [1, 2].map(n => ({
  id: `z${n}`,
  title: `فصل ${n === 1 ? 'یک' : 'دو'}`,
  html: `<h2>فصل ${n === 1 ? 'یک' : 'دو'}</h2><p>${flatFaZwnj}</p>`,
}));
// Trimmed repeats above yield only ~2 pages at 345x740, too few for a
// per-page stride drift to show: these end books repeat ~7 pages deep.
const bookFaEndHtml = `<h2>فصل پایان</h2><p>${flatFa.repeat(3)}</p><p>جمله پایانی یکتایافتنی را می\u200Cخوانم.</p>`;
const bookEnEndHtml = `<h2>Final Chapter</h2><p>${'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu. '.repeat(120)}</p><p>final uniquelastword sentence here.</p>`;
// The first paragraph word sits right after the heading text node: merged
// textContent would fuse نخست + می‌روم and hide the word from search.
const bookFaHeadingFirstHtml = '<h2>فصل نخست</h2><p>می\u200Cروم خانه و بازمی\u200Cگردم.</p>';
const chapterHtml = (n: number, heading: boolean) =>
  `${heading ? `<h2>Chapter ${n}</h2>` : ''}<p>${'Alpha beta gamma delta epsilon zeta eta theta iota kappa. '.repeat(40)}</p>`;
const bookChapters = (heading = true, count = 4) =>
  Array.from({ length: count }, (_, i) => ({ id: `c${i + 1}`, title: `Chapter ${i + 1}`, html: chapterHtml(i + 1, heading) }));

type SeedOptions = {
  uiLocale?: 'en' | 'ru';
  settings?: Record<string, unknown>;
  texts?: unknown[];
  vocabulary?: Record<string, unknown>;
};

const language = (id: string, name: string) => ({ id, name, dictionaryUrlTemplate: `https://example.com/${id}/{word}` });

function seed({ uiLocale = 'en', settings = {}, texts, vocabulary: seedVocabulary }: SeedOptions) {
  return {
    schemaVersion: 2,
    texts: texts ?? [
      { id: 'flat-en', title: 'Flat Harbour', content: flatEn, language: 'en', createdAt: 1, updatedAt: 1 },
      { id: 'flat-fa', title: 'متن فارسی', content: flatFa, language: 'fa', createdAt: 2, updatedAt: 2 },
      { id: 'flat-fa-ir', title: 'فارسی ایران', content: flatFa, language: 'fa-IR', createdAt: 3, updatedAt: 3 },
      { id: 'flat-ar-eg', title: 'عربي مصر', content: flatFa, language: 'ar-EG', createdAt: 4, updatedAt: 4 },
      { id: 'flat-de', title: 'Deutsche Prosa', content: flatDe, language: 'de', createdAt: 5, updatedAt: 5 },
      { id: 'book-en', title: 'Paged Book', content: 'Alpha', language: 'en', format: 'epub', chapters: bookChapters(), createdAt: 6, updatedAt: 6 },
      { id: 'book-fa', title: 'کتاب صفحه‌ای', content: 'متن', language: 'fa', format: 'epub', chapters: [{ id: 'f1', title: 'فصل یک', html: `<h2>فصل یک</h2><p>${flatFa}</p>` }, { id: 'f2', title: 'فصل دو', html: `<h2>فصل دو</h2><p>${flatFa}</p>` }, { id: 'f3', title: 'فصل سه', html: `<h2>فصل سه</h2><p>${flatFa}</p>` }], createdAt: 7, updatedAt: 7 },
      { id: 'book-noheading', title: 'Headingless Book', content: 'Alpha', language: 'en', format: 'epub', chapters: bookChapters(false, 2), createdAt: 8, updatedAt: 8 },
      { id: 'flat-fa-zwnj', title: 'متن نیم‌فاصله', content: flatFaZwnj, language: 'fa-IR', createdAt: 9, updatedAt: 9 },
      { id: 'flat-ar-zwnj', title: 'نص فارسي عربي', content: flatFaZwnj, language: 'ar-EG', createdAt: 10, updatedAt: 10 },
      { id: 'flat-fa-edge', title: 'متن لبه نیم‌فاصله', content: flatFaZwnjEdge, language: 'fa', createdAt: 11, updatedAt: 11 },
      { id: 'book-fa-zwnj', title: 'کتاب نیم‌فاصله', content: 'متن', language: 'fa-IR', format: 'epub', chapters: bookFaZwnjChapters, createdAt: 12, updatedAt: 12 },
      { id: 'book-fa-end', title: 'کتاب پایان یافته', content: 'متن', language: 'fa-IR', format: 'epub', chapters: [{ id: 'e1', title: 'فصل پایان', html: bookFaEndHtml }], createdAt: 13, updatedAt: 13 },
      { id: 'book-en-end', title: 'English Final Book', content: 'Alpha', language: 'en', format: 'epub', chapters: [{ id: 'e1', title: 'Final Chapter', html: bookEnEndHtml }], createdAt: 14, updatedAt: 14 },
      { id: 'book-fa-heading-first', title: 'کتاب نخستین واژه', content: 'متن', language: 'fa-IR', format: 'epub', chapters: [{ id: 'h1', title: 'فصل نخست', html: bookFaHeadingFirstHtml }], createdAt: 15, updatedAt: 15 },
    ],
    vocabulary: seedVocabulary ?? {},
    languages: [
      language('en', 'English'),
      language('fa', 'Persian'),
      language('fa-IR', 'Persian (Iran)'),
      language('ar-EG', 'Arabic (Egypt)'),
      language('de', 'German'),
    ],
    settings: {
      fontSize: 18,
      useBookFont: true,
      readerMode: 'scrolled',
      doubleTapAction: 'ignore',
      ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
      sidebarCollapsed: false,
      hideParentWords: false,
      uiLocale,
      ...settings,
    },
    readingProgress: {},
  };
}

async function boot(page: Page, options: SeedOptions = {}, android = true) {
  await page.addInitScript((blob) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(blob));
    localStorage.setItem('briklet-theme', 'dark');
  }, seed(options));
  if (android) await page.addInitScript(() => { (window as unknown as { androidBridge: object }).androidBridge = {}; });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: options.uiLocale === 'ru' ? 'Библиотека' : 'Library' })).toBeHidden();
  // Library is the second destination in the bottom bar / drawer.
  const width = page.viewportSize()?.width ?? 345;
  if (width < 768) {
    await page.locator('nav.app-bottom-bar').getByRole('button').nth(1).click();
  } else {
    await page.locator('aside').getByRole('button').nth(2).click();
  }
  // Single PageHeader h1 owns the screen title on every width (the shell
  // header carries no page name since Phase 1).
  await expect(page.getByRole('heading', { name: options.uiLocale === 'ru' ? 'Библиотека' : 'Library', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: options.uiLocale === 'ru' ? 'Библиотека' : 'Library' })).toHaveCount(1);
}

async function openText(page: Page, title: string) {
  const card = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: title });
  // Unified library: whole-card stretched button opens the book (no CTA row).
  await card.getByRole('button', { name: `Open book: ${title}` }).click();
  await expect(page.locator('[data-slot="reader-content"], [data-slot="reader-page"]').first()).toBeVisible();
  // Pagination and tap zones are measured after fonts settle; give the reader
  // one layout pass before the test taps coordinates.
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForTimeout(400);
}

/** Parse the paged indicator ("Page x/y · Ch a/b") from the open chrome. */
function parsePagedPos(text: string | null) {
  const m = /Page (\d+)\/(\d+) · Ch (\d+)\/(\d+)/.exec(text ?? '');
  return m ? { page: Number(m[1]), total: Number(m[2]), chapter: Number(m[3]), chapters: Number(m[4]) } : null;
}

async function chromePos(page: Page) {
  return parsePagedPos(await page.locator('[data-slot="reader-chrome-bottom"]').textContent());
}

/** Open the Android paged chrome via the gutter outside the page box. */
async function openPagedChrome(page: Page) {
  // touchscreen.tap needs hasTouch; the desktop project has none, so the
  // paged-touch tests skip there instead of failing on the tap call itself.
  test.skip(test.info().project.name === 'desktop-chromium', 'touchscreen required');
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await page.touchscreen.tap(12, 370);
    await page.waitForTimeout(350);
    if (await page.locator('[data-slot="reader-chrome-bottom"]').count() === 1) return;
  }
  await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toHaveCount(1);
}

/**
 * Measure paged alignment: every word span that intersects the page box must
 * lie fully inside it horizontally (measure, don't assume from a screenshot:
 * an earlier APK shot clipped while a later run looked fine). Also reports
 * the applied slide offset (computed transform tx) against pageIndex*stride
 * using the sheet's style columnWidth + 40px gap.
 */
async function pagedMetrics(page: Page) {
  return page.evaluate(() => {
    const pageBox = document.querySelector('[data-slot="reader-page"]');
    if (!pageBox) return null;
    const sheet = pageBox.firstElementChild;
    if (!sheet) return null;
    const box = pageBox.getBoundingClientRect();
    const visible: { text: string; left: number; right: number; top: number; bottom: number }[] = [];
    let clipped = 0;
    let clippedV = 0;
    const clippedSamples: { text: string; left: number; right: number }[] = [];
    for (const el of Array.from(sheet.querySelectorAll('span[data-word]'))) {
      const r = el.getBoundingClientRect();
      const left = r.left - box.left;
      const right = r.right - box.left;
      const top = r.top - box.top;
      const bottom = r.bottom - box.top;
      if (right <= 0 || left >= box.width || bottom <= 0 || top >= box.height) continue;
      visible.push({ text: el.textContent ?? '', left, right, top, bottom });
      if (left < -1.5 || right > box.width + 1.5) {
        clipped += 1;
        if (clippedSamples.length < 6) clippedSamples.push({ text: el.textContent ?? '', left: Math.round(left * 10) / 10, right: Math.round(right * 10) / 10 });
      }
      if (top < -1.5 || bottom > box.height + 1.5) clippedV += 1;
    }
    const transform = getComputedStyle(sheet).transform;
    const tx = transform === 'none' ? 0 : Number(/matrix\([^,]*,[^,]*,[^,]*,[^,]*,([^,]*),/.exec(transform)?.[1] ?? NaN);
    return {
      pageW: Math.round(box.width * 10) / 10,
      pageH: Math.round(box.height * 10) / 10,
      columnWidth: sheet instanceof HTMLElement ? sheet.style.columnWidth : '',
      tx: Math.round(tx * 10) / 10,
      visibleSpans: visible.length,
      clippedH: clipped,
      clippedV,
      clippedSamples,
      minLeft: visible.length ? Math.round(Math.min(...visible.map(s => s.left)) * 10) / 10 : null,
      maxRight: visible.length ? Math.round(Math.max(...visible.map(s => s.right)) * 10) / 10 : null,
    };
  });
}

/** Wait out the 0.35s page slide, then assert nothing on screen is clipped. */
async function expectPageAligned(page: Page, label: string, pageIndex?: number) {
  await page.waitForTimeout(650);
  // A shared-worktree dev reload can unmount the page box for a frame;
  // give the reader a moment to remount before calling it missing.
  await expect.poll(async () => pagedMetrics(page), { timeout: 5_000 }).not.toBeNull();
  const m = await pagedMetrics(page);
  expect(m!.visibleSpans, `${label}: no visible word spans ${JSON.stringify(m)}`).toBeGreaterThan(0);
  expect(m!.clippedH, `${label}: clipped spans ${JSON.stringify(m)}`).toBe(0);
  if (pageIndex != null) {
    // The slide offset must step by exactly columnWidth+gap per page: the
    // measured inner width (no subtracted border on Android), used
    // consistently for pageCount, transform, search jump and restore.
    const stride = Number.parseFloat(m!.columnWidth) + 40;
    expect(stride, `${label}: bad columnWidth ${JSON.stringify(m)}`).toBeGreaterThan(0);
    expect(Math.abs(m!.tx), `${label}: transform stride ${JSON.stringify(m)}`).toBeCloseTo((pageIndex - 1) * stride, 0);
  }
  return m!;
}

/** Traverse every page of the current chapter forward, then back, measuring each. */
async function traverseAllPages(page: Page, label: string) {
  const chrome = page.locator('[data-slot="reader-chrome-bottom"]');
  const next = chrome.getByRole('button', { name: 'Next', exact: true });
  const prev = chrome.getByRole('button', { name: 'Prev', exact: true });
  let pos = await chromePos(page);
  expect(pos, `${label}: no page indicator`).not.toBeNull();
  expect(pos!.page, label).toBe(1);
  expect(pos!.total, `${label}: traversal needs several pages`).toBeGreaterThanOrEqual(3);
  const total = pos!.total;
  await expectPageAligned(page, `${label} page 1/${total}`, 1);
  while (pos!.page < total) {
    const expected = pos!.page + 1;
    await next.click();
    await expect.poll(async () => (await chromePos(page))?.page, { timeout: 10_000 }).toBe(expected);
    pos = await chromePos(page);
    await expectPageAligned(page, `${label} forward page ${expected}/${total}`, expected);
  }
  while (pos!.page > 1) {
    const expected = pos!.page - 1;
    await prev.click();
    await expect.poll(async () => (await chromePos(page))?.page, { timeout: 10_000 }).toBe(expected);
    pos = await chromePos(page);
    await expectPageAligned(page, `${label} back page ${expected}/${total}`, expected);
  }
  return total;
}

/**
 * Search-jump to a unique end-of-chapter word in paged mode, then leave and
 * reopen: the jump and the restored position must both land, aligned, on
 * the last page (same measured inner width everywhere).
 */
async function searchJumpToLastAndRestore(page: Page, title: string, uniqueWord: string, label: string, shot: string, total: number) {
  const input = await openSearchInReader(page);
  await input.fill(uniqueWord);
  await expect(page.locator('[data-slot="reader-chrome-bottom"]'), `${label}: search count`).toContainText('1 / 1', { timeout: 10_000 });
  // The jump paints the active span, then closing search clears the paint,
  // so measure the landed span while search is still open.
  await expect.poll(async () => page.evaluate(() => document.querySelector('span.search-hit-active')?.textContent ?? null), { timeout: 10_000 }).toContain(uniqueWord);
  await expectPageAligned(page, `${label} search jump to last page`, total);
  const active = await page.evaluate(() => {
    const el = document.querySelector('span.search-hit-active');
    const boxEl = document.querySelector('[data-slot="reader-page"]');
    if (!el || !boxEl) return null;
    const box = boxEl.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return { text: el.textContent ?? '', left: r.left - box.left, right: r.right - box.left, width: box.width };
  });
  expect(active, `${label}: no active search span`).not.toBeNull();
  expect(active!.text, label).toContain(uniqueWord);
  expect(active!.left, `${label}: active span clipped left ${JSON.stringify(active)}`).toBeGreaterThanOrEqual(-1.5);
  expect(active!.right, `${label}: active span clipped right ${JSON.stringify(active)}`).toBeLessThanOrEqual(active!.width + 1.5);
  // Close via Escape, not the button: the paged jump's scrollIntoView can
  // leave the bottom bar outside the viewport, where a click never lands.
  await input.press('Escape');
  await expect.poll(async () => (await chromePos(page))?.page, { timeout: 10_000 }).toBe(total);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await expectPageAligned(page, `${label} search jump settled`, total);
  await page.screenshot({ path: shot });
  await page.getByRole('button', { name: 'Back to library' }).click();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await openText(page, title);
  await expect.poll(
    async () => parsePagedPos(await page.locator('[data-slot="reader-position"]').textContent())?.page,
    { timeout: 10_000 },
  ).toBe(total);
  await expectPageAligned(page, `${label} restored last page`, total);
}

/**
 * Android Brikky lives only inside Display settings (no permanent header
 * button, no offscreen bottom button): the menu entry must be present and
 * fully inside the viewport at phone width.
 */
async function expectBrikkyInDisplaySettings(page: Page) {
  const settingsBtn = page.getByRole('button', { name: 'Display settings' });
  await settingsBtn.click();
  const brikky = page.locator('[data-slot="reader-brikky-menu"] [data-slot="reader-brikky"]');
  await expect(brikky).toBeVisible();
  const box = await brikky.boundingBox();
  expect(box, 'Brikky menu button has no box').not.toBeNull();
  const vw = page.viewportSize()?.width ?? 345;
  expect(box!.x, 'Brikky menu button offscreen left').toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, 'Brikky menu button offscreen right').toBeLessThanOrEqual(vw);
  await settingsBtn.click();
  await expect(brikky).toBeHidden();
}

/** Click Next to the chapter's last page (chrome already open). */
async function gotoLastPage(page: Page, label: string) {
  const chrome = page.locator('[data-slot="reader-chrome-bottom"]');
  const next = chrome.getByRole('button', { name: 'Next', exact: true });
  let pos = await chromePos(page);
  expect(pos, `${label}: no page indicator`).not.toBeNull();
  const total = pos!.total;
  expect(total, `${label}: needs several pages`).toBeGreaterThanOrEqual(3);
  while (pos!.page < total) {
    const expected = pos!.page + 1;
    await next.click();
    await expect.poll(async () => (await chromePos(page))?.page, { timeout: 10_000 }).toBe(expected);
    pos = await chromePos(page);
    await page.waitForTimeout(420);
  }
  return total;
}

/** The bottom search panel must sit fully inside the viewport (no escape below/right). */
async function expectSearchPanelInViewport(page: Page, label: string) {
  const vw = page.viewportSize() ?? { width: 345, height: 740 };
  for (const sel of ['[data-slot="reader-chrome-bottom"]', '.reader-search']) {
    const box = await page.locator(sel).first().boundingBox();
    expect(box, `${label}: ${sel} has no box`).not.toBeNull();
    expect(box!.x, `${label}: ${sel} left of viewport ${JSON.stringify(box)}`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label}: ${sel} right of viewport ${JSON.stringify(box)}`).toBeLessThanOrEqual(vw.width);
    expect(box!.y, `${label}: ${sel} above viewport ${JSON.stringify(box)}`).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height, `${label}: ${sel} below viewport ${JSON.stringify(box)}`).toBeLessThanOrEqual(vw.height);
  }
}

/**
 * Reverse search jump (last page -> first page): the hit must land on page 1
 * aligned and in the viewport (the p8->p1 offscreen-hit defect), the bottom
 * search panel must stay in the viewport, and leave/reopen must restore p1.
 */
async function searchJumpBackToFirst(page: Page, title: string, uniqueWord: string, label: string, shot: string) {
  const input = await openSearchInReader(page);
  await expectSearchPanelInViewport(page, `${label} before jump`);
  await input.fill(uniqueWord);
  await expect(page.locator('[data-slot="reader-chrome-bottom"]'), `${label}: search count`).toContainText('1 / 1', { timeout: 10_000 });
  await expect.poll(async () => page.evaluate(() => document.querySelector('span.search-hit-active')?.textContent ?? null), { timeout: 10_000 }).toContain(uniqueWord);
  await expectPageAligned(page, `${label} reverse jump to first page`, 1);
  await expectSearchPanelInViewport(page, `${label} after jump`);
  const active = await page.evaluate(() => {
    const el = document.querySelector('span.search-hit-active');
    const boxEl = document.querySelector('[data-slot="reader-page"]');
    if (!el || !boxEl) return null;
    const box = boxEl.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return { text: el.textContent ?? '', left: r.left - box.left, right: r.right - box.left, width: box.width, vx: r.left, vy: r.top, vright: r.right, vbottom: r.bottom };
  });
  expect(active, `${label}: no active search span`).not.toBeNull();
  expect(active!.text, label).toContain(uniqueWord);
  expect(active!.left, `${label}: active span clipped left ${JSON.stringify(active)}`).toBeGreaterThanOrEqual(-1.5);
  expect(active!.right, `${label}: active span clipped right ${JSON.stringify(active)}`).toBeLessThanOrEqual(active!.width + 1.5);
  expect(active!.vx, `${label}: hit left of viewport ${JSON.stringify(active)}`).toBeGreaterThanOrEqual(0);
  expect(active!.vy, `${label}: hit above viewport ${JSON.stringify(active)}`).toBeGreaterThanOrEqual(0);
  const vw = page.viewportSize() ?? { width: 345, height: 740 };
  expect(active!.vright, `${label}: hit right of viewport ${JSON.stringify(active)}`).toBeLessThanOrEqual(vw.width);
  expect(active!.vbottom, `${label}: hit below viewport ${JSON.stringify(active)}`).toBeLessThanOrEqual(vw.height);
  await input.press('Escape');
  await expect.poll(async () => (await chromePos(page))?.page, { timeout: 10_000 }).toBe(1);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await expectPageAligned(page, `${label} reverse jump settled`, 1);
  await page.screenshot({ path: shot });
  // Page anchor: leave and reopen must restore page 1, aligned.
  await page.getByRole('button', { name: 'Back to library' }).click();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await openText(page, title);
  await expect.poll(
    async () => parsePagedPos(await page.locator('[data-slot="reader-position"]').textContent())?.page,
    { timeout: 10_000 },
  ).toBe(1);
  await expectPageAligned(page, `${label} restored first page`, 1);
}

async function openSearchInReader(page: Page) {
  await page.getByRole('button', { name: 'Search in text' }).click();
  const input = page.getByPlaceholder('Search in text…');
  await expect(input).toBeVisible();
  return input;
}

// Pre-existing annotations that tokenization/search must never rewrite: a
// normal word entry and a legacy fragment entry from the old split token.
const legacyFaVocab = {
  'خانه_fa-IR': { id: 'v-home', word: 'خانه', translation: 'home', tags: [], status: 'known', language: 'fa-IR', createdAt: 1, updatedAt: 1 },
  'می_fa-IR': { id: 'v-mi', word: 'می', translation: 'legacy fragment', tags: [], status: 'learning-1', language: 'fa-IR', createdAt: 2, updatedAt: 2 },
};

async function savedState(page: Page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}') as {
    texts?: { id: string; content?: string; chapters?: { id: string; html: string }[] }[];
    vocabulary?: Record<string, { word: string; status: string; language: string; translation?: string }>;
  });
}

test.describe('android reader', () => {
  // Other agents run the same dev server and Playwright in this worktree; one
  // retry absorbs their dev-server compile pauses without hiding a real defect
  // (each assertion still runs and is reported on the first attempt).
  test.describe.configure({ retries: 1 });
  test.use({ viewport: { width: 345, height: 740 } });
  // Paged-touch cases drive page.touchscreen.tap, which requires hasTouch;
  // the desktop project has none, so they skip there (mobile/narrow run them).
  test.beforeEach(async () => {
    const title = test.info().title;
    const touchTitles = ['gutter tap', 'mirrors the next direction', 'every page aligned forward and back', 'jump from last page back to first', 'sheet data-word joins ZWNJ', 'RU paged controls'];
    test.skip(test.info().project.name === 'desktop-chromium' && touchTitles.some((t) => title.includes(t)), 'touchscreen required');
  });

  test('isRtlLanguage keeps the exact-match default; region tags count only with opt-in', () => {
    // Historical default: bare ids only, exactly as every non-Android surface sees it.
    expect(isRtlLanguage('fa')).toBe(true);
    expect(isRtlLanguage('ar')).toBe(true);
    expect(isRtlLanguage('fa-IR')).toBe(false);
    expect(isRtlLanguage('ar-EG')).toBe(false);
    expect(isRtlLanguage('fa-Arab')).toBe(false);
    expect(isRtlLanguage('en')).toBe(false);
    // Android reader call sites pass the opt-in: primary subtag decides.
    expect(isRtlLanguage('fa-IR', true)).toBe(true);
    expect(isRtlLanguage('ar-EG', true)).toBe(true);
    expect(isRtlLanguage('ar_EG', true)).toBe(true);
    expect(isRtlLanguage('fa-Arab', true)).toBe(true);
    expect(isRtlLanguage('en-IR', true)).toBe(false);
    expect(isRtlLanguage('fa', true)).toBe(true);
  });

  for (const [label, languageId] of [['plain fa', 'fa'], ['region-tagged fa-IR', 'fa-IR'], ['region-tagged ar-EG', 'ar-EG']] as const) {
    test(`${label} renders right-to-left`, async ({ page }) => {
      await boot(page);
      const title = languageId === 'fa' ? 'متن فارسی' : languageId === 'fa-IR' ? 'فارسی ایران' : 'عربي مصر';
      await openText(page, title);
      const content = page.locator('[data-slot="reader-content"]').first();
      await expect(content).toHaveAttribute('lang', languageId);
      await expect(content).toHaveAttribute('dir', 'rtl');
      const direction = await content.evaluate((el) => getComputedStyle(el).direction);
      expect(direction).toBe('rtl');
    });
  }

  test('fresh Android lineHeight is 1.5', async ({ page }) => {
    await boot(page);
    await openText(page, 'Flat Harbour');
    const lineHeight = await page.locator('[data-slot="reader-content"]').first().evaluate((el) => Number.parseFloat(getComputedStyle(el).lineHeight));
    expect(lineHeight).toBeCloseTo(18 * 1.5, 1);
  });

  test('a saved lineHeight still wins on Android', async ({ page }) => {
    await boot(page, { settings: { lineHeight: 2 } });
    await openText(page, 'Flat Harbour');
    const lineHeight = await page.locator('[data-slot="reader-content"]').first().evaluate((el) => Number.parseFloat(getComputedStyle(el).lineHeight));
    expect(lineHeight).toBeCloseTo(18 * 2, 1);
  });

  /** Tap a coordinate until the chrome reaches the expected count (a dev-server
   *  compile can swallow the first tap while the view re-renders). */
  async function tapForChrome(page: Page, x: number, y: number, count: 0 | 1) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await page.mouse.click(x, y);
      await page.waitForTimeout(250);
      if (await page.locator('[data-slot="reader-chrome-bottom"]').count() === count) return;
    }
  }

  test('chrome starts hidden, a blank tap toggles it, a word tap never does', async ({ page }) => {
    await boot(page);
    await openText(page, 'Flat Harbour');

    await expect(page.locator('[data-slot="reader-chrome-top"]')).toHaveCount(0);
    await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toHaveCount(0);
    await expect(page.locator('[data-slot="reader-position"]')).toBeVisible();

    const scroll = page.locator('[data-slot="reader-scroll"]').first();
    const box = await scroll.boundingBox();
    const blank = { x: box!.x + box!.width - 6, y: box!.y + box!.height - 40 };

    await tapForChrome(page, blank.x, blank.y, 1);
    await expect(page.locator('[data-slot="reader-chrome-top"]')).toHaveCount(1);
    await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toHaveCount(1);

    // Close again from a blank point clear of the toolbar itself.
    await tapForChrome(page, box!.x + box!.width - 4, box!.y + box!.height / 2, 0);
    await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toHaveCount(0);

    const word = page.locator('span[data-start]').nth(6);
    await word.click();
    await page.waitForTimeout(300);
    await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toHaveCount(0);
    await expect(page.locator('[data-slot="reader-chrome-top"]')).toHaveCount(0);
  });

  test('German compounds and Persian ZWNJ fit the phone page', async ({ page }) => {
    await boot(page);
    await openText(page, 'Deutsche Prosa');
    const german = page.locator('[data-slot="reader-content"]').first();
    const g = await german.evaluate((el) => ({
      lang: el.getAttribute('lang'),
      hyphens: getComputedStyle(el).hyphens,
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      selfOverflow: el.scrollWidth - el.clientWidth,
    }));
    expect(g.lang).toBe('de');
    expect(g.hyphens).toBe('auto');
    expect(g.docOverflow).toBeLessThanOrEqual(0);
    expect(g.selfOverflow).toBeLessThanOrEqual(0);

    // Chrome is hidden by default on Android, so Back lives behind one tap.
    const scroll = page.locator('[data-slot="reader-scroll"]').first();
    const box = await scroll.boundingBox();
    await page.mouse.click(box!.x + box!.width - 4, box!.y + box!.height / 2);
    await page.getByRole('button', { name: 'Back to library' }).click();
    await openText(page, 'فارسی ایران');
    const persian = page.locator('[data-slot="reader-content"]').first();
    const p = await persian.evaluate((el) => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      zwnj: (el.textContent ?? '').includes('\u200C'),
    }));
    expect(p.overflow).toBeLessThanOrEqual(0);
    expect(p.zwnj).toBe(true);
  });

  test('paged chapter: gutter tap opens chrome without moving the page; swipe turns it', async ({ page }) => {
    await boot(page, { settings: { readerMode: 'paged' } });
    await openText(page, 'Paged Book');
    await expect(page.locator('[data-slot="reader-position"]')).toContainText('Page 1/');
    await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toHaveCount(0);

    for (let attempt = 0; attempt < 4; attempt += 1) {
      await page.touchscreen.tap(12, 370);
      await page.waitForTimeout(250);
      if (await page.locator('[data-slot="reader-chrome-bottom"]').count() === 1) break;
    }
    await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toHaveCount(1);
    await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toContainText('Page 1/');

    const client = await page.context().newCDPSession(page);
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 300, y: 360 }] });
    for (let i = 1; i <= 8; i += 1) {
      await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 300 - (240 * i) / 8, y: 360 }] });
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toContainText('Page 2/');
  });

  test('RTL paged book mirrors the next direction and keeps the controls inside 360', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 760 });
    await boot(page, { settings: { readerMode: 'paged' } });
    await openText(page, 'کتاب صفحه‌ای');
    await expect(page.locator('[data-slot="reader-position"]')).toContainText('/');

    await page.touchscreen.tap(12, 380);
    await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toHaveCount(1);
    const chrome = page.locator('[data-slot="reader-chrome-bottom"]');
    const box = await chrome.boundingBox();
    expect(Math.round(box!.x)).toBeGreaterThanOrEqual(0);
    expect(Math.round(box!.x + box!.width)).toBeLessThanOrEqual(360);
    for (const button of await chrome.getByRole('button').all()) {
      const b = await button.boundingBox();
      expect(Math.round(b!.x)).toBeGreaterThanOrEqual(0);
      expect(Math.round(b!.x + b!.width)).toBeLessThanOrEqual(360);
    }
    const before = await chrome.textContent();

    const client = await page.context().newCDPSession(page);
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 60, y: 380 }] });
    for (let i = 1; i <= 8; i += 1) {
      await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 60 + (240 * i) / 8, y: 380 }] });
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(async () => (await chrome.textContent()) !== before).toBe(true);
  });

  test('a chapter without an HTML heading shows its title once', async ({ page }) => {
    await boot(page, { settings: { readerMode: 'paged' } });
    await openText(page, 'Headingless Book');
    await expect(page.getByRole('heading', { name: 'Chapter 1', exact: true })).toHaveCount(1);
  });

  test('web reader uses the immersive chrome without Android-only mechanics', async ({ page }) => {
    await boot(page, {}, false);
    await openText(page, 'Flat Harbour');
    // Stage 2: web shares the Android chrome slots, hidden by default with
    // only the quiet position indicator; Android-only surface stays absent.
    const top = page.locator('[data-slot="reader-chrome-top"]');
    // Chrome mounts on reveal (absent while hidden) — hidden either way.
    await expect(top).toBeHidden();
    await expect(page.locator('[data-slot="reader-position"]')).toBeVisible();
    // The .android-reader scoped styles now also serve web geometry;
    // Android-only mechanics (ZWNJ join, touch guard) are asserted by the
    // fa-IR web tests below, not by class absence.
    await page.keyboard.press('Escape');
    await expect(top).toBeVisible();
    await expect(page.getByRole('button', { name: 'Back to library' })).toBeVisible();
  });

  test('Persian paged (fa-IR): every page aligned forward and back, search jump and restore land on the last page', async ({ page }) => {
    test.setTimeout(180_000);
    await boot(page, { settings: { readerMode: 'paged' } });
    await openText(page, 'کتاب پایان یافته');
    await openPagedChrome(page);
    // Android RTL only: the top toolbar mirrors (Back at the right edge).
    const topBar = page.locator('[data-slot="reader-chrome-top"]');
    await expect(topBar).toHaveAttribute('dir', 'rtl');
    expect(await topBar.evaluate(el => getComputedStyle(el).direction)).toBe('rtl');
    const backBox = await page.getByRole('button', { name: 'Back to library' }).boundingBox();
    const titleBox = await topBar.locator('h3').boundingBox();
    expect(backBox!.x + backBox!.width / 2).toBeGreaterThan(titleBox!.x + titleBox!.width / 2);
    await expectBrikkyInDisplaySettings(page);
    const total = await traverseAllPages(page, 'fa-IR paged');
    await searchJumpToLastAndRestore(page, 'کتاب پایان یافته', 'یکتایافتنی', 'fa-IR paged', '../qa-shots/reader-fa-paged-last-345.png', total);
  });

  test('English paged: every page aligned forward and back, search jump and restore land on the last page', async ({ page }) => {
    test.setTimeout(180_000);
    await boot(page, { settings: { readerMode: 'paged' } });
    await openText(page, 'English Final Book');
    await openPagedChrome(page);
    // LTR stays unmirrored.
    const topBarEn = page.locator('[data-slot="reader-chrome-top"]');
    expect(await topBarEn.getAttribute('dir')).not.toBe('rtl');
    expect(await topBarEn.evaluate(el => getComputedStyle(el).direction)).toBe('ltr');
    const total = await traverseAllPages(page, 'en paged');
    await searchJumpToLastAndRestore(page, 'English Final Book', 'uniquelastword', 'en paged', '../qa-shots/reader-en-paged-last-345.png', total);
  });

  for (const [label, title, word, shot] of [
    ['fa-IR paged', 'کتاب پایان یافته', 'فصل', '../qa-shots/reader-fa-paged-first-from-last-345.png'],
    ['en paged', 'English Final Book', 'Chapter', '../qa-shots/reader-en-paged-first-from-last-345.png'],
  ] as const) {
    test(`${label} search: jump from last page back to first lands in viewport and restores`, async ({ page }) => {
      test.setTimeout(180_000);
      await boot(page, { settings: { readerMode: 'paged' } });
      await openText(page, title);
      await openPagedChrome(page);
      await gotoLastPage(page, label);
      await searchJumpBackToFirst(page, title, word, label, shot);
    });
  }

  test('Android fa-IR flat: ZWNJ words are single tokens, search offsets align, stored text and legacy vocab untouched', async ({ page }) => {
    test.setTimeout(120_000);
    await boot(page, { vocabulary: legacyFaVocab });
    await openText(page, 'متن نیم‌فاصله');
    const words = page.locator('[data-slot="reader-content"] span[data-start]');
    const texts = await words.evaluateAll(els => els.map(el => el.textContent ?? ''));
    expect(texts.slice(0, 10)).toEqual(zwnjSentenceWords);
    expect(texts).toHaveLength(30);
    expect(texts.filter(w => w === 'می\u200Cروم')).toHaveLength(6);
    expect(texts.filter(w => w === 'کتاب\u200Cهای')).toHaveLength(6);
    expect(texts.filter(w => w === 'می\u200Cخوانم')).toHaveLength(3);
    expect(texts.filter(w => ['می', 'روم', 'کتاب', 'های', 'خوانم'].includes(w))).toEqual([]);

    const scroll = page.locator('[data-slot="reader-scroll"]').first();
    const box = await scroll.boundingBox();
    await tapForChrome(page, box!.x + box!.width - 4, box!.y + box!.height / 2, 1);
    const input = await openSearchInReader(page);
    const header = page.locator('[data-slot="reader-chrome-top"]');
    const hits = () => page.locator('span[data-start].search-hit').evaluateAll(els => els.map(el => ({ text: el.textContent ?? '', start: el.getAttribute('data-start') })));

    await input.fill('می\u200Cروم');
    await expect(header).toContainText('1 / 6');
    expect(await hits()).toHaveLength(6);
    expect((await hits()).every(h => h.text === 'می\u200Cروم')).toBe(true);

    // خانه is the word right after the joined token: token index 2 (not 3)
    // proves the flat token stream and the search index share one tokenization.
    await input.fill('خانه');
    await expect(header).toContainText('1 / 3');
    expect(await hits()).toHaveLength(3);
    expect((await hits())[0]).toEqual({ text: 'خانه', start: '2' });

    await input.fill('کتاب\u200Cهای');
    await expect(header).toContainText('1 / 6');
    // Non-word runs merge ('. ' is one token), so کتاب‌های follows at index 4.
    expect((await hits())[0]).toEqual({ text: 'کتاب\u200Cهای', start: '4' });

    await input.fill('می\u200Cخوانم');
    await expect(header).toContainText('1 / 3');
    await page.getByRole('button', { name: 'Close search' }).click();

    // Nothing above may rewrite the stored text or the existing annotations.
    let state = await savedState(page);
    expect(state.texts?.find(t => t.id === 'flat-fa-zwnj')?.content).toBe(flatFaZwnj);
    expect(state.vocabulary?.['خانه_fa-IR']).toEqual(legacyFaVocab['خانه_fa-IR']);
    expect(state.vocabulary?.['می_fa-IR']).toEqual(legacyFaVocab['می_fa-IR']);

    // Saving the tapped joined word creates ONE entry under the joined key;
    // the legacy entries stay exactly as they were.
    await page.locator('span[data-start]', { hasText: 'می\u200Cروم' }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect.poll(async () => (await page.locator('[data-slot="reader-content"] span[data-start]').filter({ hasText: 'می\u200Cروم' }).count())).toBeGreaterThan(0);
    await dialog.getByRole('button', { name: 'Learning', exact: true }).click();
    await dialog.getByPlaceholder('Enter translation...').fill('go');
    await dialog.getByRole('button', { name: 'Save Annotation' }).click();
    await expect.poll(async () => {
      const e = (await savedState(page)).vocabulary?.['می\u200Cروم_fa-IR'];
      return e ? { word: e.word, translation: e.translation, status: e.status, language: e.language } : null;
    }).toEqual({ word: 'می\u200Cروم', translation: 'go', status: 'learning-2', language: 'fa-IR' });
    state = await savedState(page);
    expect(state.vocabulary?.['خانه_fa-IR']).toEqual(legacyFaVocab['خانه_fa-IR']);
    expect(state.vocabulary?.['می_fa-IR']).toEqual(legacyFaVocab['می_fa-IR']);
    expect(state.texts?.find(t => t.id === 'flat-fa-zwnj')?.content).toBe(flatFaZwnj);
  });

  test('Android ar-EG flat joins ZWNJ too, and leading/doubled/trailing ZWNJ never joins', async ({ page }) => {
    test.setTimeout(120_000);
    await boot(page);
    await openText(page, 'نص فارسي عربي');
    const words = page.locator('[data-slot="reader-content"] span[data-start]');
    const texts = await words.evaluateAll(els => els.map(el => el.textContent ?? ''));
    expect(texts.slice(0, 10)).toEqual(zwnjSentenceWords);

    const scroll = page.locator('[data-slot="reader-scroll"]').first();
    const box = await scroll.boundingBox();
    await tapForChrome(page, box!.x + box!.width - 4, box!.y + box!.height / 2, 1);
    const input = await openSearchInReader(page);
    await input.fill('می\u200Cخوانم');
    await expect(page.locator('[data-slot="reader-chrome-top"]')).toContainText('1 / 3');
    await page.getByRole('button', { name: 'Close search' }).click();
    await expectBrikkyInDisplaySettings(page);
    await page.getByRole('button', { name: 'Back to library' }).click();
    await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();

    await openText(page, 'متن لبه نیم‌فاصله');
    const edgeTexts = await page.locator('[data-slot="reader-content"] span[data-start]').evaluateAll(els => els.map(el => el.textContent ?? ''));
    expect(edgeTexts).toEqual(flatFaZwnjEdgeWords);
  });

  test('web fa-IR flat keeps the old split tokens (join is Android-only, default off)', async ({ page }) => {
    test.setTimeout(120_000);
    await boot(page, {}, false);
    await openText(page, 'متن نیم‌فاصله');
    const texts = await page.locator('[data-slot="reader-content"] span[data-start]').evaluateAll(els => els.map(el => el.textContent ?? ''));
    expect(texts.slice(0, 10)).toEqual(['می', 'روم', 'خانه', 'کتاب', 'های', 'من', 'را', 'می', 'خوانم', 'و']);
    expect(texts).not.toContain('می\u200Cروم');
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-slot="reader-chrome-top"]')).toBeVisible();
    const input = await openSearchInReader(page);
    await input.fill('می\u200Cروم');
    await expect(page.locator('[data-slot="reader-chrome-top"]')).toContainText('0 / 0');
    await expect(page.locator('span[data-start].search-hit')).toHaveCount(0);
  });

  test('Android fa-IR book (scrolled): data-word joins ZWNJ, search index aligns with DOM, stored chapter unchanged', async ({ page }) => {
    test.setTimeout(120_000);
    await boot(page, { vocabulary: legacyFaVocab });
    await openText(page, 'کتاب نیم‌فاصله');
    const spans = page.locator('[data-slot="reader-content"] span[data-word]');
    const texts = await spans.evaluateAll(els => els.map(el => el.textContent ?? ''));
    expect(texts.slice(0, 12)).toEqual(['فصل', 'یک', ...zwnjSentenceWords]);
    expect(texts.filter(w => w === 'می\u200Cروم')).toHaveLength(6);
    expect(texts.filter(w => w === 'کتاب\u200Cهای')).toHaveLength(6);
    expect(texts.filter(w => w === 'می\u200Cخوانم')).toHaveLength(3);
    expect(texts.filter(w => ['می', 'روم', 'کتاب', 'های', 'خوانم'].includes(w))).toEqual([]);
    const joined = page.locator('span[data-word="می\u200Cروم"]');
    await expect(joined).toHaveCount(6);
    expect(await joined.first().getAttribute('data-display')).toBe('می\u200Cروم');

    // Blank tap target: the content padding above the heading (a tap on
    // prose words must never toggle, and the area below the short chapter
    // sits outside the content handlers).
    const contentBox = await page.locator('[data-slot="reader-content"]').first().boundingBox();
    await tapForChrome(page, contentBox!.x + contentBox!.width / 2, contentBox!.y + 8, 1);
    const input = await openSearchInReader(page);
    const chrome = page.locator('[data-slot="reader-chrome-bottom"]');
    const activeInfo = () => page.evaluate(() => {
      const all = Array.from(document.querySelectorAll('[data-slot="reader-content"] span[data-word]'));
      const active = Array.from(document.querySelectorAll('[data-slot="reader-content"] span.search-hit-active'));
      return { texts: active.map(el => el.textContent ?? ''), positions: active.map(el => all.indexOf(el)) };
    });

    // Multi-word query across the joined word: 3 hits per chapter, 6 in the book.
    await input.fill('می\u200Cروم خانه');
    await expect(chrome).toContainText('1 / 6');
    const multi = await activeInfo();
    expect(multi.texts).toEqual(['می\u200Cروم', 'خانه']);
    expect(multi.positions[1]).toBe(multi.positions[0] + 1);
    const mountedHits = await page.locator('[data-slot="reader-content"] span.search-hit').evaluateAll(els => els.map(el => el.textContent ?? ''));
    expect(mountedHits).toHaveLength(6);

    await input.fill('کتاب\u200Cهای');
    await expect(chrome).toContainText('1 / 12');
    expect((await activeInfo()).texts).toEqual(['کتاب\u200Cهای']);
    expect(await page.locator('[data-slot="reader-content"] span.search-hit')).toHaveCount(6);

    const state = await savedState(page);
    expect(state.texts?.find(t => t.id === 'book-fa-zwnj')?.chapters?.[0]?.html).toBe(bookFaZwnjChapters[0].html);
    expect(state.vocabulary?.['خانه_fa-IR']).toEqual(legacyFaVocab['خانه_fa-IR']);
    expect(state.vocabulary?.['می_fa-IR']).toEqual(legacyFaVocab['می_fa-IR']);
  });

  test('Android fa-IR book: first paragraph word after a heading is found and highlighted', async ({ page }) => {
    test.setTimeout(120_000);
    await boot(page);
    await openText(page, 'کتاب نخستین واژه');
    const texts = await page.locator('[data-slot="reader-content"] span[data-word]').evaluateAll(els => els.map(el => el.textContent ?? ''));
    expect(texts.slice(0, 3)).toEqual(['فصل', 'نخست', 'می\u200Cروم']);
    // Blank tap target: content padding above the heading (see scrolled test).
    const contentBox = await page.locator('[data-slot="reader-content"]').first().boundingBox();
    await tapForChrome(page, contentBox!.x + contentBox!.width / 2, contentBox!.y + 8, 1);
    const input = await openSearchInReader(page);
    await input.fill('می\u200Cروم');
    await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toContainText('1 / 1', { timeout: 10_000 });
    const active = await page.evaluate(() => {
      const all = Array.from(document.querySelectorAll('[data-slot="reader-content"] span[data-word]'));
      const hits = Array.from(document.querySelectorAll('[data-slot="reader-content"] span.search-hit-active'));
      return { texts: hits.map(el => el.textContent ?? ''), positions: hits.map(el => all.indexOf(el)) };
    });
    expect(active.texts).toEqual(['می\u200Cروم']);
    expect(active.positions).toEqual([2]);
    await expect(page.locator('[data-slot="reader-content"] span.search-hit')).toHaveCount(1);
    await page.screenshot({ path: '../qa-shots/reader-fa-heading-first-345.png' });
  });

  test('non-Android fa-IR book: exact-match default and merged heading/paragraph index unchanged', async ({ page }) => {
    test.setTimeout(120_000);
    await boot(page, {}, false);
    await openText(page, 'کتاب نخستین واژه');
    const content = page.locator('[data-slot="reader-content"]').first();
    await expect(content).toHaveAttribute('lang', 'fa-IR');
    expect(await content.getAttribute('dir')).not.toBe('rtl');
    expect(await content.evaluate(el => getComputedStyle(el).direction)).toBe('ltr');
    const texts = await page.locator('[data-slot="reader-content"] span[data-word]').evaluateAll(els => els.map(el => el.textContent ?? ''));
    expect(texts).toEqual(['فصل', 'نخست', 'می', 'روم', 'خانه', 'و', 'بازمی', 'گردم']);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-slot="reader-chrome-top"]')).toBeVisible();
    const input = await openSearchInReader(page);
    await input.fill('می\u200Cروم');
    await expect(page.locator('.reader-search')).toContainText('0 / 0', { timeout: 10_000 });
    await expect(page.locator('span[data-word].search-hit')).toHaveCount(0);
  });

  test('Android fa-IR book (paged): sheet data-word joins ZWNJ and the cross-chapter index counts every chapter', async ({ page }) => {
    test.setTimeout(120_000);
    await boot(page, { settings: { readerMode: 'paged' } });
    await openText(page, 'کتاب نیم‌فاصله');
    const joined = page.locator('[data-slot="reader-page"] span[data-word="می\u200Cروم"]');
    await expect(joined).toHaveCount(6);
    const texts = await page.locator('[data-slot="reader-page"] span[data-word]').evaluateAll(els => els.map(el => el.textContent ?? ''));
    expect(texts.filter(w => ['می', 'روم', 'کتاب', 'های', 'خوانم'].includes(w))).toEqual([]);
    await openPagedChrome(page);
    const input = await openSearchInReader(page);
    await input.fill('کتاب\u200Cهای');
    await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toContainText('1 / 12');
    const activeTexts = await page.locator('[data-slot="reader-page"] span.search-hit-active').evaluateAll(els => els.map(el => el.textContent ?? ''));
    expect(activeTexts).toEqual(['کتاب\u200Cهای']);
    await expect(page.locator('[data-slot="reader-page"] span.search-hit')).toHaveCount(6);
    await page.screenshot({ path: '../qa-shots/reader-fa-zwnj-book-paged-345.png' });
  });

  test('RU paged controls at 345: bottom bar buttons fit without clipping or overlap', async ({ page }) => {
    test.setTimeout(120_000);
    await boot(page, { uiLocale: 'ru', settings: { readerMode: 'paged' } });
    await openText(page, 'Paged Book');
    await openPagedChrome(page);
    const report = await page.evaluate(() => {
      const bar = document.querySelector('[data-slot="reader-chrome-bottom"]');
      if (!bar) return null;
      const btns = Array.from(bar.querySelectorAll('button')).map(b => {
        const r = b.getBoundingClientRect();
        return {
          label: (b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 40),
          x: r.x, y: r.y, right: r.right, bottom: r.bottom, h: r.height,
          clippedX: b.scrollWidth > b.clientWidth + 1,
        };
      });
      return { vw: window.innerWidth, vh: window.innerHeight, btns };
    });
    expect(report, 'RU paged bottom bar missing').not.toBeNull();
    expect(report!.btns.length, `RU bottom buttons ${JSON.stringify(report!.btns)}`).toBeGreaterThanOrEqual(3);
    for (const b of report!.btns) {
      expect(b.x, `${b.label}: left of viewport ${JSON.stringify(b)}`).toBeGreaterThanOrEqual(0);
      expect(b.right, `${b.label}: right of viewport ${JSON.stringify(b)}`).toBeLessThanOrEqual(report!.vw);
      expect(b.y, `${b.label}: above viewport ${JSON.stringify(b)}`).toBeGreaterThanOrEqual(0);
      expect(b.bottom, `${b.label}: below viewport ${JSON.stringify(b)}`).toBeLessThanOrEqual(report!.vh);
      expect(b.h, `${b.label}: below 44px ${JSON.stringify(b)}`).toBeGreaterThanOrEqual(44);
      expect(b.clippedX, `${b.label}: text clipped horizontally ${JSON.stringify(b)}`).toBe(false);
    }
    const sorted = [...report!.btns].sort((a, b) => a.x - b.x);
    for (let i = 1; i < sorted.length; i += 1) {
      expect(sorted[i].x, `${sorted[i].label}: overlaps previous button ${JSON.stringify(sorted)}`).toBeGreaterThanOrEqual(sorted[i - 1].right - 1);
    }
    await page.screenshot({ path: '../qa-shots/reader-ru-paged-controls-345.png' });
  });

  async function cdpDragStatusArc(
    page: Page,
    client: Awaited<ReturnType<ReturnType<Page['context']>['newCDPSession']>>,
    start: { x: number; y: number },
    delta: { dx: number; dy: number },
    expectedLabel: string,
  ) {
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: start.x, y: start.y, id: 1 }],
    });
    const arc = page.locator('[data-slot="word-status-arc"]');
    await expect(arc).toBeVisible();
    for (let i = 1; i <= 6; i += 1) {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{
          x: Math.round(start.x + (delta.dx * i) / 6),
          y: Math.round(start.y + (delta.dy * i) / 6),
          id: 1,
        }],
      });
      await page.waitForTimeout(20);
    }
    await expect(arc.locator('[data-slot="status-arc-label"]')).toHaveText(expectedLabel);
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await expect(arc).toBeHidden();
  }

  test('CDP touch long-press + drag saves status in paged, scrolled and flat readers without toggling chrome', async ({ page }) => {
    test.skip(test.info().project.name === 'desktop-chromium', 'touch gesture');
    test.setTimeout(120_000);

    // 1. Paged book reader: drag DOWN (Familiar), RIGHT (Ignore), UP-RIGHT (Known)
    await boot(page, { settings: { readerMode: 'paged' } });
    await openText(page, 'Paged Book');
    const client = await page.context().newCDPSession(page);

    const pagedWord = await page.evaluate(() => {
      const sp = Array.from(document.querySelectorAll('.android-reader-prose span[data-word]')).find((el) => {
        const r = el.getBoundingClientRect();
        return el.getClientRects().length === 1 && r.left > 80 && r.right < 260 && r.top > 120 && r.bottom < 420 && (el.textContent?.length ?? 0) > 4;
      });
      if (!sp) return null;
      const r = sp.getBoundingClientRect();
      return { word: sp.getAttribute('data-word')!, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    });
    expect(pagedWord).not.toBeNull();

    await cdpDragStatusArc(page, client, pagedWord!, { dx: 0, dy: 62 }, 'Familiar');
    await expect.poll(async () => (await savedState(page)).vocabulary?.[`${pagedWord!.word}_en`]?.status).toBe('learning-1');
    await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toHaveCount(0);

    await cdpDragStatusArc(page, client, pagedWord!, { dx: 59, dy: 19 }, 'Ignore');
    await expect.poll(async () => (await savedState(page)).vocabulary?.[`${pagedWord!.word}_en`]?.status).toBe('ignore');
    await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toHaveCount(0);

    await cdpDragStatusArc(page, client, pagedWord!, { dx: 36, dy: -50 }, 'Known');
    await expect.poll(async () => (await savedState(page)).vocabulary?.[`${pagedWord!.word}_en`]?.status).toBe('known');
    await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toHaveCount(0);

    // A single blank-margin tap right after a dragged long-press must still toggle chrome (suppressClickRef not stuck).
    await page.touchscreen.tap(12, 370);
    await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toHaveCount(1);

    // 2. Scrolled book reader
    await boot(page, { settings: { readerMode: 'scrolled' } });
    await openText(page, 'Paged Book');
    const scrolledWord = await page.evaluate(() => {
      const sp = Array.from(document.querySelectorAll('.android-reader-prose span[data-word]')).find((el) => {
        const r = el.getBoundingClientRect();
        return el.getClientRects().length === 1 && r.left > 80 && r.right < 260 && r.top > 120 && r.bottom < 420 && (el.textContent?.length ?? 0) > 4;
      });
      if (!sp) return null;
      const r = sp.getBoundingClientRect();
      return { word: sp.getAttribute('data-word')!, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    });
    expect(scrolledWord).not.toBeNull();
    await cdpDragStatusArc(page, client, scrolledWord!, { dx: 0, dy: 62 }, 'Familiar');
    await expect.poll(async () => (await savedState(page)).vocabulary?.[`${scrolledWord!.word}_en`]?.status).toBe('learning-1');
    await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toHaveCount(0);

    // 3. Flat reader
    await boot(page, { settings: { readerMode: 'scrolled' } });
    await openText(page, 'Flat Harbour');
    const flatWord = await page.evaluate(() => {
      const sp = Array.from(document.querySelectorAll('.android-reader-prose span[data-start]')).find((el) => {
        const r = el.getBoundingClientRect();
        return el.getClientRects().length === 1 && r.left > 80 && r.right < 260 && r.top > 120 && r.bottom < 420 && (el.textContent?.length ?? 0) > 4;
      });
      if (!sp) return null;
      const r = sp.getBoundingClientRect();
      return { word: (sp.textContent ?? '').toLowerCase(), x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    });
    expect(flatWord).not.toBeNull();
    await cdpDragStatusArc(page, client, flatWord!, { dx: 0, dy: 62 }, 'Familiar');
    await expect.poll(async () => (await savedState(page)).vocabulary?.[`${flatWord!.word}_en`]?.status).toBe('learning-1');
    await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toHaveCount(0);

    await page.touchscreen.tap(12, 370);
    await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toHaveCount(1);
  });

  test('hyphenated / line-split word anchors status arc to pressed fragment and drags to grade', async ({ page }) => {
    test.skip(test.info().project.name === 'desktop-chromium', 'touch gesture');
    test.setTimeout(120_000);

    const deBookHtml = `<p>${'Die Rechtsschutzversicherungsgesellschaften verhandelten über Donaudampfschifffahrtsgesellschaftskapitäne und Verantwortungsbewusstsein. '.repeat(6)}</p>`;
    await boot(page, {
      settings: { readerMode: 'paged', lineHeight: 1.5 },
      texts: [{
        id: 'de-split-book',
        title: 'German Split Book',
        content: 'Rechtsschutzversicherungsgesellschaften',
        language: 'de',
        format: 'epub',
        chapters: [{ id: 'ch1', title: 'Kapitel 1', html: deBookHtml }],
        createdAt: 1,
        updatedAt: 1,
      }],
    });
    await openText(page, 'German Split Book');
    const client = await page.context().newCDPSession(page);

    const splitWords = await page.evaluate(() => {
      const out: {
        word: string;
        bb: { left: number; width: number };
        rects: { left: number; top: number; right: number; bottom: number; width: number; height: number }[];
      }[] = [];
      for (const sp of document.querySelectorAll('.android-reader-prose span[data-word]')) {
        const rects = Array.from(sp.getClientRects())
          .filter((r) => r.width > 0.5 && r.height > 0.5)
          .map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }));
        const bb = sp.getBoundingClientRect();
        if (rects.length >= 2 && bb.left >= 0 && bb.right <= window.innerWidth && bb.top >= 60 && bb.bottom <= window.innerHeight - 100) {
          out.push({ word: sp.getAttribute('data-word')!, bb: { left: bb.left, width: bb.width }, rects });
        }
      }
      return out;
    });
    expect(splitWords.length).toBeGreaterThanOrEqual(2);

    const first = splitWords.find((w) => w.bb.width > w.rects[0].width + 40) ?? splitWords[0];
    const f0 = first.rects[0];
    const f1 = first.rects[1];
    expect(first.bb.width).toBeGreaterThan(f0.width + 40);

    const f0Center = { x: Math.round((f0.left + f0.right) / 2), y: Math.round((f0.top + f0.bottom) / 2) };
    // Press the first fragment (right edge of line 1): highlight stays on frag 0, sibling gets frag 1, NOT full-width union box.
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: f0Center.x, y: f0Center.y, id: 1 }],
    });
    const arc = page.locator('[data-slot="word-status-arc"]');
    await expect(arc).toBeVisible();
    const hlBox = await page.locator('[data-slot="status-arc-word"]').boundingBox();
    const fragBox = await page.locator('[data-slot="status-arc-word-fragment"]').first().boundingBox();
    expect(hlBox).not.toBeNull();
    expect(fragBox).not.toBeNull();
    expect(hlBox!.width).toBeLessThan(first.bb.width - 30);
    expect(Math.abs(hlBox!.x - (f0.left - 2))).toBeLessThanOrEqual(3);
    expect(Math.abs(fragBox!.x - (f1.left - 2))).toBeLessThanOrEqual(3);

    const famChip = (await arc.getByRole('menuitemradio', { name: 'Familiar' }).locator('[data-slot="status-arc-chip"]').boundingBox())!;
    const famTarget = { x: famChip.x + famChip.width / 2, y: famChip.y + famChip.height / 2 };
    for (let i = 1; i <= 6; i += 1) {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{
          x: Math.round(f0Center.x + ((famTarget.x - f0Center.x) * i) / 6),
          y: Math.round(f0Center.y + ((famTarget.y - f0Center.y) * i) / 6),
          id: 1,
        }],
      });
      await page.waitForTimeout(20);
    }
    await expect(arc.locator('[data-slot="status-arc-label"]')).toHaveText('Familiar');
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(arc).toBeHidden();
    await expect.poll(async () => (await savedState(page)).vocabulary?.[`${first.word}_de`]?.status).toBe('learning-1');

    // Press the second fragment (left edge of line 2) on a distinct split word and drag right to Ignore.
    const second = splitWords.find((w) => w.word !== first.word && w.bb.width > w.rects[1].width + 40) ?? splitWords[1];
    const s0 = second.rects[0];
    const s1 = second.rects[1];
    const s1Center = { x: Math.round((s1.left + s1.right) / 2), y: Math.round((s1.top + s1.bottom) / 2) };
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: s1Center.x, y: s1Center.y, id: 1 }],
    });
    await expect(arc).toBeVisible();
    const hl2 = await page.locator('[data-slot="status-arc-word"]').boundingBox();
    const frag2 = await page.locator('[data-slot="status-arc-word-fragment"]').first().boundingBox();
    expect(hl2!.width).toBeLessThan(second.bb.width - 30);
    expect(Math.abs(hl2!.x - (s1.left - 2))).toBeLessThanOrEqual(3);
    expect(Math.abs(frag2!.x - (s0.left - 2))).toBeLessThanOrEqual(3);

    const ignChip = (await arc.getByRole('menuitemradio', { name: 'Ignore' }).locator('[data-slot="status-arc-chip"]').boundingBox())!;
    const ignTarget = { x: ignChip.x + ignChip.width / 2, y: ignChip.y + ignChip.height / 2 };
    for (let i = 1; i <= 6; i += 1) {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{
          x: Math.round(s1Center.x + ((ignTarget.x - s1Center.x) * i) / 6),
          y: Math.round(s1Center.y + ((ignTarget.y - s1Center.y) * i) / 6),
          id: 1,
        }],
      });
      await page.waitForTimeout(20);
    }
    await expect(arc.locator('[data-slot="status-arc-label"]')).toHaveText('Ignore');
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(arc).toBeHidden();
    await expect.poll(async () => (await savedState(page)).vocabulary?.[`${second.word}_de`]?.status).toBe('ignore');
  });

  test('touch contextmenu never marks a word known; desktop mouse right-click still marks known', async ({ page }) => {
    if (test.info().project.name === 'desktop-chromium') {
      await boot(page, {}, false);
      await openText(page, 'Flat Harbour');
      const word = page.locator('span[data-start]', { hasText: 'harbour' }).first();
      await word.click({ button: 'right' });
      await expect.poll(async () => (await savedState(page)).vocabulary?.harbour_en?.status).toBe('known');
      return;
    }

    await boot(page, { settings: { readerMode: 'paged' } });
    await openText(page, 'Paged Book');
    const bookWord = page.locator('.android-reader-prose span[data-word="alpha"]').first();
    await bookWord.evaluate((el) => {
      el.dispatchEvent(new Event('touchstart', { bubbles: true }));
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    await page.waitForTimeout(600);
    expect((await savedState(page)).vocabulary?.alpha_en).toBeUndefined();

    await boot(page, { settings: { readerMode: 'scrolled' } });
    await openText(page, 'Flat Harbour');
    const flatWord = page.locator('.android-reader-prose span[data-start]', { hasText: 'harbour' }).first();
    await flatWord.evaluate((el) => {
      el.dispatchEvent(new Event('touchstart', { bubbles: true }));
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    await page.waitForTimeout(600);
    expect((await savedState(page)).vocabulary?.harbour_en).toBeUndefined();
  });
});
