import { expect, test, type Page } from '@playwright/test';

/**
 * C-G04/C-G08 desktop live-sync acceptance (desktop-chromium only):
 * a mocked `window.pywebview.api` (bundle read, revision-checked save,
 * storage info) proves the Batch C sync ladder end-to-end in the real app:
 *
 *  - live poll adopts an external (MCP-style) vocabulary update without a
 *    restart, shows the quiet external-update toast (zero file paths),
 *    and preserves local desktop-owned fields;
 *  - a conflicted checked save reloads, merges and retries once,
 *    preserving BOTH the local and the external change;
 *  - STATE_BUSY retries cleanly;
 *  - a read-blocked hydration (bundle error) never saves over disk, and
 *    unblocks into a merge once a clean read succeeds;
 *  - a double conflict pauses with the sync-paused toast while the local
 *    change stays in the UI (and out of the disk file).
 *
 * The mock disk is driven from the test via `window.__mockDisk`.
 */

test.beforeEach(async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'desktop bridge only');
});

const NOW = Date.now();

function diskState() {
  return {
    schemaVersion: 11,
    texts: [{
      id: 'sync-text', title: 'Sync Reader', language: 'en',
      content: 'Alpha beta gamma delta epsilon harbour quiet before dawn.',
      createdAt: 1, updatedAt: 1,
    }],
    vocabulary: {
      alpha_en: {
        id: 'id-alpha', word: 'alpha', translation: 'first', tags: [], status: 'known',
        language: 'en', createdAt: NOW - 1000, updatedAt: NOW - 1000,
      },
    } as Record<string, Record<string, unknown>>,
    languages: [{ id: 'en', name: 'English' }],
    settings: {
      fontSize: 18, lineHeight: 1.6, useBookFont: true, readerMode: 'scrolled',
      doubleTapAction: 'ignore',
      ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
      sidebarCollapsed: false, reviewPolicyByLanguage: {}, homeLanguage: 'en',
    },
    preferences: {
      libraryLanguage: 'all', libraryCompletion: 'all', vocabularyLanguage: 'all',
      vocabularyStatus: 'all', reviewLanguage: 'all', reviewStatus: 'all',
      reviewDueOnly: true, reviewSessionLimit: 20, statsLanguage: 'all',
    },
    readingProgress: {},
    gamification: {},
  };
}

type MockDisk = {
  stateJson: string;
  revision: string;
  counter: number;
  saveCalls: Array<{ expected: string | null }>;
  bundleCalls: number;
  bundleError: string | null;
  busyOnce: boolean;
  conflictOnce: boolean;
  conflictAlways: boolean;
  pendingExternalJson: string | null;
};

async function installMock(page: Page, opts: { bundleError?: string } = {}) {
  await page.addInitScript(({ seedJson, bundleError }) => {
    const w = window as unknown as Record<string, unknown>;
    const mock: MockDisk = {
      stateJson: seedJson,
      revision: 'rev-0',
      counter: 0,
      saveCalls: [],
      bundleCalls: 0,
      bundleError: bundleError ?? null,
      busyOnce: false,
      conflictOnce: false,
      conflictAlways: false,
      pendingExternalJson: null,
    };
    const bump = () => `rev-${(mock.counter += 1)}`;
    const api = {
      load_state: async () => mock.stateJson,
      load_state_bundle: async () => {
        mock.bundleCalls += 1;
        if (mock.bundleError) return { error: mock.bundleError };
        return { state: mock.stateJson, revision: mock.revision };
      },
      save_state: async (json: string, expected?: string | null) => {
        mock.saveCalls.push({ expected: expected ?? null });
        if (mock.busyOnce) {
          mock.busyOnce = false;
          return { busy: true, error: 'STATE_BUSY' };
        }
        if (mock.conflictAlways) {
          mock.revision = bump();
          return { conflict: true, revision: mock.revision };
        }
        if (mock.conflictOnce) {
          mock.conflictOnce = false;
          if (mock.pendingExternalJson) mock.stateJson = mock.pendingExternalJson;
          mock.revision = bump();
          return { conflict: true, revision: mock.revision };
        }
        if (expected != null && expected !== mock.revision) {
          return { conflict: true, revision: mock.revision };
        }
        mock.stateJson = json;
        mock.revision = bump();
        return { revision: mock.revision };
      },
      get_storage_info: async () => ({
        path: '/mock/data', file: 'briklet_state.json',
        size_bytes: mock.stateJson.length, revision: mock.revision,
      }),
      get_sync_status: async () => ({ root: null, roots: [] }),
      change_data_folder: async () => ({ cancelled: true }),
      choose_data_folder: async () => ({ cancelled: true }),
      reveal_in_finder: async () => undefined,
      open_external: async () => undefined,
    };
    w.pywebview = { api };
    w.__mockDisk = mock;
    w.__mockBump = bump;
    localStorage.setItem('briklet-theme', 'light');
  }, { seedJson: JSON.stringify(diskState()), bundleError: opts.bundleError ?? null });
}

