import { expect, test, type Locator, type Page } from '@playwright/test';

async function openSidebarPage(page: Page, name: 'Vocabulary' | 'Review') {
  const sidebarButton = page.locator('aside').getByRole('button', { name: new RegExp(`^${name}`) }).first();
  try {
    await expect(sidebarButton).toBeVisible({ timeout: 2500 });
    await sidebarButton.click();
  } catch {
    await page.locator('nav').getByRole('button', { name: new RegExp(`^${name}`) }).first().click();
  }
  await page.waitForTimeout(500);
}

async function box(locator: Locator) {
  const result = await locator.boundingBox();
  expect(result).not.toBeNull();
  return {
    x: Math.round(result!.x),
    y: Math.round(result!.y),
    width: Math.round(result!.width),
    height: Math.round(result!.height),
  };
}

async function controlStyle(locator: Locator) {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      height: Math.round(element.getBoundingClientRect().height * 100) / 100,
      radius: style.borderRadius,
      fontSize: style.fontSize,
    };
  });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('briklet-theme', 'dark'));
  // Seeded deck: the redesigned hero replaces Start with recovery actions on
  // an empty deck, so style comparisons need real due cards to deal.
  await page.addInitScript((seed) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(seed));
  }, {
    schemaVersion: 2,
    texts: [],
    vocabulary: {
      alpha_en: { id: 'a', word: 'alpha', translation: 'first', tags: [], status: 'learning-1', language: 'en', createdAt: 10, updatedAt: 10 },
      beta_en: { id: 'b', word: 'beta', translation: 'second', tags: [], status: 'known', language: 'en', createdAt: 20, updatedAt: 20 },
      gamma_de: { id: 'c', word: 'gamma', translation: 'dritter', tags: [], status: 'learning-2', language: 'de', createdAt: 30, updatedAt: 30 },
    },
    languages: [
      { id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' },
      { id: 'de', name: 'German', dictionaryUrlTemplate: 'https://example.com/de/{word}' },
    ],
    settings: {
      fontSize: 18, lineHeight: 1.6, useBookFont: true, readerMode: 'paged',
      doubleTapAction: 'ignore',
      ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
      sidebarCollapsed: false, hideParentWords: false,
    },
    readingProgress: {},
  });
});

