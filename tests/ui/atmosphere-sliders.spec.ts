import { expect, test, type Page, type TestInfo } from '@playwright/test';

// Pixel sampling at five levels runs well past the 30s default once three
// projects share two workers. Keep every assertion; widen only the budget.
test.beforeEach(() => {
  test.setTimeout(120_000);
});

/**
 * Focused cover for briklet-1213-slider4 (Settings atmosphere sliders):
 *  - intensity controls image visibility (img opacity) on Home + preview
 *  - darkness is a true BLACK tint over the image in both themes
 *    (regression: it used the theme background, lightening in light mode)
 *  - both respond to keyboard AND pointer, independently, at
 *    0/25/50/75/100 with distinct rendered pixels on Home
 *  - Settings preview mirrors Home live; values persist across
 *    navigation + reload (no reseeding); minimal/custom preserved.
 */

type AtmosphereOver = {
  atmosphere?: { mode?: string; customImage?: string | null; intensity?: number; darkness?: number };
  theme?: 'light' | 'dark';
};

const seedState = (over: AtmosphereOver = {}) => ({
  schemaVersion: 10,
  texts: [{
    id: 't1', title: 'Sample Text',
    content: 'alpha beta gamma delta '.repeat(60),
    language: 'en', createdAt: 1, updatedAt: 2,
  }],
  vocabulary: {},
  languages: [{ id: 'en', name: 'English', dictionaryUrlTemplate: 'https://e/{word}' }],
  settings: {
    fontSize: 18, lineHeight: 1.6, useBookFont: true, readerMode: 'scrolled',
    doubleTapAction: 'ignore',
    ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
    sidebarCollapsed: false, hideParentWords: false, uiLocale: 'en',
    atmosphere: { mode: 'match', customImage: null, intensity: 60, darkness: 35, ...(over.atmosphere ?? {}) },
  },
  gamification: {
    settings: { enabled: false, streakActions: ['reading'], streakFreeze: false, dailyGoal: { type: 'review_cards', target: 20 }, weeklyGoal: { type: 'review_cards', target: 100 }, notifications: true },
    streak: { current: 0, longest: 0, lastActiveDate: '', history: [], freezeAvailable: false },
    xp: { total: 0, level: 1, currentLevelXp: 0, nextLevelXp: 100, history: [] },
    achievements: { unlocked: [], progress: {} },
    goals: {
      daily: { type: 'review_cards', target: 20, current: 0, date: '', completed: false },
      weekly: { type: 'review_cards', target: 100, current: 0, weekStart: '', completed: false },
    },
  },
  readingProgress: { t1: { scrollTop: 10, anchor: 1, chapterIndex: -1, updatedAt: 5 } },
});

async function boot(page: Page, over: AtmosphereOver = {}) {
  // Seed once before first boot; later reloads must keep app-persisted
  // state (the persistence test relies on NO reseeding).
  await page.addInitScript(({ s, t }) => {
    if (sessionStorage.getItem('slider4-seeded') === '1') return;
    sessionStorage.setItem('slider4-seeded', '1');
    localStorage.setItem('briklet_app_state', JSON.stringify(s));
    localStorage.setItem('briklet-theme', t);
  }, { s: seedState(over), t: over.theme ?? 'light' });
  await page.goto('/');
  await expect(page.locator('[data-slot="home-atmosphere"]')).toBeVisible();
}

async function gotoSettings(page: Page) {
  const candidates = page.getByRole('button', { name: /Settings|Настройки/ });
  const count = await candidates.count();
  for (let i = 0; i < count; i++) {
    if (await candidates.nth(i).isVisible()) { await candidates.nth(i).click(); break; }
  }
  await expect(page.getByRole('heading', { name: /^Settings$|Настройки/ }).first()).toBeVisible();
}

const sliderInput = (page: Page, kind: 'intensity' | 'darkness') =>
  page.locator(`[data-testid="atmosphere-${kind}"] input`).first();

const sliderValue = async (page: Page, kind: 'intensity' | 'darkness'): Promise<number> =>
  Number(await sliderInput(page, kind).getAttribute('aria-valuenow'));

const opacityOf = async (locator: ReturnType<Page['locator']>): Promise<number> =>
  locator.evaluate((el) => Number.parseFloat(getComputedStyle(el).opacity));