async function mockDisk(page: Page): Promise<MockDisk> {
  return page.evaluate(() => (window as unknown as { __mockDisk: MockDisk }).__mockDisk);
}

async function mockStateJson(page: Page): Promise<Record<string, any>> {
  return page.evaluate(() => JSON.parse((window as unknown as { __mockDisk: MockDisk }).__mockDisk.stateJson));
}

async function setMockDisk(page: Page, mutate: (state: Record<string, any>) => void) {
  const next = await mockStateJson(page);
  mutate(next);
  await page.evaluate((json) => {
    const w = window as unknown as { __mockDisk: MockDisk; __mockBump: () => string };
    w.__mockDisk.stateJson = json;
    w.__mockDisk.revision = w.__mockBump();
  }, JSON.stringify(next));
}

async function boot(page: Page) {
  await page.goto('/');
  await expect(page.locator('aside').getByRole('button', { name: /^Library/ })).toBeVisible();
  // Hydration (bundle read) plus any reconverge write settle.
  await expect.poll(async () => (await mockDisk(page)).bundleCalls).toBeGreaterThan(0);
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    (window as unknown as { __mockDisk: MockDisk }).__mockDisk.saveCalls.length = 0;
  });
}

async function addLocalWord(page: Page, word: string, translation: string) {
  await page.locator('aside').getByRole('button', { name: /^Vocabulary/ }).click();
  await page.getByRole('button', { name: 'Add Word / Phrase', exact: true }).click();
  const dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await dialog.locator('#new-word').fill(word);
  await dialog.locator('#new-translation').fill(translation);
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 10_000 });
}

const EXTERNAL_WORD = {
  id: 'id-external', word: 'externalword', translation: 'from assistant', tags: [],
  status: 'learning-1', language: 'en', createdAt: NOW, updatedAt: NOW + 60_000,
};

test('live poll adopts an external update with toast, preserving local desktop-owned fields', async ({ page }) => {
  test.setTimeout(180_000);
  await installMock(page);
  await boot(page);

  // External (MCP-style) writer changes disk: new vocabulary entry plus
  // desktop-owned fields that must NOT win over local values.
  await setMockDisk(page, (state) => {
    state.vocabulary.externalword_en = EXTERNAL_WORD;
    state.settings.fontSize = 22;
    state.gamification = { xp: { total: 999 } };
  });

  await expect(page.getByText('Updated with changes from an external assistant')).toBeVisible({ timeout: 12_000 });
  const toastText = await page.getByText('Updated with changes from an external assistant').textContent();
  expect(toastText).not.toContain('/mock');
  expect(toastText).not.toContain('briklet_state');

  // The merged state is persisted back exactly once-converged: external
  // vocabulary kept, local fontSize (18) preserved over the external 22.
  await expect.poll(async () => (await mockStateJson(page)).vocabulary?.externalword_en?.word ?? null, { timeout: 12_000 })
    .toBe('externalword');
  const disk = await mockStateJson(page);
  expect(disk.settings.fontSize).toBe(18);
  expect(disk.vocabulary.alpha_en.word).toBe('alpha');

  await page.locator('aside').getByRole('button', { name: /^Vocabulary/ }).click();
  await page.getByPlaceholder('Search vocabulary...').fill('externalword');
  await expect(page.locator('[data-slot="vocab-row"]')).toHaveCount(1);
});

