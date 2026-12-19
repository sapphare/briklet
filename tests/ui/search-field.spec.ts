import { expect, test, type Page } from '@playwright/test';

/**
 * Unified Library + Vocabulary page search fields
 * (briklet-brk-search-field-unification verification).
 *
 * Baseline diagnosis (pre-fix build, 2026-12-15, probe on :4182, desktop
 * dark 1280px): the Input primitives already compute identically (40px
 * height, 12px radius, same border colour, 14px font, 40px padding-left),
 * but the WRAPPERS differ — Library's search sits inside the bordered
 * filter panel (ancestor: 1px border, 16px radius, card background,
 * position static), while Vocabulary's sits in a sticky page-level
 * wrapper (`sticky top-2 z-30 bg-background/95 py-1 backdrop-blur-sm`).
 * Neither view carried [data-slot="page-search"] / "search-field" hooks
 * (0 present). Library also carried an Android-only height override class.
 *
 * This spec pins the unified contract: one shared field component, equal
 * computed geometry/colours on both pages, identical sticky wrapper
 * treatment, no nested card frame around the Library search, filtering,
 * layout toggle and the mobile Filters trigger intact, no 320px overflow.
 */

const state = {
  schemaVersion: 10,
  texts: [
    { id: 'sf-t1', title: 'Harbour Story', content: 'The harbour was quiet before dawn.', language: 'en', createdAt: 1, updatedAt: 2 },
    { id: 'sf-t2', title: 'Mountain Tales', content: 'High peaks at dawn.', language: 'en', createdAt: 3, updatedAt: 4 },
    { id: 'sf-t3', title: 'Sea Poems', content: 'Salt and wind.', language: 'de', createdAt: 5, updatedAt: 6 },
  ],
  vocabulary: {
    alpha_en: { id: 'sf-a', word: 'alpha', translation: 'first', tags: [], status: 'learning-1', language: 'en', createdAt: 10, updatedAt: 10 },
    beta_en: { id: 'sf-b', word: 'beta', translation: 'second', tags: [], status: 'learning-1', language: 'en', createdAt: 20, updatedAt: 20 },
    gamma_de: { id: 'sf-c', word: 'gamma', translation: 'third', tags: [], status: 'learning-1', language: 'de', createdAt: 30, updatedAt: 30 },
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
    if (!sessionStorage.getItem('briklet-search-field-seeded')) {
      sessionStorage.setItem('briklet-search-field-seeded', '1');
      localStorage.setItem('briklet_app_state', JSON.stringify(seed));
    }
    localStorage.setItem('briklet-theme', 'light');
  }, state);
});

const isDesktop = () => test.info().project.name === 'desktop-chromium';

async function clickNav(page: Page, name: RegExp) {
  // Either chrome (desktop rail or phone dock) may render first; poll for
  // whichever becomes visible instead of racing the boot.
  const candidates = [
    page.locator('aside').getByRole('button', { name }),
    page.locator('nav.app-bottom-bar').getByRole('button', { name }),
  ];
  await expect.poll(async () => {
    for (const c of candidates) {
      if (await c.first().isVisible().catch(() => false)) return true;
    }
    return false;
  }, { timeout: 20_000 }).toBe(true);
  for (const c of candidates) {
    const loc = c.first();
    if (await loc.isVisible().catch(() => false)) {
      await loc.click();
      return;
    }
  }
  throw new Error('nav target never became visible');
}

type FieldMeasure = {
  wrapper: { position: string; top: string; zIndex: string; backgroundColor: string; className: string };
  input: { height: string; borderRadius: string; borderColor: string; fontSize: string; paddingLeft: string; backgroundColor: string };
  nestedFrames: string[];
  insideFiltersPanel: boolean;
};

/** Computed-style fingerprint of the page search field on the current view. */
async function measureField(page: Page, placeholder: string): Promise<FieldMeasure> {
  const input = page.getByPlaceholder(placeholder);
  await expect(input).toBeVisible();
  return page.evaluate((ph) => {
    const el = document.querySelector(`input[placeholder="${ph}"]`) as HTMLElement | null;
    if (!el) throw new Error(`search input ${ph} not found`);
    const wrapper = document.querySelector('[data-slot="page-search"]') as HTMLElement | null;
    if (!wrapper) throw new Error('page-search wrapper missing');
    const wcs = getComputedStyle(wrapper);
    const ics = getComputedStyle(el);
    // Any bordered, rounded ancestor between the field and the sticky
    // wrapper is the old nested-card frame and must not exist.
    const nestedFrames: string[] = [];
    let cur: HTMLElement | null = el.parentElement;
    while (cur && cur !== wrapper) {
      const s = getComputedStyle(cur);
      const radius = parseFloat(s.borderTopLeftRadius);
      if (s.borderTopWidth !== '0px' && radius >= 12) {
        nestedFrames.push(`${cur.getAttribute('data-slot') ?? cur.className} [${s.borderTopWidth}/${s.borderTopLeftRadius}]`);
      }
      cur = cur.parentElement;
    }
    return {
      wrapper: {
        position: wcs.position,
        top: wcs.top,
        zIndex: wcs.zIndex,
        backgroundColor: wcs.backgroundColor,
        className: wrapper.getAttribute('class') ?? '',
      },
      input: {
        height: ics.height,
        borderRadius: ics.borderRadius,
        borderColor: ics.borderTopColor,
        fontSize: ics.fontSize,
        paddingLeft: ics.paddingLeft,
        backgroundColor: ics.backgroundColor,
      },
      nestedFrames,
      insideFiltersPanel: el.closest('#library-filters') !== null,
    };
  }, placeholder);
}

