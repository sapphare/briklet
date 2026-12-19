import { expect, test, type Page } from '@playwright/test';

/**
 * Rapid-close settings regression (bai14-persist).
 *
 * The real failure: a settings change made inside the 500 ms persist debounce
 * before a full unload could be lost, because pagehide writes the localStorage
 * mirror synchronously while its IndexedDB write is best-effort; booting from
 * IndexedDB then reverted the change (only readingProgress was recency-merged).
 *
 * Four cases:
 *  - fast close/reload for the atmosphere slider and the AI switch, with no
 *    wait for persistence (the realistic user path);
 *  - deterministic staged races for a stale IndexedDB record (newer mirror
 *    must win) and an older mirror (newer IndexedDB must win).
 *
 * Synthetic state only; no provider, network or real user data.
 */

const STORAGE_KEY = 'briklet_app_state';

function baseState(opts: { intensity?: number; aiEnabled?: boolean; stamp?: number } = {}) {
  const { intensity = 60, aiEnabled = false, stamp } = opts;
  return {
    schemaVersion: 10,
    settings: {
      fontSize: 18,
      lineHeight: 1.6,
      useBookFont: true,
      readerMode: 'scrolled',
      doubleTapAction: 'none',
      ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
      sidebarCollapsed: false,
      hideParentWords: false,
      uiLocale: 'en',
      homeLanguage: 'en',
      ai: {
        enabled: aiEnabled,
        mode: 'own-key',
        provider: 'openrouter',
        openRouterModel: 'test/model',
        anthropicModel: 'test/anthropic',
        translationTarget: 'en',
      },
      atmosphere: { mode: 'neutral', customImage: null, intensity, darkness: 60 },
    },
    languages: [{ id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' }],
    texts: [],
    vocabulary: {},
    readingProgress: {},
    ...(stamp === undefined ? {} : { settingsUpdatedAt: stamp }),
  };
}

/** Seed the first boot only: later reloads must keep whatever the app wrote. */
async function seedFirstBoot(page: Page, state: unknown) {
  await page.addInitScript(({ key, data }) => {
    // A one-shot marker, not "key missing": the F1 cases deliberately clear
    // the mirror, and a key-based guard would silently re-seed it on reload.
    if (!sessionStorage.getItem('briklet_test_seeded')) {
      localStorage.setItem(key, JSON.stringify(data));
      sessionStorage.setItem('briklet_test_seeded', '1');
    }
  }, { key: STORAGE_KEY, data: state });
}

async function openSettings(page: Page) {
  // Sidebar item on desktop; a gear in the mobile header (the bottom bar
  // carries the five main destinations and leaves Settings out).
  const entry = page.getByRole('button', { name: 'Settings', exact: true }).filter({ visible: true }).first();
  await expect(entry).toBeVisible();
  await entry.click();
}

const intensityText = (page: Page) => page.getByTestId('atmosphere-intensity').innerText();
const intensityValue = async (page: Page) => {
  const text = await intensityText(page);
  const match = text.match(/(\d+)%/);
  if (!match) throw new Error(`No intensity percentage in: ${text}`);
  return Number(match[1]);
};

/**
 * Stage the rapid-exit end state: mirror = `mirror`, IndexedDB = `idb`.
 * Writing the state key through localStorage is blocked from then on, so the
 * app's own pagehide flush cannot replace the staged mirror.
 */
async function stageRace(page: Page, mirror: unknown, idb: unknown) {
  await page.evaluate(async ({ key, mirrorState, idbState }) => {
    const original = Storage.prototype.setItem;
    original.call(localStorage, key, JSON.stringify(mirrorState));
    Storage.prototype.setItem = function (this: Storage, k: string, v: string) {
      if (this === localStorage && k === key) return;
      return original.call(this, k, v);
    };
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('briklet-db', 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('state')) req.result.createObjectStore('state');
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('state', 'readwrite');
        tx.objectStore('state').put(idbState, 'app');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  }, { key: STORAGE_KEY, mirrorState: mirror, idbState: idb });
}

test('fast close: atmosphere intensity survives a reload inside the 500 ms debounce', async ({ page }) => {
  await seedFirstBoot(page, baseState({ intensity: 60 }));
  await page.goto('/');
  await openSettings(page);

  // Base UI puts the aria-label on the Slider root (role group); the thumb is
  // the unnamed role="slider" inside it.
  const slider = page.getByRole('group', { name: 'Background intensity' }).getByRole('slider');
  await expect(slider).toBeVisible();
  const before = await intensityValue(page);
  expect(before).toBe(60);

  // Keyboard steps, then reload with no persistence wait. Each step resets
  // the debounce, so the last change is well inside the 500 ms window.
  await slider.focus();
  for (let i = 0; i < 15; i += 1) await page.keyboard.press('ArrowRight');
  const after = await intensityValue(page);
  expect(after).toBeGreaterThan(before);

  await page.reload();
  await openSettings(page);
  expect(await intensityValue(page)).toBe(after);
});

test('fast close: AI off survives a reload inside the 500 ms debounce', async ({ page }) => {
  await seedFirstBoot(page, baseState({ aiEnabled: true }));
  await page.goto('/');
  await openSettings(page);

  const aiSwitch = page.getByRole('switch', { name: 'Enable AI' });
  await expect(aiSwitch).toBeChecked();
  await aiSwitch.click();
  await expect(aiSwitch).not.toBeChecked();

  await page.reload();
  await openSettings(page);
  await expect(page.getByRole('switch', { name: 'Enable AI' })).not.toBeChecked();
});

test('rapid-close settings: a newer mirror outranks a stale IndexedDB record', async ({ page }) => {
  const OLD = baseState({ intensity: 35 });
  const NEW = baseState({ intensity: 75, stamp: 1_000_000_001_000 });

  await seedFirstBoot(page, OLD);
  await page.goto('/');
  await openSettings(page);
  // Let setup writes settle so the staged state is the last one before reload.
  await page.waitForTimeout(800);

  await stageRace(page, NEW, OLD);
  await page.reload();
  await openSettings(page);

  expect(await intensityValue(page)).toBe(75);

  // Converged: the newer settings were written back to IndexedDB too.
  const persisted = await page.evaluate(async () => {
    const value = await new Promise<unknown>((resolve, reject) => {
      const req = indexedDB.open('briklet-db', 1);
      req.onsuccess = () => {
        const db = req.result;
        const get = db.transaction('state', 'readonly').objectStore('state').get('app');
        get.onsuccess = () => { resolve(get.result); db.close(); };
        get.onerror = () => reject(get.error);
      };
      req.onerror = () => reject(req.error);
    });
    return value as { settings?: { atmosphere?: { intensity?: number } }; settingsUpdatedAt?: number } | null;
  });
  expect(persisted?.settings?.atmosphere?.intensity).toBe(75);
  expect(typeof persisted?.settingsUpdatedAt).toBe('number');
});

/**
 * Stage a mirror-less boot: IndexedDB holds `idbState`, the state key is
 * missing/corrupt, and the app's pagehide flush cannot restore a valid mirror.
 */
async function stageIdbOnly(page: Page, idb: unknown, mode: 'missing' | 'corrupt') {
  await page.evaluate(async ({ key, idbState, kind }) => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, k: string, v: string) {
      if (this === localStorage && k === key) return;
      return original.call(this, k, v);
    };
    if (kind === 'corrupt') original.call(localStorage, key, '{not-json');
    else localStorage.removeItem(key);
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('briklet-db', 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('state')) req.result.createObjectStore('state');
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('state', 'readwrite');
        tx.objectStore('state').put(idbState, 'app');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  }, { key: STORAGE_KEY, idbState: idb, kind: mode });
}