test('Vocabulary and Review share one desktop application system', async ({ page, viewport }) => {
  await page.goto('/');
  const mobile = Boolean(viewport && viewport.width < 768);

  await openSidebarPage(page, 'Vocabulary');
  const vocabularyLayout = page.locator('[data-slot="page-layout"]');
  await expect(vocabularyLayout).toBeVisible();

  const search = page.getByPlaceholder('Search vocabulary...');
  const vocabularySelect = page.locator('[data-slot="select-trigger"]').first();
  const searchStyle = await controlStyle(search);
  const vocabularySelectStyle = await controlStyle(vocabularySelect);
  // Input/Select primitives: 48px touch targets, 40px from sm up.
  expect(searchStyle.height).toBe(mobile ? 48 : 40);
  expect(vocabularySelectStyle.height).toBe(searchStyle.height);
  expect(vocabularySelectStyle.radius).toBe(searchStyle.radius);
  // Brick rectangles: rounded, but never a pill — the radius stays below
  // half the control height.
  expect(Number.parseFloat(searchStyle.radius)).toBeGreaterThanOrEqual(8);
  expect(Number.parseFloat(searchStyle.radius)).toBeLessThan(searchStyle.height / 2);

  await vocabularySelect.click();
  const firstOption = page.locator('[data-slot="select-item"]').first();
  await expect(firstOption).toBeVisible();
  await page.waitForTimeout(150);
  const optionStyle = await firstOption.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      height: element.getBoundingClientRect().height,
      fontSize: Number.parseFloat(style.fontSize),
      paddingTop: Number.parseFloat(style.paddingTop),
      paddingBottom: Number.parseFloat(style.paddingBottom),
    };
  });
  if (mobile) {
    // Touch menu rows: min-h-11 primitive, at least the 44px touch floor.
    expect(optionStyle.height).toBeGreaterThanOrEqual(44);
    expect(optionStyle.paddingTop).toBeGreaterThanOrEqual(8);
    expect(optionStyle.paddingBottom).toBeGreaterThanOrEqual(8);
  } else {
    // Desktop pointer rows use the compact sm:min-h-9 primitive size.
    expect(optionStyle.height).toBeGreaterThanOrEqual(36);
    expect(optionStyle.height).toBeLessThanOrEqual(44);
  }
  expect(optionStyle.fontSize).toBeGreaterThanOrEqual(14);
  expect(optionStyle.fontSize).toBeLessThanOrEqual(16);
  await page.keyboard.press('Escape');

  // §9.5: Add Word is the PageHeader primary; Export/AI moved into the
  // 44px overflow menu ("More actions") next to it.
  const standardButton = mobile
    ? page.getByRole('button', { name: 'Add Word / Phrase', exact: true })
    : page.getByRole('button', { name: 'More actions' });
  const standardButtonStyle = await controlStyle(standardButton);
  expect(standardButtonStyle.radius).toBe(searchStyle.radius);

  const switchStyle = await page.getByRole('switch', { name: 'Show Ignored' }).evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return {
      height: rect.height,
      radius: Number.parseFloat(getComputedStyle(element).borderRadius),
    };
  });
  expect(switchStyle.radius).toBeGreaterThanOrEqual(switchStyle.height / 2);

  if (mobile) {
    await expect(search).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    return;
  }

  const vocabularyHeader = vocabularyLayout.getByRole('heading', { name: 'Vocabulary', exact: true });
  await expect(vocabularyHeader).toBeVisible();
  const vocabularyLayoutBox = await box(vocabularyLayout);
  const vocabularyHeaderBox = await box(vocabularyHeader);
  const vocabularyHeaderStyle = await controlStyle(vocabularyHeader);
  expect(vocabularySelectStyle).toEqual(searchStyle);

  const addButton = page.getByRole('button', { name: 'Add Word / Phrase', exact: true });
  const addStyle = await controlStyle(addButton);
  const addBackground = await addButton.evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(addStyle.height).toBeGreaterThanOrEqual(40);
  expect(addStyle.radius).toBe(searchStyle.radius);
  // Token-relative (no hard-coded legacy rgb): the primary button resolves
  // to the --primary token of the active (dark) theme.
  const primaryRgb = await page.evaluate(() => {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim();
    const hex = raw.match(/^#([0-9a-f]{6})$/i);
    if (hex) {
      const n = Number.parseInt(hex[1], 16);
      return `rgb(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255})`;
    }
    return raw.replace(/\s+/g, '');
  });
  expect(addBackground.replace(/\s+/g, '')).toBe(primaryRgb);

  // Export lives in the overflow menu now, as a 44px menu row.
  await page.getByRole('button', { name: 'More actions' }).click();
  const exportItem = page.getByRole('menuitem', { name: /Export to Anki/ });
  await expect(exportItem).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Generate cards with AI/ })).toBeVisible();
  // Menu rows: 44px touch floor below sm, compact sm:min-h-9 on desktop
  // pointers (the primitive's responsive pair) — this branch is desktop.
  await expect.poll(async () => (await box(exportItem)).height).toBeGreaterThanOrEqual(36);
  await page.keyboard.press('Escape');

  await openSidebarPage(page, 'Review');
  const reviewLayout = page.locator('[data-slot="page-layout"]');
  const reviewHeader = reviewLayout.getByRole('heading', { name: 'Review', exact: true });
  await expect(reviewHeader).toBeVisible();
  await expect(page.getByText('Vocabulary Review', { exact: true })).toHaveCount(0);

  const reviewLayoutBox = await box(reviewLayout);
  const reviewHeaderBox = await box(reviewHeader);
  expect(reviewLayoutBox.x).toBe(vocabularyLayoutBox.x);
  expect(reviewLayoutBox.width).toBe(vocabularyLayoutBox.width);
  expect(reviewHeaderBox.x).toBe(vocabularyHeaderBox.x);
  expect(reviewHeaderBox.y).toBe(vocabularyHeaderBox.y);
  expect(await controlStyle(reviewHeader)).toEqual(vocabularyHeaderStyle);

  const reviewSelects = page.locator('[data-slot="select-trigger"]');
  await expect(reviewSelects).toHaveCount(3);
  for (let index = 0; index < 3; index += 1) {
    const style = await controlStyle(reviewSelects.nth(index));
    // Shared system: same radius family and the primitive height floor.
    // (Review triggers opt into min-h-11; the Vocab pair stays at 40px.)
    expect(style.radius).toBe(vocabularySelectStyle.radius);
    expect(style.height).toBeGreaterThanOrEqual(40);
  }

  // §9.4 unified setup: hero card (count + Start) on top, session-settings
  // card below it, AI practice disclosure last — one column, not peer cards.
  // The hero carries its own slot, overriding the Card primitive's "card".
  const reviewCards = page.locator('[data-slot="card"]');
  await expect(reviewCards).toHaveCount(2);
  const heroBox = await box(page.locator('[data-slot="review-hero"]'));
  const settingsBox = await box(reviewCards.nth(0));
  expect(heroBox.width).toBeGreaterThan(reviewLayoutBox.width * 0.5);
  expect(settingsBox.y).toBeGreaterThanOrEqual(heroBox.y + heroBox.height - 1);
  expect(settingsBox.width).toBeGreaterThan(reviewLayoutBox.width * 0.5);

  const startButton = page.getByRole('button', { name: 'Start Review Session' });
  const startBackground = await startButton.evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(page.locator('[data-slot="review-hero"]').getByRole('button', { name: 'Start Review Session' })).toBeVisible();
  expect((await controlStyle(startButton)).radius).toBe(searchStyle.radius);
  expect(startBackground.replace(/\s+/g, '')).toBe(primaryRgb);

  await page.getByRole('button', { name: 'How review works' }).click();
  await expect(page.getByText(/Review words with SM-2 spaced repetition/)).toBeVisible();

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
