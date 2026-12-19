import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { renderToStaticMarkup } from 'react-dom/server';
import { CHAPTER_MARK, TITLE_MARK, isolateDocumentRuns, withIsolatedTitle } from '../../src/lib/isolateTitle';

/**
 * Briklet m10 — RTL card layout and document-title surfaces.
 *
 * The app UI is always LTR (LocaleProvider keeps the shell LTR; RTL is
 * content-scoped). A document title in Persian/Arabic must therefore be an
 * isolated <bdi dir="auto"> run inside an LTR, text-start heading: the card's
 * structural direction follows the interface, the title keeps its bidi
 * punctuation and mixed runs, and the title's visual start stays on the same
 * left edge as the metadata and vocabulary line. The vocabulary bar spans the
 * full list column (no max-w-md cap).
 *
 * Synthetic state only: no real library or vocabulary.
 */

const SHOT_DIR = path.resolve(process.cwd(), '../m10/screenshots');
const WIDTHS = [320, 345, 390, 1440] as const;
const THEMES = ['light', 'dark'] as const;
const HEIGHTS: Record<number, number> = { 320: 700, 345: 740, 390: 844, 1440: 900 };

interface Sample {
  key: string;
  langId: string;
  langName: string;
  title: string;
  author: string;
  rtl: boolean;
}

const SAMPLES: Sample[] = [
  { key: 'fa', langId: 'fa', langName: 'Persian', title: 'نمونه: آغاز مثنوی (مولانا)', author: 'جلال‌الدین محمد بلخی', rtl: true },
  { key: 'ar', langId: 'ar', langName: 'Arabic', title: 'الرحلة إلى الشرق: الفصل الأول', author: 'ابن بطوطة', rtl: true },
  { key: 'mixed', langId: 'fa', langName: 'Persian', title: 'درس 12: Python و JavaScript — راهنمای گام‌به‌گام برای شروع سریع', author: 'مؤلف', rtl: true },
  {
    key: 'long-fa', langId: 'fa', langName: 'Persian',
    title: 'عنوان بسیار طولانی برای آزمون برش دو خطی در کارت کتابخانه که باید بدون شکستن چیدمان تا دو خط نمایش داده شود و سپس با سه‌نقطه پایان یابد',
    author: 'نویسنده', rtl: true,
  },
  { key: 'en', langId: 'en', langName: 'English', title: 'English Story With A Reasonably Long Title To Check Clamping', author: 'Jane Author', rtl: false },
  { key: 'it', langId: 'it', langName: 'Italian', title: 'Il nome della rosa e altri racconti lunghi', author: 'Umberto Eco', rtl: false },
  { key: 'ru', langId: 'ru', langName: 'Russian', title: 'Война и мир. Том первый: начало длинного названия', author: 'Лев Толстой', rtl: false },
  { key: 'tg', langId: 'tg', langName: 'Tajik', title: 'Тоҷикон: таърихи қадимӣ ва фарҳанги мардум', author: 'Бобоҷон Ғафуров', rtl: false },
  { key: 'long-latin', langId: 'en', langName: 'English', title: 'Supercalifragilisticexpialidocious'.repeat(3), author: 'Long Word', rtl: false },
];

function rtlState(theme: 'light' | 'dark', uiLocale: 'en' | 'ru' = 'en') {
  const languages = [...new Map(SAMPLES.map((s) => [s.langId, {
    id: s.langId, name: s.langName, dictionaryUrlTemplate: 'https://example.com/{word}',
  }])).values()];
  return {
    schemaVersion: 10,
    texts: SAMPLES.map((s, i) => ({
      id: `sample-${s.key}`,
      title: s.title,
      author: s.author,
      content: `alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu ${'lorem ipsum dolor sit amet '.repeat(8)}`,
      language: s.langId,
      createdAt: 100 + i,
      updatedAt: 100 + i,
    })),
    vocabulary: {},
    languages,
    settings: {
      fontSize: 18, lineHeight: 1.6, useBookFont: true, readerMode: 'paged', doubleTapAction: 'ignore',
      ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
      sidebarCollapsed: false, hideParentWords: false, uiLocale,
    },
    // Newest entry is the Persian sample, so Home's Continue Reading shows it.
    readingProgress: Object.fromEntries(SAMPLES.map((s, i) => [
      `sample-${s.key}`,
      { chapterIndex: -1, scrollTop: 0, anchor: 12, updatedAt: 1000 + (SAMPLES.length - i) },
    ])),
    // Kept so the helper signature is explicit and future theme checks can use it.
    theme,
  };
}

async function boot(page: Page, state: object, theme: 'light' | 'dark') {
  await page.addInitScript(({ s, th }) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(s));
    localStorage.setItem('briklet-theme', th);
  }, { s: state, th: theme });
  await page.goto('/');
}

const navScope = (page: Page) => {
  const width = page.viewportSize()?.width ?? 390;
  return width < 768 ? page.locator('nav.app-bottom-bar') : page.locator('aside');
};

