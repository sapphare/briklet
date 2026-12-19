import { expect, test, type Page } from '@playwright/test';

/**
 * Immersive reader on web/PC + mobile browser (stage 2 of
 * briklet-1213-row-reader): opens chrome-free with only a quiet position
 * indicator; a click/tap on blank margin or page toggles the overlay
 * controls without reflowing the prose; keyboard access reaches the
 * hidden controls and exit; word taps never toggle; chapter headings
 * render once. Android native behavior is covered by mobile-reader /
 * android-reader specs and must stay unchanged.
 */

const longContent = Array.from({ length: 200 }, (_, i) =>
  i === 99
    ? 'Sentence 100 alpha beta gamma delta epsilon zeta eta uniquelastword.'
    : `Sentence ${i + 1} alpha beta gamma delta epsilon zeta eta theta.`).join(' ');

function makeState(readerMode: string) {
  return {
    schemaVersion: 2,
    texts: [{
      id: 'immersive-flat',
      title: 'Immersive Flat Test',
      content: longContent,
      language: 'en',
      createdAt: 1,
      updatedAt: 1,
    }, {
      id: 'immersive-book',
      title: 'Immersive Book Test',
      content: 'Alpha beta gamma delta.',
      language: 'en',
      format: 'epub',
      chapters: [
        { id: 'chapter-1', title: 'First Chapter', html: '<p>Alpha beta gamma delta one.</p>' },
        { id: 'chapter-2', title: 'Second Chapter', html: '<p>Alpha beta gamma delta two.</p>' },
      ],
      createdAt: 2,
      updatedAt: 2,
    }],
    vocabulary: {},
    languages: [{ id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' }],
    settings: {
      fontSize: 18, lineHeight: 1.6, useBookFont: true, readerMode,
      doubleTapAction: 'ignore',
      ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
      sidebarCollapsed: false, hideParentWords: false, uiLocale: 'en',
    },
    readingProgress: {},
  };
}

async function bootReader(page: Page, title: string, readerMode = 'scrolled') {
  await page.addInitScript((s) => {
    if (sessionStorage.getItem('briklet-seeded') === '1') return;
    sessionStorage.setItem('briklet-seeded', '1');
    localStorage.setItem('briklet_app_state', JSON.stringify(s));
    localStorage.setItem('briklet-theme', 'light');
  }, makeState(readerMode));
  await page.goto('/');
  const width = page.viewportSize()?.width ?? 1280;
  if (width < 768) await page.locator('nav.app-bottom-bar').getByRole('button').nth(1).click();
  else await page.locator('aside').getByRole('button', { name: 'Library' }).click();
  const card = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: title });
  await card.getByRole('button', { name: `Open book: ${title}` }).click();
  // Flat spans are data-start; chaptered prose spans are data-word.
  await expect(page.locator('span[data-start], span[data-word]').first()).toBeVisible();
}

const chromeTop = (page: Page) => page.locator('[data-slot="reader-chrome-top"]');
const chromeBottom = (page: Page) => page.locator('[data-slot="reader-chrome-bottom"]');

async function firstWordRect(page: Page) {
  // Wait for webfont settle: rects drift ~7px between first paint and
  // fonts.ready even with no toggle, which would fake a reflow.
  await page.evaluate(() => document.fonts.ready);
  const word = page.locator('span[data-start], span[data-word]').first();
  let prev = await word.boundingBox();
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(200);
    const next = await word.boundingBox();
    if (next && prev && Math.abs(next.x - prev.x) < 0.5 && Math.abs(next.y - prev.y) < 0.5) return next;
    prev = next;
  }
  return prev;
}

async function tapBlankMargin(page: Page) {
  const vp = page.viewportSize() ?? { width: 1280, height: 800 };
  // Desktop: x=8 is the app sidebar; the blank margin lives inside main,
  // left of the centered 46rem column. Phones: the page edge is margin.
  const x = vp.width >= 768 ? 300 : 8;
  await page.mouse.click(x, Math.floor(vp.height / 2));
}

test('opens chrome-free with only the quiet position indicator', async ({ page }) => {
  await bootReader(page, 'Immersive Flat Test');
  await expect(chromeTop(page)).toBeHidden();
  await expect(chromeBottom(page)).toBeHidden();
  await expect(page.locator('[data-slot="reader-position"]')).toBeVisible();
});

test('blank margin tap toggles overlay controls without reflowing prose', async ({ page }) => {
  await bootReader(page, 'Immersive Flat Test', 'paged');
  const before = await firstWordRect(page);
  const positionBefore = await page.locator('[data-slot="reader-position"]').innerText();
  await tapBlankMargin(page);
  await expect(chromeTop(page)).toBeVisible();
  const after = await firstWordRect(page);
  expect(Math.abs((after?.x ?? 0) - (before?.x ?? 0)), 'first word x must not move when chrome appears').toBeLessThanOrEqual(1.5);
  expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0)), 'first word y must not move when chrome appears').toBeLessThanOrEqual(1.5);
  await tapBlankMargin(page);
  await expect(chromeTop(page)).toBeHidden();
  await expect(page.locator('[data-slot="reader-position"]')).toHaveText(positionBefore);
});

