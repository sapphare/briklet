import { expect, test, type Page } from '@playwright/test';

/**
 * Review deck + Home language cleanup (briklet-brk-review-deck-home-verify,
 * spec: brk-initiative/review-deck-home-language-spec.md R1–R4).
 *
 * Baseline diagnosis (pre-fix build, 2026-12-15, probe on :4182):
 *  - R1: far-left mouse drag released outside the card froze the wrapper at
 *    translateX(-505px) rotate(-10deg) with the deck counter still 0/4 —
 *    no pointer capture, no lostcapture/blur cleanup, unclamped transform.
 *  - R3: after a touch swipe-grade, the FIRST tap on the next card did
 *    nothing (front text unchanged); only the second tap flipped
 *    (translation appeared). Root cause: persistent `swipedRef` cleared
 *    only by a follow-up click that touch release may never synthesize.
 *  - R2: card switch replayed rotateY (samples: -29deg -> -57deg -> -89deg
 *    -> +67deg) — the same flip used for tap-flipping; no deck backs.
 *  - R4: [data-testid="home-language-select"] present (1), Home badge and
 *    "Make this the home language" menu item in the code, old copy live.
 *
 * This spec pins the fixed contract: far off-edge releases always grade or
 * snap back and never stick, first tap after any switch flips once, the
 * switch never uses rotateY while the tap-flip stays in place, deck backs
 * count 2/1/0 with remaining cards and never overflow 320px, and Settings
 * carries no Home-language UI or copy while language CRUD and the AI
 * translation-target select keep working.
 */

// No dueAt: never-reviewed words are always due, so the seeded deck is dealt
// whole. Translations are unique single tokens so flip state is unambiguous.
const TRANSLATIONS: Record<string, string> = {
  alpha: 'first',
  beta: 'second',
  gamma: 'third',
  delta: 'fourth',
  epsilon: 'fifth',
};

const state = {
  schemaVersion: 10,
  texts: [{
    id: 'rev-deck',
    title: 'Review Deck Reader',
    content: 'Alpha beta gamma delta epsilon.',
    language: 'en',
    createdAt: 1,
    updatedAt: 1,
  }],
  vocabulary: {
    alpha_en: { id: 'a', word: 'alpha', translation: 'first', tags: [], status: 'learning-1', language: 'en', createdAt: 10, updatedAt: 10 },
    beta_en: { id: 'b', word: 'beta', translation: 'second', tags: [], status: 'known', language: 'en', createdAt: 20, updatedAt: 20 },
    gamma_de: { id: 'c', word: 'gamma', translation: 'third', tags: [], status: 'learning-2', language: 'de', createdAt: 30, updatedAt: 30 },
    delta_en: { id: 'd', word: 'delta', translation: 'fourth', tags: [], status: 'learning-1', language: 'en', createdAt: 40, updatedAt: 40 },
    epsilon_en: { id: 'e', word: 'epsilon', translation: 'fifth', tags: [], status: 'learning-1', language: 'en', createdAt: 50, updatedAt: 50 },
  },
  languages: [
    { id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' },
    { id: 'de', name: 'German', dictionaryUrlTemplate: 'https://example.com/de/{word}' },
  ],
  settings: {
    fontSize: 18,
    lineHeight: 1.6,
    useBookFont: true,
    readerMode: 'paged',
    doubleTapAction: 'ignore',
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
  readingProgress: {},
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript((seed) => {
    if (!sessionStorage.getItem('briklet-review-deck-seeded')) {
      sessionStorage.setItem('briklet-review-deck-seeded', '1');
      localStorage.setItem('briklet_app_state', JSON.stringify(seed));
    }
    localStorage.setItem('briklet-theme', 'light');
  }, state);
});

const isDesktop = () => test.info().project.name === 'desktop-chromium';
const card = (page: Page) => page.locator('[data-slot="review-card-swipe"]');

async function clickNav(page: Page, name: RegExp) {
  // Either chrome (desktop rail, phone dock, or the mobile header button)
  // may render first; poll for whichever becomes visible instead of
  // racing the boot, preferring the scoped chromes over the global match.
  const scoped = [
    page.locator('aside').getByRole('button', { name }),
    page.locator('nav.app-bottom-bar').getByRole('button', { name }),
  ];
  const globalVisible = page.getByRole('button', { name }).filter({ visible: true });
  await expect.poll(async () => {
    for (const c of scoped) {
      if (await c.first().isVisible().catch(() => false)) return true;
    }
    return (await globalVisible.count().catch(() => 0)) > 0;
  }, { timeout: 30_000 }).toBe(true);
  for (const c of scoped) {
    const loc = c.first();
    if (await loc.isVisible().catch(() => false)) {
      await loc.click();
      return;
    }
  }
  await globalVisible.first().click();
}

async function openSession(page: Page) {
  await page.goto('/');
  await clickNav(page, /^Review/);
  await page.getByRole('button', { name: 'Start Review Session' }).click();
  await expect(card(page)).toBeVisible();
  await page.waitForTimeout(450); // entry animation settles
}

/**
 * Word/translation on the FACING face. Since the visual-fixes D4 change
 * both faces stay mounted (preserve-3d rotateY) and the non-facing face
 * carries aria-hidden="true", so a naive first-h2 read returns the front
 * word even while flipped. Pick the h2 with no aria-hidden ancestor.
 */
async function frontWord(page: Page): Promise<string> {
  return page.evaluate(() => {
    const wrap = document.querySelector('[data-slot="review-card-swipe"]');
    if (!wrap) return '';
    const h2s = [...wrap.querySelectorAll('h2')];
    const facing = h2s.find((h) => {
      let el: HTMLElement | null = h;
      while (el && el !== wrap) {
        if (el.getAttribute('aria-hidden') === 'true') return false;
        el = el.parentElement;
      }
      return true;
    }) ?? h2s[0];
    return facing?.textContent?.trim().toLowerCase() ?? '';
  });
}

async function expectFrontWord(page: Page, word: string) {
  await expect.poll(() => frontWord(page), { timeout: 10_000 }).toBe(word);
}

async function expectFlipped(page: Page, word: string) {
  const translation = TRANSLATIONS[word];
  expect(translation, `seed translation for ${word}`).toBeTruthy();
  await expect.poll(() => frontWord(page), { timeout: 10_000 }).toBe(translation!);
}

async function expectFront(page: Page, word: string) {
  await expect.poll(() => frontWord(page), { timeout: 10_000 }).toBe(word);
}

async function counterText(page: Page): Promise<string> {
  const text = await page.locator('[data-slot="review-session"]').evaluate((el) => el.textContent ?? '');
  return text.replace(/\s+/g, ' ');
}

async function expectCounter(page: Page, done: number, total: number) {
  await expect.poll(() => counterText(page), { timeout: 10_000 }).toContain(`${done} / ${total}`);
}

/** Wrapper transform must end at rest (none / identity) — never stuck mid-drag. */
async function expectCardSettled(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const el = document.querySelector('[data-slot="review-card-swipe"]');
    return el ? getComputedStyle(el).transform : 'missing';
  }), { timeout: 8_000 }).toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
}