async function openLibrary(page: Page, expected: number = SAMPLES.length) {
  await navScope(page).getByRole('button', { name: /^Library$|^Библиотека$/ }).click();
  await expect(page.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible();
  await expect(page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]')).toHaveCount(expected);
  await page.waitForTimeout(850);
}

async function openHome(page: Page) {
  await navScope(page).getByRole('button', { name: /^Home$|^Главная$/ }).click();
  await expect(page.getByRole('heading', { name: /Your reading|Ваше чтение/ })).toBeVisible();
  await page.waitForTimeout(600);
}

const gridCards = (page: Page) => page.locator('[data-slot="library-card-grid"]');
const listCards = (page: Page) => page.locator('[data-slot="library-card-list"]');

type Rect = { left: number; top: number; right: number; bottom: number; width: number; height: number };

interface CardInfo {
  layout: string;
  text: string;
  hasBdi: boolean;
  bdiDir: string;
  bdiBidi: string;
  titleDir: string;
  titleAlign: string;
  lineClamp: string;
  lineHeight: number;
  run: Rect | null;
  title: Rect | null;
  meta: Rect | null;
  reading: Rect | null;
  col: Rect | null;
  colInnerLeft: number;
  colInnerWidth: number;
  options: Rect | null;
  bar: Rect | null;
  track: Rect | null;
  card: Rect;
}

function collectCards(page: Page) {
  return page.evaluate((): CardInfo[] => {
    const round = (n: number) => Math.round(n * 10) / 10;
    const toRect = (r: DOMRect): Rect => ({
      left: round(r.left), top: round(r.top), right: round(r.right), bottom: round(r.bottom),
      width: round(r.width), height: round(r.height),
    });
    const nodes = [...document.querySelectorAll('[data-slot="library-card-list"], [data-slot="library-card-grid"]')];
    return nodes.map((card) => {
      const layout = card.getAttribute('data-slot') === 'library-card-list' ? 'list' : 'grid';
      const title = card.querySelector('[data-slot="card-title"]') as HTMLElement | null;
      const bdi = title?.querySelector('bdi') ?? null;
      const meta = card.querySelector('[data-slot="card-metadata"]') as HTMLElement | null;
      const reading = card.querySelector('[data-slot="reading-position"]') as HTMLElement | null;
      const col = title?.parentElement as HTMLElement | null;
      const options = card.querySelector('button[aria-label^="Options for"], button[aria-label^="Действия для"]') as HTMLElement | null;
      const bar = card.querySelector('[data-slot="card-progress"]') as HTMLElement | null;
      const track = card.querySelector('[data-slot="progress-track"]') as HTMLElement | null;
      let run: Rect | null = null;
      if (bdi) {
        const range = document.createRange();
        range.selectNodeContents(bdi);
        run = toRect(range.getBoundingClientRect());
      }
      const cs = title ? getComputedStyle(title) : null;
      const colStyle = col ? getComputedStyle(col) : null;
      const colPadLeft = colStyle ? parseFloat(colStyle.paddingLeft) || 0 : 0;
      const colPadRight = colStyle ? parseFloat(colStyle.paddingRight) || 0 : 0;
      return {
        layout,
        text: title?.textContent?.trim() ?? '',
        hasBdi: Boolean(bdi),
        bdiDir: bdi ? getComputedStyle(bdi).direction : '',
        bdiBidi: bdi ? getComputedStyle(bdi).unicodeBidi : '',
        titleDir: cs?.direction ?? '',
        titleAlign: cs?.textAlign ?? '',
        lineClamp: cs ? ((cs as unknown as Record<string, string>)['webkitLineClamp'] ?? '') : '',
        lineHeight: cs ? parseFloat(cs.lineHeight) : 0,
        run,
        title: title ? toRect(title.getBoundingClientRect()) : null,
        meta: meta ? toRect(meta.getBoundingClientRect()) : null,
        reading: reading ? toRect(reading.getBoundingClientRect()) : null,
        col: col ? toRect(col.getBoundingClientRect()) : null,
        colInnerLeft: col ? round(col.getBoundingClientRect().left + colPadLeft) : 0,
        colInnerWidth: col ? round(col.clientWidth - colPadLeft - colPadRight) : 0,
        options: options ? toRect(options.getBoundingClientRect()) : null,
        bar: bar ? toRect(bar.getBoundingClientRect()) : null,
        track: track ? toRect(track.getBoundingClientRect()) : null,
        card: toRect(card.getBoundingClientRect()),
      };
    });
  });
}

const overlaps = (a: Rect, b: Rect) =>
  a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => {
    const surface = document.querySelector('[data-slot="page-layout"]');
    return Math.max(
      surface ? surface.scrollWidth - surface.clientWidth : 0,
      document.documentElement.scrollWidth - window.innerWidth,
    );
  });
  expect(overflow).toBeLessThanOrEqual(1);
}

function assertCards(cards: CardInfo[], width: number) {
  expect(cards).toHaveLength(SAMPLES.length);
  for (const c of cards) {
    const sample = SAMPLES.find((s) => s.title === c.text);
    expect(sample, `unexpected card title: ${c.text}`).toBeTruthy();
    if (!sample) continue;
    const label = `${c.layout}/${sample.key}@${width}`;
    const expectedDir = sample.rtl ? 'rtl' : 'ltr';

    // Structure follows the LTR interface; only the title run is auto/isolated.
    expect(c.hasBdi, `${label}: title wraps text in <bdi>`).toBe(true);
    expect(c.bdiDir, `${label}: bdi resolves title direction`).toBe(expectedDir);
    expect(c.bdiBidi, `${label}: bdi isolates bidi`).toBe('isolate');
    expect(c.titleDir, `${label}: heading inherits UI LTR`).toBe('ltr');
    expect(['start', 'left'], `${label}: heading is text-start`).toContain(c.titleAlign);
    expect(c.lineClamp, `${label}: title clamps to two lines`).toBe('2');

    expect(c.run, `${label}: title run has a box`).not.toBeNull();
    expect(c.meta, `${label}: metadata exists`).not.toBeNull();
    expect(c.col, `${label}: text column exists`).not.toBeNull();
    expect(c.options, `${label}: overflow trigger exists`).not.toBeNull();
    expect(c.title, `${label}: heading exists`).not.toBeNull();
    if (!c.run || !c.meta || !c.col || !c.options || !c.title) continue;

    // The title's visual start lines up with the metadata start (~2px), never
    // pushed to the far right edge by dir="auto" on the block heading.
    expect(Math.abs(c.run.left - c.meta.left), `${label}: title run starts at metadata left`).toBeLessThanOrEqual(2);
    expect(Math.abs(c.meta.left - c.colInnerLeft), `${label}: metadata starts at column left`).toBeLessThanOrEqual(2);
    expect(c.run.left, `${label}: title starts left of the overflow menu`).toBeLessThan(c.options.left);

    // Clamped titles/metadata never overlap the right-side overflow trigger.
    expect(overlaps(c.title, c.options), `${label}: title clear of overflow`).toBe(false);
    expect(overlaps(c.run, c.options), `${label}: title run clear of overflow`).toBe(false);
    expect(overlaps(c.meta, c.options), `${label}: metadata clear of overflow`).toBe(false);
    if (c.reading) expect(overlaps(c.reading, c.options), `${label}: reading line clear of overflow`).toBe(false);
    expect(overlaps(c.col, c.options), `${label}: text column clear of overflow`).toBe(false);

    // The clamped title stays inside its column and the card stays inside the viewport.
    expect(c.title.height, `${label}: at most two lines tall`).toBeLessThanOrEqual(c.lineHeight * 2 + 3);
    expect(c.title.right, `${label}: title inside column`).toBeLessThanOrEqual(c.colInnerLeft + c.colInnerWidth + 1.5);
    expect(c.run.right, `${label}: title run inside column`).toBeLessThanOrEqual(c.colInnerLeft + c.colInnerWidth + 1.5);
    expect(c.meta.right, `${label}: metadata inside column`).toBeLessThanOrEqual(c.colInnerLeft + c.colInnerWidth + 1.5);
    expect(c.card.left, `${label}: card starts in viewport`).toBeGreaterThanOrEqual(-0.5);
    expect(c.card.right, `${label}: card ends in viewport`).toBeLessThanOrEqual(width + 0.5);

    // Overflow trigger remains a >=44px target inside the card.
    expect(Math.round(c.options.width)).toBeGreaterThanOrEqual(44);
    expect(Math.round(c.options.height)).toBeGreaterThanOrEqual(44);
    expect(c.options.left).toBeGreaterThanOrEqual(c.card.left - 0.5);
    expect(c.options.right).toBeLessThanOrEqual(c.card.right + 0.5);

    if (c.layout === 'list') {
      expect(c.bar, `${label}: list coverage row exists`).not.toBeNull();
      expect(c.track, `${label}: list coverage track exists`).not.toBeNull();
      if (!c.bar || !c.track) continue;
      // The vocabulary bar spans the full text column (max-w-md removed) and
      // aligns with the title/metadata left edge.
      expect(Math.abs(c.bar.left - c.meta.left), `${label}: bar starts at metadata left`).toBeLessThanOrEqual(2);
      expect(Math.abs(c.bar.width - c.colInnerWidth), `${label}: bar spans full column`).toBeLessThanOrEqual(1.5);
      expect(Math.abs(c.track.width - c.bar.width), `${label}: track fills bar row`).toBeLessThanOrEqual(1.5);
      if (width >= 1024) {
        expect(c.bar.width, `${label}: desktop bar is not capped at 448px`).toBeGreaterThan(448);
      }
    }
  }
}

