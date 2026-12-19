import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * New Text editor at phone heights (320x568 regression): with Additional
 * details open, the Source URL field and Upload cover button must be
 * reachable and unobstructed via normal scrolling, and the dialog footer
 * (Cancel / Add text) must stay clickable — the footer must never paint
 * over the form fields. Collapsed, long content scrolls inside the
 * editor. Synthetic state only.
 */

const seed = {
  schemaVersion: 2,
  texts: [] as never[],
  vocabulary: {},
  languages: [{ id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' }],
  settings: {
    fontSize: 18, lineHeight: 1.6, useBookFont: true, readerMode: 'scrolled',
    doubleTapAction: 'ignore',
    ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
    sidebarCollapsed: false, hideParentWords: false, uiLocale: 'en',
  },
  readingProgress: {},
};

async function boot(page: Page) {
  await page.addInitScript((s) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(s));
    localStorage.setItem('briklet-theme', 'light');
  }, seed);
  await page.goto('/');
  const width = page.viewportSize()?.width ?? 345;
  if (width < 768) await page.locator('nav.app-bottom-bar').getByRole('button').nth(1).click();
  else await page.locator('aside').getByRole('button', { name: 'Library' }).click();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
}

async function openEditor(page: Page) {
  await page.getByRole('button', { name: /Add New Text/ }).first().click();
  await page.getByRole('menuitem', { name: /Add New Text|Add new text/ }).first().click();
  await expect(page.locator('[data-slot="library-text-editor"]')).toBeVisible();
}

/** True when the element's centre point hit-tests to itself/descendant. */
async function hitCentre(loc: Locator): Promise<boolean> {
  return loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return top !== null && (top === el || el.contains(top));
  }).catch(() => false);
}

/** Normal scrolling only: wheel over the dialog until the target hit-tests. */
async function scrollUntilHit(page: Page, loc: Locator): Promise<boolean> {
  const vp = page.viewportSize()!;
  await page.mouse.move(vp.width / 2, vp.height / 2);
  for (let i = 0; i < 10; i++) {
    if (await hitCentre(loc)) return true;
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(150);
  }
  return hitCentre(loc);
}

const dialog = (page: Page) => page.locator('[data-slot="library-text-editor"]');
const footerPrimary = (page: Page) => dialog(page).locator('button').filter({ hasText: /^Add text$/ });
const footerCancel = (page: Page) => dialog(page).locator('button').filter({ hasText: /^Cancel$/ });

test('320x568: Additional details fields reachable with normal scrolling, footer clickable', async ({ page, viewport }) => {
  test.skip(!viewport || viewport.width >= 768, 'phone-only editor contract');
  await page.setViewportSize({ width: 320, height: 568 });
  await boot(page);
  await openEditor(page);
  await page.locator('#title').fill('QA 320 Text');
  await page.locator('[data-slot="text-editor"]').fill('Some content for the editor scroll check. '.repeat(20));

  await page.locator('[data-slot="library-text-editor"] summary').click();
  const source = page.locator('#source');
  const cover = page.getByRole('button', { name: /Upload cover|Replace cover/ });
  expect(await scrollUntilHit(page, source), 'Source URL not reachable/unobstructed after normal scrolling at 320x568').toBe(true);
  expect(await scrollUntilHit(page, cover), 'Upload cover not reachable/unobstructed after normal scrolling at 320x568').toBe(true);
  expect(await hitCentre(footerCancel(page)), 'Cancel covered by form content at 320x568').toBe(true);
  expect(await hitCentre(footerPrimary(page)), 'Add text covered by form content at 320x568').toBe(true);
  await page.screenshot({ path: '../redesign-shots/new-text-qa/editor-320-details-open-test.png' });

  // The footer is genuinely clickable with details open: a real mouse
  // click on the primary button's centre saves and closes the editor.
  const box = (await footerPrimary(page).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: 'QA 320 Text' })).toHaveCount(1);
});

test('345x780: collapsed editor scrolls long content, footer clickable, details reachable', async ({ page, viewport }) => {
  test.skip(!viewport || viewport.width >= 768, 'phone-only editor contract');
  await page.setViewportSize({ width: 345, height: 780 });
  await boot(page);
  await openEditor(page);
  await page.locator('#title').fill('QA 345 Text');
  const editor = page.locator('[data-slot="text-editor"]');
  await editor.fill('Long collapsed content that must scroll. '.repeat(300));

  // Collapsed: some scroll container in the dialog (editor or form body)
  // actually scrolls under a normal wheel gesture over the editor.
  const scrolled = await editor.evaluate(async (el) => {
    const findScroller = (node: Element | null): HTMLElement | null => {
      let n = node;
      while (n) {
        if (n instanceof HTMLElement && n.scrollHeight > n.clientHeight && ['auto', 'scroll'].includes(getComputedStyle(n).overflowY)) return n;
        n = n.parentElement;
      }
      return null;
    };
    const scroller = findScroller(el) ?? findScroller(el.parentElement);
    if (!scroller) return false;
    const before = scroller.scrollTop;
    scroller.scrollTop = before + 300;
    return scroller.scrollTop > before;
  });
  expect(scrolled, 'long content does not scroll anywhere in the collapsed editor').toBe(true);
  expect(await hitCentre(footerPrimary(page)), 'Add text covered while collapsed at 345x780').toBe(true);

  await page.locator('[data-slot="library-text-editor"] summary').click();
  expect(await scrollUntilHit(page, page.locator('#source')), 'Source URL not reachable at 345x780').toBe(true);
  expect(await scrollUntilHit(page, page.getByRole('button', { name: /Upload cover|Replace cover/ })), 'Upload cover not reachable at 345x780').toBe(true);
  expect(await hitCentre(footerPrimary(page)), 'Add text covered with details open at 345x780').toBe(true);
  await page.screenshot({ path: '../redesign-shots/new-text-qa/editor-345-details-open-test.png' });
});

