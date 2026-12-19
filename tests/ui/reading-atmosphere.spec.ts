import { expect, test, type Page } from '@playwright/test';

/**
 * Reading Atmosphere (Home only). Contract (locked with Tizbin):
 * settings.atmosphere = { mode: 'match'|'custom'|'neutral'|'minimal',
 * customImage, intensity (0-100, default 60), darkness (0-100, default 40) }.
 * Resolve: recent language (most recently opened text incl. completed)
 * -> homeLanguage -> neutral bundled SVG; regional tags normalize to the
 * primary subtag (fa-IR -> fa). Custom: png/jpeg/webp only, invalid or
 * oversized uploads preserve the previous image and show an error toast.
 * Hooks: [data-slot="home-atmosphere"] (data-mode/data-language),
 * testids atmosphere-mode-*, atmosphere-intensity, atmosphere-darkness,
 * atmosphere-upload, atmosphere-remove. Synthetic state only.
 */

const LANGS = ['en', 'es', 'fr', 'de', 'ru', 'fa', 'ar', 'it', 'tr', 'tg'].map((id) => ({
  id, name: id.toUpperCase(), dictionaryUrlTemplate: `https://example.com/${id}/{word}`,
}));

const textOf = (id: string, language: string, createdAt: number) => ({
  id, title: `Text ${id}`, content: 'alpha beta gamma delta epsilon zeta. '.repeat(8), language, createdAt, updatedAt: createdAt,
});

type AtmosphereSeed = { mode?: string; customImage?: string | null; intensity?: number; darkness?: number };

function seedState(over: {
  texts?: ReturnType<typeof textOf>[];
  readingProgress?: Record<string, unknown>;
  homeLanguage?: string;
  uiLocale?: 'en' | 'ru';
  atmosphere?: AtmosphereSeed;
  languages?: { id: string; name: string; dictionaryUrlTemplate: string }[];
} = {}) {
  return {
    schemaVersion: 2,
    texts: over.texts ?? [],
    vocabulary: {},
    languages: over.languages ?? LANGS,
    settings: {
      fontSize: 18, lineHeight: 1.6, useBookFont: true, readerMode: 'scrolled',
      doubleTapAction: 'ignore',
      ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
      sidebarCollapsed: false, hideParentWords: false,
      ...(over.homeLanguage ? { homeLanguage: over.homeLanguage } : {}),
      uiLocale: over.uiLocale ?? 'en',
      ...(over.atmosphere ? { atmosphere: { mode: 'match', customImage: null, intensity: 60, darkness: 35, ...over.atmosphere } } : {}),
    },
    readingProgress: over.readingProgress ?? {},
  };
}

async function boot(page: Page, over: Parameters<typeof seedState>[0] = {}) {
  // Seed in localStorage BEFORE the app's first boot: once the app has
  // booted blank, its IndexedDB state takes precedence and later
  // localStorage seeds are ignored (everything resolving to the bundled photo).
  // One seed per test; multi-scenario cases are split into their own
  // tests below (fresh context per test).
  await page.addInitScript((s) => {
    if (sessionStorage.getItem('atmosphere-seeded') === '1') return;
    sessionStorage.setItem('atmosphere-seeded', '1');
    localStorage.setItem('briklet_app_state', JSON.stringify(s));
    localStorage.setItem('briklet-theme', 'light');
  }, seedState(over));
  await page.goto('/');
}

const layer = (page: Page) => page.locator('[data-slot="home-atmosphere"]');
const atmosphereImg = (page: Page) => page.locator('[data-slot="home-atmosphere-image"]');
const expectAtmosphereSrc = (page: Page, code: string) =>
  expect(layer(page)).toHaveAttribute('data-atmosphere-src', new RegExp(`/atmospheres/${code}\\.webp$`));

async function gotoSettings(page: Page) {
  // Desktop: sidebar Settings. Mobile: top-bar gear (the bottom dock has
  // no Settings destination). Click the first visible match.
  const candidates = page.getByRole('button', { name: /Settings|Настройки/ });
  const count = await candidates.count();
  let clicked = false;
  for (let i = 0; i < count; i++) {
    if (await candidates.nth(i).isVisible()) { await candidates.nth(i).click(); clicked = true; break; }
  }
  if (!clicked) await candidates.first().click();
  await expect(page.getByRole('heading', { name: /^Settings$|Настройки/ }).first()).toBeVisible();
}

async function makePng(page: Page, color: string): Promise<Buffer> {
  const dataUrl = await page.evaluate((c) => {
    const canvas = document.createElement('canvas');
    canvas.width = 16; canvas.height = 16;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = c; ctx.fillRect(0, 0, 16, 16);
    return canvas.toDataURL('image/png');
  }, color);
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

async function uploadCustom(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  const byTestId = page.locator('[data-testid="atmosphere-upload"]');
  if (await byTestId.count()) {
    const tag = await byTestId.first().evaluate((el) => el.tagName).catch(() => '');
    if (tag === 'INPUT') { await byTestId.first().setInputFiles(file); return; }
  }
  const input = page.locator('input[type="file"][accept*="image"]').first();
  if (await input.count()) { await input.setInputFiles(file); return; }
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    (await byTestId.count() ? byTestId.first() : page.getByRole('button', { name: /Upload background/i }).first()).click(),
  ]);
  await chooser.setFiles(file);
}

