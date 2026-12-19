import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * BRK-01 acceptance (RECONCILED D1/D2, BATCH-A-UX §1): unified touch /
 * mouse selection with the WordStatusArc coexistence model.
 *
 *  - 450 ms hold + release seeds the unified selection (bar + 2 handles)
 *    without Copy Mode; hold-drag onto an arc chip grades and clears;
 *  - movement past ~16 px during the hold cancels it; tap-to-extend and
 *    handle drags reshape the range;
 *  - desktop drag (>= 6 px) selects with the same bar; Escape and the
 *    `briklet:hardware-back` event clear the selection in place;
 *  - cancelling a dialog opened over a selection keeps the selection
 *    (director-locked §1.5); bar Cancel is the explicit clear;
 *  - AI Explain is hidden with AI off and muted-but-present when on but
 *    unrequestable, with zero network traffic either way;
 *  - F-3 (A-G05): a prior explicit Translate must not leave stale
 *    autoTranslateOnOpen behind — opening the editor for an annotated
 *    entry with an empty own translation via WordInfoPopup fires zero
 *    provider requests until Autotranslate is pressed explicitly;
 *  - all five acceptance expressions save as single entries (zero
 *    component-word entries), with edit-before-save and duplicate ->
 *    Update-CTA handling, and cross-text phrase recognition in both
 *    readers; Copy Mode native selection filters hidden copy (A-G02).
 */

const isTouchProject = (name: string) => name.includes('mobile') || name.includes('phone');
const isDesktop = () => test.info().project.name === 'desktop-chromium';

function seedState(aiEnabled: boolean) {
  return {
    schemaVersion: 11,
    texts: [
      {
        id: 'flat-one', title: 'Flat One', language: 'en',
        content: 'Alpha beta gamma delta epsilon. Please take into account my earlier message about the harbour and the ferry schedule for tomorrow morning.',
        createdAt: 1, updatedAt: 1,
      },
      {
        id: 'flat-two', title: 'Flat Two', language: 'en',
        content: 'Another note before sailing: please take into account the weather and the tide coming in.',
        createdAt: 1, updatedAt: 1,
      },
      {
        id: 'book-en', title: 'Harbour Book', language: 'en', format: 'epub', content: '',
        chapters: [
          { id: 'bc1', title: 'Harbour', html: '<p>Harbour notes for the season. Please take into account the tide tables for tonight and tomorrow.</p><p>More harbour text follows here.</p>' },
        ],
        createdAt: 1, updatedAt: 1,
      },
      {
        id: 'flat-es', title: 'Texto ES', language: 'es',
        content: 'Estoy de acuerdo con el plan general para el puerto y salimos temprano.',
        createdAt: 1, updatedAt: 1,
      },
      {
        id: 'flat-de', title: 'Text DE', language: 'de',
        content: 'Das ist auf jeden Fall richtig und wichtig fuer uns alle hier.',
        createdAt: 1, updatedAt: 1,
      },
      {
        id: 'flat-fa', title: 'متن فارسی', language: 'fa',
        content: 'به نظر می\u200Cرسد که این تصمیم درست است و برای همه مهم است.',
        createdAt: 1, updatedAt: 1,
      },
      {
        id: 'flat-tr', title: 'Metin TR', language: 'tr',
        content: 'Bunu fark etmek gerekir çünkü sonuçlar herkes için önemlidir ve acildir.',
        createdAt: 1, updatedAt: 1,
      },
      {
        id: 'punctuated', title: 'Punctuated Book', language: 'en', format: 'epub', content: 'Kappa lambda mu.',
        chapters: [
          { id: 'p1', title: 'Opening', html: '<p>Prelude alpha beta.</p>' },
          {
            id: 'p2', title: 'Second Chapter',
            html: '<p>Before <em>Kappa</em>, “lambda” — mu; nu xi? Omicron.</p>'
              + '<p>Visible <span style="display:none">SECRET HIDDEN</span>bridge: <strong>sigma</strong>, tau.</p>',
          },
        ],
        createdAt: 1, updatedAt: 1,
      },
    ],
    vocabulary: {},
    languages: [
      { id: 'en', name: 'English' },
      { id: 'es', name: 'Spanish' },
      { id: 'de', name: 'German' },
      { id: 'fa', name: 'Persian' },
      { id: 'tr', name: 'Turkish' },
    ],
    settings: {
      fontSize: 18,
      lineHeight: 1.6,
      useBookFont: true,
      readerMode: 'scrolled',
      doubleTapAction: 'ignore',
      ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
      sidebarCollapsed: false,
      reviewPolicyByLanguage: {},
      homeLanguage: 'en',
      ai: {
        enabled: aiEnabled,
        mode: 'own-key',
        provider: 'openrouter',
        openRouterModel: '',
        anthropicModel: '',
        translationTarget: 'en',
      },
    },
    preferences: {
      libraryLanguage: 'all', libraryCompletion: 'all', vocabularyLanguage: 'all',
      vocabularyStatus: 'all', reviewLanguage: 'all', reviewStatus: 'all',
      reviewDueOnly: true, reviewSessionLimit: 20, statsLanguage: 'all',
    },
    readingProgress: {
      punctuated: { chapterIndex: 1, scrollTop: 0, anchor: 0, updatedAt: 1000 },
    },
  };
}