/** Wait until the app's own debounced write lands in IndexedDB, the source of
 * truth on boot. Navigating inside that window can reload the older IDB
 * snapshot (filed product race); the slider contract itself stays asserted. */
async function waitForPersistedAtmosphere(page: Page) {
  const expected = {
    intensity: await sliderValue(page, 'intensity'),
    darkness: await sliderValue(page, 'darkness'),
  };
  await expect.poll(async () => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('briklet-db', 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
    });
    try {
      return await new Promise<[number, number] | null>((resolve, reject) => {
        const req = db.transaction('state', 'readonly').objectStore('state').get('app');
        req.onsuccess = () => {
          const saved = req.result as
            | { settings?: { atmosphere?: { intensity?: number; darkness?: number } } }
            | undefined;
          const atmosphere = saved?.settings?.atmosphere;
          resolve(
            typeof atmosphere?.intensity === 'number' && typeof atmosphere?.darkness === 'number'
              ? [atmosphere.intensity, atmosphere.darkness]
              : null,
          );
        };
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  }), { timeout: 8000 }).toEqual([expected.intensity, expected.darkness]);
}

async function setLevelKeyboard(page: Page, kind: 'intensity' | 'darkness', level: number) {
  const input = sliderInput(page, kind);
  await input.focus();
  await page.keyboard.press(level >= 100 ? 'End' : 'Home');
  await expect.poll(() => sliderValue(page, kind)).toBe(level >= 100 ? 100 : 0);
  // Step one by one, refocusing before each press: on slower projects the
  // thumb input can lose focus between rapid key repeats.
  let guard = level + 15;
  while (guard-- > 0) {
    const v = await sliderValue(page, kind);
    if (v === level) break;
    // locator.press re-focuses the (re-created) thumb input each step.
    await sliderInput(page, kind).press(v < level ? 'ArrowRight' : 'ArrowLeft');
  }
  await expect.poll(() => sliderValue(page, kind), { message: `${kind} keyboard -> ${level}` }).toBe(level);
  await waitForPersistedAtmosphere(page);
}

async function setLevelPointer(page: Page, testInfo: TestInfo, kind: 'intensity' | 'darkness', fraction: number) {
  // Real pointer drag on the thumb (a click on the track/range does not
  // move a Base UI slider; dragging the thumb is the canonical gesture).
  // Touch projects use a CDP touch drag; desktop uses the mouse.
  const thumb = page.locator(`[data-testid="atmosphere-${kind}"] [data-slot="slider-thumb"]`).first();
  const track = page.locator(`[data-testid="atmosphere-${kind}"] [data-slot="slider-track"]`).first();
  // Center the slider first: on phones it sits below the fold and the
  // bottom dock would otherwise swallow the drag coordinates.
  await track.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(300);
  const tb = (await thumb.boundingBox())!;
  const tr = (await track.boundingBox())!;
  const sx = tb.x + tb.width / 2;
  const sy = tb.y + tb.height / 2;
  const tx = tr.x + tr.width * fraction;
  const isTouch = testInfo.project.name.includes('mobile') || testInfo.project.name.includes('phone');
  if (isTouch) {
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: string, x: number, y: number) => cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1, radiusX: 6, radiusY: 6, force: 1 }],
    } as never);
    await touch('touchStart', sx, sy);
    for (let i = 1; i <= 10; i++) await touch('touchMove', sx + (tx - sx) * i / 10, sy);
    await touch('touchEnd', tx, sy);
  } else {
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(tx, sy, { steps: 12 });
    await page.mouse.up();
  }
  const target = Math.round(fraction * 100);
  await expect.poll(
    () => sliderValue(page, kind),
    { message: `${kind} pointer -> ~${target}` },
  ).toBeGreaterThanOrEqual(target - 3);
  await expect.poll(() => sliderValue(page, kind)).toBeLessThanOrEqual(target + 3);
}

/** Mean luminance of the scenery region (right side of the band, away
    from copy/cards) measured from the rendered screenshot. */