function collectHome(page: Page) {
  return page.evaluate(() => {
    const round = (n: number) => Math.round(n * 10) / 10;
    const toRect = (r: DOMRect) => ({
      left: round(r.left), top: round(r.top), right: round(r.right), bottom: round(r.bottom),
      width: round(r.width), height: round(r.height),
    });
    const runRect = (el: Element | null) => {
      if (!el) return null;
      const range = document.createRange();
      range.selectNodeContents(el);
      return toRect(range.getBoundingClientRect());
    };
    const section = document.querySelector('[data-slot="continue-reading"]');
    const h2 = section?.querySelector('#home-continue-title') as HTMLElement | null;
    const h2Bdi = h2?.querySelector('bdi') ?? null;
    const meta = section?.querySelector('[data-slot="card-metadata"]') as HTMLElement | null;
    const author = section?.querySelector('[data-slot="continue-author"]') as HTMLElement | null;
    const authorBdi = author?.querySelector('bdi') ?? null;
    const h2Style = h2 ? getComputedStyle(h2) : null;
    // Home renders responsive duplicate groups (mobile carousel vs desktop row);
    // only elements with layout boxes belong to the active presentation.
    const tiles = [...document.querySelectorAll('[data-slot="home-tile-title"]')]
      .filter((p) => p.getClientRects().length > 0)
      .map((p) => {
      const el = p as HTMLElement;
      const bdi = el.querySelector('bdi');
      const cs = getComputedStyle(el);
      const tile = el.closest('button');
      const tileMeta = tile?.querySelector('[data-slot="card-metadata"]') as HTMLElement | null;
      return {
        text: el.textContent?.trim() ?? '',
        hasBdi: Boolean(bdi),
        bdiDir: bdi ? getComputedStyle(bdi).direction : '',
        dir: cs.direction,
        align: cs.textAlign,
        lineClamp: (cs as unknown as Record<string, string>)['webkitLineClamp'] ?? '',
        lineHeight: parseFloat(cs.lineHeight),
        title: toRect(el.getBoundingClientRect()),
        run: runRect(bdi),
        meta: tileMeta ? toRect(tileMeta.getBoundingClientRect()) : null,
        tile: tile ? toRect(tile.getBoundingClientRect()) : null,
      };
    });
    return {
      section: section ? toRect(section.getBoundingClientRect()) : null,
      h2: h2 ? {
        text: h2.textContent?.trim() ?? '',
        dir: h2Style?.direction ?? '',
        align: h2Style?.textAlign ?? '',
        hasBdi: Boolean(h2Bdi),
        bdiDir: h2Bdi ? getComputedStyle(h2Bdi).direction : '',
        lineClamp: h2Style ? ((h2Style as unknown as Record<string, string>)['webkitLineClamp'] ?? '') : '',
        lineHeight: h2Style ? parseFloat(h2Style.lineHeight) : 0,
        rect: toRect(h2.getBoundingClientRect()),
        run: runRect(h2Bdi),
      } : null,
      meta: meta ? toRect(meta.getBoundingClientRect()) : null,
      author: author ? {
        rect: toRect(author.getBoundingClientRect()),
        hasBdi: Boolean(authorBdi),
        bdiDir: authorBdi ? getComputedStyle(authorBdi).direction : '',
        run: runRect(authorBdi),
      } : null,
      tiles,
    };
  });
}