test('conflict on checked save merges external + local and retries once with both preserved', async ({ page }) => {
  test.setTimeout(180_000);
  await installMock(page);
  await boot(page);

  const external = diskState();
  external.vocabulary.externalword_en = EXTERNAL_WORD;
  await page.evaluate((pending) => {
    const mock = (window as unknown as { __mockDisk: MockDisk }).__mockDisk;
    mock.conflictOnce = true;
    mock.pendingExternalJson = pending;
  }, JSON.stringify(external));

  await addLocalWord(page, 'localword', 'local translation');

  await expect.poll(async () => {
    const disk = await mockStateJson(page);
    return Boolean(disk.vocabulary?.localword_en && disk.vocabulary?.externalword_en);
  }, { timeout: 15_000 }).toBe(true);
  const disk = await mockStateJson(page);
  expect(disk.vocabulary.localword_en.translation).toBe('local translation');
  expect((await mockDisk(page)).saveCalls.length).toBeGreaterThanOrEqual(2);
});

test('STATE_BUSY on checked save retries cleanly and lands the local change', async ({ page }) => {
  test.setTimeout(180_000);
  await installMock(page);
  await boot(page);

  await page.evaluate(() => {
    (window as unknown as { __mockDisk: MockDisk }).__mockDisk.busyOnce = true;
  });
  await addLocalWord(page, 'busyword', 'busy translation');

  await expect.poll(async () => (await mockStateJson(page)).vocabulary?.busyword_en?.translation ?? null, { timeout: 15_000 })
    .toBe('busy translation');
  await expect(page.getByText('External sync is paused', { exact: false })).toHaveCount(0);
});

test('read-blocked hydration never saves over disk, then merges after a clean read', async ({ page }) => {
  test.setTimeout(240_000);
  await installMock(page, { bundleError: 'STATE_UNREADABLE' });
  await boot(page);

  await addLocalWord(page, 'blockedword', 'blocked translation');
  await page.waitForTimeout(2500);
  expect((await mockDisk(page)).saveCalls).toHaveLength(0);

  // Clean read becomes available with an external entry on disk; the next
  // poll/edit unblocks into a merge that keeps the disk entry.
  await page.evaluate((now) => {
    const w = window as unknown as { __mockDisk: MockDisk; __mockBump: () => string };
    w.__mockDisk.bundleError = null;
    const state = JSON.parse(w.__mockDisk.stateJson);
    state.vocabulary.diskword_en = {
      id: 'id-disk', word: 'diskword', translation: 'from disk', tags: [],
      status: 'learning-1', language: 'en', createdAt: now, updatedAt: now + 60_000,
    };
    w.__mockDisk.stateJson = JSON.stringify(state);
    w.__mockDisk.revision = w.__mockBump();
  }, NOW);
  await addLocalWord(page, 'secondword', 'second translation');

  await expect.poll(async () => {
    const disk = await mockStateJson(page);
    return Boolean(disk.vocabulary?.diskword_en && disk.vocabulary?.secondword_en);
  }, { timeout: 20_000 }).toBe(true);
});

test('double conflict pauses sync with toast while local state is kept', async ({ page }) => {
  test.setTimeout(240_000);
  await installMock(page);
  await boot(page);

  await page.evaluate(() => {
    (window as unknown as { __mockDisk: MockDisk }).__mockDisk.conflictAlways = true;
  });
  await addLocalWord(page, 'pausedword', 'paused translation');

  await expect(page.getByText('External sync is paused', { exact: false })).toBeVisible({ timeout: 15_000 });
  const calls = (await mockDisk(page)).saveCalls.length;
  expect(calls).toBeGreaterThanOrEqual(2);
  expect(calls).toBeLessThanOrEqual(3);

  // Local change stays visible in the UI even though sync paused...
  await page.getByPlaceholder('Search vocabulary...').fill('pausedword');
  await expect(page.locator('[data-slot="vocab-row"]')).toHaveCount(1);
  // ...and never reached the disk file.
  const disk = await mockStateJson(page);
  expect(disk.vocabulary.pausedword_en).toBeUndefined();
});
