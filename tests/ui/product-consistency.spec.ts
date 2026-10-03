import { expect, test, type Locator, type Page } from '@playwright/test';

async function openSidebarPage(page: Page, name: 'Vocabulary' | 'Review') {
  const sidebar = page.locator('aside');
  const sidebarButton = sidebar.getByRole('button', { name: new RegExp(`^${name}`) });
  if (await sidebarButton.isVisible()) {
    await sidebarButton.click();
    await page.waitForTimeout(500);
    return;
  }
  await page.locator('nav').getByRole('button', { name: new RegExp(`^${name}`) }).click();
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
  expect(searchStyle.height).toBe(40);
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
    expect(optionStyle.height).toBeGreaterThanOrEqual(48);
    expect(optionStyle.paddingTop).toBeGreaterThanOrEqual(12);
    expect(optionStyle.paddingBottom).toBeGreaterThanOrEqual(12);
  } else {
    expect(optionStyle.height).toBeGreaterThanOrEqual(40);
    expect(optionStyle.height).toBeLessThanOrEqual(44);
    expect(optionStyle.paddingTop).toBeGreaterThanOrEqual(10);
    expect(optionStyle.paddingBottom).toBeGreaterThanOrEqual(10);
  }
  expect(optionStyle.fontSize).toBeGreaterThanOrEqual(14);
  expect(optionStyle.fontSize).toBeLessThanOrEqual(16);
  await page.keyboard.press('Escape');

  const standardButton = mobile
    ? page.getByRole('button', { name: 'Add Word / Phrase', exact: true })
    : page.getByRole('button', { name: 'Export to Anki', exact: true });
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

  const exportButton = page.getByRole('button', { name: 'Export to Anki', exact: true });
  const exportStyle = await controlStyle(exportButton);
  const exportBackground = await exportButton.evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(exportStyle.height).toBe(40);
  expect(exportStyle.radius).toBe(searchStyle.radius);
  // This suite pins the theme to dark, where brick lightens its primary for
  // contrast on the dark canvas (#D35A3C) — see --primary in .dark.
  expect(exportBackground).toBe('rgb(211, 90, 60)');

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
    expect(await controlStyle(reviewSelects.nth(index))).toEqual(vocabularySelectStyle);
  }

  const reviewCards = page.locator('[data-slot="card"]');
  await expect(reviewCards).toHaveCount(2);
  const sessionBox = await box(reviewCards.nth(0));
  const statsBox = await box(reviewCards.nth(1));
  expect(sessionBox.y).toBe(statsBox.y);
  expect(sessionBox.width).toBeGreaterThan(statsBox.width);

  const startButton = page.getByRole('button', { name: 'Start Review Session' });
  const startBackground = await startButton.evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(await controlStyle(startButton)).toEqual(exportStyle);
  expect(startBackground).toBe(exportBackground);

  await page.getByRole('button', { name: 'How review works' }).click();
  await expect(page.getByText(/Review words with SM-2 spaced repetition/)).toBeVisible();

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