test('match mode: most recently opened text wins, incl. completed', async ({ page }) => {
  await boot(page, {
    texts: [textOf('de-old', 'de', 1), textOf('en-mid', 'en', 2), textOf('es-done', 'es', 3)],
    readingProgress: {
      'de-old': { chapterIndex: -1, scrollTop: 0, anchor: 10, updatedAt: 1000 },
      'en-mid': { chapterIndex: -1, scrollTop: 0, anchor: 10, updatedAt: 2000 },
      'es-done': { chapterIndex: -1, scrollTop: 9999, anchor: 99999, updatedAt: 3000 },
    },
  });
  await expect(layer(page)).toBeVisible();
  await expect(layer(page)).toHaveAttribute('data-atmosphere-mode', 'language');
  await expectAtmosphereSrc(page, 'es');
});

test('match mode falls back to homeLanguage when nothing opened', async ({ page }) => {
  await boot(page, { homeLanguage: 'de' });
  await expectAtmosphereSrc(page, 'de');
});

test('match mode falls back to neutral when no languages are configured', async ({ page }) => {
  // App-level default language is the first configured language, so the
  // neutral art is reached only with an empty language list (or via the
  // resolver's no-candidate path, unit-tested in test-atmosphere).
  await boot(page, { languages: [] });
  await expectAtmosphereSrc(page, 'neutral');
});

test('regional tags resolve to base language atmosphere', async ({ page }) => {
  await boot(page, {
    texts: [textOf('fa-text', 'fa-IR', 1), textOf('ar-text', 'ar-EG', 2)],
    readingProgress: {
      'fa-text': { chapterIndex: 0, scrollTop: 0, anchor: 1, updatedAt: 1000 },
      'ar-text': { chapterIndex: 0, scrollTop: 0, anchor: 1, updatedAt: 2000 },
    },
  });
  // ar has no approved photo: a most-recent Arabic text resolves
  // explicitly to neutral.webp (never a borrowed-language duplicate).
  await expectAtmosphereSrc(page, 'neutral');
  await expect(layer(page)).toHaveAttribute('data-atmosphere-mode', 'neutral');
});

test('regional tag fa-IR alone resolves fa atmosphere', async ({ page }) => {
  await boot(page, {
    texts: [textOf('fa-text', 'fa-IR', 1)],
    readingProgress: { 'fa-text': { chapterIndex: 0, scrollTop: 0, anchor: 1, updatedAt: 1000 } },
  });
  await expectAtmosphereSrc(page, 'fa');
});

test('neutral mode always neutral; minimal removes decorative imagery', async ({ page }) => {
  await boot(page, {
    texts: [textOf('de1', 'de', 1)],
    readingProgress: { de1: { chapterIndex: -1, scrollTop: 0, anchor: 1, updatedAt: 1000 } },
    atmosphere: { mode: 'neutral' },
  });
  await expect(layer(page)).toHaveAttribute('data-atmosphere-mode', 'neutral');
  await expectAtmosphereSrc(page, 'neutral');

});

test('minimal mode removes decorative imagery', async ({ page }) => {
  await boot(page, { atmosphere: { mode: 'minimal' } });
  await expect(layer(page)).toHaveAttribute('data-atmosphere-active', 'false');
  await expect(atmosphereImg(page)).toHaveCount(0);
});

const PHOTO_LANGS = ['en', 'es', 'fr', 'de', 'fa', 'it', 'tr', 'tg'];
for (const lang of ['en', 'es', 'fr', 'de', 'ru', 'fa', 'ar', 'it', 'tr', 'tg']) {
  test(`default atmosphere resolves ${lang}`, async ({ page }) => {
    await boot(page, { homeLanguage: lang });
    // ru/ar have no approved photo yet and resolve explicitly to neutral.
    const expected = PHOTO_LANGS.includes(lang) ? lang : 'neutral';
    await expectAtmosphereSrc(page, expected);
    if (expected === 'neutral' && lang !== 'neutral') {
      await expect(layer(page)).toHaveAttribute('data-atmosphere-mode', 'neutral');
    }
  });
}