async function tapCard(page: Page) {
  const box = (await card(page).boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  if (isDesktop()) await page.mouse.click(x, y);
  else await page.touchscreen.tap(x, y);
}

/** Drag from the card centre to a viewport edge and release OUTSIDE the card. */
async function farDrag(page: Page, direction: 'left' | 'right') {
  const box = (await card(page).boundingBox())!;
  const vw = page.viewportSize()!.width;
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  const endX = direction === 'right' ? vw - 4 : 4;
  if (isDesktop()) {
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(endX, startY, { steps: 30 });
    await page.mouse.up();
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: startX, y: startY, id: 1 }] });
  for (let i = 1; i <= 12; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: startX + ((endX - startX) * i) / 12, y: startY, id: 1 }],
    });
    await page.waitForTimeout(25);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

/** Drag ~55px (below the 84px grade threshold) starting inside the card's
 *  right edge so the release lands outside the card, then let go. */
async function belowThresholdOutsideDrag(page: Page) {
  const box = (await card(page).boundingBox())!;
  const startX = box.x + box.width - 14;
  const startY = box.y + box.height / 2;
  if (isDesktop()) {
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 55, startY, { steps: 8 });
    await page.mouse.up();
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: startX, y: startY, id: 1 }] });
  for (let i = 1; i <= 6; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: startX + (55 * i) / 6, y: startY, id: 1 }],
    });
    await page.waitForTimeout(20);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test('R1+R3: far-right drag released outside grades once, never sticks, next tap flips', async ({ page }) => {
  test.setTimeout(300_000);
  await openSession(page);
  await expectCounter(page, 0, 5);
  const first = await frontWord(page);
  expect(Object.keys(TRANSLATIONS)).toContain(first);

  await farDrag(page, 'right');
  await expectCounter(page, 1, 5);
  await expectCardSettled(page);
  const second = await frontWord(page);
  expect(second).not.toBe(first);
  expect(Object.keys(TRANSLATIONS)).toContain(second);

  // First single tap after the swipe must flip the new card exactly once.
  await tapCard(page);
  await expectFlipped(page, second);
  await tapCard(page);
  await expectFront(page, second);
});

test('R1+R3: far-left drag released outside grades incorrect, never sticks, next tap flips', async ({ page }) => {
  test.setTimeout(300_000);
  await openSession(page);
  await expectCounter(page, 0, 5);
  const first = await frontWord(page);

  await farDrag(page, 'left');
  // Incorrect requeues the card: counter unchanged but a new front card shows.
  await expectCounter(page, 0, 5);
  await expect.poll(() => frontWord(page), { timeout: 10_000 }).not.toBe(first);
  await expectCardSettled(page);
  const second = await frontWord(page);

  await tapCard(page);
  await expectFlipped(page, second);
});