test('word tap opens word info without toggling chrome', async ({ page }, testInfo) => {
  await bootReader(page, 'Immersive Flat Test');
  const word = page.locator('span[data-start], span[data-word]', { hasText: 'alpha' }).first();
  await word.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const touchProject = /mobile|phone/.test(testInfo.project.name);
  if (touchProject) {
    await word.tap();
    // New word -> annotation dialog (role=dialog); annotated words use the
    // word-info-popup sheet instead. Accept the dialog for this seed.
    await expect(page.getByRole('dialog').filter({ hasText: 'alpha' })).toBeVisible();
  } else {
    await word.click();
  }
  await expect(chromeTop(page)).toBeHidden();
});

test('keyboard paging works chrome-hidden; Escape reveals controls and Back exits', async ({ page }) => {
  await bootReader(page, 'Immersive Flat Test', 'paged');
  await expect(chromeTop(page)).toBeHidden();
  const pos0 = await page.locator('[data-slot="reader-position"]').innerText();
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () =>
    page.locator('[data-slot="reader-position"]').innerText()).not.toBe(pos0);
  await expect(chromeTop(page)).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(chromeTop(page)).toBeVisible();
  await page.getByRole('button', { name: /Back/ }).first().click();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
});

test('chaptered reader shows each chapter heading once, chrome-free', async ({ page }) => {
  await bootReader(page, 'Immersive Book Test');
  await expect(chromeTop(page)).toBeHidden();
  const first = page.getByText('First Chapter', { exact: true });
  await expect(first).toHaveCount(1);
  await expect(first).toBeVisible();
});

/** Vertical gap between the revealed top bar's bottom edge and target top. */
async function occlusionGap(page: Page, selector: string): Promise<number | null> {
  return page.evaluate((sel) => {
    const bar = document.querySelector('[data-slot="reader-chrome-top"]');
    const el = document.querySelector(sel);
    if (!bar || !el) return null;
    return el.getBoundingClientRect().top - bar.getBoundingClientRect().bottom;
  }, selector);
}

test('revealed chrome clears the first flat line (no occlusion)', async ({ page }) => {
  await bootReader(page, 'Immersive Flat Test');
  await page.keyboard.press('Escape');
  await expect(chromeTop(page)).toBeVisible();
  const gap = await occlusionGap(page, '[data-slot="reader-content"] span[data-start]');
  expect(gap, 'first word must start at/below the top bar bottom edge').not.toBeNull();
  await expect(page.locator('[aria-keyshortcuts]')).toContainText(/Escape/);
  expect(gap!).toBeGreaterThanOrEqual(-1);
});

test('revealed chrome clears the chaptered scrolled heading (no occlusion)', async ({ page }) => {
  await bootReader(page, 'Immersive Book Test');
  await page.keyboard.press('Escape');
  await expect(chromeTop(page)).toBeVisible();
  const gap = await occlusionGap(page, '[data-slot="reader-content"] span[data-word]');
  expect(gap).not.toBeNull();
  expect(gap!).toBeGreaterThanOrEqual(-1);
});

test('revealed chrome clears the chaptered paged heading (no occlusion)', async ({ page }) => {
  await bootReader(page, 'Immersive Book Test', 'paged');
  await page.keyboard.press('Escape');
  await expect(chromeTop(page)).toBeVisible();
  const headingGap = await occlusionGap(page, '[data-slot="reader-page"] h1, [data-slot="reader-page"] h2, [data-slot="reader-page"] h3');
  if (headingGap !== null) {
    expect(headingGap, 'paged chapter heading must clear the top bar').toBeGreaterThanOrEqual(-1);
  }
  const wordGap = await occlusionGap(page, '[data-slot="reader-page"] span[data-word]');
  expect(wordGap).not.toBeNull();
  expect(wordGap!).toBeGreaterThanOrEqual(-1);
});

test('scrolled short chapter: gutter and below-content taps toggle chrome', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'desktop gutter geometry');
  await bootReader(page, 'Immersive Book Test');
  await expect(chromeTop(page)).toBeHidden();
  const vp = page.viewportSize()!;
  // Left gutter inside main, left of the centered column (sidebar ends ~280).
  await page.mouse.click(300, Math.floor(vp.height / 2));
  await expect(chromeTop(page)).toBeVisible();
  await page.mouse.click(300, Math.floor(vp.height / 2));
  await expect(chromeTop(page)).toBeHidden();
  // Below the short chapter's content, still inside the column.
  const box = await page.locator('[data-slot="reader-content"]').boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height + 60);
  await expect(chromeTop(page)).toBeVisible();
});

