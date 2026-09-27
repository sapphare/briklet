import { expect, test, type Locator, type Page } from '@playwright/test';

async function useLightTheme(page: Page) {
  await page.addInitScript(() => localStorage.setItem('briklet-theme', 'light'));
}

async function openSettings(page: Page, mobile: boolean) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true, level: mobile ? 2 : 1 })).toBeVisible();

  if (mobile) {
    await expect(page.getByRole('navigation').filter({ hasText: 'Library' })).toBeVisible();
  }
}

async function expectGlassSurface(locator: Locator) {
  await expect(locator).toBeVisible();
  const styles = await locator.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      backdropFilter: style.backdropFilter || style.getPropertyValue('-webkit-backdrop-filter'),
      backgroundImage: style.backgroundImage,
      isolation: style.isolation,
    };
  });
  expect(styles.backdropFilter).toContain('blur(');
  expect(styles.backgroundImage).toContain('linear-gradient');
  expect(styles.isolation).toBe('isolate');
}

test.beforeEach(async ({ page }) => {
  await useLightTheme(page);
});

test('Liquid Glass and responsive Settings contract', async ({ page, viewport }) => {
  const mobile = Boolean(viewport && viewport.width < 768);
  await openSettings(page, mobile);

  const header = page.locator('header.frosted-glass');
  await expectGlassSurface(header);
  await expect(page.getByText('Data Management', { exact: true })).toHaveCount(0);
  const exportButton = page.getByRole('button', { name: 'Export Backup' });
  const importButton = page.getByRole('button', { name: 'Import Backup' });
  await expect(exportButton).toHaveCount(1);
  await expect(importButton).toHaveCount(1);

  if (mobile) {
    await expectGlassSurface(page.locator('nav.frosted-glass'));
    await exportButton.scrollIntoViewIfNeeded();

    const [exportBox, importBox] = await Promise.all([exportButton.boundingBox(), importButton.boundingBox()]);
    expect(exportBox).not.toBeNull();
    expect(importBox).not.toBeNull();
    expect(exportBox!.height).toBeGreaterThanOrEqual(44);
    expect(importBox!.height).toBeGreaterThanOrEqual(44);
    expect(importBox!.y).toBeGreaterThan(exportBox!.y + exportBox!.height - 1);
    expect(Math.abs(exportBox!.width - importBox!.width)).toBeLessThanOrEqual(1);
  } else {
    const sidebar = page.locator('aside.frosted-glass');
    await expectGlassSurface(sidebar);

    const addLanguage = page.getByRole('button', { name: 'Add Language' });
    const beforeHover = await addLanguage.evaluate((element) => getComputedStyle(element).filter);
    await addLanguage.hover();
    await expect.poll(() => addLanguage.evaluate((element) => getComputedStyle(element).filter))
      .not.toBe(beforeHover);

    await addLanguage.click();
    await expectGlassSurface(page.getByRole('dialog'));
    await expect(page.locator('#liquid-glass-refract')).toHaveCount(1);
    await page.getByRole('button', { name: 'Cancel' }).click();

    await page.getByRole('button', { name: 'Toggle theme' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expectGlassSurface(sidebar);
  }

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