test('R1: below-threshold drag released outside the card snaps back, nothing graded', async ({ page }) => {
  test.setTimeout(300_000);
  await openSession(page);
  await expectCounter(page, 0, 5);
  const first = await frontWord(page);

  await belowThresholdOutsideDrag(page);
  await page.waitForTimeout(650);
  await expectCardSettled(page);
  await expectFrontWord(page, first);
  await expectCounter(page, 0, 5);

  // And the card is fully usable afterwards: one tap flips.
  await tapCard(page);
  await expectFlipped(page, first);
});

test('R3: first single tap on a fresh session flips (and flips back)', async ({ page }) => {
  test.setTimeout(300_000);
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') pageErrors.push(msg.text());
  });
  await openSession(page);
  const first = await frontWord(page);

  await tapCard(page);
  await expectFlipped(page, first);
  await tapCard(page);
  await expectFront(page, first);
  expect(pageErrors).toEqual([]);
});

test('R1: rapid second grade during flight queues and lands on the next card; same-tick double still grades once', async ({ page }) => {
  test.setTimeout(300_000);
  await openSession(page);
  const first = await frontWord(page);
  const stampedWords = async () => page.evaluate(() => {
    const vocab = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}').vocabulary ?? {};
    return Object.values(vocab)
      .filter((w) => (w as { lastReviewedAt?: number }).lastReviewedAt != null)
      .map((w) => (w as { word: string }).word.toLowerCase())
      .sort();
  });

  await page.getByRole('button', { name: 'Correct', exact: true }).click();
  // Immediately answer again while the first card is still flying away:
  // this targets the NEXT card and must queue, not drop (grade-queue fix
  // for the mid-flight reswipe repro in the deck receipt).
  await page.getByRole('button', { name: 'Incorrect', exact: true }).click({ timeout: 3_000 }).catch(() => undefined);
  await expect.poll(async () => (await stampedWords()).length, { timeout: 10_000 }).toBe(2);
  await expectCardSettled(page);
  // Correct on card 1 (done = 1), queued Incorrect on card 2 (requeued).
  await expectCounter(page, 1, 5);
  expect(await stampedWords()).toContain(first);

  // Back twice unwinds BOTH queued grades (undo stack has both entries).
  await page.locator('[data-slot="review-back"]').click();
  await page.waitForTimeout(600);
  await page.locator('[data-slot="review-back"]').click();
  await page.waitForTimeout(600);
  await expectCounter(page, 0, 5);
  await expectFrontWord(page, first);
  expect(await stampedWords()).toEqual([]);

  // A true same-card double (two clicks in one synchronous tick) still
  // produces exactly one grade.
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Correct') as HTMLButtonElement | undefined;
    btn?.click();
    btn?.click();
  });
  await page.waitForTimeout(900);
  await expectCardSettled(page);
  await expectCounter(page, 1, 5);
  expect(await stampedWords()).toEqual([first]);
});

const backs = (page: Page, n: 1 | 2) => page.locator(`[data-slot="review-deck-back-${n}"]`);

async function expectBacks(page: Page, expected: number) {
  await expect.poll(async () => (await backs(page, 1).count()) + (await backs(page, 2).count()), { timeout: 10_000 })
    .toBe(expected);
  if (expected >= 1) await expect(backs(page, 1)).toHaveCount(1);
  if (expected >= 2) await expect(backs(page, 2)).toHaveCount(1);
  if (expected < 2) await expect(backs(page, 2)).toHaveCount(0);
  if (expected < 1) await expect(backs(page, 1)).toHaveCount(0);
}

test('R2: deck backs count 2/2/2/1/0 as cards are graded, decorative only, flip keeps the stack', async ({ page }) => {
  test.setTimeout(300_000);
  await openSession(page);
  await expectCounter(page, 0, 5);
  await expectBacks(page, 2);

  for (const n of [1, 2] as const) {
    await expect(backs(page, n)).toHaveAttribute('aria-hidden', 'true');
    await expect(backs(page, n)).toHaveCSS('pointer-events', 'none');
  }

  // Flipping is in-place: it must not consume or replay the deck.
  const first = await frontWord(page);
  await tapCard(page);
  await expectFlipped(page, first);
  await expectBacks(page, 2);
  await tapCard(page);
  await expectFront(page, first);

  // Grade down: 5 -> 4 -> 3 remaining keeps 2 backs; 2 -> 1 back; 1 -> 0.
  const gradeCorrect = async () => {
    await page.getByRole('button', { name: 'Correct', exact: true }).click();
    await page.waitForTimeout(650);
    await expectCardSettled(page);
  };
  await gradeCorrect();
  await expectCounter(page, 1, 5);
  await expectBacks(page, 2);
  await gradeCorrect();
  await expectCounter(page, 2, 5);
  await expectBacks(page, 2);
  await gradeCorrect();
  await expectCounter(page, 3, 5);
  await expectBacks(page, 1);
  await gradeCorrect();
  await expectCounter(page, 4, 5);
  await expectBacks(page, 0);
});