test.describe('m10 RTL: title surfaces follow the LTR interface', () => {
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      test(`${theme} ${width}px: list, grid and Home Continue Reading keep RTL titles anchored left`, async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width, height: HEIGHTS[width] });
        await boot(page, rtlState(theme), theme);

        // --- Library grid ---------------------------------------------------
        await openLibrary(page);
        await expect(gridCards(page)).toHaveCount(SAMPLES.length);
        assertCards(await collectCards(page), width);
        await expectNoHorizontalOverflow(page);

        // --- Library list ---------------------------------------------------
        await page.getByRole('button', { name: /List layout/ }).click();
        await expect(listCards(page)).toHaveCount(SAMPLES.length);
        await page.waitForTimeout(500);
        assertCards(await collectCards(page), width);
        await expectNoHorizontalOverflow(page);

        // Long titles are clamped to two lines and never widen the page.
        const longCard = listCards(page).filter({ hasText: 'Supercalifragilisticexpialidocious' });
        const longTitle = await longCard.locator('[data-slot="card-title"]').evaluate((el) => ({
          lines: Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)),
          scrollLeft: el.scrollLeft,
        }));
        expect(longTitle.lines).toBeLessThanOrEqual(2);
        expect(longTitle.scrollLeft).toBe(0);

        // --- Home: Continue Reading + Recently Opened tiles -----------------
        await openHome(page);
        const home = await collectHome(page);
        expect(home.section, 'Continue Reading section').not.toBeNull();
        expect(home.h2, 'Continue Reading title').not.toBeNull();
        expect(home.meta, 'Continue Reading metadata').not.toBeNull();
        if (!home.section || !home.h2 || !home.meta) return;

        const persian = SAMPLES[0];
        expect(home.h2.text, 'newest opened text is the Persian sample').toBe(persian.title);
        expect(home.h2.hasBdi, 'Continue Reading title is wrapped in <bdi>').toBe(true);
        expect(home.h2.bdiDir).toBe('rtl');
        expect(home.h2.dir, 'Continue Reading heading inherits LTR').toBe('ltr');
        expect(['start', 'left']).toContain(home.h2.align);
        expect(home.h2.lineClamp).toBe('2');
        expect(home.h2.run).not.toBeNull();
        if (home.h2.run) {
          expect(Math.abs(home.h2.run.left - home.meta.left), 'Continue Reading title starts at metadata left').toBeLessThanOrEqual(2);
          // Anchored to the same column as the metadata (above) and never
          // pushed out toward the section's right edge.
          expect(home.h2.run.left).toBeLessThanOrEqual(home.meta.left + 2);
          expect(home.h2.run.right).toBeLessThanOrEqual(home.section.right);
          expect(home.h2.rect.height).toBeLessThanOrEqual(home.h2.lineHeight * 2 + 3);
        }

        expect(home.author, 'Continue Reading author line').not.toBeNull();
        if (home.author) {
          expect(home.author.hasBdi, 'author line isolates the author run').toBe(true);
          expect(home.author.bdiDir).toBe('rtl');
          expect(home.author.run).not.toBeNull();
          if (home.author.run) {
            expect(Math.abs(home.author.run.left - home.meta.left), 'author run starts at metadata left').toBeLessThanOrEqual(2);
          }
        }

        expect(home.tiles.length, 'Recently Opened tiles filtered to existing texts').toBeGreaterThan(0);
        expect(home.tiles.length).toBeLessThanOrEqual(6);
        expect(home.tiles[0].tile?.right ?? Infinity, 'first Recently Opened tile inside viewport').toBeLessThanOrEqual(width + 0.5);
        for (const tile of home.tiles) {
          const sample = SAMPLES.find((s) => s.title === tile.text);
          expect(sample, `unexpected Home tile: ${tile.text}`).toBeTruthy();
          if (!sample) continue;
          const label = `home-tile/${sample.key}@${width}`;
          expect(tile.hasBdi, `${label}: title uses <bdi>`).toBe(true);
          expect(tile.bdiDir, `${label}: bdi direction`).toBe(sample.rtl ? 'rtl' : 'ltr');
          expect(tile.dir, `${label}: tile heading inherits LTR`).toBe('ltr');
          expect(['start', 'left']).toContain(tile.align);
          expect(tile.lineClamp).toBe('2');
          expect(tile.run, `${label}: title run box`).not.toBeNull();
          expect(tile.meta, `${label}: tile metadata`).not.toBeNull();
          expect(tile.tile, `${label}: tile button box`).not.toBeNull();
          if (!tile.run || !tile.meta || !tile.tile) continue;
          expect(Math.abs(tile.run.left - tile.meta.left), `${label}: tile title starts at metadata left`).toBeLessThanOrEqual(2);
          expect(tile.title.height, `${label}: at most two lines`).toBeLessThanOrEqual(tile.lineHeight * 2 + 3);
          expect(tile.run.right, `${label}: run inside tile`).toBeLessThanOrEqual(tile.tile.right + 0.5);
          expect(tile.title.right, `${label}: title inside tile`).toBeLessThanOrEqual(tile.tile.right + 0.5);
          expect(tile.tile.left, `${label}: tile not left of viewport`).toBeGreaterThanOrEqual(-0.5);
        }
        await expectNoHorizontalOverflow(page);
      });
    }
  }

  test('delete confirmation isolates a Persian title inside the LTR sentence', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      localStorage.setItem('briklet_app_state', JSON.stringify({
        schemaVersion: 10,
        texts: [{
          id: 'fa-one', title: 'نمونه: آغاز مثنوی (مولانا)', content: 'متن کوتاه آزمایشی', language: 'fa',
          createdAt: 1, updatedAt: 1,
        }],
        vocabulary: {},
        languages: [{ id: 'fa', name: 'Persian', dictionaryUrlTemplate: 'https://example.com/{word}' }],
        settings: {
          fontSize: 18, lineHeight: 1.6, useBookFont: true, readerMode: 'paged', doubleTapAction: 'ignore',
          ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
          sidebarCollapsed: false, hideParentWords: false, uiLocale: 'en', libraryLayout: 'list',
        },
        readingProgress: {},
      }));
      localStorage.setItem('briklet-theme', 'light');
    });
    await page.goto('/');
    await navScope(page).getByRole('button', { name: /^Library$/ }).click();
    await expect(listCards(page)).toHaveCount(1);

    await page.getByRole('button', { name: /Options for/ }).click();
    await page.locator('[data-slot="dropdown-menu-item"]').filter({ hasText: /^Delete$/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const description = dialog.locator('[data-slot="dialog-description"]');
    await expect(description.locator('bdi[dir="auto"]')).toHaveText('نمونه: آغاز مثنوی (مولانا)');
    const info = await description.evaluate((el) => {
      const cs = getComputedStyle(el);
      const bdi = el.querySelector('bdi');
      const range = document.createRange();
      if (bdi) range.selectNodeContents(bdi);
      const bdiBox = bdi ? bdi.getBoundingClientRect() : null;
      return {
        direction: cs.direction,
        textAlign: cs.textAlign,
        text: el.textContent ?? '',
        bdiLeft: bdiBox ? bdiBox.left : null,
        boxLeft: el.getBoundingClientRect().left,
      };
    });
    expect(info.direction).toBe('ltr');
    expect(['start', 'left']).toContain(info.textAlign);
    expect(info.text).toContain('نمونه: آغاز مثنوی (مولانا)');
    expect(info.bdiLeft).not.toBeNull();
    if (info.bdiLeft !== null) {
      expect(Math.abs(info.bdiLeft - info.boxLeft)).toBeLessThanOrEqual(2);
    }
  });
});

/**
 * P2-2/P2-3 — marker helper edge cases and the remaining document-title
 * surfaces: Library edit inputs, BrikkyChat attached text and reading context,
 * Review completion last-text, AiCards selection sentence, passage picker and
 * saved-position chapter note. Synthetic state only.
 */
const FA_TITLE = 'نمونه: آغاز مثنوی (مولانا)';
const FA_AUTHOR = 'جلال‌الدین محمد بلخی';
const FA_CHAPTER = 'فصل نخست: نی‌نامه';
const FA_CHAPTER_2 = 'فصل دوم: حکایت پادشاه';
const FA_SHORT_TEXT = 'متن کوتاه آزمایشی برای مرور.';
const AI_TEST_KEY = 'sk-or-v1-0123456789abcdef0123456789abcdef';

const faChapterBook = {
  id: 'fa-book',
  title: FA_TITLE,
  author: FA_AUTHOR,
  language: 'fa',
  format: 'epub',
  content: FA_SHORT_TEXT,
  chapters: [
    {
      id: 'fa-ch-1',
      title: FA_CHAPTER,
      html: '<p>آغاز داستان: نی‌نامه می‌گوید که هر کسی از ظن خود شد یار من.</p>'
        + '<p>از درون من نجست اسرار من. سر من از نالهٔ من دور نیست.</p>'
        + '<p>لیک چشم و گوش را آن نور نیست. تن ز جان و جان ز تن مستور نیست.</p>',
    },
    {
      id: 'fa-ch-2',
      title: FA_CHAPTER_2,
      html: '<p>بود شاهی در زمانی پیش از این. ملک دنیا بودش و هم ملک دین.</p>',
    },
  ],
  createdAt: 1,
  updatedAt: 1,
};