test('paged web column is the 46rem book width', async ({ page }, testInfo) => {
  // Chaptered paged sheet carries reader-page; flat paged uses reader-content.
  await bootReader(page, 'Immersive Book Test', 'paged');
  const m = await page.evaluate(() => {
    const pageEl = document.querySelector('[data-slot="reader-page"]');
    const prose = document.querySelector('[data-slot="reader-page"] span[data-word]');
    if (!pageEl) return null;
    const pr = pageEl.getBoundingClientRect();
    const wr = prose?.getBoundingClientRect();
    return { pageW: pr.width, wordRight: wr ? wr.right : null, pageRight: pr.right, vw: document.documentElement.clientWidth };
  });
  expect(m).not.toBeNull();
  if (testInfo.project.name === 'desktop-chromium') {
    expect(m!.pageW, 'desktop paged card should be ~46rem (736px)').toBeGreaterThanOrEqual(700);
    expect(m!.pageW).toBeLessThanOrEqual(775);
  } else {
    expect(m!.pageW, 'phone paged card must fit the viewport').toBeLessThanOrEqual(m!.vw + 1);
  }
});

async function doPagedSearchJump(page: Page): Promise<number> {
  await bootReader(page, 'Immersive Flat Test', 'paged');
  await page.keyboard.press('Escape');
  await expect(chromeTop(page)).toBeVisible();
  await page.getByRole('button', { name: 'Search in text' }).click();
  await page.getByPlaceholder('Search in text…').fill('uniquelastword');
  await expect(page.locator('span.search-hit-active')).toBeVisible();
  const hitBox = await page.locator('span.search-hit-active').first().boundingBox();
  const vp = page.viewportSize()!;
  expect(hitBox, 'active hit must be inside the viewport after the jump').not.toBeNull();
  expect(hitBox!.x).toBeGreaterThanOrEqual(0);
  expect(hitBox!.x + hitBox!.width).toBeLessThanOrEqual(vp.width + 1);
  // Let the jump scroll + save debounce land before closing search.
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Close search' }).click();
  const savedAnchor = () => page.evaluate(() => {
    const st = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return st.readingProgress?.['immersive-flat']?.anchor ?? -1;
  });
  await expect.poll(savedAnchor, { timeout: 10_000 }).toBeGreaterThan(100);
  return savedAnchor();
}

test('paged web search jump lands on the hit in the viewport', async ({ page }) => {
  await doPagedSearchJump(page);
});

test('paged web search resume after reload restores the jumped page', async ({ page }) => {
  // The saved anchor is a CHARACTER offset (lib/readingAnchor.ts), never a
  // data-start token index — Badbin's delta probe numbers (anchor 4652 ->
  // first-visible data-start 1422) are the same word: token 1422 starts at
  // char 4652 in this seed. Assert with the app's own measure instead: the
  // first visible word's char offset is the anchor or on its line (never
  // past it, at most a line earlier — the expectSameLine contract).
  test.setTimeout(60_000);
  const anchorAfterJump = await doPagedSearchJump(page);
  await page.reload();
  await bootReader(page, 'Immersive Flat Test', 'paged');
  await expect.poll(async () => page.evaluate((anchor) => {
    const scroller = document.querySelector('[data-slot="reader-scroll"]');
    const container = document.querySelector('[data-slot="reader-content"]');
    if (!scroller || !container) return false;
    const top = scroller.getBoundingClientRect().top;
    const word = [...container.querySelectorAll('span[data-start]')]
      .find((el) => el.getBoundingClientRect().bottom > top);
    if (!word) return false;
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    let offset = 0; let node = walker.nextNode();
    while (node) {
      if (word.contains(node)) return offset <= anchor && anchor - offset < 120;
      offset += (node as Text).data.length;
      node = walker.nextNode();
    }
    return false;
  }, anchorAfterJump)).toBe(true);
});

test('mouse drag across word tokens does not toggle chrome', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'mouse path is fine-pointer only');
  await bootReader(page, 'Immersive Flat Test');
  await expect(chromeTop(page)).toBeHidden();
  // Word tokens are select-none by design (interactive per-word targets);
  // the contract under test is the guard: a mouse drag across prose words
  // must never toggle the chrome (a release-click may open word info).
  const words = page.locator('span[data-start]');
  const a = await words.nth(0).boundingBox();
  const b = await words.nth(3).boundingBox();
  expect(a && b).toBeTruthy();
  await page.mouse.move(a!.x + a!.width / 2, a!.y + a!.height / 2);
  await page.mouse.down();
  await page.mouse.move(b!.x + b!.width / 2, b!.y + b!.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(chromeTop(page)).toBeHidden();
  // Dismiss any word-info dialog the release opened; chrome stays hidden.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(chromeTop(page)).toBeHidden();
});;