async function boot(page: Page, aiEnabled = false) {
  await page.addInitScript(({ seed, key }) => {
    if (!sessionStorage.getItem(key)) {
      localStorage.setItem('briklet_app_state', JSON.stringify(seed));
      sessionStorage.setItem(key, '1');
    }
    localStorage.setItem('briklet-theme', 'light');
  }, { seed: seedState(aiEnabled), key: `__brk01_seed_${aiEnabled ? 'on' : 'off'}` });
  // Hermetic AI endpoints: count any attempt, never call live services.
  await page.route('**/api/v1/chat/completions', (route) => route.abort());
  await page.route('https://openrouter.ai/**', (route) => route.abort());
  await page.route('https://api.anthropic.com/**', (route) => route.abort());
  await page.goto('/');
}

async function clickNav(page: Page, name: RegExp) {
  const sidebarButton = page.locator('aside').getByRole('button', { name });
  const bottomButton = page.locator('nav.app-bottom-bar').getByRole('button', { name });
  // Poll briefly: right after view transitions the sidebar can be
  // momentarily unlaid-out, and an instant isVisible check falls through
  // to the mobile bottom bar that never appears on desktop.
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (await sidebarButton.isVisible()) {
      await sidebarButton.click();
      return;
    }
    if (await bottomButton.isVisible()) {
      await bottomButton.click();
      return;
    }
    await page.waitForTimeout(200);
  }
  await sidebarButton.click();
}

async function openText(page: Page, title: string) {
  await clickNav(page, /^Library/);
  const card = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: title });
  await card.getByRole('button', { name: `Open book: ${title}` }).click();
  await expect(page.locator('span[data-start], span[data-word]').first()).toBeVisible();
  await page.waitForTimeout(350);
}

const bar = (page: Page) => page.locator('[data-slot="word-selection-bar"]');

type Pt = { x: number; y: number };
type Cdp = Awaited<ReturnType<BrowserContext['newCDPSession']>>;

async function touchStart(page: Page, p: Pt): Promise<Cdp> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...p, id: 1, radiusX: 10, radiusY: 10, force: 1 }] });
  return cdp;
}
async function touchMove(cdp: Cdp, p: Pt) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...p, id: 1, radiusX: 10, radiusY: 10, force: 1 }] });
}
async function touchEnd(cdp: Cdp) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach().catch(() => undefined);
}
async function touchTap(page: Page, p: Pt) {
  const cdp = await touchStart(page, p);
  await page.waitForTimeout(60);
  await touchEnd(cdp);
}
async function dragSteps(page: Page, cdp: Cdp, from: Pt, to: Pt, steps = 10, stepMs = 40) {
  for (let i = 1; i <= steps; i += 1) {
    await touchMove(cdp, { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps });
    await page.waitForTimeout(stepMs);
  }
}

async function wordCenter(page: Page, word: string, kind: 'flat' | 'book' = 'flat'): Promise<Pt> {
  const sel = kind === 'flat' ? 'span[data-start]' : 'span[data-word]';
  return page.evaluate(([s, w]) => {
    const vw = window.innerWidth; const vh = window.innerHeight;
    for (const el of Array.from(document.querySelectorAll(s))) {
      if ((el.textContent ?? '').trim().toLowerCase() !== w.toLowerCase()) continue;
      const r = (el as HTMLElement).getBoundingClientRect();
      if (r.width > 0 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw) {
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
    }
    return null;
  }, [sel, word] as const).then((p) => { expect(p, `word ${word} not visible`).not.toBeNull(); return p!; });
}

/** Touch-hold a word 450 ms (arc opens while held), then release in place. */
async function holdReleaseWord(page: Page, word: string, kind: 'flat' | 'book' = 'flat') {
  const from = await wordCenter(page, word, kind);
  const cdp = await touchStart(page, from);
  await page.waitForTimeout(620);
  await expect(page.locator('[data-slot="word-status-arc"]'), 'arc did not open on hold').toBeVisible({ timeout: 5_000 });
  await touchEnd(cdp);
  await page.waitForTimeout(250);
  return from;
}

/** Select a word range with the input natural to the current project. */
async function selectRange(page: Page, first: string, last: string, kind: 'flat' | 'book' = 'flat') {
  if (isDesktop()) {
    const a = await wordCenter(page, first, kind);
    const b = await wordCenter(page, last, kind);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 12 });
    await page.mouse.up();
  } else {
    await holdReleaseWord(page, first, kind);
    // Sync on the seeded selection actually landing, then drag the end
    // handle across to the last word (tap-to-extend's tap point can land
    // inside the handle hit area for short seeded words like `de`).
    await expect(bar(page)).toBeVisible({ timeout: 6_000 });
    const end = await page.evaluate(([sel, w]) => {
      for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
        if ((el.textContent ?? '').trim().toLowerCase() !== w.toLowerCase()) continue;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.bottom > 0 && r.top < window.innerHeight) {
          return { left: r.x, cx: r.x + r.width / 2, right: r.right - 2, y: r.top + r.height / 2 };
        }
      }
      return null;
    }, [kind === 'flat' ? 'span[data-start]' : 'span[data-word]', last] as const);
    expect(end, `last word ${last} not visible`).not.toBeNull();
    // Tap-to-extend at the last word's centre first (works when the tap
    // lands clear of the end handle), then drag the end handle to the
    // last word's right edge as the reliable path for short seeded words
    // (`de`): if the tap already extended, the handle sits at that same
    // edge and the drag is a no-op. The tap occasionally lands before the
    // seeded selection commits, so retry until the end handle moves to
    // the last word's neighbourhood.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await touchTap(page, { x: end!.cx, y: end!.y });
      await page.waitForTimeout(400);
      const probe = await page.locator('[data-slot="word-selection-handle-end"]').boundingBox();
      if (probe && probe.x + probe.width / 2 >= end!.left - 30 && probe.x + probe.width / 2 <= end!.right + 32) break;
    }
    const handle = page.locator('[data-slot="word-selection-handle-end"]');
    const handleBox = await handle.boundingBox();
    expect(handleBox).not.toBeNull();
    const fromHandle = { x: handleBox!.x + handleBox!.width / 2, y: handleBox!.y + handleBox!.height / 2 };
    const cdp = await touchStart(page, fromHandle);
    await dragSteps(page, cdp, fromHandle, { x: end!.right, y: end!.y }, 10, 45);
    await touchEnd(cdp);
    await page.waitForTimeout(500);
  }
  await expect(bar(page)).toBeVisible({ timeout: 6_000 });
}