const faFlatText = {
  id: 'fa-flat',
  title: FA_TITLE,
  author: FA_AUTHOR,
  content: FA_SHORT_TEXT,
  language: 'fa',
  createdAt: 1,
  updatedAt: 1,
};

const enBook = {
  id: 'en-book',
  title: 'English Story With A Reasonably Long Title To Check Clamping',
  author: 'Jane Author',
  content: 'alpha beta gamma delta epsilon zeta eta theta iota kappa',
  language: 'en',
  createdAt: 2,
  updatedAt: 2,
};

function faState(opts: {
  texts?: unknown[];
  vocabulary?: Record<string, unknown>;
  readingProgress?: Record<string, unknown>;
} = {}) {
  return {
    schemaVersion: 10,
    texts: opts.texts ?? [faChapterBook],
    vocabulary: opts.vocabulary ?? {},
    languages: [
      { id: 'fa', name: 'Persian', dictionaryUrlTemplate: 'https://example.com/{word}' },
      { id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' },
    ],
    settings: {
      fontSize: 18,
      lineHeight: 1.6,
      useBookFont: true,
      readerMode: 'scrolled',
      doubleTapAction: 'ignore',
      ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
      sidebarCollapsed: false,
      hideParentWords: false,
      uiLocale: 'en',
      homeLanguage: 'en',
      ai: {
        enabled: true,
        mode: 'own-key',
        provider: 'openrouter',
        openRouterModel: 'test-model',
        anthropicModel: 'test-anthropic',
        translationTarget: 'en',
      },
    },
    readingProgress: opts.readingProgress ?? {},
  };
}

async function bootFa(page: Page, state: object) {
  await page.addInitScript(({ s, key }) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(s));
    localStorage.setItem('briklet-theme', 'light');
    sessionStorage.setItem('briklet_ai_key_openrouter', key);
  }, { s: state, key: AI_TEST_KEY });
  await page.goto('/');
}

async function openFaBook(page: Page) {
  await navScope(page).getByRole('button', { name: /^Library$/ }).click();
  const card = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: FA_TITLE });
  await card.getByRole('button', { name: `Open book: ${FA_TITLE}` }).click();
  await expect(page.locator('span[data-start], span[data-word]').first()).toBeVisible();
  await page.waitForTimeout(500);
}

async function showReaderChrome(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-slot="reader-chrome-top"]')).toBeVisible();
}

/** Drag from the first in-viewport word span to the fourth, like a reader. */
async function dragAcrossWords(page: Page) {
  const boxes = await page.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('span[data-word]'));
    return nodes
      .map(node => {
        const rect = node.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      })
      .filter(box => box.width > 2 && box.height > 4
        && box.y > 90 && box.y + box.height < window.innerHeight - 90
        && box.x > 40 && box.x + box.width < window.innerWidth - 10);
  });
  expect(boxes.length, 'at least four word spans in view').toBeGreaterThanOrEqual(4);
  const from = boxes[0];
  const to = boxes[3];
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
}