test('R2: deck backs render in dark theme as well', async ({ page }) => {
  test.setTimeout(300_000);
  // Registered after the beforeEach light seed, so dark wins on every load.
  await page.addInitScript(() => localStorage.setItem('briklet-theme', 'dark'));
  await openSession(page);
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expectBacks(page, 2);
  await expectCardSettled(page);
});

/** Flipped-face surface at rest: the largest near-full-size descendant of
 *  the swipe wrapper and its background alpha (1 = fully opaque). */
async function flippedFace(page: Page) {
  return page.evaluate(() => {
    const wrap = document.querySelector('[data-slot="review-card-swipe"]');
    if (!wrap) return null;
    const wr = wrap.getBoundingClientRect();
    let best: { bg: string; alpha: number; coverage: number } | null = null;
    wrap.querySelectorAll('*').forEach((el) => {
      const node = el as HTMLElement;
      // Facing face only (D4): skip the aria-hidden non-facing face and
      // the aria-hidden swipe tints, whichever is mounted right now.
      if (node.closest('[aria-hidden="true"]')) return;
      const r = node.getBoundingClientRect();
      if (r.width < wr.width * 0.9 || r.height < wr.height * 0.9) return;
      const bg = getComputedStyle(node).backgroundColor;
      let alpha = 1;
      if (bg === 'transparent') alpha = 0;
      else if (bg.startsWith('rgba')) alpha = parseFloat(bg.split(',')[3] ?? '1');
      else if (bg.includes('/')) alpha = parseFloat(bg.split('/')[1] ?? '1');
      const coverage = (r.width * r.height) / (wr.width * wr.height);
      // Prefer a fully opaque candidate (the face Card) over same-size
      // translucent layers (swipe tints at 10% alpha, 3D containers).
      if (!best || (alpha === 1 && best.alpha !== 1) || (alpha === best.alpha && coverage > best.coverage)) {
        best = { bg, alpha, coverage };
      }
    });
    return best as { bg: string; alpha: number; coverage: number } | null;
  });
}

/** Wait for the tap-flip rotateY transition (0 -> 180, ~320ms) to settle.
 *  Mid-rotation the card's projected width shrinks and a sample is invalid;
 *  checking the rotating ancestor's m11 (cos angle) proves the 180° end state
 *  (at the start of the animation the front face is still full-width). */
async function expectFlipSettled(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const wrap = document.querySelector('[data-slot="review-card-swipe"]');
    const facing = wrap?.querySelector('[aria-hidden="false"]');
    const rotor = facing?.parentElement;
    if (!rotor) return 0;
    const t = getComputedStyle(rotor).transform;
    const m = /^matrix3d\(([^,]+),/.exec(t);
    return m ? Number.parseFloat(m[1]) : 0;
  }), { timeout: 10_000 }).toBeLessThan(-0.995);
}

async function expectFlippedFaceOpaque(page: Page) {
  await expectFlipSettled(page);
  await expect.poll(async () => (await flippedFace(page))?.alpha ?? -1, { timeout: 10_000 }).toBe(1);
  const face = await flippedFace(page);
  expect(face, 'flipped face surface found').not.toBeNull();
  expect(face!.coverage).toBeGreaterThan(0.95);
}

test('R2: flipped card face is fully opaque at rest (no see-through deck) — light', async ({ page }) => {
  test.setTimeout(300_000);
  await openSession(page);
  const first = await frontWord(page);
  const frontFace = await flippedFace(page);
  expect(frontFace, 'front face surface found').not.toBeNull();
  await tapCard(page);
  await expectFlipped(page, first);
  await expectFlippedFaceOpaque(page);
  // The flipped surface is the same solid --card token colour as the front
  // (bg-primary/5 at 5% alpha was the see-through bug).
  const flipped = await flippedFace(page);
  expect(flipped!.bg).toBe(frontFace!.bg);
});

test('R2: flipped card face is fully opaque at rest (no see-through deck) — dark', async ({ page }) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => localStorage.setItem('briklet-theme', 'dark'));
  await openSession(page);
  await expect(page.locator('html')).toHaveClass(/dark/);
  const first = await frontWord(page);
  const frontFace = await flippedFace(page);
  expect(frontFace, 'front face surface found').not.toBeNull();
  await tapCard(page);
  await expectFlipped(page, first);
  await expectFlippedFaceOpaque(page);
  const flipped = await flippedFace(page);
  expect(flipped!.bg).toBe(frontFace!.bg);
});