function savedVocabulary(page: Page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}').vocabulary ?? {});
}

async function openSaveExpressionDialog(page: Page) {
  await bar(page).getByRole('button', { name: 'Save expression' }).click();
  const dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  const input = dialog.locator('[data-slot="dialogs-expression-input"]');
  await expect(input).toBeVisible();
  return { dialog, input };
}

test('touch hold + release seeds the unified selection (handles, bar order, no overflow, AI Explain hidden when off)', async ({ page }) => {
  test.skip(!isTouchProject(test.info().project.name), 'touch only');
  test.setTimeout(180_000);
  await boot(page, false);
  await openText(page, 'Flat One');

  await holdReleaseWord(page, 'alpha');
  await expect(page.locator('[data-slot="word-status-arc"]')).toBeHidden({ timeout: 5_000 });
  await expect(bar(page)).toBeVisible();
  // Two 44 px handles.
  for (const slot of ['word-selection-handle-start', 'word-selection-handle-end']) {
    const handle = page.locator(`[data-slot="${slot}"]`);
    await expect(handle).toBeVisible();
    const box = await handle.boundingBox();
    expect(box, `${slot} has no box`).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(43.5);
    expect(box!.height).toBeGreaterThanOrEqual(43.5);
  }
  // Exact bar order with AI off: Translate · Save expression · Cards · Cancel.
  const labels = await bar(page).evaluate((el) =>
    [...el.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim() ?? ''),
  );
  expect(labels).toEqual(['Translate', 'Save expression', 'Create cards from selected text', 'Cancel']);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test('touch hold-drag onto a chip grades and leaves nothing selected', async ({ page }) => {
  test.skip(!isTouchProject(test.info().project.name), 'touch only');
  test.setTimeout(180_000);
  await boot(page, false);
  await openText(page, 'Flat One');

  const from = await wordCenter(page, 'beta');
  const cdp = await touchStart(page, from);
  await page.waitForTimeout(620);
  await expect(page.locator('[data-slot="word-status-arc"]')).toBeVisible({ timeout: 5_000 });
  await page.waitForTimeout(220);
  const chip = await page.evaluate(() => {
    const el = document.querySelector('[data-slot="status-arc-item"][data-status="learning-1"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  expect(chip).not.toBeNull();
  await dragSteps(page, cdp, from, chip!);
  await page.waitForTimeout(80);
  await touchEnd(cdp);
  await expect.poll(async () => (await savedVocabulary(page)).beta_en?.status ?? null).toBe('learning-1');
  await expect(page.locator('[data-slot="word-status-arc"]')).toBeHidden();
  await expect(bar(page)).toBeHidden();
});

test('moving past 16px during the hold cancels it (no arc, no selection)', async ({ page }) => {
  test.skip(!isTouchProject(test.info().project.name), 'touch only');
  test.setTimeout(180_000);
  await boot(page, false);
  await openText(page, 'Flat One');

  const from = await wordCenter(page, 'alpha');
  const cdp = await touchStart(page, from);
  await page.waitForTimeout(120);
  await dragSteps(page, cdp, from, { x: from.x, y: from.y - 48 }, 4, 30);
  await page.waitForTimeout(700);
  await expect(page.locator('[data-slot="word-status-arc"]')).toBeHidden();
  await touchEnd(cdp);
  await page.waitForTimeout(400);
  await expect(page.locator('[data-slot="word-status-arc"]')).toBeHidden();
  await expect(bar(page)).toBeHidden();
});

test('tap-to-extend grows the range and the end handle drag shrinks it', async ({ page }) => {
  test.skip(!isTouchProject(test.info().project.name), 'touch only');
  test.setTimeout(240_000);
  await boot(page, false);
  await openText(page, 'Flat One');

  await holdReleaseWord(page, 'Alpha');
  const gamma = await wordCenter(page, 'gamma');
  await touchTap(page, gamma);
  await page.waitForTimeout(300);
  await expect(bar(page)).toBeVisible();

  let { dialog, input } = await openSaveExpressionDialog(page);
  await expect(input).toHaveValue(/Alpha beta gamma/);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  // Dialog cancel keeps the selection (locked §1.5 caveat).
  await expect(bar(page)).toBeVisible();

  // Drag the end handle back onto `beta`: range shrinks to Alpha..beta.
  const handle = page.locator('[data-slot="word-selection-handle-end"]');
  const handleBox = await handle.boundingBox();
  expect(handleBox).not.toBeNull();
  const beta = await wordCenter(page, 'beta');
  const cdp = await touchStart(page, { x: handleBox!.x + handleBox!.width / 2, y: handleBox!.y + handleBox!.height / 2 });
  await dragSteps(page, cdp, { x: handleBox!.x + handleBox!.width / 2, y: handleBox!.y + handleBox!.height / 2 }, beta, 10, 45);
  await touchEnd(cdp);
  await page.waitForTimeout(300);

  ({ dialog, input } = await openSaveExpressionDialog(page));
  const value = await input.inputValue();
  expect(value).toContain('Alpha');
  expect(value).toContain('beta');
  expect(value).not.toContain('gamma');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await bar(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(bar(page)).toBeHidden();
});

test('desktop drag selects; Escape and hardware-back clear in place; dialog cancel keeps selection', async ({ page }) => {
  test.skip(!isDesktop(), 'desktop only');
  test.setTimeout(240_000);
  await boot(page, false);
  await openText(page, 'Flat One');

  await selectRange(page, 'Alpha', 'gamma');
  await expect(page.locator('[data-slot="word-selection-handle-start"]')).toBeVisible();
  await expect(page.locator('[data-slot="word-selection-handle-end"]')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(bar(page)).toBeHidden();
  // Still in the reader (Escape did not navigate away).
  await expect(page.locator('span[data-start]').first()).toBeVisible();

  await selectRange(page, 'Alpha', 'beta');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('briklet:hardware-back')));
  await expect(bar(page)).toBeHidden({ timeout: 5_000 });
  await expect(page.locator('span[data-start]').first()).toBeVisible();

  // Dialog over a selection: cancel dismisses ONLY the dialog.
  await selectRange(page, 'Alpha', 'beta');
  await bar(page).getByRole('button', { name: 'Translate' }).click();
  const dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(bar(page)).toBeVisible();
  await bar(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(bar(page)).toBeHidden();
});

test('AI Explain muted when AI is on but unrequestable, with zero network calls', async ({ page }) => {
  test.setTimeout(240_000);
  const aiRequests: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    if (/openrouter|anthropic|api\/v1\/chat/i.test(url)) aiRequests.push(url);
  });
  await boot(page, true);
  await openText(page, 'Flat One');

  await selectRange(page, 'Alpha', 'beta');
  const explain = bar(page).getByRole('button', { name: 'Explain with AI' });
  await expect(explain).toBeVisible();
  await expect(explain).toHaveAttribute('data-muted', 'true');
  expect(aiRequests).toEqual([]);

  await explain.click();
  // Muted opens the setup/offline notice, still zero provider traffic.
  await expect(page.getByRole('dialog').last()).toBeVisible({ timeout: 10_000 });
  expect(aiRequests).toEqual([]);
  await page.keyboard.press('Escape');
});

test('F-3: stale autoTranslate does not fire on WordInfoPopup edit of an empty-translation entry', async ({ page }) => {
  test.skip(!isTouchProject(test.info().project.name), 'touch only');
  test.setTimeout(300_000);
  const aiRequests: string[] = [];
  page.on('request', (req) => {
    if (/openrouter|anthropic|api\/v1\/chat/i.test(req.url())) aiRequests.push(req.url());
  });
  // First-load seed (boot pattern, custom state): requestable AI
  // (synthetic key; provider stays hermetically aborted) plus an
  // annotated child entry with an empty own translation, whose display
  // translation falls back to its parent. Seeding at first load matters:
  // IndexedDB becomes the source of truth after boot, so a later
  // localStorage edit + reload would be reconciled away.
  const base = seedState(true);
  const seed = {
    ...base,
    vocabulary: {
      alpha_en: { id: 'id-alpha-f3', word: 'alpha', translation: 'first letter', tags: [], status: 'learning-1', language: 'en', createdAt: 1, updatedAt: 1 },
      gamma_en: { id: 'id-gamma-f3', word: 'gamma', translation: '', parentId: 'id-alpha-f3', parentWord: 'alpha', tags: [], status: 'learning-1', language: 'en', createdAt: 1, updatedAt: 1 },
    },
    settings: { ...base.settings, ai: { ...base.settings.ai, openRouterModel: 'test/model' } },
  };
  await page.addInitScript(({ seed: s, key }) => {
    if (!sessionStorage.getItem(key)) {
      localStorage.setItem('briklet_app_state', JSON.stringify(s));
      sessionStorage.setItem(key, '1');
    }
    localStorage.setItem('briklet-theme', 'light');
    sessionStorage.setItem('briklet_ai_key_openrouter', 'sk-test-key-1234567890');
  }, { seed, key: '__brk01_seed_on' });
  await page.route('**/api/v1/chat/completions', (route) => route.abort());
  await page.route('https://openrouter.ai/**', (route) => route.abort());
  await page.route('https://api.anthropic.com/**', (route) => route.abort());
  await page.goto('/');
  await openText(page, 'Flat One');
  expect(aiRequests).toEqual([]);

  // Explicit Translate on a selection: the one intentional auto-translate.
  await selectRange(page, 'delta', 'epsilon');
  await bar(page).getByRole('button', { name: 'Translate' }).click();
  const translateDialog = page.locator('[data-slot="dialog-content"]');
  await expect(translateDialog).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => aiRequests.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
  await translateDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(translateDialog).toBeHidden();
  // Selection survives dialog cancel (locked §1.5); clear it explicitly so
  // the next tap reaches the word, not tap-to-extend. The bar's Cancel
  // button can sit outside the touch viewport with AI on (5 actions), so
  // clear via the hardware-back priority path instead (selection bar
  // before goBack, locked §1.5c).
  await expect(bar(page)).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('briklet:hardware-back')));
  await expect(bar(page)).toBeHidden({ timeout: 5_000 });
  const afterTranslate = aiRequests.length;

  // Touch-tap the annotated empty-translation entry -> popup -> editor.
  // (Locator tap, as in word-info.spec.ts: it produces the real touch
  // pointer sequence the popup anchor logic expects.)
  await page.locator('span[data-start]', { hasText: 'gamma' }).first().tap();
  const popup = page.locator('[data-slot="word-info-popup"]');
  await expect(popup).toBeVisible({ timeout: 10_000 });
  await popup.getByRole('button', { name: /More details/ }).click();
  const dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await expect(dialog).toContainText(/gamma/i);
  // No stale autoTranslateOnOpen may fire on editor open.
  await page.waitForTimeout(2_000);
  expect(aiRequests.length, 'no AI request may fire on editor open').toBe(afterTranslate);

  // The explicit Autotranslate button is still the only way to fire one.
  await dialog.getByRole('button', { name: /translate/i }).first().click();
  await expect.poll(() => aiRequests.length, { timeout: 10_000 }).toBeGreaterThan(afterTranslate);
});

// Issue B (attach-selection verify): the selection bar must never clip at
// a viewport edge, and selected words (ignored ones included) must stay
// dark-readable on the light wash — never white-on-cream.
test('selection bar clamps at both viewport edges; selected spans stay readable in light theme (incl. ignored)', async ({ page }) => {
  test.setTimeout(300_000);
  // First-load seed (IndexedDB hydration makes later localStorage edits
  // unreliable): AI on (full 5-action bar), light theme, `gamma` ignored
  // as the first word and `alpha` annotated learning-1.
  const base = seedState(true);
  const seed = {
    ...base,
    texts: base.texts.map((t) => (t.id === 'flat-one'
      ? { ...t, content: 'Gamma alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega and more words here to wrap the line nicely today.' }
      : t)),
    vocabulary: {
      alpha_en: { id: 'id-alpha-clamp', word: 'alpha', translation: 'first letter', tags: [], status: 'learning-1', language: 'en', createdAt: 1, updatedAt: 1 },
      gamma_en: { id: 'id-gamma-clamp', word: 'gamma', translation: '', tags: [], status: 'ignore', language: 'en', createdAt: 1, updatedAt: 1 },
    },
  };
  await page.addInitScript(({ seed: s, key }) => {
    if (!sessionStorage.getItem(key)) {
      localStorage.setItem('briklet_app_state', JSON.stringify(s));
      sessionStorage.setItem(key, '1');
    }
    localStorage.setItem('briklet-theme', 'light');
  }, { seed, key: '__brk01_seed_on' });
  await page.route('**/api/v1/chat/completions', (route) => route.abort());
  await page.route('https://openrouter.ai/**', (route) => route.abort());
  await page.route('https://api.anthropic.com/**', (route) => route.abort());
  await page.goto('/');
  await openText(page, 'Flat One');
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  const vw = page.viewportSize()!.width;

  type Rect = { x: number; y: number; width: number; height: number; right: number };
  const spanRectByText = async (word: string): Promise<Rect> => page.evaluate((w) => {
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('span[data-start]'))) {
      if ((el.textContent ?? '').trim().toLowerCase() !== w.toLowerCase()) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth) {
        return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right };
      }
    }
    return null;
  }, word).then((r) => { expect(r, `word ${word} not visible`).not.toBeNull(); return r!; });

  const rightmostSpan = async (): Promise<Rect & { text: string }> => page.evaluate(() => {
    let best: (Rect & { text: string }) | null = null;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('span[data-start]'))) {
      const r = el.getBoundingClientRect();
      if (r.width <= 2 || r.height <= 4 || r.y < 90 || r.y + r.height > window.innerHeight - 40) continue;
      if (!best || r.right > best.right) {
        best = { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, text: (el.textContent ?? '').trim() };
      }
    }
    return best;
  }).then((r) => { expect(r, 'no visible word span for right edge').not.toBeNull(); return r!; });

  // Select exactly one word span by its rect, with the gesture natural to
  // the project (touch hold-release; desktop drag across the word).
  const selectRect = async (rect: Rect) => {
    if (isDesktop()) {
      await page.mouse.move(rect.x + 2, rect.y + rect.height / 2);
      await page.mouse.down();
      await page.mouse.move(rect.right - 2, rect.y + rect.height / 2, { steps: 10 });
      await page.mouse.up();
    } else {
      const cdp = await touchStart(page, { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
      await page.waitForTimeout(620);
      await touchEnd(cdp);
      await page.waitForTimeout(250);
    }
    await expect(bar(page)).toBeVisible({ timeout: 6_000 });
  };

  const clearSelection = async () => {
    // Reload between selections: seed survives (session key), reader resets
    // to the top. (Dispatching briklet:hardware-back is unreliable here —
    // the selection hook's clear guard bails while a status-arc element is
    // mounted in the DOM.)
    await page.reload();
    await openText(page, 'Flat One');
    await expect(bar(page)).toHaveCount(0);
  };

  const assertBarClamped = async () => {
    const box = await bar(page).boundingBox();
    expect(box, 'selection bar has no box').not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(7.5);
    expect(box!.x + box!.width).toBeLessThanOrEqual(vw - 7.5);
    const translate = bar(page).getByRole('button', { name: 'Translate' });
    const tBox = await translate.boundingBox();
    expect(tBox, 'Translate button has no box').not.toBeNull();
    expect(tBox!.x).toBeGreaterThanOrEqual(0);
    expect(tBox!.x + tBox!.width).toBeLessThanOrEqual(vw);
  };

  const assertSelectedReadable = async (expectedWord: string) => {
    const styles = await page.evaluate(() => [...document.querySelectorAll('span[data-expression-selected="true"]')]
      .map((el) => {
        const cs = getComputedStyle(el);
        return { text: (el.textContent ?? '').trim(), color: cs.color, backgroundColor: cs.backgroundColor };
      }));
    expect(styles.length, 'at least one selected span').toBeGreaterThanOrEqual(1);
    expect(styles.some((s) => s.text.toLowerCase() === expectedWord.toLowerCase()), `selected span is ${expectedWord}`).toBe(true);
    for (const s of styles) {
      expect(s.color).not.toBe('rgb(255, 255, 255)');
      const m = s.color.match(/[\d.]+/g)?.map(Number) ?? [];
      const luminance = (0.2126 * (m[0] ?? 255) + 0.7152 * (m[1] ?? 255) + 0.0722 * (m[2] ?? 255)) / 255;
      expect(luminance, `selected text dark/readable (got ${s.color})`).toBeLessThan(0.55);
      const bg = s.backgroundColor;
      const transparent = bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)';
      const alpha = bg.match(/rgba\([^)]*,\s*([\d.]+)\s*\)\)/)?.[1];
      expect(transparent || alpha === '0', `selected background non-transparent (got ${bg})`).toBe(false);
    }
  };

  // Left edge: the ignored first word (leftmost word in the text column;
  // on desktop the centered column starts well right of the viewport edge).
  const gammaRect = await spanRectByText('Gamma');
  expect(gammaRect.x, 'gamma is left of alpha').toBeLessThan((await spanRectByText('alpha')).x);
  await selectRect(gammaRect);
  await assertBarClamped();
  await assertSelectedReadable('gamma');
  await clearSelection();

  // Annotated word: readability too.
  await selectRect(await spanRectByText('alpha'));
  await assertBarClamped();
  await assertSelectedReadable('alpha');
  await clearSelection();

  // Right edge: the rightmost visible word in the viewport.
  const edge = await rightmostSpan();
  expect(edge.right, 'right-edge word hugs the right side').toBeGreaterThan(vw * 0.6);
  await selectRect(edge);
  await assertBarClamped();
  await assertSelectedReadable(edge.text);
});