async function openAiCardsFromVocabulary(page: Page) {
  await navScope(page).getByRole('button', { name: /^Vocabulary$/ }).click();
  await expect(page.getByRole('heading', { name: 'Vocabulary', level: 1 })).toBeVisible();
  const direct = page.getByRole('button', { name: 'Generate cards with AI', exact: true });
  if (await direct.isVisible().catch(() => false)) {
    await direct.click();
  } else {
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.locator('[data-slot="dropdown-menu-item"]').filter({ hasText: 'Generate cards with AI' }).click();
  }
  const dialog = page.getByRole('dialog').last();
  await expect(dialog).toBeVisible();
  return dialog;
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

test.describe('m10 RTL: marker helper hardening (P2-2)', () => {
  const EN_DELETE = 'Are you sure you want to delete "{{title}}" from the library? This action can\'t be undone.';
  const EN_SELECTION = `Selected in ${TITLE_MARK} · ${CHAPTER_MARK}. Edit it before generating.`;
  const EDGE_TITLE = 'مرز $& .* [پرانتز] (گروه) <b> & "نقل" \\1 \uE000\uE001';

  test('withIsolatedTitle isolates a title when the placeholder exists and keeps edge titles literal', () => {
    const sentence = EN_DELETE.replace('{{title}}', TITLE_MARK);
    const html = renderToStaticMarkup(withIsolatedTitle(sentence, FA_TITLE));
    expect(html).toBe(escapeHtml(sentence).replace(TITLE_MARK, `<bdi dir="auto">${FA_TITLE}</bdi>`));
    expect(html.match(/<bdi dir="auto">/g)).toHaveLength(1);
    expect(html).not.toContain(TITLE_MARK);

    // Regex metacharacters ($&, .*, brackets, backreference) must not be
    // expanded by String.replace, and markup/PUA characters in the title must
    // stay literal text inside the single <bdi>, never re-scanned as markers.
    const edge = renderToStaticMarkup(withIsolatedTitle(`Delete ${TITLE_MARK} now?`, EDGE_TITLE));
    expect(edge).toBe(`Delete <bdi dir="auto">${escapeHtml(EDGE_TITLE)}</bdi> now?`);
    expect(edge.match(/<bdi/g)).toHaveLength(1);
    expect(edge).not.toContain('<b>');

    // A repeated placeholder renders one isolated run per occurrence.
    const twice = renderToStaticMarkup(withIsolatedTitle(`A ${TITLE_MARK} B ${TITLE_MARK} C`, FA_TITLE));
    expect(twice).toBe(`A <bdi dir="auto">${FA_TITLE}</bdi> B <bdi dir="auto">${FA_TITLE}</bdi> C`);
    expect(twice.match(/<bdi dir="auto">/g)).toHaveLength(2);
  });

  test('withIsolatedTitle never drops a non-empty title when the placeholder is missing', () => {
    const sentence = 'Are you sure you want to delete this text from the library?';
    const html = renderToStaticMarkup(withIsolatedTitle(sentence, FA_TITLE));
    expect(html).toBe(`${sentence} <bdi dir="auto">${FA_TITLE}</bdi>`);
    expect(html.match(/<bdi dir="auto">/g)).toHaveLength(1);

    const edge = renderToStaticMarkup(withIsolatedTitle(sentence, EDGE_TITLE));
    expect(edge).toBe(`${sentence} <bdi dir="auto">${escapeHtml(EDGE_TITLE)}</bdi>`);
    expect(edge.match(/<bdi/g)).toHaveLength(1);
  });

  test('withIsolatedTitle returns the plain sentence (marker removed) for an empty title', () => {
    expect(renderToStaticMarkup(withIsolatedTitle('Delete this text?', ''))).toBe('Delete this text?');

    const marked = renderToStaticMarkup(withIsolatedTitle(`Delete ${TITLE_MARK} this text?`, ''));
    expect(marked).toBe('Delete  this text?');
    expect(marked).not.toContain(TITLE_MARK);
    expect(marked).not.toContain('<bdi');
  });

  test('isolateDocumentRuns wraps each defined value and drops missing or empty markers', () => {
    const both = renderToStaticMarkup(isolateDocumentRuns(EN_SELECTION, { title: FA_TITLE, chapter: FA_CHAPTER }));
    expect(both).toBe(`Selected in <bdi dir="auto">${FA_TITLE}</bdi> · <bdi dir="auto">${FA_CHAPTER}</bdi>. Edit it before generating.`);
    expect(both.match(/<bdi dir="auto">/g)).toHaveLength(2);

    // Missing or empty values must not leak the raw private-use marker.
    for (const values of [{ title: FA_TITLE }, {}, { title: '', chapter: '' }, { title: undefined, chapter: FA_CHAPTER }] as const) {
      const html = renderToStaticMarkup(isolateDocumentRuns(EN_SELECTION, values));
      expect(html, `no raw marker for ${JSON.stringify(values)}`).not.toMatch(/[\uE000\uE001]/);
      expect(html).not.toContain('undefined');
    }

    const onlyTitle = renderToStaticMarkup(isolateDocumentRuns(EN_SELECTION, { title: FA_TITLE }));
    expect(onlyTitle).toBe(`Selected in <bdi dir="auto">${FA_TITLE}</bdi> · . Edit it before generating.`);
    expect(onlyTitle.match(/<bdi dir="auto">/g)).toHaveLength(1);

    const onlyChapter = renderToStaticMarkup(isolateDocumentRuns(EN_SELECTION, { chapter: FA_CHAPTER }));
    expect(onlyChapter).toBe(`Selected in  · <bdi dir="auto">${FA_CHAPTER}</bdi>. Edit it before generating.`);

    const empty = renderToStaticMarkup(isolateDocumentRuns(EN_SELECTION, { title: '', chapter: '' }));
    expect(empty).toBe('Selected in  · . Edit it before generating.');
    expect(empty).not.toContain('<bdi');
  });

  test('isolateDocumentRuns keeps markers, regex metacharacters and markup inside values literal', () => {
    // Values containing the marker characters themselves are inserted as text
    // children: exactly two <bdi> runs, never four, and the title is unchanged.
    const markerTitle = `A${TITLE_MARK}B${CHAPTER_MARK}C`;
    const markerChapter = `X${CHAPTER_MARK}Y${TITLE_MARK}Z`;
    const nested = renderToStaticMarkup(isolateDocumentRuns(EN_SELECTION, { title: markerTitle, chapter: markerChapter }));
    expect(nested).toBe(`Selected in <bdi dir="auto">${markerTitle}</bdi> · <bdi dir="auto">${markerChapter}</bdi>. Edit it before generating.`);
    expect(nested.match(/<bdi dir="auto">/g)).toHaveLength(2);

    // $&, .*, brackets, backreferences and </>/& are not interpreted.
    const edge = renderToStaticMarkup(isolateDocumentRuns(EN_SELECTION, { title: EDGE_TITLE, chapter: EDGE_TITLE }));
    const escaped = escapeHtml(EDGE_TITLE);
    expect(edge).toBe(`Selected in <bdi dir="auto">${escaped}</bdi> · <bdi dir="auto">${escaped}</bdi>. Edit it before generating.`);
    expect(edge.match(/<bdi dir="auto">/g)).toHaveLength(2);
    expect(edge).not.toContain('<b>');
  });
});

test.describe('m10 RTL: remaining document-title surfaces (P2-1, P2-3)', () => {
  test('Library edit dialog keeps dir="auto" on the title and author inputs', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await bootFa(page, faState({ texts: [faFlatText] }));
    await openLibrary(page, 1);
    await page.getByRole('button', { name: `Options for ${FA_TITLE}` }).click();
    await page.locator('[data-slot="dropdown-menu-item"]').filter({ hasText: /^Edit$/ }).click();
    const editor = page.locator('[data-slot="library-text-editor"]');
    await expect(editor).toBeVisible();
    const fields = await editor.evaluate((dialog) => {
      const read = (selector: string) => {
        const input = dialog.querySelector(selector) as HTMLInputElement | null;
        if (!input) return null;
        return {
          dirAttr: input.getAttribute('dir'),
          dirProp: input.dir,
          resolved: getComputedStyle(input).direction,
          value: input.value,
        };
      };
      return { title: read('#title'), author: read('#author') };
    });
    expect(fields.title).toEqual({ dirAttr: 'auto', dirProp: 'auto', resolved: 'rtl', value: FA_TITLE });
    expect(fields.author).toEqual({ dirAttr: 'auto', dirProp: 'auto', resolved: 'rtl', value: FA_AUTHOR });
  });

  test('BrikkyChatDialog isolates attached-text and reading-context titles', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await bootFa(page, faState({
      readingProgress: { 'fa-book': { chapterIndex: 0, scrollTop: 0, anchor: 0, updatedAt: 500 } },
    }));
    await openFaBook(page);
    await showReaderChrome(page);
    await page.getByRole('button', { name: 'Display settings' }).click();
    const brikkyEntry = page.locator('[data-slot="reader-brikky"]');
    await expect(brikkyEntry).toBeVisible();
    // Popover transitions can keep Playwright's stability check waiting.
    await brikkyEntry.evaluate(el => (el as HTMLElement).click());
    const dialog = page.getByRole('dialog').last();
    await expect(dialog).toBeVisible();

    // Attached-text toggle: the document title is an isolated run.
    const attach = dialog.getByRole('button', { name: /Attach current text/ });
    await expect(attach).toBeVisible();
    const attachInfo = await attach.evaluate((el) => {
      const bdi = el.querySelector('bdi');
      return {
        text: el.textContent ?? '',
        direction: getComputedStyle(el).direction,
        bdi: bdi ? {
          text: bdi.textContent ?? '',
          attr: bdi.getAttribute('dir'),
          resolved: getComputedStyle(bdi).direction,
        } : null,
      };
    });
    expect(attachInfo.direction).toBe('ltr');
    expect(attachInfo.bdi).toEqual({ text: FA_TITLE, attr: 'auto', resolved: 'rtl' });

    // With the text attached, the reading-context line shows title · chapter,
    // each in its own <bdi dir="auto">, inside an LTR paragraph.
    await attach.click();
    await expect(attach).toHaveAttribute('aria-pressed', 'true');
    const contextLine = dialog.locator('p').filter({ has: page.locator('bdi') });
    await expect(contextLine).toHaveCount(1);
    const contextInfo = await contextLine.evaluate((el) => {
      const bdis = [...el.querySelectorAll('bdi')];
      return {
        direction: getComputedStyle(el).direction,
        text: el.textContent ?? '',
        html: el.innerHTML,
        bdis: bdis.map(bdi => ({
          text: bdi.textContent ?? '',
          attr: bdi.getAttribute('dir'),
          resolved: getComputedStyle(bdi).direction,
        })),
      };
    });
    expect(contextInfo.direction).toBe('ltr');
    expect(contextInfo.bdis).toEqual([
      { text: FA_TITLE, attr: 'auto', resolved: 'rtl' },
      { text: FA_CHAPTER, attr: 'auto', resolved: 'rtl' },
    ]);
    expect(contextInfo.text).toContain(`${FA_TITLE} · ${FA_CHAPTER}:`);
    expect(contextInfo.html).toContain(`<bdi dir="auto">${FA_TITLE}</bdi> · <bdi dir="auto">${FA_CHAPTER}</bdi>`);
  });

  test('ReviewView completion isolates the last-read Persian title', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const dueWord = {
      id: 'v-fa', word: 'نی‌نامه', translation: 'نامه نی', tags: [], status: 'learning-1', language: 'fa',
      createdAt: 10, updatedAt: 10,
    };
    await bootFa(page, faState({
      texts: [faFlatText],
      vocabulary: { 'نی‌نامه_fa': dueWord },
      readingProgress: { 'fa-flat': { chapterIndex: -1, scrollTop: 0, anchor: 12, updatedAt: 900 } },
    }));
    // The tab's accessible name carries the due count when words are waiting.
    await navScope(page).getByRole('button', { name: /^Review/ }).click();
    const start = page.getByRole('button', { name: 'Start Review Session' });
    await expect(start).toBeVisible();
    await start.click();
    await expect(page.locator('[data-slot="review-session"]')).toBeVisible();
    // ← / → grade incorrect / correct; the single-card deck completes.
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('heading', { name: 'Review Complete!' })).toBeVisible();

    const last = page.locator('[data-slot="review-last-title"]');
    await expect(last).toBeVisible();
    const info = await last.evaluate((el) => {
      const cs = getComputedStyle(el);
      const bdi = el.querySelector('bdi');
      const range = document.createRange();
      if (bdi) range.selectNodeContents(bdi);
      const run = bdi ? range.getBoundingClientRect() : null;
      const box = el.getBoundingClientRect();
      return {
        direction: cs.direction,
        textAlign: cs.textAlign,
        text: el.textContent ?? '',
        html: el.innerHTML,
        bdi: bdi ? {
          text: bdi.textContent ?? '',
          attr: bdi.getAttribute('dir'),
          resolved: getComputedStyle(bdi).direction,
        } : null,
        runLeft: run ? run.left : null,
        boxLeft: box.left,
      };
    });
    expect(info.direction).toBe('ltr');
    expect(['start', 'left']).toContain(info.textAlign);
    expect(info.text).toBe(FA_TITLE);
    expect(info.html).toBe(`<bdi dir="auto">${FA_TITLE}</bdi>`);
    expect(info.bdi).toEqual({ text: FA_TITLE, attr: 'auto', resolved: 'rtl' });
    expect(info.runLeft).not.toBeNull();
    if (info.runLeft !== null) {
      expect(Math.abs(info.runLeft - info.boxLeft), 'last-text title run starts at the block left').toBeLessThanOrEqual(2);
    }
  });

  test('AiCardsDialog saved-position note isolates a Persian chapter title and the passage picker isolates titles', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await bootFa(page, faState({
      texts: [faChapterBook, enBook],
      // Saved inside chapter 0 (not at its start) of the most recently read text.
      readingProgress: { 'fa-book': { chapterIndex: 0, scrollTop: 0, anchor: 46, updatedAt: 500 } },
    }));
    const dialog = await openAiCardsFromVocabulary(page);
    await dialog.getByRole('button', { name: 'A passage from my library' }).click();

    const note = dialog.locator('p').filter({ hasText: 'From your saved position in chapter' });
    await expect(note).toBeVisible();
    const info = await note.evaluate((el) => {
      const cs = getComputedStyle(el);
      const bdis = [...el.querySelectorAll('bdi')];
      const range = document.createRange();
      if (bdis[0]) range.selectNodeContents(bdis[0]);
      const run = bdis[0] ? range.getBoundingClientRect() : null;
      const lead = document.createRange();
      const firstText = [...el.childNodes].find(node => node.nodeType === Node.TEXT_NODE);
      if (firstText) {
        lead.setStart(firstText, 0);
        lead.setEnd(firstText, Math.min(1, firstText.textContent?.length ?? 0));
      }
      const leadBox = firstText ? lead.getBoundingClientRect() : null;
      const box = el.getBoundingClientRect();
      return {
        direction: cs.direction,
        textAlign: cs.textAlign,
        text: el.textContent ?? '',
        html: el.innerHTML,
        nodes: [...el.childNodes].map(node => node.nodeType === Node.TEXT_NODE ? `#text:${node.textContent}` : `el:${node.nodeName.toLowerCase()}`),
        bdis: bdis.map(bdi => ({
          text: bdi.textContent ?? '',
          attr: bdi.getAttribute('dir'),
          resolved: getComputedStyle(bdi).direction,
        })),
        runLeft: run ? run.left : null,
        runRight: run ? run.right : null,
        leadLeft: leadBox ? leadBox.left : null,
        boxLeft: box.left,
        boxRight: box.right,
      };
    });
    expect(info.direction, 'note stays in the LTR interface').toBe('ltr');
    expect(['start', 'left'], 'note is text-start').toContain(info.textAlign);
    expect(info.bdis).toEqual([{ text: FA_CHAPTER, attr: 'auto', resolved: 'rtl' }]);
    expect(info.text).toMatch(/^From your saved position in chapter .+ · \d+ characters sent\.$/);
    expect(info.text).not.toMatch(/[\uE000\uE001]/);
    expect(info.nodes).toEqual([
      '#text:From your saved position in chapter ',
      'el:bdi',
      expect.stringMatching(/^#text: · \d+ characters sent\.$/),
    ]);
    // The sentence starts on the left edge of the LTR note; the isolated
    // chapter run flows inline after its leading label and stays inside it.
    expect(info.leadLeft, 'note text starts at the paragraph left edge').not.toBeNull();
    if (info.leadLeft !== null) {
      expect(Math.abs(info.leadLeft - info.boxLeft), 'note label starts at paragraph left').toBeLessThanOrEqual(2);
    }
    expect(info.runLeft, 'chapter run has a box').not.toBeNull();
    if (info.runLeft !== null && info.runRight !== null) {
      expect(info.runLeft).toBeGreaterThanOrEqual(info.boxLeft - 0.5);
      expect(info.runLeft).toBeLessThan(info.boxRight);
      expect(info.runRight).toBeLessThanOrEqual(info.boxRight + 0.5);
    }
    expect(info.html).toContain(`<bdi dir="auto">${FA_CHAPTER}</bdi>`);

    // Passage picker: every option isolates the document title and keeps its
    // own LTR row (the known SelectValue trigger limitation is out of scope).
    await dialog.locator('#cards-text').click();
    const options = page.locator('[data-slot="select-item"]');
    await expect(options).toHaveCount(2);
    const optionInfo = await options.evaluateAll((els) => els.map((el) => {
      const row = el.querySelector('span');
      const bdi = row?.querySelector('bdi') ?? null;
      return {
        direction: getComputedStyle(el).direction,
        hasBdi: Boolean(bdi),
        bdiText: bdi?.textContent ?? '',
        bdiAttr: bdi?.getAttribute('dir') ?? null,
        bdiResolved: bdi ? getComputedStyle(bdi).direction : '',
        rowAlign: row ? getComputedStyle(row).textAlign : '',
      };
    }));
    const faOption = optionInfo.find(o => o.bdiText === FA_TITLE);
    expect(faOption, 'Persian book option is present').toBeTruthy();
    expect(faOption).toMatchObject({ direction: 'ltr', hasBdi: true, bdiAttr: 'auto', bdiResolved: 'rtl' });
    expect(['start', 'left']).toContain(faOption?.rowAlign);
    const enOption = optionInfo.find(o => o.bdiText === enBook.title);
    expect(enOption, 'English book option is present').toBeTruthy();
    expect(enOption).toMatchObject({ direction: 'ltr', hasBdi: true, bdiAttr: 'auto', bdiResolved: 'ltr' });
  });

  test('AiCardsDialog selection note isolates a Persian book title and chapter', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await bootFa(page, faState({
      readingProgress: { 'fa-book': { chapterIndex: 0, scrollTop: 0, anchor: 0, updatedAt: 500 } },
    }));
    await openFaBook(page);
    await dragAcrossWords(page);
    // BRK-01 D1: a plain drag outside Copy Mode now seeds the unified
    // selection bar (not the Copy-Mode native actions bar); its
    // Create-cards action carries the same title/chapter context.
    const actions = page.locator('[data-slot="word-selection-bar"]');
    await expect(actions).toBeVisible();
    await actions.getByRole('button', { name: 'Create cards from selected text' }).click();
    const dialog = page.getByRole('dialog').last();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('#cards-selection')).toBeVisible();

    const note = dialog.locator('p').filter({ hasText: 'Selected in' });
    await expect(note).toHaveCount(1);
    const info = await note.evaluate((el) => {
      const cs = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      const bdis = [...el.querySelectorAll('bdi')];
      return {
        direction: cs.direction,
        textAlign: cs.textAlign,
        text: el.textContent ?? '',
        html: el.innerHTML,
        nodes: [...el.childNodes].map(node => node.nodeType === Node.TEXT_NODE ? `#text:${node.textContent}` : `el:${node.nodeName.toLowerCase()}`),
        boxLeft: box.left,
        bdis: bdis.map((bdi) => {
          const range = document.createRange();
          range.selectNodeContents(bdi);
          const run = range.getBoundingClientRect();
          return {
            text: bdi.textContent ?? '',
            attr: bdi.getAttribute('dir'),
            resolved: getComputedStyle(bdi).direction,
            runLeft: Math.round(run.left * 10) / 10,
          };
        }),
      };
    });
    expect(info.direction, 'sentence stays in the LTR interface').toBe('ltr');
    expect(['start', 'left']).toContain(info.textAlign);
    expect(info.bdis.map(({ text, attr, resolved }) => ({ text, attr, resolved }))).toEqual([
      { text: FA_TITLE, attr: 'auto', resolved: 'rtl' },
      { text: FA_CHAPTER, attr: 'auto', resolved: 'rtl' },
    ]);
    expect(info.text).toBe(`Selected in ${FA_TITLE} · ${FA_CHAPTER}. Edit it before generating.`);
    expect(info.text).not.toMatch(/[\uE000\uE001]/);
    expect(info.nodes).toEqual([
      '#text:Selected in ',
      'el:bdi',
      '#text: · ',
      'el:bdi',
      expect.stringMatching(/^#text:\. Edit it before generating\.$/),
    ]);
    expect(info.html).toContain(`<bdi dir="auto">${FA_TITLE}</bdi> · <bdi dir="auto">${FA_CHAPTER}</bdi>`);
    // The sentence starts at the left edge; the title run follows the leading
    // LTR label instead of being pushed to the far right.
    if (info.bdis[0]) {
      expect(info.bdis[0].runLeft).toBeGreaterThanOrEqual(info.boxLeft);
      expect(info.bdis[0].runLeft).toBeLessThan(info.boxLeft + 140);
    }
  });
});