test('R2: outgoing snapshot of a graded FLIPPED card is opaque at flight start', async ({ page }) => {
  test.setTimeout(300_000);
  await openSession(page);
  const first = await frontWord(page);
  await tapCard(page);
  await expectFlipped(page, first);

  // Record the outgoing snapshot's face background the moment it appears.
  await page.evaluate(() => {
    const w = window as unknown as { __outgoingBg?: string[]; __outgoingBgStop?: () => void };
    w.__outgoingBg = [];
    const probe = () => {
      const root = document.querySelector('[data-slot="review-card-outgoing"]');
      if (!root) return;
      const rr = root.getBoundingClientRect();
      root.querySelectorAll('*').forEach((el) => {
        const node = el as HTMLElement;
        const r = node.getBoundingClientRect();
        if (r.width < rr.width * 0.9 || r.height < rr.height * 0.9) return;
        const bg = getComputedStyle(node).backgroundColor;
        if (bg && !(w.__outgoingBg ?? []).includes(bg)) w.__outgoingBg?.push(bg);
      });
    };
    const obs = new MutationObserver(probe);
    obs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class'] });
    probe();
    w.__outgoingBgStop = () => obs.disconnect();
  });
  await page.getByRole('button', { name: 'Correct', exact: true }).click();
  await page.waitForTimeout(350);
  const bgs = await page.evaluate(() => {
    const w = window as unknown as { __outgoingBg?: string[]; __outgoingBgStop?: () => void };
    w.__outgoingBgStop?.();
    return w.__outgoingBg ?? [];
  });
  const alphaOf = (bg: string): number => {
    if (bg === 'transparent') return 0;
    if (bg.startsWith('rgba')) return parseFloat(bg.split(',')[3] ?? '1');
    if (bg.includes('/')) return parseFloat(bg.split('/')[1] ?? '1');
    return 1;
  };
  expect(bgs.length, 'outgoing face backgrounds observed').toBeGreaterThan(0);
  expect(Math.max(...bgs.map(alphaOf)), `outgoing flipped face opaque (got ${bgs.join(', ')})`).toBe(1);
  await expectCardSettled(page);
  await expectCounter(page, 1, 5);
});

test('R2: deck backs stay inside the viewport and the page does not overflow horizontally', async ({ page }) => {
  test.setTimeout(300_000);
  await openSession(page);
  await expectBacks(page, 2);
  const vw = page.viewportSize()!.width;
  for (const n of [1, 2] as const) {
    const box = await backs(page, n).boundingBox();
    expect(box, `back-${n} has a box`).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(vw + 1);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

/** Record every distinct transform (computed + inline style) under the swipe
 *  wrapper via rAF + MutationObserver, so CSS- and JS-driven animation both
 *  show up. Returns a taker that stops the sampler and drains the samples. */
async function installTransformSampler(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as {
      __transformSamples?: string[];
      __samplerStop?: () => void;
    };
    const samples: string[] = [];
    const seen = new Set<string>();
    const record = (v: string | null | undefined) => {
      if (v && v !== 'none' && !seen.has(v)) {
        seen.add(v);
        samples.push(v);
      }
    };
    const root = document.querySelector('[data-slot="review-card-swipe"]');
    const collect = () => {
      if (!root) return;
      record(getComputedStyle(root).transform);
      root.querySelectorAll('*').forEach((el) => {
        record(getComputedStyle(el as HTMLElement).transform);
        record((el as HTMLElement).getAttribute('style'));
      });
    };
    let raf = 0;
    const loop = () => {
      collect();
      raf = requestAnimationFrame(loop);
    };
    loop();
    const obs = new MutationObserver(collect);
    if (root) obs.observe(root, { attributes: true, subtree: true, attributeFilter: ['style', 'class'] });
    w.__transformSamples = samples;
    w.__samplerStop = () => {
      cancelAnimationFrame(raf);
      obs.disconnect();
    };
  });
}

async function takeTransformSamples(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __transformSamples?: string[]; __samplerStop?: () => void };
    w.__samplerStop?.();
    const samples = w.__transformSamples ?? [];
    w.__transformSamples = [];
    return samples;
  });
}

/** Extract rotateY magnitudes (deg) from rotateY() strings and matrix3d(). */
function rotateYMagnitudes(samples: string[]): number[] {
  const mags: number[] = [];
  for (const s of samples) {
    for (const m of s.matchAll(/rotateY\((-?[\d.]+)deg\)/g)) {
      mags.push(Math.abs(parseFloat(m[1])));
    }
    for (const m of s.matchAll(/matrix3d\(([^)]+)\)/g)) {
      const v = m[1].split(',').map((x) => parseFloat(x));
      // Pure-ish rotateY(theta): cos at [0]/[10], sin at [2]/[8].
      const sin = Math.max(Math.abs(v[2] ?? 0), Math.abs(v[8] ?? 0));
      if (sin > 0.001 && Math.abs(v[0] ?? 1) < 0.9995) {
        mags.push((Math.asin(Math.min(1, sin)) * 180) / Math.PI);
      }
    }
  }
  return mags;
}