async function measureBoth(page: Page) {
  await page.goto('/');
  await clickNav(page, /^Library/);
  const library = await measureField(page, 'Search texts...');
  await clickNav(page, /^Vocabulary/);
  const vocabulary = await measureField(page, 'Search vocabulary...');
  return { library, vocabulary };
}

function expectUnified(library: FieldMeasure, vocabulary: FieldMeasure) {
  // Identical input geometry and colours (the shared component contract).
  expect(vocabulary.input.height).toBe(library.input.height);
  expect(vocabulary.input.borderRadius).toBe(library.input.borderRadius);
  expect(vocabulary.input.borderColor).toBe(library.input.borderColor);
  expect(vocabulary.input.fontSize).toBe(library.input.fontSize);
  expect(vocabulary.input.paddingLeft).toBe(library.input.paddingLeft);
  expect(vocabulary.input.backgroundColor).toBe(library.input.backgroundColor);
  // Identical sticky page-level wrapper treatment.
  expect(library.wrapper.position).toBe('sticky');
  expect(vocabulary.wrapper.position).toBe('sticky');
  expect(vocabulary.wrapper.top).toBe(library.wrapper.top);
  expect(vocabulary.wrapper.zIndex).toBe(library.wrapper.zIndex);
  expect(vocabulary.wrapper.backgroundColor).toBe(library.wrapper.backgroundColor);
  expect(library.wrapper.className).toContain('sticky');
  expect(vocabulary.wrapper.className).toContain('sticky');
  // No nested card frame around either field (Library's old panel included),
  // and the Library field lives outside the filters panel.
  expect(library.nestedFrames).toEqual([]);
  expect(vocabulary.nestedFrames).toEqual([]);
  expect(library.insideFiltersPanel).toBe(false);
}

test('both page search fields are the same shared field in the same sticky wrapper', async ({ page }) => {
  test.setTimeout(300_000);
  const { library, vocabulary } = await measureBoth(page);
  expectUnified(library, vocabulary);

  // Stable hooks exist exactly once per view.
  await clickNav(page, /^Library/);
  await expect(page.locator('[data-slot="page-search"]')).toHaveCount(1);
  await expect(page.locator('[data-slot="search-field"]')).toHaveCount(1);
  await clickNav(page, /^Vocabulary/);
  await expect(page.locator('[data-slot="page-search"]')).toHaveCount(1);
  await expect(page.locator('[data-slot="search-field"]')).toHaveCount(1);
});

test('unified fields stay identical in dark theme too', async ({ page }) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => localStorage.setItem('briklet-theme', 'dark'));
  const { library, vocabulary } = await measureBoth(page);
  expectUnified(library, vocabulary);
  expect(library.input.height).toBe(vocabulary.input.height);
});

test('Library search filters texts; layout toggle and mobile Filters trigger still work', async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto('/');
  await clickNav(page, /^Library/);

  const gridCards = page.locator('[data-slot="library-card-grid"]');
  const listCards = page.locator('[data-slot="library-card-list"]');
  const cards = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]');
  await expect(cards).toHaveCount(3);

  // Search filtering narrows and restores.
  const search = page.getByPlaceholder('Search texts...');
  await search.fill('Harbour');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Harbour Story');
  await search.fill('');
  await expect(cards).toHaveCount(3);

  // Layout toggle switches grid <-> list and back.
  await page.getByRole('button', { name: /List layout/ }).click();
  await expect(listCards).toHaveCount(3);
  await expect(gridCards).toHaveCount(0);
  await page.getByRole('button', { name: /Bookshelf layout/ }).click();
  await expect(gridCards).toHaveCount(3);
  await expect(listCards).toHaveCount(0);

  // Filters panel: always there on desktop; collapsible via its trigger on phones.
  const filtersTrigger = page.getByRole('button', { name: /Filters/ });
  const panel = page.locator('#library-filters');
  if (isDesktop()) {
    await expect(panel).toBeVisible();
    await expect(filtersTrigger).toBeHidden();
  } else {
    await expect(filtersTrigger).toBeVisible();
    await expect(panel).toBeHidden();
    await filtersTrigger.click();
    await expect(filtersTrigger).toHaveAttribute('aria-expanded', 'true');
    await expect(panel).toBeVisible();
    await filtersTrigger.click();
    await expect(filtersTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect(panel).toBeHidden();
  }
});

test('Vocabulary search filters rows and restores', async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto('/');
  await clickNav(page, /^Vocabulary/);
  const rows = page.locator('[data-slot="vocab-row"]');
  await expect(rows).toHaveCount(3);

  const search = page.getByPlaceholder('Search vocabulary...');
  await search.fill('alpha');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('alpha');
  await search.fill('');
  await expect(rows).toHaveCount(3);
});

test('no horizontal overflow on Library or Vocabulary', async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto('/');
  await clickNav(page, /^Library/);
  await expect(page.getByPlaceholder('Search texts...')).toBeVisible();
  let overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  await clickNav(page, /^Vocabulary/);
  await expect(page.getByPlaceholder('Search vocabulary...')).toBeVisible();
  overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
