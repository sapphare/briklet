import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

/**
 * Backup export share regression (briklet-m10-backup, spec §2.6/§4.4):
 *  - mocked Android BackupSharePlugin (faked Capacitor bridge: androidBridge
 *    + PluginHeaders + nativePromise seeded before the app loads) covers
 *    shared / cancelled / error and the duplicate-click exporting lock;
 *  - Web Share Level 2 (files) covers success, AbortError cancellation
 *    (silent), and non-abort failure falling back to <a download> with the
 *    downloaded toast + stamp (the briklet-brk-backup-export-fix contract;
 *    scripts/test-backup.mjs mirrors it);
 *  - the browser <a download> route itself (briklet-brk-browser-backup-
 *    download-fix): a REAL Playwright download event lands with the dated
 *    filename, the file parses as backup JSON, the toast names that exact
 *    file ("Backup downloaded: <filename>"), anchor cleanup is deferred
 *    (present right after click, gone ~5s later), and the downloaded bytes
 *    import back; desktop/Android `downloaded` toasts name the file too.
 *    The earlier blocker (src/main.tsx capture handler preventDefaulting
 *    blob: anchors) is fixed by the download-attribute exemption in
 *    briklet-brk-blob-download-handler-fix; the Vocabulary CSV export
 *    (same handler, deferred cleanup) gets a real-download landing test
 *    below too;
 *  - the desktop pywebview bridge routes FIRST to Api.save_backup:
 *    saved -> downloaded toast + stamp; cancelled -> silent; write error,
 *    bridge rejection, or an older shell without save_backup -> generic
 *    error toast, no stamp, and never a fake success via <a download>
 *    (WKWebView ignores it);
 *  - without file sharing the <a download> fallback fires, and the
 *    downloaded bytes import back through Settings without data loss
 *    (EN/IT/RU/TG/FA/AR samples, RTL titles included).
 * Cancelled exports must show no toast and must leave the auto-backup
 * timestamp untouched; failed exports show no success toast.
 * Synthetic state only, no device.
 */

const STAMP_KEY = 'briklet_last_backup_ts';
const SEED_STAMP = Date.now() - 60_000;

const SAMPLE_TEXTS = [
  { id: 'en1', title: 'Harbour at dawn', content: 'The harbour was quiet before dawn.', language: 'en', createdAt: 1, updatedAt: 2 },
  { id: 'it1', title: 'Il porto', content: 'Il porto era tranquillo prima dell’alba.', language: 'it', createdAt: 1, updatedAt: 2 },
  { id: 'ru1', title: 'Гавань на рассвете', content: 'Гавань была тихой перед рассветом.', language: 'ru', createdAt: 1, updatedAt: 2 },
  { id: 'tg1', title: 'Бандар дар саҳар', content: 'Бандар пеш аз саҳар ором буд.', language: 'tg', createdAt: 1, updatedAt: 2 },
  { id: 'fa1', title: 'بندر در سحر', content: 'بندر پیش از سحر آرام بود.', language: 'fa', createdAt: 1, updatedAt: 2 },
  { id: 'ar1', title: 'الميناء عند الفجر', content: 'كان الميناء هادئًا قبل الفجر.', language: 'ar', createdAt: 1, updatedAt: 2 },
];

function seedState(readingProgress: Record<string, unknown> = {}) {
  return {
    schemaVersion: 10,
    texts: SAMPLE_TEXTS,
    vocabulary: {},
    languages: [
      { id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' },
      { id: 'it', name: 'Italiano', dictionaryUrlTemplate: 'https://example.com/{word}' },
      { id: 'ru', name: 'Русский', dictionaryUrlTemplate: 'https://example.com/{word}' },
      { id: 'tg', name: 'Тоҷикӣ', dictionaryUrlTemplate: 'https://example.com/{word}' },
      { id: 'fa', name: 'فارسی', dictionaryUrlTemplate: 'https://example.com/{word}' },
      { id: 'ar', name: 'العربية', dictionaryUrlTemplate: 'https://example.com/{word}' },
    ],
    readingProgress,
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
        enabled: false,
        mode: 'own-key',
        provider: 'openrouter',
        openRouterModel: 'test/model',
        anthropicModel: 'test/anthropic',
        translationTarget: 'en',
      },
      atmosphere: { mode: 'neutral', customImage: null, intensity: 60, darkness: 60 },
    },
  };
}

async function seed(page: Page, state: ReturnType<typeof seedState> = seedState()) {
  await page.addInitScript(({ seedValue, stampKey, stamp }) => {
    // Seed once per tab: reload assertions must see the state the app itself
    // persisted (imported/cleared), not a fresh copy of the fixture.
    if (sessionStorage.getItem('briklet-backup-seeded') === '1') return;
    sessionStorage.setItem('briklet-backup-seeded', '1');
    localStorage.setItem('briklet_app_state', JSON.stringify(seedValue));
    localStorage.setItem(stampKey, String(stamp));
  }, { seedValue: state, stampKey: STAMP_KEY, stamp: SEED_STAMP });
}

/** The app state as persisted in the localStorage mirror. */
const savedState = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}'));

/**
 * Stateful desktop-bridge (pywebview) key mock backed by localStorage, so
 * deletions stay deleted across reloads. `deleteFails` makes delete_ai_key
 * throw like a locked secure store.
 */