async function bandLuminance(page: Page): Promise<number> {
  await expect.poll(() => page.locator('[data-slot="home-atmosphere-image"]').evaluate(
    (el) => (el as HTMLImageElement).naturalWidth > 0,
  )).toBe(true);
  await page.waitForTimeout(250);
  const box = (await page.locator('[data-slot="home-atmosphere-layer"]').boundingBox())!;
  const clip = { x: box.x + box.width * 0.68, y: box.y + 24, width: box.width * 0.3, height: 110 };
  const buf = await page.screenshot({ clip });
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 16) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    return Math.round(sum / (d.length / 16));
  }, buf.toString('base64'));
}

const homeImg = (page: Page) => page.locator('[data-slot="home-atmosphere-image"]');
const homeScrim = (page: Page) => page.locator('[data-slot="home-atmosphere-scrim"]');

async function expectBlackTint(locator: ReturnType<Page['locator']>) {
  const bg = await locator.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(bg, `scrim is a black tint, got ${bg}`).toBe('rgb(0, 0, 0)');
}

test('keyboard drives intensity (image opacity) without touching darkness', async ({ page }) => {
  await boot(page);
  await gotoSettings(page);
  await setLevelKeyboard(page, 'intensity', 100);
  await setLevelKeyboard(page, 'darkness', 35);
  await page.goto('/');
  await expect.poll(() => opacityOf(homeImg(page))).toBe(1);
  await expect.poll(() => opacityOf(homeScrim(page))).toBeCloseTo(0.35, 2);
  await expectBlackTint(homeScrim(page));

  await gotoSettings(page);
  await setLevelKeyboard(page, 'intensity', 0);
  await page.goto('/');
  await expect.poll(() => opacityOf(homeImg(page))).toBe(0);
});

test('keyboard drives darkness as a black tint without touching intensity', async ({ page }) => {
  await boot(page);
  await gotoSettings(page);
  await setLevelKeyboard(page, 'darkness', 100);
  await setLevelKeyboard(page, 'intensity', 60);
  await page.goto('/');
  await expect.poll(() => opacityOf(homeScrim(page))).toBe(1);
  await expect.poll(() => opacityOf(homeImg(page))).toBeCloseTo(0.6, 2);
  await expectBlackTint(homeScrim(page));

  await gotoSettings(page);
  await setLevelKeyboard(page, 'darkness', 0);
  await page.goto('/');
  await expect.poll(() => opacityOf(homeScrim(page))).toBe(0);
});

test('pointer clicks set both sliders independently', async ({ page }, testInfo) => {
  await boot(page);
  await gotoSettings(page);
  await setLevelPointer(page, testInfo, 'intensity', 0.25);
  await setLevelPointer(page, testInfo, 'darkness', 0.75);
  const intensity = await sliderValue(page, 'intensity');
  const darkness = await sliderValue(page, 'darkness');
  await waitForPersistedAtmosphere(page);
  await page.goto('/');
  await expect.poll(() => opacityOf(homeImg(page))).toBeCloseTo(intensity / 100, 1);
  await expect.poll(() => opacityOf(homeScrim(page))).toBeCloseTo(darkness / 100, 1);
});

test('darkness renders distinct Home pixels at 0/25/50/75/100 (intensity fixed)', async ({ page }) => {
  await boot(page);
  const means: number[] = [];
  for (const level of [0, 25, 50, 75, 100]) {
    await gotoSettings(page);
    await setLevelKeyboard(page, 'darkness', level);
    await setLevelKeyboard(page, 'intensity', 60);
    await page.goto('/');
    means.push(await bandLuminance(page));
  }
  for (let i = 1; i < means.length; i++) {
    expect(means[i], `darkness step ${i} darker than previous (${means})`).toBeLessThan(means[i - 1] - 2);
  }
});

test('intensity renders distinct Home pixels at 0/25/50/75/100 (darkness fixed)', async ({ page }) => {
  await boot(page);
  const means: number[] = [];
  for (const level of [0, 25, 50, 75, 100]) {
    await gotoSettings(page);
    await setLevelKeyboard(page, 'intensity', level);
    await setLevelKeyboard(page, 'darkness', 20);
    await page.goto('/');
    means.push(await bandLuminance(page));
  }
  // The en photo region is darker than the bare cream surface, so more
  // image visibility strictly lowers the rendered mean.
  for (let i = 1; i < means.length; i++) {
    expect(means[i], `intensity step ${i} distinct from previous (${means})`).toBeLessThan(means[i - 1] - 1);
  }
});