const EXPRESSION_CASES: Array<{
  text: string; first: string; last: string; lang: string; expected: string; translation: string; editedTo?: string;
}> = [
  { text: 'Texto ES', first: 'de', last: 'acuerdo', lang: 'es', expected: 'de acuerdo', translation: 'agreed' },
  { text: 'Text DE', first: 'auf', last: 'Fall', lang: 'de', expected: 'auf jeden Fall', translation: 'in any case', editedTo: 'auf jeden Fall sicher' },
  { text: 'Flat One', first: 'take', last: 'account', lang: 'en', expected: 'take into account', translation: 'consider' },
  // Flat spans split at the ZWNJ (`می` + `رسد`); selecting through `رسد`
  // still yields the ZWNJ-joined expression (logical-token rejoining).
  { text: 'متن فارسی', first: 'به', last: 'رسد', lang: 'fa', expected: 'به نظر می\u200Cرسد', translation: 'it seems' },
  { text: 'Metin TR', first: 'fark', last: 'etmek', lang: 'tr', expected: 'fark etmek', translation: 'to notice' },
];

test('all five acceptance expressions save as single entries with zero component words', async ({ page }) => {
  test.setTimeout(600_000);
  const aiRequests: string[] = [];
  page.on('request', (req) => {
    if (/openrouter|anthropic|api\/v1\/chat/i.test(req.url())) aiRequests.push(req.url());
  });
  await boot(page, false);

  for (const kase of EXPRESSION_CASES) {
    await page.goto('/');
    await openText(page, kase.text);
    await selectRange(page, kase.first, kase.last);
    const { dialog, input } = await openSaveExpressionDialog(page);
    const shown = await input.inputValue();
    expect(shown, `${kase.expected} shown in editor`).toContain(kase.expected);
    if (kase.editedTo) {
      await input.fill(kase.editedTo);
    }
    // Save stays disabled while status is `new`; pick Familiar first.
    await dialog.getByRole('button', { name: 'Familiar' }).click();
    await dialog.locator('#translation').fill(kase.translation);
    await dialog.getByRole('button', { name: /Save expression/ }).click();
    await expect(dialog).toBeHidden({ timeout: 10_000 });
    const savedWord = kase.editedTo ?? kase.expected;
    await expect.poll(async () => {
      const saved = await savedVocabulary(page);
      return saved[`${savedWord.toLowerCase()}_${kase.lang}`]?.translation ?? null;
    }).toBe(kase.translation);
    const saved = await savedVocabulary(page);
    for (const part of savedWord.split(' ')) {
      expect(saved[`${part.toLowerCase()}_${kase.lang}`], `component ${part} must not be an entry`).toBeUndefined();
    }
    expect(aiRequests).toEqual([]);
  }
});