async function installDesktopKeyMock(page: Page, opts: { deleteFails?: boolean } = {}) {
  await page.addInitScript(({ deleteFails }) => {
    const storeKey = 'briklet_mock_ai_keys';
    if (!localStorage.getItem(storeKey)) {
      localStorage.setItem(storeKey, JSON.stringify({
        openrouter: 'sk-or-v1-mock-openrouter-key',
        anthropic: 'sk-ant-mock-anthropic-key',
      }));
    }
    const readStore = () => JSON.parse(localStorage.getItem(storeKey) ?? '{}') as Record<string, string>;
    const writeStore = (store: Record<string, string>) => localStorage.setItem(storeKey, JSON.stringify(store));
    (window as unknown as { pywebview: unknown }).pywebview = {
      api: {
        get_ai_key: async (provider: string) => readStore()[provider] ?? null,
        set_ai_key: async (provider: string, key: string) => { writeStore({ ...readStore(), [provider]: key }); },
        delete_ai_key: async (provider: string) => {
          if (deleteFails) throw new Error('secure store locked');
          const store = readStore();
          delete store[provider];
          writeStore(store);
        },
      },
    };
  }, { deleteFails: opts.deleteFails === true });
}

const mockAiKeys = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('briklet_mock_ai_keys') ?? '{}') as Record<string, string>);

/** Mocked OpenRouter endpoints (key check, model catalog, chat) — no network. */
async function installAiProviderMocks(page: Page) {
  await page.route('**/api/v1/key', route => route.fulfill({
    status: 200, contentType: 'application/json', body: '{"data":{"label":"test"}}',
  }));
  await page.route('https://openrouter.ai/api/v1/models', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ data: [{ id: 'test/model', name: 'Test Model', context_length: 131072 }] }),
  }));
  await page.route('**/api/v1/chat/completions', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ choices: [{ message: { content: 'Mock answer' } }] }),
  }));
}

/** Open Brikky from the shell (sidebar footer desktop / header icon mobile). */
async function openBrikkyFromShell(page: Page) {
  await page.getByRole('button', { name: 'Brikky AI', exact: true }).evaluateAll(buttons => {
    const visible = buttons.find(button => (button as HTMLElement).offsetParent !== null) ?? buttons[0];
    (visible as HTMLElement).click();
  });
  // Name-scoped: a just-closed Danger Zone dialog can still be mounted
  // (data-closed, exiting) and would trip a bare [role="dialog"] locator.
  await expect(page.getByRole('dialog', { name: 'Brikky AI' })).toBeVisible();
}

async function importBackupPayload(page: Page, payload: unknown, name = 'briklet_backup_import.json') {
  await page.locator('input[type="file"][accept=".json"]').setInputFiles({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(payload), 'utf8'),
  });
}

/** Open the Clear All Data confirmation and confirm it. */
async function confirmClearAllData(page: Page) {
  await page.getByRole('button', { name: 'Clear All Data', exact: true }).first().click();
  await expect(page.locator('[role="dialog"]')).toBeVisible();
  await page.getByRole('button', { name: 'Delete Everything', exact: true }).click();
}

/** Fake the Capacitor Android bridge so the app takes its native paths. */
async function installAndroidShareMock(page: Page, mode: 'shared' | 'cancelled' | 'error', delayMs = 0) {
  await page.addInitScript(({ initialMode, delay }) => {
    const w = window as unknown as Record<string, unknown>;
    w.androidBridge = {};
    const state = {
      mode: initialMode as string,
      delayMs: delay as number,
      calls: [] as Array<{ plugin: string; method: string; filename: string; content: string; title?: string }>,
    };
    w.__backupShareMock = state;
    w.Capacitor = {
      PluginHeaders: [
        { name: 'BackupSharePlugin', methods: [{ name: 'shareBackup', rtype: 'promise' }] },
      ],
      nativePromise: async (plugin: string, method: string, options: { filename: string; content: string; title?: string }) => {
        state.calls.push({ plugin, method, filename: options.filename, content: options.content, title: options.title });
        if (state.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, state.delayMs));
        if (state.mode === 'error') throw new Error('mock share failure');
        return { status: state.mode };
      },
    };
  }, { initialMode: mode, delay: delayMs });
}

/**
 * Mocked desktop pywebview bridge with a controllable Api.save_backup.
 * load_state/load_state_bundle serve the seeded state (isDesktop() gates on
 * load_state); mode 'missing' omits save_backup like an older shell.
 */
async function installDesktopBackupMock(
  page: Page,
  mode: 'saved' | 'cancelled' | 'error' | 'reject' | 'missing',
) {
  await page.addInitScript(({ seedJson, initialMode }) => {
    const w = window as unknown as Record<string, unknown>;
    const state = {
      stateJson: seedJson as string,
      revision: 'rev-0',
      counter: 0,
      calls: [] as Array<{ filename: string; content: string }>,
    };
    const bump = () => `rev-${(state.counter += 1)}`;
    const api: Record<string, unknown> = {
      load_state: async () => state.stateJson,
      load_state_bundle: async () => ({ state: state.stateJson, revision: state.revision }),
      save_state: async (json: string) => {
        state.stateJson = json;
        state.revision = bump();
        return { revision: state.revision };
      },
      get_storage_info: async () => ({
        path: '/mock/data', file: 'briklet_state.json',
        size_bytes: state.stateJson.length, revision: state.revision,
      }),
      get_sync_status: async () => ({ root: null, roots: [] }),
      change_data_folder: async () => ({ cancelled: true }),
      choose_data_folder: async () => ({ cancelled: true }),
      reveal_in_finder: async () => undefined,
      open_external: async () => undefined,
    };
    if (initialMode !== 'missing') {
      api.save_backup = async (filename: string, content: string) => {
        state.calls.push({ filename, content });
        if (initialMode === 'reject') throw new Error('mock bridge failure');
        if (initialMode === 'error') return { error: 'BACKUP_WRITE_FAILED' };
        return { status: initialMode };
      };
    }
    w.pywebview = { api };
    w.__desktopBackupMock = state;
  }, { seedJson: JSON.stringify(seedState()), initialMode: mode });
}

