import { expect, test, type Page } from '@playwright/test';

/**
 * Backup restore safety batch: invalid/malformed files and future-schema
 * backups must leave the library untouched, a valid restore must ask first
 * with current-vs-incoming counts, and cancelling must write nothing.
 *
 * Synthetic data only — the seed and uploaded files live in the test.
 */

const state = {
  schemaVersion: 7,
  texts: [
    { id: 'current-1', title: 'Current Synthetic Book', content: 'alpha beta', language: 'de', createdAt: 1, updatedAt: 1 },
    { id: 'current-2', title: 'Second Current Book', content: 'gamma delta', language: 'de', createdAt: 2, updatedAt: 2 },
  ],
  vocabulary: {
    alpha_de: { id: 'w1', word: 'alpha', translation: 'first', tags: [], status: 'learning-1', language: 'de', createdAt: 1, updatedAt: 1 },
    beta_de: { id: 'w2', word: 'beta', translation: 'second', tags: [], status: 'learning-2', language: 'de', createdAt: 2, updatedAt: 2 },
  },
  languages: [{ id: 'de', name: 'German', dictionaryUrlTemplate: 'https://example.com/{word}' }],
  settings: {
    fontSize: 18,
    lineHeight: 1.6,
    useBookFont: false,
    readerMode: 'scrolled',
    doubleTapAction: 'ignore',
    ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
    sidebarCollapsed: false,
    hideParentWords: false,
  },
  preferences: { libraryLanguage: 'all', libraryCompletion: 'all' },
  readingProgress: {},
};

const validOlderBackup = {
  schemaVersion: 1,
  texts: [
    { id: 'restored-1', title: 'Restored Synthetic Book', content: 'epsilon', language: 'de', createdAt: 10, updatedAt: 10 },
  ],
  vocabulary: {
    epsilon_de: { id: 'r1', word: 'epsilon', translation: 'fifth', tags: [], status: 'known', language: 'de', createdAt: 10, updatedAt: 10 },
  },
  languages: [{ id: 'de', name: 'German' }],
  settings: { fontSize: 21 },
};

async function clickNav(page: Page, name: RegExp) {
  const sidebarButton = page.locator('aside').getByRole('button', { name });
  if (await sidebarButton.isVisible()) {
    await sidebarButton.click();
  } else {
    // Below md there is no sidebar, and Settings is deliberately not one of
    // the five bottom-bar destinations — it is the gear in the header.
    const headerButton = page.locator('header.app-top-bar').getByRole('button', { name });
    if (await headerButton.isVisible()) {
      await headerButton.click();
    } else {
      await page.locator('nav.app-bottom-bar').getByRole('button', { name }).click();
    }
  }

  // Navigation alone is not enough: the restore tests only mean something if
  // the Settings surface with its backup controls actually rendered.
  if (name.source.startsWith('^Settings')) {
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await expect(page.locator('input[type="file"]')).toBeAttached();
  }
}

const savedState = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}'));

const upload = async (page: Page, name: string, content: string) => {
  await page.locator('input[type="file"]').setInputFiles({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(content),
  });
  await expect(page.locator('[data-slot="restore-preview"]')).toHaveCount(0);
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript((seed) => {
    if (sessionStorage.getItem('restore-seeded') === '1') return;
    sessionStorage.setItem('restore-seeded', '1');
    localStorage.setItem('briklet_app_state', JSON.stringify(seed));
  }, state);
});

test('rejects malformed and future backups without touching the library', async ({ page }) => {
  await page.goto('/');
  await clickNav(page, /^Settings/);

  await upload(page, 'broken.json', '{ not json');
  await expect(page.getByText('Invalid backup file format')).toBeVisible();
  expect((await savedState(page)).texts).toHaveLength(2);

  await upload(page, 'future.json', JSON.stringify({ schemaVersion: 99, texts: [], vocabulary: {}, languages: [], settings: {} }));
  await expect(page.getByText(/newer version of Briklet \(v99\)/)).toBeVisible();
  expect((await savedState(page)).texts).toHaveLength(2);

  await clickNav(page, /^Library/);
  await expect(page.getByRole('heading', { name: 'Current Synthetic Book' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Second Current Book' })).toBeVisible();
});

test('shows counts, and cancelling keeps the current library', async ({ page }) => {
  await page.goto('/');
  await clickNav(page, /^Settings/);
  await page.locator('input[type="file"]').setInputFiles({
    name: 'older-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(validOlderBackup)),
  });

  const preview = page.locator('[data-slot="restore-preview"]');
  await expect(preview).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Restore backup?' })).toBeVisible();
  await expect(preview).toContainText('Current');
  await expect(preview).toContainText('Backup');
  await expect(preview).toContainText('Books');
  await expect(preview).toContainText('Words');
  await expect(preview).toContainText('Languages');
  await expect(page.getByText(/upgraded to v7/)).toBeVisible();
  await page.screenshot({ path: 'docs/screenshots/restore/synthetic-confirmation.png' });

  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('[data-slot="restore-preview"]')).toHaveCount(0);

  await clickNav(page, /^Library/);
  await expect(page.getByRole('heading', { name: 'Current Synthetic Book' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Restored Synthetic Book' })).toHaveCount(0);
});

test('a confirmed valid restore replaces the library through migrations', async ({ page }) => {
  await page.goto('/');
  await clickNav(page, /^Settings/);
  await page.locator('input[type="file"]').setInputFiles({
    name: 'older-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(validOlderBackup)),
  });

  await expect(page.getByRole('heading', { name: 'Restore backup?' })).toBeVisible();
  await page.getByRole('button', { name: 'Restore backup' }).click();
  await expect(page.getByText('Backup imported successfully!')).toBeVisible();

  await clickNav(page, /^Library/);
  await expect(page.getByRole('heading', { name: 'Restored Synthetic Book' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Current Synthetic Book' })).toHaveCount(0);

  // The v1 file went through the migration chain and is persisted at v7.
  await expect.poll(async () => (await savedState(page)).settings.fontSize).toBe(21);
  expect((await savedState(page)).schemaVersion).toBe(7);
});