test('custom background: upload preview, persist after reload, replace, remove, error preserves', async ({ page }) => {
  await boot(page, {});
  await gotoSettings(page);
  await uploadCustom(page, { name: 'red.png', mimeType: 'image/png', buffer: await makePng(page, '#c0392b') });
  await page.waitForTimeout(800);
  await page.locator('[data-testid="atmosphere-mode-custom"]').click();
  await page.goto('/');
  await expect(layer(page)).toHaveAttribute('data-atmosphere-mode', 'custom');
  const src1 = await atmosphereImg(page).getAttribute('src');
  expect(src1, 'custom preview img missing on Home').toBeTruthy();
  expect(src1!.startsWith('data:image/'), `custom src is not a stored raster data URL: ${src1?.slice(0, 30)}`).toBe(true);

  // Invalid upload: error surface appears and the previous image survives.
  await gotoSettings(page);
  await uploadCustom(page, { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') });
  await expect(page.locator('text=/not a PNG|invalid|could not|too large|not supported|error/i').first()).toBeVisible();
  await page.goto('/');
  await expect(atmosphereImg(page)).toHaveAttribute('src', src1!);

  // Replace, then persistence across reload.
  await gotoSettings(page);
  await uploadCustom(page, { name: 'blue.png', mimeType: 'image/png', buffer: await makePng(page, '#2471a3') });
  await page.waitForTimeout(800);
  await page.reload();
  await gotoSettings(page);
  await page.locator('[data-testid="atmosphere-mode-custom"]').click();
  await page.goto('/');
  const src2 = await atmosphereImg(page).getAttribute('src');
  expect(src2).toBeTruthy();
  expect(src2).not.toBe(src1);

  // Remove: handler returns to match mode with no custom image; Home
  // shows the bundled match resolution again (first language here).
  await gotoSettings(page);
  await page.locator('[data-testid="atmosphere-remove"]').click();
  await page.waitForTimeout(400);
  await page.goto('/');
  await expect(layer(page)).toHaveAttribute('data-mode', 'match');
  await expect(atmosphereImg(page)).toHaveAttribute('src', /\/atmospheres\/en\.webp$/);
});

test('both sliders adjust by keyboard and persist', async ({ page }) => {
  await boot(page, {});
  await gotoSettings(page);
  const intensity = page.locator('[data-testid="atmosphere-intensity"]');
  const darkness = page.locator('[data-testid="atmosphere-darkness"]');
  await expect(intensity).toBeVisible();
  await expect(darkness).toBeVisible();
  const thumb = (loc: typeof intensity) => loc.locator('[data-slot="slider-thumb"]');
  const sliderValue = async (loc: typeof intensity) =>
    (await thumb(loc).locator('input').getAttribute('aria-valuenow'))
    ?? (await thumb(loc).getAttribute('aria-valuenow'))
    ?? (await loc.getAttribute('aria-valuenow'));
  const beforeI = await sliderValue(intensity);
  const beforeD = await sliderValue(darkness);
  expect(beforeI).toBe('60');
  expect(beforeD).toBe('35');
  await thumb(intensity).locator('input').focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await sliderValue(intensity)) !== beforeI).toBe(true);
  await thumb(darkness).locator('input').focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await sliderValue(darkness)) !== beforeD).toBe(true);
  const afterI = await sliderValue(intensity);
  const afterD = await sliderValue(darkness);
  await page.reload();
  await gotoSettings(page);
  await expect.poll(async () => sliderValue(intensity)).toBe(afterI);
  await expect.poll(async () => sliderValue(darkness)).toBe(afterD);
});

test('settings preview follows most recently opened language over homeLanguage', async ({ page }) => {
  await boot(page, {
    homeLanguage: 'en',
    texts: [textOf('fa-recent', 'fa', 1)],
    readingProgress: { 'fa-recent': { chapterIndex: -1, scrollTop: 0, anchor: 5, updatedAt: 5000 } },
  });
  await gotoSettings(page);
  const preview = page.getByRole('img', { name: /preview/i }).first();
  await expect(preview).toBeVisible();
  await expect(preview).toHaveAttribute('src', /\/atmospheres\/fa\.webp$/);
});

test('reduced motion disables atmosphere transitions', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await boot(page, { homeLanguage: 'de' });
  await expect(layer(page)).toBeVisible();
  const dur = await layer(page).evaluate((el) => getComputedStyle(el).transitionDuration);
  expect(dur.split(',').every((d) => parseFloat(d) < 0.02), `transitions not disabled under reduced motion: ${dur}`).toBe(true);
});

test('RU settings localize atmosphere labels without raw keys', async ({ page }) => {
  await boot(page, { uiLocale: 'ru' });
  await gotoSettings(page);
  const body = await page.locator('body').innerText();
  expect(body).not.toContain('atmosphere.');
  expect(body).not.toContain('common.');
  await expect(page.locator('[data-testid="atmosphere-intensity"]')).toBeVisible();
  await expect(page.locator('[data-testid="atmosphere-darkness"]')).toBeVisible();
});

test('image error swaps once to neutral with fallback flag', async ({ page }) => {
  await page.route('**/atmospheres/es.webp', (route) => route.abort());
  await boot(page, { homeLanguage: 'es' });
  await expect(layer(page)).toHaveAttribute('data-atmosphere-fallback', 'true');
  await expectAtmosphereSrc(page, 'neutral');
});

test('atmosphere is Home-only and Home navigation stays intact', async ({ page, viewport }) => {
  await boot(page, { homeLanguage: 'es' });
  await expectAtmosphereSrc(page, 'es');
  const width = viewport?.width ?? 1280;
  if (width < 768) await page.locator('nav.app-bottom-bar').getByRole('button').nth(1).click();
  else await page.locator('aside').getByRole('button', { name: 'Library' }).click();
  await expect(layer(page)).toHaveCount(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(overflow).toBe(false);
});