/** Boot 75% first so the saved record is real, then stage the mirror-less boot. */
async function bootSavedThenStage(page: Page, saved: unknown, mode: 'missing' | 'corrupt') {
  await seedFirstBoot(page, saved);
  await page.goto('/');
  await openSettings(page);
  expect(await intensityValue(page)).toBe(75);
  await page.waitForTimeout(800);
  await stageIdbOnly(page, saved, mode);
  await page.reload();
  await openSettings(page);
}

test('F1: a missing mirror keeps IndexedDB settings instead of defaults', async ({ page }) => {
  const SAVED = baseState({ intensity: 75, stamp: 1_700_000_000_000 });
  await bootSavedThenStage(page, SAVED, 'missing');
  expect(await intensityValue(page)).toBe(75);
});

test('F1: a corrupt mirror keeps IndexedDB settings instead of defaults', async ({ page }) => {
  const SAVED = baseState({ intensity: 75, stamp: 1_700_000_000_000 });
  await bootSavedThenStage(page, SAVED, 'corrupt');
  expect(await intensityValue(page)).toBe(75);
});

test('F1: a denied mirror read keeps IndexedDB settings instead of defaults', async ({ page }) => {
  const SAVED = baseState({ intensity: 75, stamp: 1_700_000_000_000 });
  await seedFirstBoot(page, SAVED);
  await page.goto('/');
  await openSettings(page);
  expect(await intensityValue(page)).toBe(75);
  await page.waitForTimeout(800);

  // Deny only the state-key read (other storage stays usable), then boot:
  // localStorage.getItem throws SecurityError, as in blocked-cookie contexts.
  await page.addInitScript((key) => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function (this: Storage, k: string) {
      if (this === localStorage && k === key) throw new DOMException('denied', 'SecurityError');
      return original.call(this, k);
    };
  }, STORAGE_KEY);
  await page.evaluate((key) => localStorage.removeItem(key), STORAGE_KEY);
  await page.reload();
  await openSettings(page);
  expect(await intensityValue(page)).toBe(75);
});

test('rapid-close settings: a newer IndexedDB record outranks an older mirror', async ({ page }) => {
  const OLD = baseState({ intensity: 35, stamp: 1_000_000_000_000 });
  const NEW = baseState({ intensity: 75, stamp: 1_000_000_001_000 });

  // Boot on NEW so the app's own pagehide flush agrees with the newer record.
  await seedFirstBoot(page, NEW);
  await page.goto('/');
  await openSettings(page);
  await page.waitForTimeout(800);

  await stageRace(page, OLD, NEW);
  await page.reload();
  await openSettings(page);

  // IndexedDB is authoritative for equal or newer stamps; the stale mirror
  // must not roll the setting back.
  expect(await intensityValue(page)).toBe(75);
});

test('reset still beats a stale IndexedDB settings record', async ({ page }) => {
  const SAVED = baseState({ intensity: 75, stamp: 1_700_000_000_000 });
  await seedFirstBoot(page, SAVED);
  await page.goto('/');
  await openSettings(page);
  expect(await intensityValue(page)).toBe(75);
  await page.waitForTimeout(800);

  await page.getByRole('button', { name: 'Clear All Data' }).click();
  await page.getByRole('button', { name: 'Delete Everything' }).click();
  // DATA-02 awaits key deletion + durable IndexedDB commit before showing the toast;
  // reload immediately after clear settles (no 500 ms debounce wait).
  await expect(page.getByText('All data cleared', { exact: true })).toBeVisible();
  await page.reload();
  await openSettings(page);
  expect(await intensityValue(page)).toBe(60);
});