test('R2: grading switch never uses rotateY; tap-flip stays an in-place rotateY', async ({ page }) => {
  test.setTimeout(300_000);
  await openSession(page);
  const first = await frontWord(page);

  // Switch (Correct button): outgoing card leaves WITHOUT rotateY. Track
  // the outgoing snapshot separately: it must appear, travel sideways in
  // the answer direction, and never rotateY either.
  await installTransformSampler(page);
  await page.evaluate(() => {
    const w = window as unknown as {
      __outgoingSeen?: boolean;
      __outgoingMax?: number;
      __outgoingSamples?: string[];
      __outgoingStop?: () => void;
    };
    w.__outgoingSeen = false;
    w.__outgoingMax = 0;
    w.__outgoingSamples = [];
    const obs = new MutationObserver(() => {
      const el = document.querySelector('[data-slot="review-card-outgoing"]') as HTMLElement | null;
      if (!el) return;
      w.__outgoingSeen = true;
      const t = getComputedStyle(el).transform;
      if (t !== 'none' && (w.__outgoingSamples?.length ?? 0) < 300) w.__outgoingSamples?.push(t);
      const m = t.match(/matrix\(([^)]+)\)/);
      if (m) {
        const v = m[1].split(',').map(Number);
        w.__outgoingMax = Math.max(w.__outgoingMax ?? 0, Math.abs(v[4] ?? 0), Math.abs(v[5] ?? 0));
      }
    });
    obs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class'] });
    w.__outgoingStop = () => obs.disconnect();
  });
  await page.getByRole('button', { name: 'Correct', exact: true }).click();
  await page.waitForTimeout(1000);
  const switchSamples = await takeTransformSamples(page);
  const outgoing = await page.evaluate(() => {
    const w = window as unknown as { __outgoingSeen?: boolean; __outgoingMax?: number; __outgoingSamples?: string[]; __outgoingStop?: () => void };
    w.__outgoingStop?.();
    return { seen: w.__outgoingSeen ?? false, max: w.__outgoingMax ?? 0, samples: w.__outgoingSamples ?? [] };
  });
  const switchRotations = rotateYMagnitudes(switchSamples).filter((d) => d > 3);
  expect(switchRotations, `switch must not rotateY (samples: ${switchSamples.slice(0, 6).join(' | ')})`).toEqual([]);
  expect(outgoing.seen, 'outgoing snapshot appears during the switch').toBe(true);
  expect(outgoing.max, 'outgoing card travels sideways in the answer direction').toBeGreaterThan(50);
  expect(rotateYMagnitudes(outgoing.samples).filter((d) => d > 3), 'outgoing card must not rotateY').toEqual([]);
  await expectCardSettled(page);
  await expectCounter(page, 1, 5);
  const second = await frontWord(page);
  expect(second).not.toBe(first);

  // Flip (single tap): rotateY in place, card centre does not travel.
  const boxBefore = (await card(page).boundingBox())!;
  const centreBefore = boxBefore.x + boxBefore.width / 2;
  await installTransformSampler(page);
  await tapCard(page);
  await page.waitForTimeout(900);
  const flipSamples = await takeTransformSamples(page);
  const flipRotations = rotateYMagnitudes(flipSamples).filter((d) => d > 5);
  expect(flipRotations.length, `flip should rotateY (samples: ${flipSamples.slice(0, 6).join(' | ')})`).toBeGreaterThan(0);
  await expectFlipped(page, second);
  const boxAfter = (await card(page).boundingBox())!;
  const centreAfter = boxAfter.x + boxAfter.width / 2;
  expect(Math.abs(centreAfter - centreBefore)).toBeLessThanOrEqual(2);
});

/** Decompose a computed 2D matrix into angle/scale/translation. */
function matrixParts(transform: string) {
  const m = transform.match(/matrix\(([^)]+)\)/);
  if (!m) return null;
  const v = m[1].split(',').map(Number);
  return {
    angle: (Math.atan2(v[1] ?? 0, v[0] ?? 1) * 180) / Math.PI,
    scale: Math.hypot(v[0] ?? 0, v[1] ?? 0),
    tx: v[4] ?? 0,
    ty: v[5] ?? 0,
  };
}

test('R2-visual D1/D6: backs fan ±3.2deg with theme fills and active shadow (light)', async ({ page }) => {
  test.setTimeout(300_000);
  await openSession(page);
  await expectBacks(page, 2);

  const measure = async (slot: string) => page.evaluate((s) => {
    const el = document.querySelector(`[data-slot="${s}"]`) as HTMLElement | null;
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { transform: cs.transform, bg: cs.backgroundColor, border: cs.borderTopColor };
  }, slot);
  const b1 = await measure('review-deck-back-1');
  const b2 = await measure('review-deck-back-2');
  expect(b1 && b2).toBeTruthy();

  const p1 = matrixParts(b1!.transform);
  const p2 = matrixParts(b2!.transform);
  expect(p1 && p2).toBeTruthy();
  expect(Math.abs(p1!.angle - -3.2)).toBeLessThanOrEqual(0.8);
  expect(Math.abs(p1!.scale - 0.988)).toBeLessThanOrEqual(0.012);
  expect(Math.abs(p1!.ty - 2)).toBeLessThanOrEqual(2.5);
  expect(Math.abs(p2!.angle - 3.2)).toBeLessThanOrEqual(0.8);
  expect(Math.abs(p2!.scale - 0.976)).toBeLessThanOrEqual(0.012);
  expect(Math.abs(p2!.ty - 4)).toBeLessThanOrEqual(2.5);

  // Khoshbin section 3 light fills/borders.
  expect(b1!.bg).toBe('rgb(240, 237, 229)'); // #F0EDE5
  expect(b1!.border).toBe('rgb(214, 208, 193)'); // #D6D0C1
  expect(b2!.bg).toBe('rgb(231, 228, 218)'); // #E7E4DA
  expect(b2!.border).toBe('rgb(204, 198, 182)'); // #CCC6B6

  // Active card carries the layered shadow (not box-shadow: none).
  const shadow = await page.evaluate(() => {
    const wrap = document.querySelector('[data-slot="review-card-swipe"]');
    if (!wrap) return '';
    let best = '';
    wrap.querySelectorAll('*').forEach((el) => {
      const node = el as HTMLElement;
      const r = node.getBoundingClientRect();
      const wr = wrap.getBoundingClientRect();
      if (r.width > wr.width * 0.9 && r.height > wr.height * 0.9) {
        const s = getComputedStyle(node).boxShadow;
        if (s && s !== 'none') best = s;
      }
    });
    return best;
  });
  expect(shadow).toContain('18px 40px');
});