/** Stub Web Share; mode 'none' removes it so the download fallback must fire. */
async function installWebShareMock(page: Page, mode: 'shared' | 'aborted' | 'error' | 'none') {
  await page.addInitScript((initialMode) => {
    const w = window as unknown as Record<string, unknown>;
    const state = {
      calls: [] as Array<{ title?: string; files: Array<{ name: string; type: string }> }>,
    };
    w.__webShareMock = state;
    Object.defineProperty(window.navigator, 'share', {
      configurable: true,
      value: initialMode === 'none' ? undefined : async (data: { title?: string; files?: File[] }) => {
        state.calls.push({
          title: data.title,
          files: (data.files ?? []).map((f) => ({ name: f.name, type: f.type })),
        });
        if (initialMode === 'aborted') throw new DOMException('The user aborted a share request.', 'AbortError');
        if (initialMode === 'error') throw new Error('mock web share failure');
      },
    });
    Object.defineProperty(window.navigator, 'canShare', {
      configurable: true,
      value: initialMode === 'none' ? undefined : (data: { files?: File[] }) => Boolean(data?.files?.length),
    });
  }, mode);
}

/**
 * Capture <a download> clicks (filename + blob bytes) in-page. Asserting the
 * real anchor click + blob is deterministic even when Chromium's download
 * manager event is delayed, and identical bytes feed the import round-trip.
 */
async function installDownloadCapture(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const blobs = new Map<string, Blob>();
    const originalCreate = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      const url = originalCreate(obj as Blob);
      if (obj instanceof Blob) blobs.set(url, obj);
      return url;
    };
    w.__downloadCapture = null;
    document.addEventListener('click', (event) => {
      const target = event.target as { closest?: (sel: string) => HTMLAnchorElement | null } | null;
      const anchor = target?.closest?.('a[download]') ?? null;
      if (!anchor) return;
      const record = { filename: anchor.download, text: null as string | null };
      w.__downloadCapture = record;
      const blob = blobs.get(anchor.href);
      if (blob) void blob.text().then((text) => { record.text = text; });
    }, true);
  });
}

type DownloadCapture = { filename: string; text: string | null } | null;

async function openSettings(page: Page) {
  const entry = page.getByRole('button', { name: 'Settings', exact: true }).filter({ visible: true }).first();
  await expect(entry).toBeVisible();
  await entry.click();
}

const exportButton = (page: Page) => page.getByRole('button', { name: 'Export Backup', exact: true });

/** Click Export, reopening Settings if a dev-server reload resets the view. */
async function clickExport(page: Page) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const button = exportButton(page);
      if (!(await button.isVisible().catch(() => false))) await openSettings(page);
      await button.click({ timeout: 6000 });
      return;
    } catch {
      await page.waitForTimeout(400);
    }
  }
  await clickExport(page);
}

async function capturedDownload(page: Page, timeout = 10_000): Promise<{ filename: string; text: string }> {
  await expect.poll(
    () => page.evaluate(() => (window as unknown as { __downloadCapture: DownloadCapture }).__downloadCapture),
    { timeout },
  ).not.toBeNull();
  await expect.poll(
    () => page.evaluate(() => (window as unknown as { __downloadCapture: DownloadCapture }).__downloadCapture?.text ?? null),
    { timeout },
  ).not.toBeNull();
  return page.evaluate(() => {
    const capture = (window as unknown as { __downloadCapture: { filename: string; text: string | null } }).__downloadCapture;
    return { filename: capture.filename, text: capture.text as string };
  });
}

const backupStamp = (page: Page) =>
  page.evaluate((key) => localStorage.getItem(key), STAMP_KEY);

test('Android mock: shared backup opens the native plugin once and stamps', async ({ page }) => {
  await seed(page);
  await installAndroidShareMock(page, 'shared');
  await page.goto('/');
  await openSettings(page);
  await clickExport(page);

  await expect(page.getByText('Backup ready to share', { exact: true })).toBeVisible();
  const calls = await page.evaluate(() => (window as unknown as { __backupShareMock: { calls: unknown[] } }).__backupShareMock.calls);
  expect(calls).toHaveLength(1);
  const [call] = calls as Array<{ plugin: string; method: string; filename: string; content: string }>;
  expect(call.plugin).toBe('BackupSharePlugin');
  expect(call.method).toBe('shareBackup');
  expect(call.filename).toMatch(/^briklet_backup_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.json$/);
  const payload = JSON.parse(call.content) as { texts: Array<{ id: string }>; readingProgress?: unknown };
  expect(payload.texts.map((t) => t.id)).toEqual(SAMPLE_TEXTS.map((t) => t.id));
  expect(payload.readingProgress).toEqual({});
  const stamp = Number(await backupStamp(page));
  expect(stamp).toBeGreaterThan(SEED_STAMP);
  expect(stamp).toBeLessThanOrEqual(Date.now());
});

test('Android mock: cancelled share shows no toast and does not stamp', async ({ page }) => {
  await seed(page);
  await installAndroidShareMock(page, 'cancelled');
  await page.goto('/');
  await openSettings(page);
  await clickExport(page);

  // Settle briefly: a success/error toast would appear immediately; none may.
  await page.waitForTimeout(600);
  await expect(page.getByText('Backup ready to share', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/Backup downloaded/)).toHaveCount(0);
  await expect(page.getByText('Could not export backup. Please try again.', { exact: true })).toHaveCount(0);
  expect(await backupStamp(page)).toBe(String(SEED_STAMP));
});