test('darkness darkens the band in the dark theme too', async ({ page }) => {
  await boot(page, { theme: 'dark' });
  await gotoSettings(page);
  await setLevelKeyboard(page, 'darkness', 0);
  await setLevelKeyboard(page, 'intensity', 100);
  await page.goto('/');
  const at0 = await bandLuminance(page);
  await gotoSettings(page);
  await setLevelKeyboard(page, 'darkness', 100);
  await page.goto('/');
  const at100 = await bandLuminance(page);
  expect(at100, `dark tint at 100 (${at100}) far below 0 (${at0})`).toBeLessThan(at0 * 0.6);
  await expectBlackTint(homeScrim(page));
});

test('Settings preview mirrors Home values live', async ({ page }) => {
  await boot(page);
  await gotoSettings(page);
  await setLevelKeyboard(page, 'intensity', 30);
  await setLevelKeyboard(page, 'darkness', 80);
  const previewImg = page.locator('[data-slot="atmosphere-preview-image"]');
  const previewScrim = page.locator('[data-slot="atmosphere-preview-scrim"]');
  await expect.poll(() => opacityOf(previewImg)).toBeCloseTo(0.3, 2);
  await expect.poll(() => opacityOf(previewScrim)).toBeCloseTo(0.8, 2);
  await expectBlackTint(previewScrim);
  await page.goto('/');
  await expect.poll(() => opacityOf(homeImg(page))).toBeCloseTo(0.3, 2);
  await expect.poll(() => opacityOf(homeScrim(page))).toBeCloseTo(0.8, 2);
});

test('slider values persist across navigation and reload without reseeding', async ({ page }) => {
  await boot(page);
  await gotoSettings(page);
  await setLevelKeyboard(page, 'intensity', 25);
  await setLevelKeyboard(page, 'darkness', 75);
  await page.goto('/');
  await expect.poll(() => opacityOf(homeImg(page))).toBeCloseTo(0.25, 2);
  await page.reload();
  // No reseeding: the init script's sessionStorage guard keeps the
  // app-persisted state, so the sliders must still read 25/75.
  await gotoSettings(page);
  await expect.poll(() => sliderValue(page, 'intensity')).toBe(25);
  await expect.poll(() => sliderValue(page, 'darkness')).toBe(75);
  await page.goto('/');
  await expect.poll(() => opacityOf(homeImg(page))).toBeCloseTo(0.25, 2);
  await expect.poll(() => opacityOf(homeScrim(page))).toBeCloseTo(0.75, 2);
});

test('minimal hides the image at any slider values; custom respects both', async ({ page }) => {
  await boot(page, { atmosphere: { mode: 'minimal' } });
  await expect(page.locator('[data-slot="home-atmosphere"]')).toHaveAttribute('data-atmosphere-active', 'false');
  await expect(homeImg(page)).toHaveCount(0);
  await gotoSettings(page);
  await setLevelKeyboard(page, 'intensity', 100);
  await setLevelKeyboard(page, 'darkness', 100);
  await page.goto('/');
  await expect(homeImg(page)).toHaveCount(0);
  await expect(page.locator('[data-slot="home-atmosphere"]')).toHaveAttribute('data-atmosphere-active', 'false');
});

test('custom upload respects intensity and black darkness tint', async ({ page }) => {
  await boot(page);
  await gotoSettings(page);
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 16;
    const g = c.getContext('2d')!;
    g.fillStyle = '#274156';
    g.fillRect(0, 0, 16, 16);
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.locator('input[type="file"][accept*="image"]').first()
    .setInputFiles({ name: 'custom.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await page.waitForTimeout(800);
  await page.locator('[data-testid="atmosphere-mode-custom"]').click();
  await setLevelKeyboard(page, 'intensity', 50);
  await setLevelKeyboard(page, 'darkness', 50);
  await page.goto('/');
  await expect(page.locator('[data-slot="home-atmosphere"]')).toHaveAttribute('data-atmosphere-mode', 'custom');
  await expect.poll(() => opacityOf(homeImg(page))).toBeCloseTo(0.5, 2);
  await expect.poll(() => opacityOf(homeScrim(page))).toBeCloseTo(0.5, 2);
  await expectBlackTint(homeScrim(page));
});