test('duplicate expression detection offers Update CTA and updates the single entry', async ({ page }) => {
  test.setTimeout(300_000);
  await boot(page, false);
  await openText(page, 'Texto ES');

  await selectRange(page, 'de', 'acuerdo');
  let { dialog } = await openSaveExpressionDialog(page);
  await dialog.getByRole('button', { name: 'Familiar' }).click();
  await dialog.locator('#translation').fill('agreed');
  await dialog.getByRole('button', { name: /Save expression/ }).click();
  await expect(dialog).toBeHidden({ timeout: 10_000 });
  await expect.poll(async () => (await savedVocabulary(page))['de acuerdo_es']?.translation ?? null, { timeout: 15_000 }).toBe('agreed');

  // Select the same expression again: it is now ONE phrase-run span, so
  // drag/hold across that run itself. Duplicate hint + Update CTA + prefill.
  const phraseBox = await page.evaluate(() => {
    const el = [...document.querySelectorAll<HTMLElement>('span[data-start]')]
      .find((s) => (s.textContent ?? '').trim().toLowerCase().includes('de acuerdo'));
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y + r.height / 2, width: r.width };
  });
  expect(phraseBox).not.toBeNull();
  if (isDesktop()) {
    await page.mouse.move(phraseBox!.x + 2, phraseBox!.y);
    await page.mouse.down();
    await page.mouse.move(phraseBox!.x + phraseBox!.width - 2, phraseBox!.y, { steps: 10 });
    await page.mouse.up();
  } else {
    const cdp = await touchStart(page, { x: phraseBox!.x + phraseBox!.width / 2, y: phraseBox!.y });
    await page.waitForTimeout(620);
    await touchEnd(cdp);
    await page.waitForTimeout(300);
  }
  await expect(bar(page)).toBeVisible({ timeout: 6_000 });
  ({ dialog } = await openSaveExpressionDialog(page));
  await expect(dialog.locator('[data-slot="dialogs-expression-duplicate"]')).toBeVisible();
  await expect(dialog.locator('#translation')).toHaveValue('agreed');
  await dialog.locator('#translation').fill('agreed (updated)');
  await dialog.getByRole('button', { name: /Update expression/ }).click();
  await expect(dialog).toBeHidden({ timeout: 10_000 });
  await expect.poll(async () => (await savedVocabulary(page))['de acuerdo_es']?.translation ?? null, { timeout: 15_000 }).toBe('agreed (updated)');
  const matching = Object.keys(await savedVocabulary(page)).filter((k) => k === 'de acuerdo_es');
  expect(matching).toHaveLength(1);
});