test('Android mock: share failure shows the error toast and does not stamp', async ({ page }) => {
  await seed(page);
  await installAndroidShareMock(page, 'error');
  await page.goto('/');
  await openSettings(page);
  await clickExport(page);

  await expect(page.getByText('Could not export backup. Please try again.', { exact: true })).toBeVisible();
  expect(await backupStamp(page)).toBe(String(SEED_STAMP));
});

test('Android mock: duplicate clicks are locked while the export is in flight', async ({ page }) => {
  await seed(page);
  await installAndroidShareMock(page, 'shared', 1500);
  await page.goto('/');
  await openSettings(page);
  await clickExport(page);

  // Busy state: relabelled and disabled for the whole flight.
  const busy = page.getByRole('button', { name: 'Preparing backup…' });
  await expect(busy).toBeVisible();
  await expect(busy).toBeDisabled();
  await busy.click({ force: true }).catch(() => undefined);

  await expect(page.getByText('Backup ready to share', { exact: true })).toBeVisible();
  const calls = await page.evaluate(() => (window as unknown as { __backupShareMock: { calls: unknown[] } }).__backupShareMock.calls);
  expect(calls).toHaveLength(1);
});

test('Web Share: file share success stamps and shows the shared toast', async ({ page }) => {
  await seed(page);
  await installWebShareMock(page, 'shared');
  await page.goto('/');
  await openSettings(page);
  await clickExport(page);

  await expect(page.getByText('Backup ready to share', { exact: true })).toBeVisible();
  const calls = await page.evaluate(() => (window as unknown as { __webShareMock: { calls: Array<{ title?: string; files: Array<{ name: string; type: string }> }> } }).__webShareMock.calls);
  expect(calls).toHaveLength(1);
  expect(calls[0].files).toHaveLength(1);
  expect(calls[0].files[0].name).toMatch(/^briklet_backup_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.json$/);
  expect(calls[0].files[0].type).toBe('application/json');
  expect(Number(await backupStamp(page))).toBeGreaterThan(SEED_STAMP);
});