/** Boot with a seed override (locale / language list) instead of the default. */
async function bootSeed(page: Page, seedOverride: typeof seed, libraryName = 'Library') {
  await page.addInitScript((s) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(s));
    localStorage.setItem('briklet-theme', 'light');
  }, seedOverride);
  await page.goto('/');
  const width = page.viewportSize()?.width ?? 345;
  if (width < 768) await page.locator('nav.app-bottom-bar').getByRole('button').nth(1).click();
  else await page.locator('aside').getByRole('button', { name: libraryName }).click();
  await expect(page.getByRole('heading', { name: libraryName }).first()).toBeVisible();
}

test('top row: single row, Title placeholder, matched heights/radii, focus border inside dialog', async ({ page }) => {
  await boot(page);
  await openEditor(page);
  const title = page.locator('#title');
  await expect(title).toHaveAttribute('placeholder', 'Title');
  await title.click();
  const m = await page.evaluate(() => {
    const dlg = document.querySelector('[role="dialog"]')!;
    const t = document.querySelector('#title')!;
    const s = document.querySelector('#language')!;
    const dr = dlg.getBoundingClientRect();
    const tr = t.getBoundingClientRect();
    const sr = s.getBoundingClientRect();
    const tcs = getComputedStyle(t);
    const scs = getComputedStyle(s);
    return {
      sameRow: Math.abs(tr.top - sr.top) < 2,
      heightsEqual: Math.abs(tr.height - sr.height) <= 1.5,
      radiiEqual: tcs.borderTopLeftRadius === scs.borderTopLeftRadius,
      insideDialog: tr.left >= dr.left && sr.right <= dr.right && tr.top >= dr.top && tr.bottom <= dr.bottom,
      gapAboveTitle: tr.top - dr.top,
      hasFocusRing: tcs.boxShadow !== 'none',
      dialogOverflowX: dlg.scrollWidth > dlg.clientWidth + 1,
    };
  });
  expect(m.sameRow, 'title and language selector must share one row').toBe(true);
  expect(m.heightsEqual, 'title and selector heights must match').toBe(true);
  expect(m.radiiEqual, 'title and selector radii must match').toBe(true);
  expect(m.insideDialog, 'row fields must sit fully inside the dialog').toBe(true);
  expect(m.gapAboveTitle, 'focus ring needs headroom above the title field').toBeGreaterThanOrEqual(4);
  expect(m.hasFocusRing, 'focused title must show a focus ring/border').toBe(true);
  expect(m.dialogOverflowX, 'dialog must not overflow horizontally').toBe(false);
});

test('top row: very long language name stays compact and the row stays single', async ({ page }) => {
  const longSeed = {
    ...seed,
    languages: [{ id: 'en', name: 'English (United Kingdom) — very long name', dictionaryUrlTemplate: 'https://example.com/{word}' }],
  };
  await bootSeed(page, longSeed);
  await openEditor(page);
  const m = await page.evaluate(() => {
    const dlg = document.querySelector('[role="dialog"]')!;
    const t = document.querySelector('#title')!.getBoundingClientRect();
    const s = document.querySelector('#language')!.getBoundingClientRect();
    const dr = dlg.getBoundingClientRect();
    const sel = document.querySelector('#language')!;
    const valSpan = sel.querySelector('[data-slot="select-value"] span') ?? sel.querySelector('[data-slot="select-value"]');
    const vcs = valSpan ? getComputedStyle(valSpan) : null;
    return { sameRow: Math.abs(t.top - s.top) < 2, titleWidth: t.width, selectInside: s.right <= dr.right + 1, titleInside: t.left >= dr.left - 1,
      ellipsis: vcs?.textOverflow === 'ellipsis', valueTruncated: !!valSpan && valSpan.scrollWidth > valSpan.clientWidth };
  });
  expect(m.sameRow).toBe(true);
  expect(m.selectInside && m.titleInside, 'long language name must not push fields out of the dialog').toBe(true);
  expect(m.titleWidth, 'title stays fluid beside a compact selector').toBeGreaterThanOrEqual(72);
  expect(m.ellipsis, 'long selected language must ellipsize inside the trigger').toBe(true);
  expect(m.valueTruncated, 'long selected language text must actually overflow its span').toBe(true);
});

test('top row: RU placeholder is the concise «Заголовок»', async ({ page }) => {
  const ruSeed = { ...seed, settings: { ...seed.settings, uiLocale: 'ru' } };
  await bootSeed(page, ruSeed, 'Библиотека');
  await page.getByRole('button', { name: /Добавить текст/ }).first().click();
  await page.getByRole('menuitem', { name: /Добавить текст/ }).first().click();
  await expect(page.locator('[data-slot="library-text-editor"]')).toBeVisible();
  await expect(page.locator('#title')).toHaveAttribute('placeholder', 'Заголовок');
});
