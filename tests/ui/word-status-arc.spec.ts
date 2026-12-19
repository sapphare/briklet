import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * Real-touch regression cover for the long-press word-status radial wheel
 * (WordStatusArc), driven by CDP touch sequences (touchStart hold -> touchMove
 * drag -> touchEnd), not synthetic pointer dispatches:
 *  - one-finger hold-then-drag onto each of the 5 choices grades the right
 *    status in flat, scrolled-book and paged-book readers;
 *  - downward drags (Familiar) do not scroll the page from under the wheel,
 *    sideways drags (Ignore) do not turn the paged page;
 *  - a hyphenated/wrapped word anchors the wheel to the touched fragment,
 *    not the union centre between lines;
 *  - slight thumb jitter during the hold still opens the wheel;
 *  - Batch A (D1) paths: release-without-drag closes the ring and seeds
 *    the unified selection (Cancel/outside tap clears it ungraded);
 *    quick swipe still scrolls;
 *  - desktop mouse hold-drag-release grades too.
 *
 * Chip targets are measured from the live DOM while the finger is still
 * down, so every drag ends exactly on a chip centre. Synthetic state only.
 */

const flatEn =
  'Alpha beta gamma delta epsilon harbour quiet before dawn and the gulls slept on the pilings. ' +
  'The ferry crossed slowly while everyone watched the grey water moving past the rocky shore. '.repeat(6);
const bookHtml =
  '<h2>Chapter 1</h2><p>Alpha beta gamma delta epsilon harbour quiet before dawn and the gulls ' +
  'slept on the pilings. '.repeat(4) +
  'The ferry crossed slowly while everyone watched the grey water moving past the rocky shore. '.repeat(28) +
  '</p>';
const esText =
  'El camino era largo y tranquilo cuando salimos temprano hacia el pueblo normalmente con mucha calma y sin prisa alguna. '.repeat(14);

function seed(readerMode: string) {
  return {
    schemaVersion: 2,
    texts: [
      { id: 'flat-en', title: 'Flat Arc', content: flatEn, language: 'en', createdAt: 1, updatedAt: 1 },
      { id: 'book-en', title: 'Book Arc', content: 'Alpha', language: 'en', format: 'epub', chapters: [{ id: 'c1', title: 'Chapter 1', html: bookHtml }], createdAt: 2, updatedAt: 2 },
      { id: 'flat-es', title: 'Texto ES', content: esText, language: 'es', createdAt: 3, updatedAt: 3 },
    ],
    vocabulary: {},
    languages: [
      { id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/en/{word}' },
      { id: 'es', name: 'Spanish', dictionaryUrlTemplate: 'https://example.com/es/{word}' },
    ],
    settings: {
      fontSize: 18, lineHeight: 1.6, useBookFont: true, readerMode,
      doubleTapAction: 'ignore',
      ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
      sidebarCollapsed: false, hideParentWords: false,
    },
    readingProgress: {},
  };
}

async function boot(page: Page, readerMode = 'scrolled', android = true) {
  await page.addInitScript((blob) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(blob));
    localStorage.setItem('briklet-theme', 'dark');
  }, seed(readerMode));
  if (android) await page.addInitScript(() => { (window as unknown as { androidBridge: object }).androidBridge = {}; });
  await page.goto('/');
  const width = page.viewportSize()?.width ?? 345;
  if (width < 768) await page.locator('nav.app-bottom-bar').getByRole('button').nth(1).click();
  else await page.locator('aside').getByRole('button').nth(2).click();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
}

async function openText(page: Page, title: string) {
  const card = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: title });
  await card.getByRole('button', { name: `Open book: ${title}` }).click();
  await expect(page.locator('[data-slot="reader-content"], [data-slot="reader-page"], [data-slot="reader-scroll"]').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForTimeout(400);
}

function savedStatus(page: Page, word: string, lang: string) {
  return page.evaluate(([w, l]) => {
    const saved = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return saved.vocabulary?.[`${w.toLowerCase()}_${l}`]?.status ?? null;
  }, [word, lang] as const);
}

type Pt = { x: number; y: number };