test('Web Share: AbortError is a silent cancel (no toast, no stamp)', async ({ page }) => {
  await seed(page);
  await installWebShareMock(page, 'aborted');
  await page.goto('/');
  await openSettings(page);
  await clickExport(page);

  await page.waitForTimeout(600);
  await expect(page.getByText('Backup ready to share', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Could not export backup. Please try again.', { exact: true })).toHaveCount(0);
  expect(await backupStamp(page)).toBe(String(SEED_STAMP));
});

test('Web Share: non-abort failure falls back to <a download> (downloaded toast + stamp, no error toast)', async ({ page }) => {
  await seed(page);
  await installWebShareMock(page, 'error');
  await installDownloadCapture(page);
  await page.goto('/');
  await openSettings(page);
  await clickExport(page);

  // The share stack failed, so the export must land via the download route:
  // real anchor + dated name + payload texts, downloaded toast, stamp moved.
  const captured = await capturedDownload(page);
  expect(captured.filename).toMatch(/^briklet_backup_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.json$/);
  const payload = JSON.parse(captured.text) as { texts: Array<{ id: string }> };
  expect(payload.texts.map((t) => t.id)).toEqual(SAMPLE_TEXTS.map((t) => t.id));
  const calls = await page.evaluate(() => (window as unknown as { __webShareMock: { calls: unknown[] } }).__webShareMock.calls);
  expect(calls).toHaveLength(1);
  // Exact toast: the dated filename from the download, nothing vaguer.
  await expect(page.getByText(`Backup downloaded: ${captured.filename}`, { exact: true })).toBeVisible();
  await expect(page.getByText('Could not export backup. Please try again.', { exact: true })).toHaveCount(0);
  expect(Number(await backupStamp(page))).toBeGreaterThan(SEED_STAMP);
});

test('Desktop bridge: save_backup saved shows downloaded toast, stamps, and never touches <a download>', async ({ page }) => {
  await seed(page);
  await installDesktopBackupMock(page, 'saved');
  await installDownloadCapture(page);
  await page.goto('/');
  await openSettings(page);
  await clickExport(page);

  const calls = await page.evaluate(() => (window as unknown as { __desktopBackupMock: { calls: Array<{ filename: string; content: string }> } }).__desktopBackupMock.calls);
  expect(calls).toHaveLength(1);
  expect(calls[0].filename).toMatch(/^briklet_backup_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.json$/);
  // Exact toast names the file the SAVE dialog wrote.
  await expect(page.getByText(`Backup downloaded: ${calls[0].filename}`, { exact: true })).toBeVisible();
  const payload = JSON.parse(calls[0].content) as { texts: Array<{ id: string }> };
  expect(payload.texts.map((t) => t.id)).toEqual(SAMPLE_TEXTS.map((t) => t.id));
  expect(Number(await backupStamp(page))).toBeGreaterThan(SEED_STAMP);
  // WKWebView ignores <a download>: success must come from the bridge only.
  expect(await page.evaluate(() => (window as unknown as { __downloadCapture: unknown }).__downloadCapture)).toBeNull();
});

test('Desktop bridge: save_backup cancelled is silent (no toast, no stamp, no <a download>)', async ({ page }) => {
  await seed(page);
  await installDesktopBackupMock(page, 'cancelled');
  await installDownloadCapture(page);
  await page.goto('/');
  await openSettings(page);
  await clickExport(page);

  await page.waitForTimeout(600);
  await expect(page.getByText(/Backup downloaded/)).toHaveCount(0);
  await expect(page.getByText('Backup ready to share', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Could not export backup. Please try again.', { exact: true })).toHaveCount(0);
  const calls = await page.evaluate(() => (window as unknown as { __desktopBackupMock: { calls: unknown[] } }).__desktopBackupMock.calls);
  expect(calls).toHaveLength(1);
  expect(await backupStamp(page)).toBe(String(SEED_STAMP));
  expect(await page.evaluate(() => (window as unknown as { __downloadCapture: unknown }).__downloadCapture)).toBeNull();
});

for (const mode of ['error', 'reject', 'missing'] as const) {
  test(`Desktop bridge: save_backup ${mode} shows the error toast, no stamp, no fake <a download>`, async ({ page }) => {
    await seed(page);
    await installDesktopBackupMock(page, mode);
    await installDownloadCapture(page);
    await page.goto('/');
    await openSettings(page);
    await clickExport(page);

    await expect(page.getByText('Could not export backup. Please try again.', { exact: true })).toBeVisible();
    await expect(page.getByText(/Backup downloaded/)).toHaveCount(0);
    expect(await backupStamp(page)).toBe(String(SEED_STAMP));
    expect(await page.evaluate(() => (window as unknown as { __downloadCapture: unknown }).__downloadCapture)).toBeNull();
    if (mode !== 'missing') {
      const calls = await page.evaluate(() => (window as unknown as { __desktopBackupMock: { calls: unknown[] } }).__desktopBackupMock.calls);
      expect(calls).toHaveLength(1);
    }
  });
}

test('fallback: <a download> fires with a dated name and stamps', async ({ page }) => {
  await seed(page);
  await installWebShareMock(page, 'none');
  await installDownloadCapture(page);
  await page.goto('/');
  await openSettings(page);

  await clickExport(page);
  const captured = await capturedDownload(page);
  expect(captured.filename).toMatch(/^briklet_backup_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.json$/);
  const payload = JSON.parse(captured.text) as {
    texts: Array<{ id: string; title: string; content: string }>;
    schemaVersion: number;
    version: string;
  };
  expect(payload.texts.map((t) => t.id)).toEqual(SAMPLE_TEXTS.map((t) => t.id));
  for (const sample of SAMPLE_TEXTS) {
    const found = payload.texts.find((t) => t.id === sample.id);
    expect(found?.title).toBe(sample.title);
    expect(found?.content).toBe(sample.content);
  }
  await expect(page.getByText(`Backup downloaded: ${captured.filename}`, { exact: true })).toBeVisible();
  expect(Number(await backupStamp(page))).toBeGreaterThan(SEED_STAMP);
});

// Regression for the handler defect found 2026-12-15: src/main.tsx used to
// preventDefault blob: anchors, so no download event fired (15s timeout on
// all 3 projects) despite the deferred-cleanup fix. The handler now returns
// early for a[download]; this test must stay a real download-event check.
test('browser download: a real download event lands, names the toast file, imports back', async ({ page }) => {
  await seed(page);
  await installWebShareMock(page, 'none');
  // No installDownloadCapture here on purpose: this proves the browser's
  // own download manager receives a real blob download (the Safar defect:
  // "Backup downloaded!" with no file anywhere), not just an anchor click.
  await page.goto('/');
  await openSettings(page);

  const downloadPromise = page.waitForEvent('download', { timeout: 15_000 });
  await clickExport(page);

  // Deferred cleanup (briklet-brk-browser-backup-download-fix): the anchor
  // is NOT removed synchronously after click(). It must still be in the DOM
  // right after the click, giving the engine time to commit the download.
  await expect.poll(async () => page.locator('a[download]').count()).toBeGreaterThan(0);

  const download = await downloadPromise;
  const filename = download.suggestedFilename();
  expect(filename).toMatch(/^briklet_backup_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.json$/);

  // (c)/(a) The toast names that exact file.
  await expect(page.getByText(`Backup downloaded: ${filename}`, { exact: true })).toBeVisible();
  await expect(page.getByText('Backup downloaded!', { exact: true })).toHaveCount(0);
  expect(Number(await backupStamp(page))).toBeGreaterThan(SEED_STAMP);

  // (b) The landed file parses as a valid backup with the seeded slices.
  // path() only resolves once the download has completed to disk.
  const path = await download.path();
  expect(path).toBeTruthy();
  const text = await readFile(path as string, 'utf8');
  const payload = JSON.parse(text) as {
    texts: Array<{ id: string; title: string; content: string }>;
    vocabulary: Record<string, unknown>;
    languages: Array<{ id: string }>;
    readingProgress: Record<string, unknown>;
    schemaVersion: number;
    version: string;
    exportedAt: number;
  };
  expect(payload.texts.map((t) => t.id)).toEqual(SAMPLE_TEXTS.map((t) => t.id));
  for (const sample of SAMPLE_TEXTS) {
    const found = payload.texts.find((t) => t.id === sample.id);
    expect(found?.title).toBe(sample.title);
    expect(found?.content).toBe(sample.content);
  }
  expect(payload.vocabulary).toEqual({});
  expect(payload.languages.map((l) => l.id)).toEqual(['en', 'it', 'ru', 'tg', 'fa', 'ar']);
  expect(payload.readingProgress).toEqual({});
  expect(typeof payload.schemaVersion).toBe('number');
  expect(payload.version).toBe('1.0.0');
  expect(Number.isFinite(payload.exportedAt)).toBe(true);

  // Deferred cleanup eventually fires as one unit (anchor gone ~5s after click).
  await expect.poll(async () => page.locator('a[download]').count(), { timeout: 12_000 }).toBe(0);

  // (d) The exact downloaded bytes import back through Settings.
  await page.locator('input[type="file"][accept=".json"]').setInputFiles({
    name: filename,
    mimeType: 'application/json',
    buffer: Buffer.from(text, 'utf8'),
  });
  await expect(page.getByText('Backup imported successfully!', { exact: true })).toBeVisible();
  await expect.poll(async () => page.evaluate(() => {
    const raw = localStorage.getItem('briklet_app_state');
    if (!raw) return [];
    const state = JSON.parse(raw) as { texts?: Array<{ id: string; title: string }> };
    return (state.texts ?? []).map((t) => `${t.id}:${t.title}`);
  })).toEqual(expect.arrayContaining(SAMPLE_TEXTS.map((t) => `${t.id}:${t.title}`)));
});

test('browser download: Vocabulary CSV export lands as a real file', async ({ page }) => {
  const state = seedState();
  state.vocabulary = {
    alpha_en: { id: 'csv-a', word: 'alpha', translation: 'first', tags: [], status: 'learning-1', language: 'en', createdAt: 10, updatedAt: 10 },
    beta_en: { id: 'csv-b', word: 'beta', translation: 'second', tags: [], status: 'new', language: 'en', createdAt: 20, updatedAt: 20 },
  } as unknown as typeof state.vocabulary;
  await seed(page, state);
  await page.goto('/');

  // Sidebar entry on desktop; bottom-nav entry on mobile (same fallback
  // pattern as product-consistency's openSidebarPage).
  const sidebarVocab = page.locator('aside').getByRole('button', { name: /^Vocabulary/ }).first();
  try {
    await expect(sidebarVocab).toBeVisible({ timeout: 2500 });
    await sidebarVocab.click();
  } catch {
    await page.locator('nav').getByRole('button', { name: /^Vocabulary/ }).first().click();
  }
  await expect(page.getByRole('button', { name: 'More actions', exact: true })).toBeVisible();

  const downloadPromise = page.waitForEvent('download', { timeout: 15_000 });
  await page.getByRole('button', { name: 'More actions', exact: true }).click();
  await page.getByRole('menuitem', { name: /Export to Anki/ }).click();

  // Deferred cleanup (same contract as backup): anchor still in DOM just
  // after the click, not synchronously removed.
  await expect.poll(async () => page.locator('a[download]').count()).toBeGreaterThan(0);

  const download = await downloadPromise;
  const filename = download.suggestedFilename();
  expect(filename).toMatch(/^briklet_anki_export_\d{4}-\d{2}-\d{2}\.csv$/);
  await expect(page.getByText('Exported 2 words to CSV', { exact: true })).toBeVisible();

  const path = await download.path();
  expect(path).toBeTruthy();
  const text = await readFile(path as string, 'utf8');
  const lines = text.split('\n');
  expect(lines[0]).toContain('Word,Translation');
  expect(lines.join('\n')).toContain('"alpha","first"');
  expect(lines.join('\n')).toContain('"beta","second"');

  await expect.poll(async () => page.locator('a[download]').count(), { timeout: 12_000 }).toBe(0);
});

test('round-trip: an exported backup imports back without data loss', async ({ page }) => {
  await seed(page);
  await installWebShareMock(page, 'none');
  await installDownloadCapture(page);
  await page.goto('/');
  await openSettings(page);

  await clickExport(page);
  const captured = await capturedDownload(page);
  const buffer = Buffer.from(captured.text, 'utf8');

  // Import the exact exported bytes through Settings → Import Backup.
  await page.locator('input[type="file"][accept=".json"]').setInputFiles({
    name: captured.filename,
    mimeType: 'application/json',
    buffer,
  });
  await expect(page.getByText('Backup imported successfully!', { exact: true })).toBeVisible();

  await expect.poll(async () => page.evaluate(() => {
    const raw = localStorage.getItem('briklet_app_state');
    if (!raw) return [];
    const state = JSON.parse(raw) as { texts?: Array<{ id: string; title: string }> };
    return (state.texts ?? []).map((t) => `${t.id}:${t.title}`);
  })).toEqual(expect.arrayContaining(SAMPLE_TEXTS.map((t) => `${t.id}:${t.title}`)));
});

// --- Batch C: portable readingProgress, PRIV-03 consent, DATA-02 clear ------

test('portable progress: exported backup carries readingProgress and re-import restores it', async ({ page }) => {
  const progress = {
    en1: {
      chapterIndex: -1, scrollTop: 120, anchor: 5,
      progressPercent: 42, status: 'in-progress', updatedAt: 1_700_000_000_000,
    },
  };
  await seed(page, seedState(progress));
  await installWebShareMock(page, 'none');
  await installDownloadCapture(page);
  await page.goto('/');
  await openSettings(page);

  await clickExport(page);
  const captured = await capturedDownload(page);
  const payload = JSON.parse(captured.text) as { readingProgress?: Record<string, unknown> };
  expect(payload.readingProgress).toEqual(progress);

  // Wipe local progress by importing a progress-free copy first, so the
  // restore below can only come from the exported bytes.
  const wiped = seedState();
  await importBackupPayload(page, wiped);
  await expect(page.getByText('Backup imported successfully!', { exact: true })).toBeVisible();
  await expect.poll(async () => (await savedState(page)).readingProgress?.en1).toBeUndefined();
  // Let the first success toast expire so the second import's toast is unambiguous.
  await expect(page.getByText('Backup imported successfully!', { exact: true })).toHaveCount(0);

  await importBackupPayload(page, payload);
  await expect(page.getByText('Backup imported successfully!', { exact: true })).toBeVisible();
  await expect.poll(async () => (await savedState(page)).readingProgress?.en1?.progressPercent).toBe(42);
  const restored = (await savedState(page)).readingProgress.en1;
  expect(restored.status).toBe('in-progress');
  expect(restored.scrollTop).toBe(120);
  expect(restored.anchor).toBe(5);
});

test('legacy backup without readingProgress imports cleanly', async ({ page }) => {
  await seed(page);
  await installWebShareMock(page, 'none');
  await page.goto('/');
  await openSettings(page);

  const legacy = seedState() as unknown as Record<string, unknown>;
  delete legacy.readingProgress;
  await importBackupPayload(page, legacy);
  await expect(page.getByText('Backup imported successfully!', { exact: true })).toBeVisible();
  await expect.poll(async () => (await savedState(page)).texts?.length).toBe(SAMPLE_TEXTS.length);
  await expect.poll(async () => (await savedState(page)).readingProgress).toEqual({});
});

test('PRIV-03: importing an ai.enabled backup while AI is off keeps AI off, also after reload', async ({ page }) => {
  await seed(page); // seeded with ai.enabled: false
  await page.goto('/');
  await openSettings(page);

  const incoming = seedState();
  incoming.settings.ai.enabled = true;
  await importBackupPayload(page, incoming);
  await expect(page.getByText('Backup imported successfully!', { exact: true })).toBeVisible();
  await expect.poll(async () => (await savedState(page)).settings?.ai?.enabled).toBe(false);

  await page.reload();
  await openSettings(page);
  await expect.poll(async () => (await savedState(page)).settings?.ai?.enabled).toBe(false);
  await expect(page.getByRole('switch', { name: 'Enable AI' })).not.toBeChecked();
});

test('DATA-02: clear dialog names AI chat sessions and stored API keys; confirming clears texts and both provider keys durably', async ({ page }) => {
  await seed(page);
  await installDesktopKeyMock(page);
  await page.goto('/');
  await openSettings(page);
  await expect.poll(async () => Object.keys(await mockAiKeys(page)).sort()).toEqual(['anthropic', 'openrouter']);

  await page.getByRole('button', { name: 'Clear All Data', exact: true }).first().click();
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('reading progress');
  await expect(dialog).toContainText('AI chat sessions');
  await expect(dialog).toContainText('stored API keys');
  await dialog.getByRole('button', { name: 'Delete Everything', exact: true }).click();

  await expect(page.getByText('All data cleared', { exact: true })).toBeVisible();
  await expect(page.locator('[role="dialog"]')).toHaveCount(0);
  await expect.poll(async () => Object.keys(await mockAiKeys(page))).toEqual([]);
  await expect.poll(async () =>
    ((await savedState(page)).texts ?? []).map((t: { id: string }) => t.id)).not.toContain('en1');

  // Durable across reload: seeded texts and both keys stay gone.
  await page.reload();
  await expect.poll(async () => Object.keys(await mockAiKeys(page))).toEqual([]);
  await expect.poll(async () =>
    ((await savedState(page)).texts ?? []).map((t: { id: string }) => t.id)).not.toContain('en1');
});

test('DATA-02: confirming Clear All Data removes in-memory Brikky chat sessions', async ({ page }) => {
  const aiOn = seedState();
  aiOn.settings.ai.enabled = true;
  await seed(page, aiOn);
  await installDesktopKeyMock(page);
  await installAiProviderMocks(page);
  await page.goto('/');

  await openBrikkyFromShell(page);
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog.locator('textarea')).toBeVisible();
  await dialog.locator('textarea').fill('session-marker question');
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  // The sr-only live region repeats the answer text; assert on the rendered turn.
  await expect(dialog.locator('p', { hasText: 'Mock answer' }).first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('[role="dialog"]')).toHaveCount(0);

  await openSettings(page);
  await confirmClearAllData(page);
  await expect(page.getByText('All data cleared', { exact: true })).toBeVisible();

  // No reload: only the clear itself can have emptied the in-memory session.
  // (AI is reset to off by the clear, so Brikky shows its zero-turn setup
  // panel; a surviving session would still render its turn paragraphs above
  // that panel. The sr-only announcer is asserted empty too — the C1 fix
  // resets announcement residue on clearAllAiSessions().)
  await openBrikkyFromShell(page);
  const reopened = page.getByRole('dialog', { name: 'Brikky AI' });
  await expect(reopened.locator('p', { hasText: 'Mock answer' })).toHaveCount(0);
  await expect(reopened.locator('p', { hasText: 'session-marker question' })).toHaveCount(0);
  await expect(reopened.locator('div[role="status"].sr-only')).toHaveText('');
  await expect(reopened.getByRole('button', { name: 'Enable AI in Settings' })).toBeVisible();
  await expect(reopened.locator('textarea')).toHaveCount(0);
});

test('DATA-02 failure: mocked delete_ai_key failure shows the error toast and clears nothing', async ({ page }) => {
  await seed(page);
  await installDesktopKeyMock(page, { deleteFails: true });
  await page.goto('/');
  await openSettings(page);

  await page.getByRole('button', { name: 'Clear All Data', exact: true }).first().click();
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Delete Everything', exact: true }).click();

  await expect(page.getByText('Failed to clear all data. Please try again.', { exact: true })).toBeVisible();
  await expect(page.getByText('All data cleared', { exact: true })).toHaveCount(0);
  // The dialog stays open for a retry, and nothing was cleared.
  await expect(page.locator('[role="dialog"]')).toBeVisible();
  await expect.poll(async () =>
    ((await savedState(page)).texts ?? []).map((t: { id: string }) => t.id)).toContain('en1');
  await expect.poll(async () => Object.keys(await mockAiKeys(page)).sort()).toEqual(['anthropic', 'openrouter']);
});

// --- Batch C review P2-2: schema vs persistence import failures -------------

test('P2-2 malformed-entry backups show importFailed (not importSaveFailed) and keep existing data', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  await openSettings(page);

  const malformed = [
    { texts: [null], vocabulary: {}, languages: [], settings: {} },
    { texts: [], vocabulary: {}, languages: [null], settings: {} },
  ];
  for (const payload of malformed) {
    await importBackupPayload(page, payload, 'malformed-backup.json');
    await expect(page.getByText('Failed to import data. Invalid file format.', { exact: true })).toBeVisible();
    await expect(page.getByText('Failed to save imported backup. Your previous data was kept.', { exact: true })).toHaveCount(0);
    await expect.poll(async () =>
      ((await savedState(page)).texts ?? []).map((t: { id: string }) => t.id)).toContain('en1');
    // Let the error toast expire so the next import's toast is unambiguous.
    await expect(page.getByText('Failed to import data. Invalid file format.', { exact: true })).toHaveCount(0);
  }

  // Existing data intact across reload too (nothing malformed was persisted).
  await page.reload();
  await openSettings(page);
  await expect.poll(async () =>
    ((await savedState(page)).texts ?? []).map((t: { id: string }) => t.id)).toContain('en1');
});

test('R-P2-1 nested malformed backup values show importFailed and keep app renderable across reload', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  await openSettings(page);

  const malformed = [
    { texts: [], vocabulary: { w: null }, languages: [{ id: 'en', name: 'English' }], settings: {} },
    { texts: [{ id: 'a', content: 'x', language: 'en' }], vocabulary: {}, languages: [{ id: 'en', name: 'English' }], settings: {} },
    { texts: [], vocabulary: { w: { word: 'hi', language: 'en' } }, languages: [{ id: 'en', name: 'English' }], settings: {} },
    { texts: [], vocabulary: {}, languages: [{ id: 'en', name: 'English' }], settings: { ankiExportFields: null }, gamification: { xp: null } },
    { texts: [], vocabulary: {}, languages: [{ id: 'en', name: 'English' }], settings: {}, gamification: { xp: { history: [{}] } } },
  ];
  for (const payload of malformed) {
    await importBackupPayload(page, payload, 'nested-malformed-backup.json');
    await expect(page.getByText('Failed to import data. Invalid file format.', { exact: true })).toBeVisible();
    await expect(page.getByText('Failed to save imported backup. Your previous data was kept.', { exact: true })).toHaveCount(0);
    await expect.poll(async () =>
      ((await savedState(page)).texts ?? []).map((t: { id: string }) => t.id)).toContain('en1');
    await expect(page.getByText('Failed to import data. Invalid file format.', { exact: true })).toHaveCount(0);
  }

  // Reload proves nothing unrenderable persisted and no reload crash loop occurs.
  await page.reload();
  await openSettings(page);
  await expect.poll(async () =>
    ((await savedState(page)).texts ?? []).map((t: { id: string }) => t.id)).toContain('en1');
});

test('R2-P2-1 valid xp.history backup imports and Statistics opens cleanly', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  await openSettings(page);

  const validWithHistory = {
    ...seedState(),
    gamification: {
      xp: {
        total: 30,
        level: 1,
        currentLevelXp: 30,
        nextLevelXp: 100,
        history: [
          {
            timestamp: Date.now() - 60_000,
            amount: 30,
            source: 'review',
            description: 'gamification.xp.reviewCorrect',
          },
        ],
      },
    },
  };
  await importBackupPayload(page, validWithHistory, 'valid-xp-history.json');
  await expect(page.getByText('Backup imported successfully!', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Statistics', exact: true }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Statistics', exact: true })).toBeVisible();
});