test('R2-visual D6: backs use the dark theme fills/borders', async ({ page }) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => localStorage.setItem('briklet-theme', 'dark'));
  await openSession(page);
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expectBacks(page, 2);
  const fills = await page.evaluate(() => {
    const read = (s: string) => {
      const el = document.querySelector(`[data-slot="${s}"]`) as HTMLElement | null;
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { bg: cs.backgroundColor, border: cs.borderTopColor };
    };
    return { b1: read('review-deck-back-1'), b2: read('review-deck-back-2') };
  });
  expect(fills.b1?.bg).toBe('rgb(28, 29, 25)'); // #1C1D19
  expect(fills.b1?.border).toBe('rgb(48, 50, 44)'); // #30322C
  expect(fills.b2?.bg).toBe('rgb(25, 26, 23)'); // #191A17
  expect(fills.b2?.border).toBe('rgb(42, 44, 39)'); // #2A2C27
});

test('R2-visual D2/D3: backs stay put during drag; swipe tint is above the card', async ({ page }) => {
  test.setTimeout(300_000);
  await openSession(page);
  await expectBacks(page, 2);
  const box0 = (await card(page).boundingBox())!;
  const b1Before = (await backs(page, 1).boundingBox())!;
  const b2Before = (await backs(page, 2).boundingBox())!;
  const cx = box0.x + box0.width / 2;
  const cy = box0.y + box0.height / 2;

  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 110, cy, { steps: 10 });
  await page.waitForTimeout(150);

  // The active card travelled; the backs (siblings outside the swipe
  // wrapper) did not move with it.
  const mid = await card(page).evaluate((el) => el.getBoundingClientRect().x);
  expect(mid - box0.x).toBeGreaterThanOrEqual(80);
  const b1Mid = (await backs(page, 1).boundingBox())!;
  const b2Mid = (await backs(page, 2).boundingBox())!;
  expect(Math.abs(b1Mid.x - b1Before.x)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(b2Mid.x - b2Before.x)).toBeLessThanOrEqual(1.5);

  // Tint + icon render ABOVE the card mid-drag (D3 z-30): opacity 1 while
  // dragging, and the tint's stacking level beats the active face's. (It is
  // pointer-events-none by design, so elementFromPoint cannot prove this —
  // computed z-index on both layers is the honest structural check.)
  const correct = page.locator('[data-slot="swipe-correct"]');
  await expect(correct).toHaveCSS('opacity', '1');
  const zLevels = await page.evaluate(() => {
    const tint = document.querySelector('[data-slot="swipe-correct"]') as HTMLElement | null;
    const wrap = document.querySelector('[data-slot="review-card-swipe"]');
    // Active face stack: the positioned ancestor chain inside the wrapper.
    let faceZ = -1;
    wrap?.querySelectorAll('*').forEach((el) => {
      const node = el as HTMLElement;
      const cs = getComputedStyle(node);
      if (cs.position !== 'static') {
        const z = parseInt(cs.zIndex, 10);
        if (!Number.isNaN(z) && !(node.closest('[data-slot="swipe-correct"], [data-slot="swipe-incorrect"]'))) {
          faceZ = Math.max(faceZ, z);
        }
      }
    });
    return { tintZ: tint ? parseInt(getComputedStyle(tint).zIndex, 10) : NaN, faceZ };
  });
  expect(zLevels.tintZ).toBeGreaterThanOrEqual(30);
  expect(zLevels.tintZ).toBeGreaterThan(zLevels.faceZ);

  await page.mouse.up();
  await page.waitForTimeout(700);
  await expectCardSettled(page);
});

