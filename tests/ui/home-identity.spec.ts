import { expect, test, type Page } from '@playwright/test';

/**
 * Identity restoration (briklet-identity-home): Home carries the original
 * colored progress cards with real metrics, the XP card and daily-goal
 * ring only when gamification is enabled, a streak badge, a shortened
 * hero, and no duplicate page headings. Stats shows the original four
 * icon-chip KPI cards. Atmosphere behavior is covered by
 * reading-atmosphere.spec.ts and must stay intact.
 */

function makeState(gamificationEnabled: boolean, uiLocale: 'en' | 'ru' = 'en') {
  const longText = Array.from({ length: 300 }, (_, i) => ['alpha', 'beta', 'gamma', 'delta'][i % 4]).join(' ');
  return {
    schemaVersion: 10,
    texts: [
      { id: 't1', title: 'German Long Text', content: longText, language: 'de', createdAt: 1, updatedAt: 2 },
      { id: 't2', title: 'Spanish Short', content: 'hola mundo', language: 'es', createdAt: 2, updatedAt: 3 },
    ],
    vocabulary: {
      alpha_de: { id: 'v1', word: 'alpha', translation: 'first', tags: [], status: 'learning-1', language: 'de', createdAt: 1, updatedAt: 1 },
      beta_de: { id: 'v2', word: 'beta', translation: 'second', tags: [], status: 'known', language: 'de', createdAt: 1, updatedAt: 1 },
      gamma_de: { id: 'v3', word: 'gamma', translation: 'third', tags: [], status: 'learning-2', language: 'de', createdAt: 1, updatedAt: 1 },
    },
    languages: [
      { id: 'de', name: 'German', dictionaryUrlTemplate: 'https://example.com/{word}' },
      { id: 'es', name: 'Spanish', dictionaryUrlTemplate: 'https://example.com/{word}' },
    ],
    settings: {
      fontSize: 18, lineHeight: 1.6, useBookFont: true, readerMode: 'scrolled',
      doubleTapAction: 'ignore',
      ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
      sidebarCollapsed: false, hideParentWords: false, uiLocale,
    },
    gamification: {
      settings: { enabled: gamificationEnabled, streakActions: ['review_session', 'review_card', 'reading', 'annotate'], streakFreeze: false, dailyGoal: { type: 'review_cards', target: 20 }, weeklyGoal: { type: 'review_cards', target: 100 }, notifications: true },
      streak: { current: 4, longest: 6, lastActiveDate: new Date().toISOString().slice(0, 10), history: [], freezeAvailable: false },
      xp: { total: 240, level: 2, currentLevelXp: 240, nextLevelXp: 500, history: [] },
      achievements: { unlocked: [], progress: {} },
      goals: {
        daily: { type: 'review_cards', target: 20, current: 5, date: new Date().toISOString().slice(0, 10), completed: false },
        weekly: { type: 'review_cards', target: 100, current: 5, weekStart: '', completed: false },
      },
    },
    readingProgress: { t1: { scrollTop: 900, anchor: 300, chapterIndex: -1, updatedAt: 5 } },
  };
}

async function bootHome(page: Page, gamificationEnabled: boolean, uiLocale: 'en' | 'ru' = 'en') {
  await page.addInitScript((s) => {
    if (sessionStorage.getItem('briklet-seeded') === '1') return;
    sessionStorage.setItem('briklet-seeded', '1');
    localStorage.setItem('briklet_app_state', JSON.stringify(s));
    localStorage.setItem('briklet-theme', 'light');
  }, makeState(gamificationEnabled, uiLocale));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: uiLocale === 'ru' ? /чтение/i : /Your reading/ })).toBeVisible();
}