test('P2-2 persistence failure during import shows importSaveFailed (not backupImported) and keeps existing data', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  await openSettings(page);

  // Both durable backends fail: IndexedDB transactions on the state store
  // throw, and the localStorage mirror write for the state key throws.
  // persistStateDurably then rethrows, importState rejects before
  // committing React state, and Settings must report the save failure.
  await page.evaluate(() => {
    const proto = IDBDatabase.prototype as unknown as Record<string, unknown>;
    const origTransaction = proto.transaction as (...args: unknown[]) => IDBTransaction;
    proto.transaction = function (this: IDBDatabase, ...args: unknown[]) {
      if (args[0] === 'state') throw new Error('idb-store-blocked-for-test');
      return Reflect.apply(origTransaction, this, args) as IDBTransaction;
    };
    const origSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, k: string, v: string) {
      if (this === localStorage && k === 'briklet_app_state') throw new Error('quota-exceeded-for-test');
      return origSetItem.call(this, k, v);
    };
  });

  const incoming = seedState();
  incoming.texts[0].title = 'Should Not Persist';
  await importBackupPayload(page, incoming);
  await expect(page.getByText('Failed to save imported backup. Your previous data was kept.', { exact: true })).toBeVisible();
  await expect(page.getByText('Backup imported successfully!', { exact: true })).toHaveCount(0);
  await expect.poll(async () =>
    ((await savedState(page)).texts ?? []).map((t: { id: string }) => t.id)).toContain('en1');
  await expect.poll(async () => (await savedState(page)).texts?.[0]?.title).not.toBe('Should Not Persist');

  // Reload (patches gone): the pre-import library is what boots.
  await page.reload();
  await openSettings(page);
  await expect.poll(async () =>
    ((await savedState(page)).texts ?? []).map((t: { id: string }) => t.id)).toContain('en1');
});