test('R2-visual D5: outgoing card stays solid until clear of centre, next card settles fully opaque', async ({ page }) => {
  test.setTimeout(300_000);
  await openSession(page);
  await expectCounter(page, 0, 5);

  await page.evaluate(() => {
    const w = window as unknown as { __flight?: Array<{ tx: number; opacity: number }>; __flightStop?: () => void };
    w.__flight = [];
    const sample = () => {
      const el = document.querySelector('[data-slot="review-card-outgoing"]') as HTMLElement | null;
      if (!el) return;
      const t = getComputedStyle(el).transform;
      const m = t.match(/matrix\(([^)]+)\)/);
      const tx = m ? Math.abs(parseFloat(m[1].split(',')[4] ?? '0')) : 0;
      w.__flight?.push({ tx, opacity: parseFloat(getComputedStyle(el).opacity) });
    };
    let raf = 0;
    const loop = () => {
      sample();
      raf = requestAnimationFrame(loop);
    };
    loop();
    const obs = new MutationObserver(sample);
    obs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class'] });
    w.__flightStop = () => {
      cancelAnimationFrame(raf);
      obs.disconnect();
    };
  });
  await page.getByRole('button', { name: 'Correct', exact: true }).click();
  await page.waitForTimeout(900);
  const flight = await page.evaluate(() => {
    const w = window as unknown as { __flight?: Array<{ tx: number; opacity: number }>; __flightStop?: () => void };
    w.__flightStop?.();
    return w.__flight ?? [];
  });
  expect(flight.length).toBeGreaterThan(0);
  // Solid (opacity ~1) at least until the card has travelled 100px sideways.
  expect(flight.some((s) => s.tx > 100 && s.opacity >= 0.98), `solid while clearing centre (samples: ${JSON.stringify(flight.slice(0, 8))})`).toBe(true);
  await expectCardSettled(page);
  await expectCounter(page, 1, 5);
  const settledOpacity = await card(page).evaluate((el) => getComputedStyle(el).opacity);
  expect(settledOpacity).toBe('1');
});

test('R4: Settings has no Home-language UI or copy; language CRUD + translate target still work', async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto('/');
  await clickNav(page, /^Settings/);
  await page.getByRole('button', { name: 'Add Language' }).scrollIntoViewIfNeeded();

  // Removed controls and copy (new languagesDesc proves the section re-rendered).
  await expect(page.locator('[data-testid="home-language-select"]')).toHaveCount(0);
  await expect(page.getByText('Add, edit, or remove the languages you are learning.', { exact: true })).toBeVisible();
  await expect(page.getByText('Manage languages you are learning and pick the one new texts start in.', { exact: true })).toHaveCount(0);
  const homeBadges = await page.evaluate(() =>
    [...document.querySelectorAll('[data-slot="language-row"] *')]
      .some((el) => el.childElementCount === 0 && (el.textContent ?? '').trim() === 'Home'));
  expect(homeBadges).toBe(false);

  const rows = page.locator('[data-slot="language-row"]');
  await expect(rows).toHaveCount(2);

  // Add a language (Portuguese) through the real dialog.
  await page.getByRole('button', { name: 'Add Language' }).click();
  const addDialog = page.getByRole('dialog');
  await addDialog.locator('#langName').fill('Portuguese');
  await addDialog.locator('#langCode').fill('pt');
  await addDialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: 'Portuguese' })).toHaveCount(1);

  // Row menu: Edit / Change URL / Delete remain; the home action is gone.
  const ptRow = rows.filter({ hasText: 'Portuguese' });
  await ptRow.getByRole('button', { name: 'Actions for Portuguese' }).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: 'Edit' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Change URL' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Delete' })).toBeVisible();
  await expect(menu.getByText('Make this the home language', { exact: true })).toHaveCount(0);

  // Edit renames it.
  await menu.getByRole('menuitem', { name: 'Edit' }).click();
  const editDialog = page.getByRole('dialog');
  await expect(editDialog.locator('#editLangName')).toHaveValue('Portuguese');
  await editDialog.locator('#editLangName').fill('Português');
  await editDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(rows.filter({ hasText: 'Português' })).toHaveCount(1);

  // Delete removes it again (confirm dialog).
  await rows.filter({ hasText: 'Português' }).getByRole('button', { name: 'Actions for Português' }).click();
  await page.getByRole('menu').getByRole('menuitem', { name: 'Delete' }).click();
  const deleteDialog = page.getByRole('dialog');
  await expect(deleteDialog).toContainText('Delete Português?');
  await deleteDialog.getByRole('button', { name: 'Delete Language', exact: true }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'Português' })).toHaveCount(0);

  // No visible home-language copy anywhere on the page; new AI help copy present.
  const bodyText = (await page.locator('body').textContent()) ?? '';
  expect(bodyText.toLowerCase()).not.toContain('home language');
  expect(bodyText).not.toContain('Defaults to your home language');

  const aiSection = page.locator('section').filter({ hasText: 'Translate words into' });
  await aiSection.scrollIntoViewIfNeeded();
  await expect(aiSection.getByText('AI translations fill the word card in this language.', { exact: true })).toBeVisible();
  const trigger = page.locator('#ai-target');
  await expect(trigger).toContainText('English');
  await trigger.click();
  await page.getByRole('option', { name: 'German' }).click();
  await expect(trigger).toContainText('German');
  await expect.poll(async () => {
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}'));
    return saved?.settings?.ai?.translationTarget ?? null;
  }, { timeout: 10_000 }).toBe('de');
});