test('saved expression is recognized across texts in flat and chaptered readers', async ({ page }) => {
  test.setTimeout(300_000);
  await boot(page, false);
  await openText(page, 'Flat One');
  await selectRange(page, 'take', 'account');
  const { dialog } = await openSaveExpressionDialog(page);
  await dialog.getByRole('button', { name: 'Familiar' }).click();
  await dialog.locator('#translation').fill('consider');
  await dialog.getByRole('button', { name: /Save expression/ }).click();
  await expect(dialog).toBeHidden({ timeout: 10_000 });
  await expect.poll(async () => (await savedVocabulary(page))['take into account_en']?.translation ?? null).toBe('consider');

  await page.goto('/');
  await openText(page, 'Flat Two');
  const flatMarks = page.locator('span.token-phrase', { hasText: 'take into account' });
  await expect(flatMarks.first()).toBeVisible({ timeout: 10_000 });

  await page.goto('/');
  await openText(page, 'Harbour Book');
  await expect.poll(async () => page.evaluate(() => {
    const marks = [...document.querySelectorAll('[data-phrase]')];
    return marks.some((m) => (m.getAttribute('data-phrase') ?? '').toLowerCase().includes('take into account'));
  }), { timeout: 10_000 }).toBe(true);
});

test('Copy Mode native selection filters hidden copy (A-G02) and unified gestures resume after exit', async ({ page }) => {
  test.setTimeout(300_000);
  await boot(page, true);
  await openText(page, 'Punctuated Book');

  // Reveal chrome and enter Copy Mode (native selection contract).
  if (isDesktop()) {
    await page.keyboard.press('Escape');
  } else {
    const vp = page.viewportSize()!;
    await page.touchscreen.tap(8, Math.floor(vp.height / 2));
  }
  await page.getByRole('button', { name: 'Enter copy mode' }).click();
  await page.waitForTimeout(300);

  if (isDesktop()) {
    // Native ranges start/end at the press/release point: anchor at the
    // edge runs' outer edges, not their centres.
    const points = await page.evaluate(() => {
      const spans = Array.from(document.querySelectorAll<HTMLElement>('span[data-word]'));
      const start = spans.findIndex((s) => s.dataset.word === 'kappa');
      const end = spans.findIndex((s, i) => i > start && s.dataset.word === 'sigma');
      if (start < 0 || end < 0) throw new Error('punctuated spans missing');
      spans[start].scrollIntoView({ block: 'center' });
      const a = spans[start].getBoundingClientRect();
      const b = spans[end].getBoundingClientRect();
      return {
        from: { x: a.x + 1, y: a.y + a.height / 2 },
        to: { x: b.x + b.width - 1, y: b.y + b.height / 2 },
      };
    });
    await page.mouse.move(points.from.x, points.from.y);
    await page.mouse.down();
    await page.mouse.move(points.to.x, points.to.y, { steps: 12 });
    await page.mouse.up();
  } else {
    await page.evaluate(() => {
      const spans = Array.from(document.querySelectorAll<HTMLElement>('span[data-word]'));
      const start = spans.findIndex((s) => s.dataset.word === 'kappa');
      const end = spans.findIndex((s, i) => i > start && s.dataset.word === 'sigma');
      if (start < 0 || end < 0) throw new Error('punctuated spans missing');
      spans[start].scrollIntoView({ block: 'center' });
      const range = document.createRange();
      range.setStart(spans[start].firstChild ?? spans[start], 0);
      const endNode = spans[end].lastChild ?? spans[end];
      range.setEnd(endNode, endNode.nodeType === Node.TEXT_NODE ? (endNode.textContent?.length ?? 0) : endNode.childNodes.length);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    });
  }
  const nativeBar = page.locator('[data-slot="reader-native-selection-actions"]');
  await expect(nativeBar).toBeVisible({ timeout: 8_000 });
  await nativeBar.getByRole('button', { name: 'Annotate selected text' }).click();
  const dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  const expr = await dialog.locator('[data-slot="dialogs-expression-input"]').inputValue();
  expect(expr).toContain('Kappa');
  expect(expr).toContain('sigma');
  expect(expr).not.toContain('SECRET');
  expect(expr).not.toContain('HIDDEN');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden({ timeout: 8_000 });
  // Escape also leaves Copy Mode; the unified controller owns gestures again.
  await expect(page.locator('[data-slot="copy-mode-banner"]')).toHaveCount(0);

  if (isDesktop()) {
    const pt = await wordCenter(page, 'Kappa', 'book');
    await page.mouse.move(pt.x, pt.y);
    await page.mouse.down();
    await page.waitForTimeout(620);
    await expect(page.locator('[data-slot="word-status-arc"]')).toBeVisible({ timeout: 5_000 });
    await page.mouse.up();
  } else {
    await holdReleaseWord(page, 'Kappa', 'book');
    await expect(bar(page)).toBeVisible({ timeout: 5_000 });
  }
});