async function touchStart(page: Page, p: Pt) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...p, id: 1, radiusX: 10, radiusY: 10, force: 1 }] });
  return cdp;
}
type Cdp = Awaited<ReturnType<BrowserContext['newCDPSession']>>;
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
async function dragSteps(page: Page, cdp: Cdp, from: Pt, to: Pt, steps = 8, stepMs = 45) {
  for (let i = 1; i <= steps; i += 1) {
    await touchMove(cdp, { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps });
    await page.waitForTimeout(stepMs);
  }
}

interface ArcState {
  origin: Pt | null;
  chips: Record<string, Pt & { w: number; h: number }>;
  highlight: { x: number; y: number; w: number; h: number } | null;
}
async function arcState(page: Page): Promise<ArcState> {
  return page.evaluate(() => {
    const menu = document.querySelector('[data-slot="word-status-arc"]');
    const hl = document.querySelector('[data-slot="status-arc-word"]');
    const hlr = hl?.getBoundingClientRect();
    const originMatch = /([\d.]+)px\s+([\d.]+)px/.exec((menu as HTMLElement | null)?.style.transformOrigin ?? '');
    const chips: Record<string, Pt & { w: number; h: number }> = {};
    document.querySelectorAll('[data-slot="status-arc-item"]').forEach((el) => {
      const r = el.getBoundingClientRect();
      const status = el.getAttribute('data-status') ?? '';
      chips[status] = { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
    });
    return {
      origin: originMatch ? { x: Number(originMatch[1]), y: Number(originMatch[2]) } : null,
      chips,
      highlight: hlr ? { x: hlr.left, y: hlr.top, w: hlr.width, h: hlr.height } : null,
    };
  });
}

async function expectArcOpen(page: Page, label: string) {
  await expect(page.locator('[data-slot="word-status-arc"]'), `${label}: arc did not open`).toBeVisible({ timeout: 5_000 });
  await page.waitForTimeout(220); // let the 0.15s open animation settle
}

/** Centre of the first visible occurrence of a word span (flat or book markup). */
async function wordCenter(page: Page, word: string, lang: 'flat' | 'book' = 'flat'): Promise<Pt> {
  const sel = lang === 'flat' ? 'span[data-start]' : 'span[data-word]';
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

/** Hold on a word, then drag-release onto the named chip. Returns observed geometry. */
async function holdDragReleaseTo(page: Page, word: string, lang: 'flat' | 'book', chipStatus: string, label: string) {
  const from = await wordCenter(page, word, lang);
  const cdp = await touchStart(page, from);
  await page.waitForTimeout(620);
  await expectArcOpen(page, label);
  const arc = await arcState(page);
  const chip = arc.chips[chipStatus];
  expect(chip, `${label}: no ${chipStatus} chip ${JSON.stringify(arc.chips)}`).toBeDefined();
  await dragSteps(page, cdp, from, chip);
  await page.waitForTimeout(80);
  await touchEnd(cdp);
  return { from, arc, chip };
}

const isTouchProject = (name: string) => name.includes('mobile') || name.includes('phone');

test.describe('word status arc real touch', () => {
  test.describe.configure({ retries: 1 });

  test('flat: one-finger hold-drag-release grades all five choices', async ({ page }) => {
    test.skip(!isTouchProject(test.info().project.name), 'touch only');
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 345, height: 780 });
    await boot(page, 'scrolled');
    await openText(page, 'Flat Arc');
    const cases: [string, string][] = [
      ['alpha', 'learning-1'], ['beta', 'ignore'], ['gamma', 'known'], ['delta', 'learning-2'], ['epsilon', 'learning-3'],
    ];
    for (const [word, status] of cases) {
      const { from, arc } = await holdDragReleaseTo(page, word, 'flat', status, `flat drag to ${word}`);
      // Wheel origin tracks the pressed word; no chip sits under the held finger.
      expect(arc.origin, `flat ${word}: no origin`).not.toBeNull();
      const dist = Math.hypot(arc.origin!.x - from.x, arc.origin!.y - from.y);
      expect(dist, `flat ${word}: origin ${JSON.stringify(arc.origin)} vs press ${JSON.stringify(from)}`).toBeLessThan(45);
      const nearest = Math.min(...Object.values(arc.chips).map((c) => Math.hypot(c.x - from.x, c.y - from.y)));
      // Edge-clamped rings can pull a chip near the finger (alpha at the left
      // edge measured ~24px); it must never sit directly under it.
      expect(nearest, `flat ${word}: chip directly under finger (${nearest.toFixed(1)}px)`).toBeGreaterThan(18);
      await expect.poll(async () => savedStatus(page, word, 'en'), { timeout: 6_000 }).toBe(status);
      await expect(page.locator('[data-slot="word-status-arc"]'), `flat ${word}: arc stayed open`).toBeHidden();
    }
    await page.screenshot({ path: '../qa-shots/arc-flat-drag-345.png' });
  });

  test('scrolled book: drag down to Familiar does not scroll under the wheel', async ({ page }) => {
    test.skip(!isTouchProject(test.info().project.name), 'touch only');
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 345, height: 780 });
    await boot(page, 'scrolled');
    await openText(page, 'Book Arc');
    const scrollTop = () => page.evaluate(() => {
      const el = document.querySelector('[data-slot="reader-scroll"]') as HTMLElement | null;
      return el?.scrollTop ?? -1;
    });
    await page.evaluate(() => { (document.querySelector('[data-slot="reader-scroll"]') as HTMLElement).scrollTop = 320; });
    await page.waitForTimeout(300);
    const before = await scrollTop();
    expect(before).toBeGreaterThan(100);
    // After pre-scrolling, the first line is off-screen: target whatever
    // later word is currently visible.
    const target = await page.evaluate(() => {
      const vh = window.innerHeight;
      for (const el of Array.from(document.querySelectorAll('span[data-word]'))) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.top > 120 && r.bottom < vh - 120) return (el.textContent ?? '').trim();
      }
      return null;
    });
    expect(target, 'no visible word in scrolled book').not.toBeNull();
    await holdDragReleaseTo(page, target!, 'book', 'learning-1', 'scrolled drag Familiar');
    await page.waitForTimeout(400);
    expect(await scrollTop(), 'scrolled book scrolled during wheel drag').toBe(before);
    await expect.poll(async () => savedStatus(page, target!, 'en'), { timeout: 6_000 }).toBe('learning-1');
    const target2 = await page.evaluate(() => {
      const vh = window.innerHeight;
      for (const el of Array.from(document.querySelectorAll('span[data-word]'))) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.top > 120 && r.bottom < vh - 120 && (el.textContent ?? '').trim().toLowerCase() !== 'alpha') return (el.textContent ?? '').trim();
      }
      return null;
    });
    expect(target2, 'no second visible word in scrolled book').not.toBeNull();
    await holdDragReleaseTo(page, target2!, 'book', 'ignore', 'scrolled drag Ignore');
    await expect.poll(async () => savedStatus(page, target2!, 'en'), { timeout: 6_000 }).toBe('ignore');
    await page.screenshot({ path: '../qa-shots/arc-scrolled-book-345.png' });
  });

  test('paged book: sideways drag to Ignore grades without turning the page', async ({ page }) => {
    test.skip(!isTouchProject(test.info().project.name), 'touch only');
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 345, height: 780 });
    await boot(page, 'paged');
    await openText(page, 'Book Arc');
    const pos = () => page.evaluate(() => document.querySelector('[data-slot="reader-position"]')?.textContent ?? null);
    const before = await pos();
    await holdDragReleaseTo(page, 'alpha', 'book', 'ignore', 'paged drag Ignore');
    await expect.poll(async () => savedStatus(page, 'alpha', 'en'), { timeout: 6_000 }).toBe('ignore');
    await page.waitForTimeout(500);
    expect(await pos(), 'paged book turned a page during wheel drag').toBe(before);
    await holdDragReleaseTo(page, 'beta', 'book', 'learning-1', 'paged drag Familiar');
    await expect.poll(async () => savedStatus(page, 'beta', 'en'), { timeout: 6_000 }).toBe('learning-1');
    await page.screenshot({ path: '../qa-shots/arc-paged-book-345.png' });
  });

  test('hyphenated word: wheel centres on the touched fragment, not the union centre', async ({ page }) => {
    test.skip(!isTouchProject(test.info().project.name), 'touch only');
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 345, height: 780 });
    await boot(page, 'scrolled');
    await openText(page, 'Texto ES');
    const frag = await page.evaluate(() => {
      const spans = Array.from(document.querySelectorAll('span[data-start]'));
      const el = spans.find((s) => s.textContent?.trim() === 'normalmente' && s.getClientRects().length > 1);
      if (!el) return null;
      const rects = Array.from(el.getClientRects()).map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }));
      const u = (el as HTMLElement).getBoundingClientRect();
      const second = rects[1];
      if (!second) return null;
      return {
        point: { x: (second.left + second.right) / 2, y: (second.top + second.bottom) / 2 },
        frag: second,
        unionCenter: { x: (u.left + u.right) / 2, y: (u.top + u.bottom) / 2 },
        rects: rects.length,
      };
    });
    expect(frag, 'no hyphenated normalmente span found').not.toBeNull();
    const cdp = await touchStart(page, frag!.point);
    await page.waitForTimeout(620);
    await expectArcOpen(page, 'hyphen hold');
    const arc = await arcState(page);
    expect(arc.origin, 'hyphen: no origin').not.toBeNull();
    const dFrag = Math.hypot(arc.origin!.x - frag!.point.x, arc.origin!.y - frag!.point.y);
    const dUnion = Math.hypot(arc.origin!.x - frag!.unionCenter.x, arc.origin!.y - frag!.unionCenter.y);
    expect(dFrag, `hyphen: origin near touched fragment (frag=${JSON.stringify(frag!.frag)} unionCentre=${JSON.stringify(frag!.unionCenter)} origin=${JSON.stringify(arc.origin)})`).toBeLessThan(45);
    expect(dUnion, 'hyphen: origin stuck on union centre mid-page').toBeGreaterThan(40);
    await page.screenshot({ path: '../qa-shots/arc-hyphen-open-345.png' });
    const chip = arc.chips['known'];
    expect(chip, 'hyphen: no known chip').toBeDefined();
    await dragSteps(page, cdp, frag!.point, chip);
    await touchEnd(cdp);
    await expect.poll(async () => savedStatus(page, 'normalmente', 'es'), { timeout: 6_000 }).toBe('known');
  });

  test('slight jitter during the hold still opens the wheel and drags grade', async ({ page }) => {
    test.skip(!isTouchProject(test.info().project.name), 'touch only');
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 345, height: 780 });
    await boot(page, 'scrolled');
    await openText(page, 'Flat Arc');
    const from = await wordCenter(page, 'alpha', 'flat');
    const cdp = await touchStart(page, from);
    for (const [dx, dy] of [[3, 1], [-2, 3], [2, -2], [0, 2], [3, 0]] as const) {
      await touchMove(cdp, { x: from.x + dx, y: from.y + dy });
      await page.waitForTimeout(110);
    }
    await expectArcOpen(page, 'jitter hold');
    const arc = await arcState(page);
    const chip = arc.chips['learning-1'];
    expect(chip, 'jitter: no Familiar chip').toBeDefined();
    await dragSteps(page, cdp, from, chip);
    await touchEnd(cdp);
    await expect.poll(async () => savedStatus(page, 'alpha', 'en'), { timeout: 6_000 }).toBe('learning-1');
  });

  test('release without drag closes the ring and keeps the word selected; Cancel clears ungraded', async ({ page }) => {
    test.skip(!isTouchProject(test.info().project.name), 'touch only');
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 345, height: 780 });
    await boot(page, 'scrolled');
    await openText(page, 'Flat Arc');
    const from = await wordCenter(page, 'alpha', 'flat');
    const cdp = await touchStart(page, from);
    await page.waitForTimeout(620);
    await expectArcOpen(page, 'release-no-drag hold');
    await touchEnd(cdp);
    // Batch A (D1): plain release closes the ring with reason 'release'
    // and keeps the pressed word as the unified selection; nothing grades.
    // (The old ring-stays-open-for-a-tap path is retired.)
    await expect(page.locator('[data-slot="word-status-arc"]'), 'ring stayed open on plain release').toBeHidden({ timeout: 5_000 });
    const bar = page.locator('[data-slot="word-selection-bar"]');
    await expect(bar, 'release did not seed the unified selection').toBeVisible({ timeout: 5_000 });
    expect(await savedStatus(page, 'alpha', 'en')).toBeNull();
    await bar.getByRole('button', { name: 'Cancel' }).click();
    await expect(bar).toBeHidden();
    expect(await savedStatus(page, 'alpha', 'en')).toBeNull();

    // A fresh hold-release seeds again; an outside tap then clears it.
    const from2 = await wordCenter(page, 'beta', 'flat');
    const cdp2 = await touchStart(page, from2);
    await page.waitForTimeout(620);
    await expectArcOpen(page, 'outside-tap hold');
    await touchEnd(cdp2);
    await expect(bar).toBeVisible({ timeout: 5_000 });
    await touchTap(page, { x: 6, y: 700 });
    await expect(bar, 'outside tap did not clear the selection').toBeHidden({ timeout: 5_000 });
    expect(await savedStatus(page, 'beta', 'en')).toBeNull();
  });

  test('release closes the ring and seeds selection; outside tap clears it ungraded (mid-line word)', async ({ page }) => {
    test.skip(!isTouchProject(test.info().project.name), 'touch only');
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 345, height: 780 });
    await boot(page, 'scrolled');
    await openText(page, 'Flat Arc');
    const from = await wordCenter(page, 'gamma', 'flat');
    const cdp = await touchStart(page, from);
    await page.waitForTimeout(620);
    await expectArcOpen(page, 'outside-tap hold');
    await touchEnd(cdp);
    // D1: release closes the ring and seeds the unified selection.
    await expect(page.locator('[data-slot="word-status-arc"]'), 'ring stayed open on plain release').toBeHidden({ timeout: 5_000 });
    const bar = page.locator('[data-slot="word-selection-bar"]');
    await expect(bar).toBeVisible({ timeout: 5_000 });
    await touchTap(page, { x: 6, y: 700 });
    await expect(bar, 'outside tap did not clear the selection').toBeHidden({ timeout: 5_000 });
    expect(await savedStatus(page, 'gamma', 'en')).toBeNull();
  });

  test('quick swipe still scrolls the scrolled book (no ring)', async ({ page }) => {
    test.skip(!isTouchProject(test.info().project.name), 'touch only');
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 345, height: 780 });
    await boot(page, 'scrolled');
    await openText(page, 'Book Arc');
    const top = () => page.evaluate(() => (document.querySelector('[data-slot="reader-scroll"]') as HTMLElement | null)?.scrollTop ?? -1);
    expect(await top()).toBe(0);
    const cdp = await touchStart(page, { x: 170, y: 520 });
    await dragSteps(page, cdp, { x: 170, y: 520 }, { x: 170, y: 220 }, 6, 35);
    await touchEnd(cdp);
    await page.waitForTimeout(500);
    await expect(page.locator('[data-slot="word-status-arc"]')).toBeHidden();
    expect(await top(), 'quick swipe did not scroll').toBeGreaterThan(80);
  });

  test('desktop mouse hold-drag-release grades', async ({ page }) => {
    test.skip(!test.info().project.name.includes('desktop'), 'desktop only');
    test.setTimeout(120_000);
    await boot(page, 'scrolled', false);
    await openText(page, 'Flat Arc');
    const pt = await wordCenter(page, 'alpha', 'flat');
    await page.mouse.move(pt.x, pt.y);
    await page.mouse.down();
    await page.waitForTimeout(620);
    await expectArcOpen(page, 'mouse hold');
    const arc = await arcState(page);
    const chip = arc.chips['ignore'];
    expect(chip, 'mouse: no Ignore chip').toBeDefined();
    await page.mouse.move(chip.x, chip.y, { steps: 8 });
    await page.waitForTimeout(80);
    await page.mouse.up();
    await expect.poll(async () => savedStatus(page, 'alpha', 'en'), { timeout: 6_000 }).toBe('ignore');
  });
});
