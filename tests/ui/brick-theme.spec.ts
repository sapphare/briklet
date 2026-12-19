import { expect, test, type Locator, type Page } from '@playwright/test';

async function useLightTheme(page: Page) {
  await page.addInitScript(() => localStorage.setItem('briklet-theme', 'light'));
}

async function openSettings(page: Page, mobile: boolean) {
  await page.goto('/');
  if (mobile) {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
  } else {
    await page.locator('aside').getByRole('button', { name: /^Settings/ }).click();
  }
  // Single PageHeader title (h1) on every width; the shell has no page name.
  await expect(page.getByRole('heading', { name: 'Settings', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toHaveCount(1);

  if (mobile) {
    await expect(page.getByRole('navigation').filter({ hasText: 'Library' })).toBeVisible();
  }
}

// Brick chrome is a flat opaque surface with a warm hairline — never glass.
async function expectBrickSurface(locator: Locator) {
  await expect(locator).toBeVisible();
  const styles = await locator.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      backdropFilter: style.backdropFilter || style.getPropertyValue('-webkit-backdrop-filter'),
      backgroundImage: style.backgroundImage,
    };
  });
  expect(styles.backdropFilter).toBe('none');
  expect(styles.backgroundImage).toBe('none');
}

/** Computed color of a CSS custom property, normalized to rgb() for comparison. */
async function expectBorderUsesToken(page: Page, locator: Locator, property: string, token: string) {
  const [actual, raw] = await Promise.all([
    locator.evaluate((element, prop) => getComputedStyle(element).getPropertyValue(prop), property),
    page.evaluate((name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim(), token),
  ]);
  const toRgb = (value: string) => {
    const hex = value.match(/^#([0-9a-f]{6})$/i);
    if (hex) {
      const n = Number.parseInt(hex[1], 16);
      return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
    }
    return value.replace(/\s+/g, '');
  };
  expect(toRgb(actual).replace(/\s+/g, '')).toBe(toRgb(raw).replace(/\s+/g, ''));
}

test.beforeEach(async ({ page }) => {
  await useLightTheme(page);
});

test('Flat brick chrome and responsive Settings contract', async ({ page, viewport }) => {
  const mobile = Boolean(viewport && viewport.width < 768);
  await openSettings(page, mobile);

  const header = page.locator('header');
  await expectBrickSurface(header);
  await expect(page.getByText('Data Management', { exact: true })).toHaveCount(0);
  const exportButton = page.getByRole('button', { name: 'Export Backup' });
  const importButton = page.getByRole('button', { name: 'Import Backup' });
  await expect(exportButton).toHaveCount(1);
  await expect(importButton).toHaveCount(1);

  // The restored header Toggle theme button is visible on every width and
  // stays in sync with Settings > Appearance (aria-pressed): flipping it
  // from the seeded light theme goes dark, flipping again returns light.
  const themeGroup = page.getByRole('group', { name: 'Theme' });
  await expect(themeGroup).toBeVisible();
  await expect(themeGroup.getByRole('button', { name: /Light/ })).toHaveAttribute('aria-pressed', 'true');
  const headerToggle = page.getByRole('button', { name: 'Toggle theme' });
  await expect(headerToggle).toBeVisible();
  await headerToggle.click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(themeGroup.getByRole('button', { name: /Dark/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(themeGroup.getByRole('button', { name: /Light/ })).toHaveAttribute('aria-pressed', 'false');
  await expectBrickSurface(header);
  await headerToggle.click();
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  await expect(themeGroup.getByRole('button', { name: /Light/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(headerToggle).toBeVisible();
  await expectBrickSurface(header);
  await themeGroup.getByRole('button', { name: /Dark/ }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(themeGroup.getByRole('button', { name: /Dark/ })).toHaveAttribute('aria-pressed', 'true');
  await expectBrickSurface(header);

  if (mobile) {
    await expectBrickSurface(page.locator('nav.app-bottom-bar'));
    await exportButton.scrollIntoViewIfNeeded();

    const [exportBox, importBox] = await Promise.all([exportButton.boundingBox(), importButton.boundingBox()]);
    expect(exportBox).not.toBeNull();
    expect(importBox).not.toBeNull();
    expect(exportBox!.height).toBeGreaterThanOrEqual(44);
    expect(importBox!.height).toBeGreaterThanOrEqual(44);
    expect(importBox!.y).toBeGreaterThan(exportBox!.y + exportBox!.height - 1);
    expect(Math.abs(exportBox!.width - importBox!.width)).toBeLessThanOrEqual(1);
  } else {
    const sidebar = page.locator('aside');
    await expectBrickSurface(sidebar);
    // Token-relative: the rail edge follows --sidebar-border in both themes
    // (dark is active here), never a hard-coded legacy rgb.
    await expectBorderUsesToken(page, sidebar, 'border-right-color', '--sidebar-border');

    await page.getByRole('button', { name: /Add Language/ }).click();
    await expectBrickSurface(page.getByRole('dialog'));
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expectBrickSurface(sidebar);

    // Back to light through the same segmented control; token follows along.
    await themeGroup.getByRole('button', { name: /Light/ }).click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await expectBorderUsesToken(page, sidebar, 'border-right-color', '--sidebar-border');
  }

  // The refraction filter existed only for the glass treatment.
  await expect(page.locator('#liquid-glass-refract')).toHaveCount(0);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test('header Toggle theme flips system dark to light on the very first click', async ({ browser }) => {
  // Dedicated dark colorScheme context with NO stored briklet-theme: the
  // app boots on ThemeProvider defaultTheme="system", which resolves dark.
  // (The file-level beforeEach seeds the fixture `page` only, never this
  // fresh context.)
  const context = await browser.newContext({ colorScheme: 'dark' });
  try {
    const sysPage = await context.newPage();
    await sysPage.goto('/');
    await expect(sysPage.locator('html')).toHaveClass(/dark/);
    expect(await sysPage.evaluate(() => localStorage.getItem('briklet-theme'))).toBeNull();

    const headerToggle = sysPage.getByRole('button', { name: 'Toggle theme' });
    await expect(headerToggle).toBeVisible();
    // Home renders a second <header> (hero); the brick surface under test
    // here is the app top bar carrying the toggle.
    await expectBrickSurface(sysPage.locator('header.app-top-bar'));

    // First click resolves the effective (system-dark) state and flips to
    // an explicit light instead of wrongly re-selecting dark.
    await headerToggle.click();
    await expect(sysPage.locator('html')).not.toHaveClass(/dark/);
    expect(await sysPage.evaluate(() => localStorage.getItem('briklet-theme'))).toBe('light');

    // And it flips straight back to dark from there.
    await headerToggle.click();
    await expect(sysPage.locator('html')).toHaveClass(/dark/);
    expect(await sysPage.evaluate(() => localStorage.getItem('briklet-theme'))).toBe('dark');
    await expectBrickSurface(sysPage.locator('header.app-top-bar'));
  } finally {
    await context.close();
  }
});