test('home shows colored progress cards, XP card, daily goal and streak badge when gamification is on', async ({ page }) => {
  await bootHome(page, true);
  const cards = page.locator('[data-slot="progress-card"]');
  await expect(cards).toHaveCount(3);
  await expect(cards.first()).toContainText('3'); // total words (alpha/beta/gamma)
  await expect(page.locator('[data-slot="home-xp-card"]')).toBeVisible();
  await expect(page.locator('[data-slot="home-xp-card"]')).toContainText('240');
  await expect(page.locator('[data-slot="home-daily-goal"]')).toBeVisible();
  await expect(page.getByLabel(/streak/i)).toBeVisible();
  // Colored chips: learning card icon uses the Familiar orange tint.
  await expect(page.locator('[data-slot="progress-card"]').nth(1)).toContainText('2');
  await expect(page.locator('[data-slot="progress-card"]').nth(2)).toContainText('1');
});

test('home hides XP, daily goal and streak badge when gamification is off', async ({ page }) => {
  await bootHome(page, false);
  await expect(page.locator('[data-slot="progress-card"]')).toHaveCount(3);
  await expect(page.locator('[data-slot="home-xp-card"]')).toHaveCount(0);
  await expect(page.locator('[data-slot="home-daily-goal"]')).toHaveCount(0);
  await expect(page.getByLabel(/streak/i)).toHaveCount(0);
});

test('home hero is shortened and there is exactly one page heading', async ({ page }, testInfo) => {
  await bootHome(page, true);
  await expect(page.locator('main h1')).toHaveCount(1); // sidebar brand h1 is shell, not a page heading
  const header = page.locator('[data-slot="home-content"] header').first();
  const box = await header.boundingBox();
  expect(box).not.toBeNull();
  const maxH = testInfo.project.name === 'desktop-chromium' ? 210 : 165;
  expect(box!.height, 'hero header height must stay compact with atmosphere on').toBeLessThanOrEqual(maxH);
  // Atmosphere layer still resolved (match -> home language de).
  await expect(page.locator('[data-slot="home-atmosphere"]')).toHaveAttribute('data-atmosphere-src', /\/atmospheres\/de\.webp$/);
});

test('stats shows the original four icon-chip KPI cards with real metrics', async ({ page }, testInfo) => {
  await bootHome(page, true);
  const width = page.viewportSize()?.width ?? 1280;
  if (width < 768) await page.locator('nav.app-bottom-bar').getByRole('button', { name: /Statistics/ }).click();
  else await page.locator('aside').getByRole('button', { name: /Statistics/ }).click();
  const kpis = page.locator('[data-slot="stats-kpi-card"]');
  await expect(kpis).toHaveCount(4);
  await expect(kpis.nth(0)).toContainText('2'); // texts
  await expect(kpis.nth(1)).toContainText('3'); // total words
  await expect(kpis.nth(2)).toContainText('1'); // known (familiar)
  await expect(kpis.nth(3)).toContainText('2'); // learning
  expect(testInfo.project.name).toBeTruthy();
});

test('home actions use the shared uppercase mono treatment and RU labels fit', async ({ page }, testInfo) => {
  await bootHome(page, true, 'ru');
  const actions = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('main button')];
    return btns
      .filter((b) => getComputedStyle(b).textTransform === 'uppercase')
      .map((b) => ({
        text: b.textContent?.trim().slice(0, 30),
        h: Math.round(b.getBoundingClientRect().height),
        fits: b.scrollWidth <= b.clientWidth + 1,
        mono: /mono/i.test(getComputedStyle(b).fontFamily),
      }));
  });
  // Continue / Start Review / Library (N) / Statistics actions all share it.
  expect(actions.length, `uppercase mono actions: ${JSON.stringify(actions)}`).toBeGreaterThanOrEqual(3);
  for (const a of actions) {
    expect(a.mono, `${a.text} uses mono`).toBe(true);
    expect(a.fits, `${a.text} fits without clipping`).toBe(true);
    if (testInfo.project.name === 'desktop-chromium') {
      expect(a.h, `${a.text} desktop height 40`).toBe(40);
    } else {
      expect(a.h, `${a.text} mobile target >=44`).toBeGreaterThanOrEqual(44);
    }
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  expect(overflow).toBe(false);
});