test.describe('m10 RTL screenshots (dark & light)', () => {
  test.skip(({ isMobile }) => isMobile, 'captured once from the desktop project at explicit viewports');
  for (const theme of THEMES) {
    test(`${theme}: Library list, Library grid and Home Continue Reading`, async ({ page }) => {
      test.setTimeout(120_000);
      mkdirSync(SHOT_DIR, { recursive: true });
      await page.setViewportSize({ width: 390, height: 844 });
      // Only a compact set of books for readable screenshots.
      const full = rtlState(theme);
      const keep = new Set(['sample-fa', 'sample-mixed', 'sample-ar', 'sample-long-fa', 'sample-en', 'sample-ru']);
      const state = {
        ...full,
        texts: full.texts.filter((t) => keep.has(t.id)),
        readingProgress: Object.fromEntries(Object.entries(full.readingProgress).filter(([id]) => keep.has(id))),
      };
      await boot(page, state, theme);

      // Mobile 390: grid, list, Home.
      await openLibrary(page, state.texts.length);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: path.join(SHOT_DIR, `library-grid-${theme}-390.png`) });

      await page.getByRole('button', { name: /List layout/ }).click();
      await expect(listCards(page)).toHaveCount(state.texts.length);
      await page.waitForTimeout(600);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: path.join(SHOT_DIR, `library-list-${theme}-390.png`) });

      await openHome(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: path.join(SHOT_DIR, `home-continue-${theme}-390.png`) });

      // Desktop 1440: grid and list show the full-width list bar.
      await page.setViewportSize({ width: 1440, height: 900 });
      await openLibrary(page, state.texts.length);
      await page.getByRole('button', { name: /Bookshelf layout/ }).click();
      await expect(gridCards(page)).toHaveCount(state.texts.length);
      await page.waitForTimeout(500);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: path.join(SHOT_DIR, `library-grid-${theme}-1440.png`) });

      await page.getByRole('button', { name: /List layout/ }).click();
      await expect(listCards(page)).toHaveCount(state.texts.length);
      await page.waitForTimeout(500);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: path.join(SHOT_DIR, `library-list-${theme}-1440.png`) });

      await openHome(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: path.join(SHOT_DIR, `home-continue-${theme}-1440.png`) });
    });
  }
});
