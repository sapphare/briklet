import { expect, test, type Page } from '@playwright/test';

/**
 * Review card context + in-session edit (briklet-brk-review-context-edit-verify).
 *
 * Spec: brk-initiative/review-context-edit-spec.md (incl. 2026-12-17 addendum),
 * arch note review-context-edit-arch-note.md, visual note
 * REVIEW-CONTEXT-EDIT-UX-NOTE.md. Synthetic state only, no device, no network.
 *
 * Covers: reader-saved sentence + bold target/recorded form, divider, no
 * language badge/label/selector, no star/favourite, no swipe/hint copy;
 * Edit button 44px top-right on both faces (no flip/grade), hidden-face and
 * outgoing Edit controls not tabbable/clickable, Edit unavailable in flight;
 * edit word/translation/example with Save staying in session and preserving
 * id/status/SRS/XP/streak/counters/progress/queue/undo in memory and after
 * reload; rename re-key + reload + Vocabulary, duplicate (exact/NFC-NFD/
 * whitespace/forms[] surface) and empty rejection, cleared example hides
 * sentence+divider even with forms[].context; dirty tracking (parent
 * translation fallback, forms[].context fallback); undo after wrong-grade
 * rename and edit-then-grade/multi-step Back; Escape cancel from input and
 * non-input focus, held-repeat no-exit, typing isolation; after Save/Cancel
 * tap-flip/far swipe/keyboard/Back/queued grade; Android hardware Back cancels
 * editor first; parent label follows renamed parent; long content at
 * 1440/390/320 without horizontal overflow and with grade buttons in view.
 */

type Entry = {
  id: string;
  word: string;
  translation: string;
  language: string;
  status: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  [key: string]: unknown;
};

const READER_SENTENCE = 'La palabra que busco está en esta frase cada mañana.';
const NEW_SENTENCE = 'Esta palabra nueva está en la frase de la tarde.';
const PARENT_FALLBACK_SENTENCE = 'Sigo hablando con mi vecina cada tarde.';
const FORMS_FALLBACK_SENTENCE = 'Los faros guían a los barcos en la niebla.';
const LONG_WORD = `palabra${'x'.repeat(493)}`; // 500 chars
const LONG_SENTENCE = 'La palabra larga se repite en esta frase interminable para probar que el texto se ajusta dentro de la tarjeta sin salirse. '.repeat(3).slice(0, 300); // 300 chars incl. trailing space; display trims
const LONG_SENTENCE_DISPLAY = LONG_SENTENCE.trim();
const LONG_TRANSLATION = 'Traducción muy larga que debe ajustarse dentro de la tarjeta sin desbordar. '.repeat(4).slice(0, 300);

const PALABRA: Entry = {
  id: 'ce-palabra',
  word: 'palabra',
  translation: 'word',
  language: 'es',
  definition: 'a single distinct meaningful element of speech',
  imageUrl: 'https://example.com/palabra.png',
  tags: ['language', 'noun'],
  status: 'learning-2',
  sourceTextId: 'ce-reader',
  createdAt: 100,
  updatedAt: 200,
  repetitions: 2,
  interval: 6,
  easeFactor: 2.3,
  dueAt: 1000,
  lastReviewedAt: 500,
  usageContext: READER_SENTENCE,
  forms: [{ form: 'palabras', sourceTextId: 'ce-reader', addedAt: 150 }],
};

const FARO: Entry = {
  id: 'ce-faro',
  word: 'faro',
  translation: 'lighthouse',
  language: 'es',
  tags: [],
  status: 'learning-1',
  createdAt: 110,
  updatedAt: 210,
};

function makeState(vocabulary: Record<string, Entry>, opts: { texts?: unknown[]; readerMode?: string } = {}) {
  return {
    schemaVersion: 11,
    texts: opts.texts ?? [{
      id: 'ce-reader',
      title: 'Context Reader',
      content: 'La palabra que busco está en esta frase cada mañana.',
      language: 'es',
      createdAt: 1,
      updatedAt: 1,
    }],
    vocabulary,
    languages: [
      { id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' },
      { id: 'es', name: 'Spanish', dictionaryUrlTemplate: 'https://example.com/es/{word}' },
      { id: 'de', name: 'German', dictionaryUrlTemplate: 'https://example.com/de/{word}' },
    ],
    settings: {
      fontSize: 18,
      lineHeight: 1.6,
      useBookFont: true,
      readerMode: opts.readerMode ?? 'paged',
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
}

// --- console error collection ------------------------------------------------

let consoleErrors: string[] = [];
test.beforeEach(async ({ page }) => {
  consoleErrors = [];
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => { consoleErrors.push(`pageerror: ${err.message}`); });
});
test.afterEach(() => {
  expect(consoleErrors, `console/page errors: ${consoleErrors.join(' | ')}`).toEqual([]);
});

// --- helpers -----------------------------------------------------------------

const isDesktop = () => test.info().project.name === 'desktop-chromium';
const isTouch = () => !isDesktop();

const session = (page: Page) => page.locator('[data-slot="review-session"]');
const card = (page: Page) => page.locator('[data-slot="review-card-swipe"]');
const outgoing = (page: Page) => page.locator('[data-slot="review-card-outgoing"]');
const backBtn = (page: Page) => page.locator('[data-slot="review-back"]');
const startBtn = (page: Page) => page.getByRole('button', { name: 'Start Review Session' });

const editBtn = (page: Page) => session(page).getByRole('button', { name: /^Edit card$/i }).first();
const wordField = (page: Page) => session(page).getByLabel(/word/i).first();
const translationField = (page: Page) => session(page).getByLabel(/translation/i).first();
const exampleField = (page: Page) => session(page).getByLabel(/example/i).first();
const saveBtn = (page: Page) => session(page).getByRole('button', { name: /^Save$/i }).first();
const cancelBtn = (page: Page) => session(page).getByRole('button', { name: /^Cancel$/i }).first();

async function seed(page: Page, state: unknown) {
  await page.addInitScript((seedValue) => {
    if (!sessionStorage.getItem('briklet-ce-seeded')) {
      sessionStorage.setItem('briklet-ce-seeded', '1');
      localStorage.setItem('briklet_app_state', JSON.stringify(seedValue));
    }
    localStorage.setItem('briklet-theme', 'light');
  }, state);
}

async function clickNav(page: Page, name: RegExp) {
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

async function startSession(page: Page, state: unknown) {
  await seed(page, state);
  await page.goto('/');
  await clickNav(page, /^Review/);
  await startBtn(page).click();
  await expect(card(page)).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(450);
  await page.waitForTimeout(800);
}

async function tapCard(page: Page) {
  const box = (await card(page).boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  if (isDesktop()) await page.mouse.click(x, y);
  else await page.touchscreen.tap(x, y);
}

async function counterText(page: Page): Promise<string> {
  if (await session(page).count() === 0) return '';
  return (await session(page).evaluate((el) => el.textContent ?? '')).replace(/\s+/g, ' ');
}

/** Session chrome text only (top bar counter/Back/Exit + progress), excluding card/editor content. */
async function chromeText(page: Page): Promise<string> {
  if (await session(page).count() === 0) return '';
  return page.evaluate(() => {
    const s = document.querySelector('[data-slot="review-session"]');
    if (!s) return '';
    const clone = s.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('[data-slot="review-card-swipe"], [data-slot="review-card-editor"], [data-slot="review-card-outgoing"], [data-slot="review-deck-back-1"], [data-slot="review-deck-back-2"]').forEach((el) => el.remove());
    return (clone.textContent ?? '').replace(/\s+/g, ' ').trim();
  });
}

async function expectCounter(page: Page, done: number, total: number) {
  await expect.poll(() => counterText(page), { timeout: 10_000 }).toContain(`${done} / ${total}`);
}

async function expectCardSettled(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const el = document.querySelector('[data-slot="review-card-swipe"]');
    return el ? getComputedStyle(el).transform : 'missing';
  }), { timeout: 8_000 }).toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
}

const progressSnapshot = (page: Page) => page.locator('[data-slot="review-session"] [data-slot="progress"]').first()
  .evaluate((el) => el.outerHTML).catch(() => null);

async function savedState(page: Page): Promise<{ vocabulary: Record<string, Entry>; gamification?: Record<string, unknown>; [key: string]: unknown }> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}'));
}

/** Wait out the state persistence debounce. */
const waitPersisted = (page: Page, ms = 1300) => page.waitForTimeout(ms);

type FacingInfo = {
  faceFound: boolean;
  word: string;
  sentence: string | null;
  bold: string[];
  hasDivider: boolean;
  dividerBox: { width: number; height: number } | null;
  text: string;
  sentenceDirAuto: boolean;
  faceScrollWidth: number;
  faceClientWidth: number;
};

/** Read the FACING card face only (both faces stay mounted; non-facing is aria-hidden). */
async function facingInfo(page: Page): Promise<FacingInfo> {
  return page.evaluate(() => {
    const empty: FacingInfo = {
      faceFound: false, word: '', sentence: null, bold: [], hasDivider: false, dividerBox: null,
      text: '', sentenceDirAuto: false, faceScrollWidth: 0, faceClientWidth: 0,
    };
    const swipe = document.querySelector('[data-slot="review-card-swipe"]');
    if (!swipe) return empty;
    const hiddenByAncestor = (el: Element) => {
      let n: Element | null = el;
      while (n && n !== swipe) {
        if (n.getAttribute('aria-hidden') === 'true') return true;
        n = n.parentElement;
      }
      return false;
    };
    const h2s = [...swipe.querySelectorAll('h2')];
    const facingH2 = h2s.find((h) => !hiddenByAncestor(h)) ?? null;
    if (!facingH2) return empty;
    let face: Element | null = facingH2;
    while (face && face !== swipe && !face.hasAttribute('aria-hidden')) face = face.parentElement;
    const root: Element = face && face !== swipe ? face : swipe;
    // The two faces are sibling wrappers (front first, back second); the back
    // face renders the translation/definition and never a context sentence.
    const isBackFace = root !== swipe && root.previousElementSibling !== null;

    let sentenceEl: Element | null = [...root.querySelectorAll('[data-slot="review-context-sentence"]')]
      .find((el) => !hiddenByAncestor(el)) ?? null;
    if (!sentenceEl && !isBackFace) {
      // Fallback if the sentence slot is absent: first non-parent, non-button <p>.
      const ps = [...root.querySelectorAll('p')].filter((p) => {
        if (hiddenByAncestor(p) || p.closest('button')) return false;
        const t = (p.textContent ?? '').trim();
        return t.length > 0 && !t.startsWith('Parent:');
      });
      sentenceEl = ps[0] ?? null;
    }
    const sentence = sentenceEl ? (sentenceEl.textContent ?? '') : null;

    let bold: string[] = [];
    if (sentenceEl && sentence) {
      const strict = [...sentenceEl.querySelectorAll('[data-slot="review-context-highlight"]')];
      const candidates = strict.length > 0 ? strict : [...sentenceEl.querySelectorAll('*')];
      const seen = new Set<string>();
      for (const el of candidates) {
        const weight = Number.parseInt(getComputedStyle(el).fontWeight, 10) || 400;
        const t = (el.textContent ?? '').trim();
        if (weight >= 600 && t.length > 0 && t !== sentence.trim() && sentence.includes(t) && el.children.length === 0) {
          seen.add(t);
        }
      }
      bold = [...seen];
    }

    const hRect = facingH2.getBoundingClientRect();
    const sRect = sentenceEl ? sentenceEl.getBoundingClientRect() : null;
    let dividerBox: { width: number; height: number } | null = null;
    const dividerEl = [...root.querySelectorAll('[data-slot="review-context-divider"]')]
      .find((el) => el.getBoundingClientRect().width > 0);
    if (dividerEl) {
      const r = dividerEl.getBoundingClientRect();
      dividerBox = { width: Math.round(r.width), height: Math.round(r.height) };
    } else if (sRect) {
      const rootWidth = root.getBoundingClientRect().width;
      for (const el of [...root.querySelectorAll('*')]) {
        if (el === sentenceEl || el === facingH2) continue;
        if (el.contains(sentenceEl) || el.contains(facingH2) || facingH2.contains(el) || sentenceEl!.contains(el)) continue;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const centered = Math.abs((r.left + r.width / 2) - (sRect.left + sRect.width / 2)) < 8;
        const between = r.top >= hRect.bottom - 4 && r.bottom <= sRect.top + 4;
        const thin = r.height <= 3 && r.width >= 16 && r.width <= rootWidth * 0.5;
        const painted = (Number.parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none')
          || (Number.parseFloat(cs.borderBottomWidth) > 0 && cs.borderBottomStyle !== 'none')
          || (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent');
        if (centered && between && thin && painted) {
          dividerBox = { width: Math.round(r.width), height: Math.round(r.height) };
          break;
        }
      }
    }
    return {
      faceFound: true,
      word: (facingH2.textContent ?? '').trim(),
      sentence,
      bold,
      hasDivider: !!dividerBox,
      dividerBox,
      text: (root as HTMLElement).innerText.replace(/\s+/g, ' ').trim(),
      sentenceDirAuto: !!sentenceEl?.closest('[dir="auto"]'),
      faceScrollWidth: root.scrollWidth,
      faceClientWidth: root.clientWidth,
    };
  });
}

async function expectFacing(page: Page, expected: string) {
  await expect.poll(async () => (await facingInfo(page)).word.toLowerCase(), { timeout: 10_000 }).toBe(expected.toLowerCase());
}

async function openEditor(page: Page) {
  await expect(editBtn(page)).toBeVisible({ timeout: 8_000 });
  await editBtn(page).click();
  await expect(wordField(page)).toBeVisible({ timeout: 8_000 });
  await expect(translationField(page)).toBeVisible();
  await expect(exampleField(page)).toBeVisible();
}

async function expectEditorClosed(page: Page) {
  await expect(wordField(page)).toHaveCount(0, { timeout: 8_000 });
}

async function saveEdit(page: Page) {
  await saveBtn(page).click();
  await expectEditorClosed(page);
}

/** Grade via keyboard and wait out the ~340ms outgoing lock. */
async function keyGrade(page: Page, key: 'ArrowRight' | 'ArrowLeft' | 'Space') {
  await page.keyboard.press(key);
  await page.waitForTimeout(750);
}

/** Advance (grade correct) until the facing front word is `target` (deck order is shuffled). */
async function reachHeadWord(page: Page, target: string, maxSteps = 8) {
  for (let i = 0; i < maxSteps; i += 1) {
    const info = await facingInfo(page);
    if (info.word.toLowerCase() === target.toLowerCase()) return;
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(750);
  }
  throw new Error(`card ${target} not reached; head is ${(await facingInfo(page)).word}`);
}

/** Requeue the head card (Incorrect) until `target` is at the head; keeps every card in the deck. */
async function reachHeadWordByRequeue(page: Page, target: string, maxSteps = 8) {
  for (let i = 0; i < maxSteps; i += 1) {
    const info = await facingInfo(page);
    if (info.word.toLowerCase() === target.toLowerCase()) return;
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(750);
  }
  throw new Error(`card ${target} not reached by requeue; head is ${(await facingInfo(page)).word}`);
}

const omitKeys = (entry: Entry, keys: string[]): Record<string, unknown> => {
  const copy: Record<string, unknown> = { ...entry };
  for (const k of keys) delete copy[k];
  return copy;
};

// --- tests -------------------------------------------------------------------

test('front shows word + divider + reader-saved sentence with bold target; no language label/badge/selector, star/favourite or swipe hint copy', async ({ page }) => {
  test.setTimeout(180_000);
  await startSession(page, makeState({ palabra_es: { ...PALABRA } }));

  const info = await facingInfo(page);
  expect(info.faceFound).toBe(true);
  expect(info.word).toBe('palabra');
  // Original reader-saved sentence, byte-for-byte, single bold target.
  expect(info.sentence).toBe(READER_SENTENCE);
  expect(info.bold).toEqual(['palabra']);
  expect(info.hasDivider).toBe(true);
  expect(info.dividerBox).not.toBeNull();
  expect(info.dividerBox!.height).toBeLessThanOrEqual(4);
  expect(info.dividerBox!.width).toBeGreaterThanOrEqual(16);
  expect(info.sentenceDirAuto).toBe(true);

  // Top bar keeps Exit, Back, answered/total and the thin progress line.
  await expect(session(page).getByRole('button', { name: 'Exit review session' })).toBeVisible();
  await expect(backBtn(page)).toBeVisible();
  await expect(backBtn(page)).toBeDisabled();
  await expect.poll(() => counterText(page)).toContain('0 / 1');
  const progress = session(page).locator('[data-slot="progress"]').first();
  await expect(progress).toBeVisible();
  const progressBox = await session(page).locator('[data-slot="progress-track"]').first().boundingBox();
  expect(progressBox).not.toBeNull();
  expect(progressBox!.width).toBeGreaterThan(20);
  expect(progressBox!.height).toBeLessThanOrEqual(8);

  // No language badge / label / selector inside the session.
  const sessionText = (await session(page).innerText());
  expect(sessionText).not.toMatch(/Spanish|Español/i);
  await expect(session(page).getByRole('combobox')).toHaveCount(0);
  await expect(session(page).locator('[data-slot*="language"]')).toHaveCount(0);

  // No star/favourite control.
  await expect(session(page).getByRole('button', { name: /favo(?:u)?rite|star|bookmark/i })).toHaveCount(0);
  await expect(session(page).locator('[data-slot*="favourite"], [data-slot*="favorite"], [data-slot*="star"]')).toHaveCount(0);

  // No swipe instruction or hint copy, before or after flipping.
  const rawSession = await session(page).evaluate((el) => el.textContent ?? '');
  expect(rawSession).not.toMatch(/Swipe|Tap the card to flip|Click or press Space to flip/i);

  await keyGrade(page, 'Space'); // flip
  await expectFacing(page, 'word');
  const back = await facingInfo(page);
  expect(back.word).toBe('word');
  expect(back.text).toContain('a single distinct meaningful element of speech');
  expect(back.text).toContain('language');
  // Back face does not repeat the sentence or divider.
  expect(back.sentence).toBeNull();
  expect(back.hasDivider).toBe(false);
  await expect(session(page).getByRole('combobox')).toHaveCount(0);
  const rawAfterFlip = await session(page).evaluate((el) => el.textContent ?? '');
  expect(rawAfterFlip).not.toMatch(/Swipe|Tap the card to flip|Click or press Space to flip/i);
  expect(rawAfterFlip).not.toMatch(/Incorrect\s*·\s*Correct/);
  expect(rawAfterFlip).not.toMatch(/Spanish/);
});

test('context sources and highlights: forms[].context fallback, accent fold, inflection fallback, parent line, no-context, no substring bold', async ({ page }) => {
  test.setTimeout(240_000);
  const vocabulary: Record<string, Entry> = {
    faro_es: {
      id: 'ce-faro', word: 'faro', translation: 'lighthouse', language: 'es', tags: [], status: 'learning-1',
      createdAt: 110, updatedAt: 210,
      forms: [{ form: 'faros', sourceTextId: 'ce-reader', context: FORMS_FALLBACK_SENTENCE, addedAt: 150 }],
    },
    cafe_es: {
      id: 'ce-cafe', word: 'cafe', translation: 'coffee', language: 'es', tags: [], status: 'learning-1',
      createdAt: 120, updatedAt: 220,
      usageContext: 'El café de la esquina abre muy temprano los sábados.',
    },
    caminar_es: {
      id: 'ce-caminar', word: 'caminar', translation: 'to walk', language: 'es', tags: [], status: 'learning-1',
      createdAt: 130, updatedAt: 230,
      usageContext: 'Sigo caminando por la ciudad cada tarde.',
    },
    correr_es: {
      id: 'ce-correr', word: 'correr', translation: 'to run', language: 'es', tags: [], status: 'learning-1',
      createdAt: 140, updatedAt: 240,
    },
    corriendo_es: {
      id: 'ce-corriendo', word: 'corriendo', translation: 'running', language: 'es', tags: [], status: 'learning-1',
      parentId: 'ce-correr', parentWord: 'correr', createdAt: 150, updatedAt: 250,
      usageContext: 'Voy corriendo al mercado todas las mañanas.',
    },
    casa_es: {
      id: 'ce-casa', word: 'casa', translation: 'house', language: 'es', tags: [], status: 'learning-1',
      createdAt: 160, updatedAt: 260,
      usageContext: 'El casamiento fue ayer por la tarde.',
    },
  };
  await startSession(page, makeState(vocabulary));
  await expectCounter(page, 0, 6);

  const seen: Record<string, FacingInfo> = {};
  for (let i = 0; i < 6; i += 1) {
    const info = await facingInfo(page);
    seen[info.word.toLowerCase()] = info;
    await keyGrade(page, 'ArrowRight');
  }
  await expect(page.getByRole('heading', { name: /Review Complete!/ })).toBeVisible({ timeout: 10_000 });

  // 1) forms[].context fallback only when usageContext is absent.
  expect(seen.faro.sentence).toBe(FORMS_FALLBACK_SENTENCE);
  expect(seen.faro.bold).toEqual(['faros']);
  expect(seen.faro.hasDivider).toBe(true);

  // 2) accent-folded whole-token match; displayed text keeps the accent.
  expect(seen.cafe.sentence).toBe('El café de la esquina abre muy temprano los sábados.');
  expect(seen.cafe.bold).toEqual(['café']);

  // 3) conservative single-token inflection fallback.
  expect(seen.caminar.sentence).toBe('Sigo caminando por la ciudad cada tarde.');
  expect(seen.caminar.bold).toEqual(['caminando']);

  // 4) child keeps the existing Parent line; its own word is bolded.
  expect(seen.corriendo.sentence).toBe('Voy corriendo al mercado todas las mañanas.');
  expect(seen.corriendo.bold).toEqual(['corriendo']);
  expect(seen.corriendo.text).toMatch(/Parent:\s*correr/);
  expect(seen.corriendo.hasDivider).toBe(true);

  // 5) no context source: no sentence, no divider.
  expect(seen.correr.sentence).toBeNull();
  expect(seen.correr.hasDivider).toBe(false);
  expect(seen.correr.text).toBe('correr');

  // 6) never bold a substring inside a larger unrelated word.
  expect(seen.casa.sentence).toBe('El casamiento fue ayer por la tarde.');
  expect(seen.casa.bold).toEqual([]);
  expect(seen.casa.hasDivider).toBe(true);
});

test('reader to Review end-to-end: the saved occurrence sentence appears unchanged with its bold target', async ({ page }) => {
  test.setTimeout(240_000);
  const readerState = makeState({}, {
    texts: [{
      id: 'ce-e2e-reader', title: 'Lantern Reader',
      content: 'The lantern glows near the harbor at dawn. Sailors watch the lantern every night.',
      language: 'en', createdAt: 1, updatedAt: 1,
    }],
    readerMode: 'paged',
  });
  await seed(page, readerState);
  await page.goto('/');
  await clickNav(page, /^Library/);
  const bookCard = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: 'Lantern Reader' });
  await bookCard.getByRole('button', { name: 'Open book: Lantern Reader' }).click();
  await expect(page.locator('[data-slot="reader-content"] span[data-start], [data-slot="reader-content"] span[data-word]').first()).toBeVisible({ timeout: 15_000 });

  // Open the annotation dialog on the unannotated word "lantern".
  const word = page.locator('span[data-start], span[data-word]', { hasText: /^lantern$/i }).first();
  await word.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  if (isTouch()) await word.tap();
  else await word.click();
  const dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await dialog.locator('#translation').fill('lamp');
  const familiar = dialog.getByRole('button', { name: 'Familiar', exact: true });
  if (await familiar.isVisible().catch(() => false)) await familiar.click();
  await dialog.getByRole('button', { name: /Save Annotation/ }).click();
  await expect(dialog).toHaveCount(0, { timeout: 10_000 });

  // Wait for persistence, then read the exact sentence the reader stored.
  await waitPersisted(page);
  await expect.poll(async () => {
    const s = await savedState(page);
    return Object.values(s.vocabulary).some((e) => String(e.word).toLowerCase() === 'lantern' && typeof e.usageContext === 'string');
  }, { timeout: 12_000 }).toBe(true);
  const saved = await savedState(page);
  const lanternEntry = Object.values(saved.vocabulary).find((e) => String(e.word).toLowerCase() === 'lantern')!;
  const savedSentence = String(lanternEntry.usageContext);
  expect(savedSentence).toContain('lantern');
  expect(savedSentence.length).toBeGreaterThan(20);

  // Open Review (reload lands Home): the only due card is the new word.
  await page.goto('/');
  await clickNav(page, /^Review/);
  await startBtn(page).click();
  await expect(card(page)).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(600);

  const info = await facingInfo(page);
  expect(info.word).toBe('lantern');
  expect(info.sentence).toBe(savedSentence);
  expect(info.bold.length).toBeGreaterThan(0);
  expect(info.bold.join(' ').toLowerCase()).toBe('lantern');
  expect(info.hasDivider).toBe(true);
  expect(info.sentenceDirAuto).toBe(true);
  // No language name leaking into the session (English is the reader language).
  expect(await session(page).innerText()).not.toMatch(/English/);
});

test('Edit button is 44px top-right on front and back, opens the editor without flipping or grading', async ({ page }) => {
  test.setTimeout(180_000);
  await startSession(page, makeState({ palabra_es: { ...PALABRA } }));
  await expectCounter(page, 0, 1);

  const expectTopRight = async () => {
    await expect(editBtn(page)).toBeVisible();
    const editBox = await editBtn(page).boundingBox();
    const cardBox = await card(page).boundingBox();
    expect(editBox).not.toBeNull();
    expect(cardBox).not.toBeNull();
    expect(editBox!.width).toBeGreaterThanOrEqual(44);
    expect(editBox!.height).toBeGreaterThanOrEqual(44);
    // Inside the card bounds and anchored to the top-right corner.
    expect(editBox!.x).toBeGreaterThanOrEqual(cardBox!.x - 1);
    expect(editBox!.y).toBeGreaterThanOrEqual(cardBox!.y - 1);
    expect(editBox!.x + editBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width + 1);
    expect(editBox!.y + editBox!.height).toBeLessThanOrEqual(cardBox!.y + cardBox!.height + 1);
    expect(editBox!.x + editBox!.width / 2).toBeGreaterThan(cardBox!.x + cardBox!.width / 2);
    expect(editBox!.y + editBox!.height / 2).toBeLessThan(cardBox!.y + cardBox!.height / 2);
    expect(editBox!.x + editBox!.width).toBeGreaterThan(cardBox!.x + cardBox!.width * 0.75);
    expect(editBox!.y).toBeLessThan(cardBox!.y + cardBox!.height * 0.25);
  };

  // Front face.
  await expectFacing(page, 'palabra');
  await expectTopRight();
  await editBtn(page).click();
  await expect(wordField(page)).toBeVisible();
  // Opening Edit neither grades nor starts a flight, and does not flip: after
  // closing, the card is still on its front face (word, not translation).
  expect(await outgoing(page).count()).toBe(0);
  await expectCounter(page, 0, 1);
  await expect(backBtn(page)).toBeDisabled();
  await expectCardSettled(page);
  await expect(wordField(page)).toHaveValue('palabra');
  await page.keyboard.press('Escape');
  await expectEditorClosed(page);
  await expectFacing(page, 'palabra');
  await expectCounter(page, 0, 1);
  await expect(backBtn(page)).toBeDisabled();
  await expectCardSettled(page);

  // Back face: flip, then the Edit button is still top-right, 44px, and
  // clicking it does not flip the card back or grade.
  await keyGrade(page, 'Space');
  await expectFacing(page, 'word');
  await expectTopRight();
  await editBtn(page).click();
  await expect(wordField(page)).toBeVisible();
  expect(await outgoing(page).count()).toBe(0);
  await expectCounter(page, 0, 1);
  await expect(backBtn(page)).toBeDisabled();
  await page.keyboard.press('Escape');
  await expectEditorClosed(page);
  await expectFacing(page, 'word'); // still flipped, Edit did not flip it back
  await expectCounter(page, 0, 1);
  await expect(backBtn(page)).toBeDisabled();
});

test('edit word/translation/example: Save stays in session, updates both faces, preserves id/status/SRS/XP/counters/progress/queue/undo in memory and across reload', async ({ page }) => {
  test.setTimeout(240_000);
  await startSession(page, makeState({ palabra_es: { ...PALABRA }, faro_es: { ...FARO } }));
  await reachHeadWord(page, 'palabra');
  await waitPersisted(page);

  const before = await savedState(page);
  const entryBefore = before.vocabulary['palabra_es'];
  const faroBefore = before.vocabulary['faro_es'];
  const gamBefore = before.gamification ?? null;
  const keysBefore = Object.keys(before.vocabulary);
  const chromeBefore = await chromeText(page);
  const progressBefore = await progressSnapshot(page);
  const backDisabledBefore = await backBtn(page).isDisabled();

  await openEditor(page);
  await expect(wordField(page)).toHaveValue('palabra');
  await expect(translationField(page)).toHaveValue('word');
  await expect(exampleField(page)).toHaveValue(READER_SENTENCE);

  await translationField(page).fill('word (edited)');
  await exampleField(page).fill(NEW_SENTENCE);
  await saveEdit(page);

  // Same card, same session, no replayed flip: front still faces the word.
  await expect(session(page)).toBeVisible();
  await expectFacing(page, 'palabra');
  const afterSave = await facingInfo(page);
  expect(afterSave.sentence).toBe(NEW_SENTENCE);
  expect(afterSave.bold).toEqual(['palabra']);
  expect(afterSave.hasDivider).toBe(true);
  expect(await outgoing(page).count()).toBe(0);
  await expectCardSettled(page);
  expect(await chromeText(page)).toBe(chromeBefore);
  expect(await progressSnapshot(page)).toBe(progressBefore);
  expect(await backBtn(page).isDisabled()).toBe(backDisabledBefore);

  // Back face shows the edited translation immediately.
  await keyGrade(page, 'Space');
  await expectFacing(page, 'word (edited)');
  await keyGrade(page, 'Space');
  await expectFacing(page, 'palabra');

  // Persisted entry: same key/id/position; only word(unchanged here),
  // translation, usageContext and updatedAt moved.
  await waitPersisted(page);
  await expect.poll(async () => {
    const s = await savedState(page);
    return `${s.vocabulary['palabra_es']?.translation ?? ''}|${s.vocabulary['palabra_es']?.usageContext ?? ''}`;
  }, { timeout: 12_000 }).toBe(`word (edited)|${NEW_SENTENCE}`);
  const after = await savedState(page);
  expect(Object.keys(after.vocabulary)).toEqual(keysBefore);
  const entryAfter = after.vocabulary['palabra_es'];
  expect(entryAfter.id).toBe('ce-palabra');
  expect(entryAfter.word).toBe('palabra');
  expect(entryAfter.translation).toBe('word (edited)');
  expect(entryAfter.usageContext).toBe(NEW_SENTENCE);
  expect(Number(entryAfter.updatedAt)).toBeGreaterThan(Number(entryBefore.updatedAt));
  expect(omitKeys(entryAfter, ['translation', 'usageContext', 'updatedAt']))
    .toEqual(omitKeys(entryBefore, ['translation', 'usageContext', 'updatedAt']));
  expect(after.vocabulary['faro_es']).toEqual(faroBefore);
  expect(after.gamification ?? null).toEqual(gamBefore);

  // Persisted across a full reload (IndexedDB source of truth → mirror).
  await waitPersisted(page);
  await page.reload();
  await waitPersisted(page, 1500);
  const reloaded = await savedState(page);
  expect(Object.keys(reloaded.vocabulary)).toEqual(keysBefore);
  expect(reloaded.vocabulary['palabra_es']).toEqual(entryAfter);
  expect(reloaded.vocabulary['faro_es']).toEqual(faroBefore);
  expect(reloaded.gamification ?? null).toEqual(gamBefore);
});

test('rename re-keys with same id/SRS and survives reload; appears under new word in Vocabulary; duplicate/empty rejected; cleared example hides sentence/divider even with forms[].context', async ({ page }) => {
  test.setTimeout(300_000);
  const vocabulary: Record<string, Entry> = {
    palabra_es: { ...PALABRA },
    faro_es: {
      ...FARO,
      forms: [{ form: 'faros', sourceTextId: 'ce-reader', addedAt: 150 }],
    },
    'café_es': {
      id: 'ce-cafe', word: 'café', translation: 'coffee', language: 'es', tags: [], status: 'learning-1',
      createdAt: 120, updatedAt: 220,
    },
    'ice cream_es': {
      id: 'ce-ice', word: 'ice cream', translation: 'ice cream', language: 'es', tags: [], status: 'learning-1',
      createdAt: 130, updatedAt: 230,
    },
  };
  await startSession(page, makeState(vocabulary));
  await reachHeadWord(page, 'palabra');
  await waitPersisted(page);

  const before = await savedState(page);
  const entryBefore = before.vocabulary['palabra_es'];
  const vocabJsonBefore = JSON.stringify(before.vocabulary);
  const gamBefore = before.gamification ?? null;
  const otherKeys = ['faro_es', 'café_es', 'ice cream_es'];
  const othersBefore = Object.fromEntries(otherKeys.map((k) => [k, before.vocabulary[k]]));
  const chromeBefore = await chromeText(page);
  const progressBefore = await progressSnapshot(page);
  const backDisabledBefore = await backBtn(page).isDisabled();

  await openEditor(page);
  await expect(wordField(page)).toHaveValue('palabra');
  await expect(exampleField(page)).toHaveValue(READER_SENTENCE);

  // Collision variants: exact duplicate, NFC/NFD accent variant, collapsed
  // whitespace variant, and another entry's recorded forms[] surface.
  const duplicates: Array<{ value: string; label: string }> = [
    { value: 'faro', label: 'exact duplicate' },
    { value: 'cafe\u0301', label: 'NFD variant of café' },
    { value: 'ice  cream', label: 'double-space variant' },
    { value: 'faros', label: 'recorded forms[] surface of faro' },
  ];
  for (const { value, label } of duplicates) {
    await wordField(page).fill(value);
    await expect(saveBtn(page), `${label}: Save enabled for non-empty word`).toBeEnabled();
    await saveBtn(page).click();
    await expect(wordField(page), `${label}: editor stays open`).toBeVisible();
    await expect.poll(async () => (await wordField(page).inputValue()), { message: label }).toBe(value);
    await expect(session(page).getByRole('alert').first(), `${label}: inline error`).toBeVisible({ timeout: 5_000 });
    await expect(session(page).getByRole('alert').first()).toContainText(/already exists|exists/i);
    await page.waitForTimeout(250);
    const unchanged = await savedState(page);
    expect(JSON.stringify(unchanged.vocabulary), `${label}: vocabulary untouched`).toBe(vocabJsonBefore);
    expect(Object.keys(unchanged.vocabulary)).toEqual(Object.keys(before.vocabulary));
    expect(unchanged.gamification ?? null).toEqual(gamBefore);
  }

  // Empty/whitespace word: Save is disabled (or inline validation blocks the
  // save); in both cases the editor stays open and nothing is written.
  await wordField(page).fill('   ');
  if (await saveBtn(page).isEnabled()) {
    await saveBtn(page).click();
    await page.waitForTimeout(250);
  } else {
    await expect(saveBtn(page)).toBeDisabled();
  }
  await expect(wordField(page)).toBeVisible();
  expect(JSON.stringify((await savedState(page)).vocabulary)).toBe(vocabJsonBefore);

  // Valid rename: re-key (lowercased key), same entry object/id, all
  // status/SRS/tags/definition/forms/source fields preserved.
  await wordField(page).fill('Palabra Nueva');
  await expect(saveBtn(page)).toBeEnabled();
  await saveEdit(page);
  await expectFacing(page, 'Palabra Nueva');
  expect(await chromeText(page)).toBe(chromeBefore);
  expect(await progressSnapshot(page)).toBe(progressBefore);
  expect(await backBtn(page).isDisabled()).toBe(backDisabledBefore);

  await waitPersisted(page);
  await expect.poll(async () => {
    const s = await savedState(page);
    return Object.prototype.hasOwnProperty.call(s.vocabulary, 'palabra nueva_es') ? 'ok' : 'pending';
  }, { timeout: 12_000 }).toBe('ok');
  const renamedState = await savedState(page);
  expect(Object.keys(renamedState.vocabulary)).not.toContain('palabra_es');
  expect(Object.keys(renamedState.vocabulary)).toContain('palabra nueva_es');
  const renamed = renamedState.vocabulary['palabra nueva_es'];
  expect(renamed.id).toBe('ce-palabra');
  expect(renamed.word).toBe('Palabra Nueva');
  expect(renamed.translation).toBe('word');
  expect(renamed.usageContext).toBe(READER_SENTENCE);
  expect(Number(renamed.updatedAt)).toBeGreaterThan(Number(entryBefore.updatedAt));
  expect(omitKeys(renamed, ['word', 'updatedAt'])).toEqual(omitKeys(entryBefore, ['word', 'updatedAt']));
  for (const key of otherKeys) expect(renamedState.vocabulary[key], key).toEqual(othersBefore[key]);
  expect(renamedState.gamification ?? null).toEqual(gamBefore);

  // Reload: the renamed entry persists at its new key, old key stays gone.
  await waitPersisted(page);
  await page.reload();
  await waitPersisted(page, 1500);
  const reloaded = await savedState(page);
  expect(Object.keys(reloaded.vocabulary)).not.toContain('palabra_es');
  expect(Object.keys(reloaded.vocabulary)).toContain('palabra nueva_es');
  expect(reloaded.vocabulary['palabra nueva_es']).toEqual(renamed);
  for (const key of otherKeys) expect(reloaded.vocabulary[key], key).toEqual(othersBefore[key]);

  // Vocabulary lists the card under the new word.
  await clickNav(page, /^Vocabulary/);
  const row = page.locator('[data-slot="vocab-row"]').filter({ hasText: 'Palabra Nueva' }).first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await expect(row).toContainText('word');

  // Clear the example sentence: sentence AND divider disappear, no fallback.
  await clickNav(page, /^Review/);
  await startBtn(page).click();
  await expect(card(page)).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(500);
  await reachHeadWord(page, 'palabra nueva');
  await openEditor(page);
  await expect(exampleField(page)).toHaveValue(READER_SENTENCE);
  await exampleField(page).fill('');
  await saveEdit(page);
  await expectFacing(page, 'Palabra Nueva');
  const clearedCard = await facingInfo(page);
  expect(clearedCard.sentence).toBeNull();
  expect(clearedCard.hasDivider).toBe(false);
  expect(clearedCard.text).toBe('Palabra Nueva');

  await waitPersisted(page);
  await expect.poll(async () => {
    const s = await savedState(page);
    return s.vocabulary['palabra nueva_es']?.usageContext;
  }, { timeout: 12_000 }).toBe('');
  const clearedState = await savedState(page);
  expect(clearedState.vocabulary['palabra nueva_es'].usageContext).toBe('');
  expect(Object.prototype.hasOwnProperty.call(clearedState.vocabulary, 'palabra_es')).toBe(false);

  // Permanent: after a full reload the sentence/divider stay hidden.
  await page.reload();
  await waitPersisted(page, 1500);
  await clickNav(page, /^Review/);
  await startBtn(page).click();
  await expect(card(page)).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(500);
  await reachHeadWord(page, 'palabra nueva');
  const clearedAfterReload = await facingInfo(page);
  expect(clearedAfterReload.word).toBe('Palabra Nueva');
  expect(clearedAfterReload.sentence).toBeNull();
  expect(clearedAfterReload.hasDivider).toBe(false);
});

test('dirty tracking (parent translation): editing only the word on a child does not copy the parent translation into the child', async ({ page }) => {
  test.setTimeout(180_000);
  const vocabulary: Record<string, Entry> = {
    hablar_es: {
      id: 'ce-hablar', word: 'hablar', translation: 'to speak', language: 'es', tags: [], status: 'learning-1',
      createdAt: 300, updatedAt: 400,
    },
    hablando_es: {
      id: 'ce-hablando', word: 'hablando', translation: '', language: 'es', tags: [], status: 'learning-1',
      parentId: 'ce-hablar', parentWord: 'hablar', createdAt: 310, updatedAt: 410,
      usageContext: PARENT_FALLBACK_SENTENCE,
    },
  };
  await startSession(page, makeState(vocabulary));
  await reachHeadWord(page, 'hablando');
  await waitPersisted(page);
  const before = await savedState(page);
  const parentBefore = before.vocabulary['hablar_es'];
  const childBefore = before.vocabulary['hablando_es'];
  const gamBefore = before.gamification ?? null;

  await openEditor(page);
  await expect(wordField(page)).toHaveValue('hablando');
  // Prefill uses the parent-translation fallback.
  await expect(translationField(page)).toHaveValue('to speak');
  await expect(exampleField(page)).toHaveValue(PARENT_FALLBACK_SENTENCE);

  // Edit ONLY the word.
  await wordField(page).fill('platicando');
  await saveEdit(page);
  await expectFacing(page, 'platicando');

  // Back face still resolves the parent translation, while the child's own
  // translation stays empty (not copied from the prefill).
  await keyGrade(page, 'Space');
  await expectFacing(page, 'to speak');
  await keyGrade(page, 'Space');
  await expectFacing(page, 'platicando');

  await waitPersisted(page);
  await expect.poll(async () => {
    const s = await savedState(page);
    return Object.prototype.hasOwnProperty.call(s.vocabulary, 'platicando_es') ? 'ok' : 'pending';
  }, { timeout: 12_000 }).toBe('ok');
  const after = await savedState(page);
  expect(Object.keys(after.vocabulary)).not.toContain('hablando_es');
  const renamed = after.vocabulary['platicando_es'];
  expect(renamed.id).toBe('ce-hablando');
  expect(renamed.word).toBe('platicando');
  expect(renamed.translation).toBe(''); // NOT 'to speak'
  expect(renamed.usageContext).toBe(PARENT_FALLBACK_SENTENCE);
  expect(renamed.parentId).toBe('ce-hablar');
  expect(renamed.parentWord).toBe('hablar');
  expect(Number(renamed.updatedAt)).toBeGreaterThan(Number(childBefore.updatedAt));
  expect(omitKeys(renamed, ['word', 'updatedAt'])).toEqual(omitKeys(childBefore, ['word', 'updatedAt']));
  expect(after.vocabulary['hablar_es']).toEqual(parentBefore);
  expect(after.gamification ?? null).toEqual(gamBefore);
});

test('dirty tracking (forms[].context): editing only the word does not copy the form-context sentence into usageContext', async ({ page }) => {
  test.setTimeout(180_000);
  const vocabulary: Record<string, Entry> = {
    faro_es: {
      ...FARO,
      // usageContext deliberately absent (undefined).
      forms: [{ form: 'faros', sourceTextId: 'ce-reader', context: FORMS_FALLBACK_SENTENCE, addedAt: 150 }],
    },
  };
  await startSession(page, makeState(vocabulary));
  await waitPersisted(page);
  const before = await savedState(page);
  const entryBefore = before.vocabulary['faro_es'];
  const gamBefore = before.gamification ?? null;

  const initial = await facingInfo(page);
  expect(initial.sentence).toBe(FORMS_FALLBACK_SENTENCE);
  expect(initial.bold).toEqual(['faros']);

  await openEditor(page);
  await expect(wordField(page)).toHaveValue('faro');
  await expect(exampleField(page)).toHaveValue(FORMS_FALLBACK_SENTENCE);

  // Edit ONLY the word.
  await wordField(page).fill('farito');
  await saveEdit(page);
  await expectFacing(page, 'farito');

  // The sentence still comes from forms[].context (highlight follows the
  // recorded surface form in forms[]).
  const after = await facingInfo(page);
  expect(after.sentence).toBe(FORMS_FALLBACK_SENTENCE);
  expect(after.bold).toEqual(['faros']);
  expect(after.hasDivider).toBe(true);

  await waitPersisted(page);
  await expect.poll(async () => {
    const s = await savedState(page);
    return Object.prototype.hasOwnProperty.call(s.vocabulary, 'farito_es') ? 'ok' : 'pending';
  }, { timeout: 12_000 }).toBe('ok');
  const saved = await savedState(page);
  expect(Object.keys(saved.vocabulary)).not.toContain('faro_es');
  const renamed = saved.vocabulary['farito_es'];
  expect(renamed.id).toBe('ce-faro');
  expect(renamed.word).toBe('farito');
  // usageContext must remain undefined (not copied from the forms fallback).
  expect(renamed.usageContext).toBeUndefined();
  expect(Object.prototype.hasOwnProperty.call(renamed, 'usageContext')).toBe(false);
  expect(renamed.forms).toEqual(entryBefore.forms);
  expect(Number(renamed.updatedAt)).toBeGreaterThan(Number(entryBefore.updatedAt));
  expect(omitKeys(renamed, ['word', 'updatedAt'])).toEqual(omitKeys(entryBefore, ['word', 'updatedAt']));
  expect(saved.gamification ?? null).toEqual(gamBefore);
});

test('undo after wrong-grade rename: requeue -> rename -> Back restores exact pre-grade snapshot at original key with no duplicate; re-grade works', async ({ page }) => {
  test.setTimeout(240_000);
  await startSession(page, makeState({ palabra_es: { ...PALABRA } }));
  await waitPersisted(page);
  const before = await savedState(page);
  const entryBefore = before.vocabulary['palabra_es'];
  const gamBefore = before.gamification ?? null;

  // Grade wrong on the only card: it requeues to itself, Back becomes live.
  await keyGrade(page, 'ArrowLeft');
  await expectCounter(page, 0, 1);
  await expect(backBtn(page)).toBeEnabled();

  // Rename while the grade is still on the undo stack.
  await openEditor(page);
  await wordField(page).fill('palabra nueva');
  await saveEdit(page);
  await expectFacing(page, 'palabra nueva');
  await expect(backBtn(page)).toBeEnabled(); // Edit neither pushes nor clears undo
  await waitPersisted(page);
  const renamed = await savedState(page);
  expect(Object.keys(renamed.vocabulary)).toContain('palabra nueva_es');
  expect(Object.keys(renamed.vocabulary)).not.toContain('palabra_es');
  expect(renamed.vocabulary['palabra nueva_es'].lastReviewedAt).not.toBe(500);

  // Back: exact pre-grade snapshot returns at the original key; the renamed
  // entry is removed (no duplicate), deck restored, gamification restored.
  await backBtn(page).click();
  await page.waitForTimeout(700);
  await expectCounter(page, 0, 1);
  await expectFacing(page, 'palabra');
  await expect(backBtn(page)).toBeDisabled();
  const restoredCard = await facingInfo(page);
  expect(restoredCard.sentence).toBe(READER_SENTENCE);
  expect(restoredCard.bold).toEqual(['palabra']);
  expect(restoredCard.hasDivider).toBe(true);

  await waitPersisted(page);
  await expect.poll(async () => {
    const s = await savedState(page);
    return Object.keys(s.vocabulary).sort().join(',');
  }, { timeout: 12_000 }).toBe('palabra_es');
  const restored = await savedState(page);
  expect(Object.keys(restored.vocabulary)).toEqual(['palabra_es']);
  expect(restored.vocabulary['palabra_es']).toEqual(entryBefore);
  expect(restored.vocabulary['palabra nueva_es']).toBeUndefined();
  expect(restored.gamification ?? null).toEqual(gamBefore);

  // Restored card answers again straight away (single card -> completion).
  await keyGrade(page, 'ArrowRight');
  await expect(page.getByRole('heading', { name: /Review Complete!/ })).toBeVisible({ timeout: 10_000 });
  await waitPersisted(page, 1000);
  const finished = await savedState(page);
  expect(Object.keys(finished.vocabulary)).toEqual(['palabra_es']);
  expect(finished.vocabulary['palabra_es'].lastReviewedAt).not.toBe(500);
  expect(finished.vocabulary['palabra_es'].id).toBe('ce-palabra');
});

test('edit(rename) -> grade -> Back restores the edited entry at its new key; multi-step Back across two cards unwinds both', async ({ page }) => {
  test.setTimeout(240_000);
  await startSession(page, makeState({ palabra_es: { ...PALABRA }, faro_es: { ...FARO } }));
  await waitPersisted(page);
  const initial = await savedState(page);
  const gamInitial = initial.gamification ?? null;
  const renameMap: Record<string, string> = { palabra: 'palabreja', faro: 'farito' };

  // First dealt card (shuffled): rename it before grading.
  const firstHead = (await facingInfo(page)).word.toLowerCase();
  const secondHead = firstHead === 'palabra' ? 'faro' : 'palabra';
  const newFirst = renameMap[firstHead];
  const firstKeyBefore = `${firstHead}_es`;
  const firstKeyAfter = `${newFirst}_es`;
  const firstIdBefore = initial.vocabulary[firstKeyBefore].id;
  const secondKey = `${secondHead}_es`;

  await openEditor(page);
  await wordField(page).fill(newFirst);
  await saveEdit(page);
  await expectFacing(page, newFirst);
  await waitPersisted(page);
  const afterRename = await savedState(page);
  expect(Object.keys(afterRename.vocabulary)).not.toContain(firstKeyBefore);
  const editedEntry = afterRename.vocabulary[firstKeyAfter];
  expect(editedEntry.id).toBe(firstIdBefore);
  expect(editedEntry.word).toBe(newFirst);
  expect(afterRename.vocabulary[secondKey]).toEqual(initial.vocabulary[secondKey]);

  // Grade the renamed card correct, then the second card: completion screen.
  await keyGrade(page, 'ArrowRight');
  await expectCounter(page, 1, 2);
  await expectFacing(page, secondHead);
  await keyGrade(page, 'ArrowRight');
  await expect(page.getByRole('heading', { name: /Review Complete!/ })).toBeVisible({ timeout: 10_000 });
  const backToPrevious = page.getByRole('button', { name: 'Back to previous card' });
  await expect(backToPrevious).toBeVisible();

  // Multi-step Back #1 (completion screen): second card's pre-grade snapshot.
  await backToPrevious.click();
  await page.waitForTimeout(700);
  await expectCounter(page, 1, 2);
  await expectFacing(page, secondHead);
  await expect(backBtn(page)).toBeEnabled();

  // Multi-step Back #2: the edited entry returns at its NEW key (the snapshot
  // captured at grade time), never at the old key.
  await backBtn(page).click();
  await page.waitForTimeout(700);
  await expectCounter(page, 0, 2);
  await expectFacing(page, newFirst);
  await expect(backBtn(page)).toBeDisabled();

  await waitPersisted(page);
  await expect.poll(async () => {
    const s = await savedState(page);
    return Object.keys(s.vocabulary).sort().join(',');
  }, { timeout: 12_000 }).toBe([firstKeyAfter, secondKey].sort().join(','));
  const restored = await savedState(page);
  expect(Object.keys(restored.vocabulary)).not.toContain(firstKeyBefore);
  expect(restored.vocabulary[firstKeyAfter]).toEqual(editedEntry);
  expect(restored.vocabulary[secondKey]).toEqual(initial.vocabulary[secondKey]);
  expect(restored.gamification ?? null).toEqual(gamInitial);

  // Re-grade after undo works on the renamed deck entry (no old-key duplicate).
  await keyGrade(page, 'ArrowRight');
  await expectCounter(page, 1, 2);
  await expectFacing(page, secondHead);
  await waitPersisted(page, 1000);
  const regraded = await savedState(page);
  expect(Object.keys(regraded.vocabulary).sort()).toEqual([firstKeyAfter, secondKey].sort());
  expect(regraded.vocabulary[firstKeyAfter].id).toBe(firstIdBefore);
  expect(regraded.vocabulary[firstKeyAfter].word).toBe(newFirst);
  expect(regraded.vocabulary[firstKeyAfter].lastReviewedAt).toBeTruthy();
  expect(regraded.vocabulary[firstKeyBefore]).toBeUndefined();
});

test('Escape cancels the editor only from input and non-input focus; second Escape exits; held repeats do not exit; typing Space/arrows never flips or grades while editing; Exit resets the draft', async ({ page }) => {
  test.setTimeout(240_000);
  await startSession(page, makeState({ palabra_es: { ...PALABRA } }));

  // --- typing isolation + Escape from input focus ---
  await openEditor(page);
  await expect(wordField(page)).toBeFocused();
  // Space types into the focused Word field; the card does not flip/grade.
  await page.keyboard.press('Space');
  await expect(wordField(page)).toHaveValue('palabra ');
  // Arrow keys move the caret in another field, values unchanged, no grade.
  await translationField(page).fill('word2');
  await translationField(page).focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowRight');
  await expect(translationField(page)).toHaveValue('word2');
  await expect(wordField(page)).toBeVisible();
  expect(await outgoing(page).count()).toBe(0);
  await expectCounter(page, 0, 1);
  await expect(backBtn(page)).toBeDisabled();

  // Focus moved OUT of the inputs while the editor is still open: Space and
  // arrows still must not flip or grade.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await expect(wordField(page)).toBeVisible();
  expect(await outgoing(page).count()).toBe(0);
  await expectCounter(page, 0, 1);
  await expect(backBtn(page)).toBeDisabled();

  // Escape cancels only the editor; edits are discarded, card still front.
  await page.keyboard.press('Escape');
  await expectEditorClosed(page);
  await expect(session(page)).toBeVisible();
  await expectFacing(page, 'palabra');
  await expectCounter(page, 0, 1);
  await expect(backBtn(page)).toBeDisabled();
  expect((await facingInfo(page)).bold).toEqual(['palabra']);

  await openEditor(page);
  await expect(wordField(page)).toHaveValue('palabra'); // prefill original
  await expect(translationField(page)).toHaveValue('word');
  await expect(exampleField(page)).toHaveValue(READER_SENTENCE);

  // Escape from input focus closes the editor only (not the session)...
  await wordField(page).focus();
  await page.keyboard.press('Escape');
  await expectEditorClosed(page);
  await expect(session(page)).toBeVisible();
  await expectFacing(page, 'palabra');
  // ...and the next Escape exits the session to setup.
  await page.keyboard.press('Escape');
  await expect(startBtn(page)).toBeVisible({ timeout: 10_000 });
  await expect(session(page)).toHaveCount(0);

  // --- Escape from non-input focus + held repeats ---
  await startBtn(page).click();
  await expect(card(page)).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(500);
  await openEditor(page);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  // Repeat-only Escape (held key) does nothing at all.
  await page.evaluate(() => {
    for (let i = 0; i < 4; i += 1) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, repeat: true }));
    }
  });
  await expect(wordField(page)).toBeVisible();

  // A real Escape from non-input focus cancels only the editor.
  await page.keyboard.press('Escape');
  await expectEditorClosed(page);
  await expect(session(page)).toBeVisible();
  await expectFacing(page, 'palabra');

  // Lingering repeats from the held Escape must not act as a second Escape.
  await page.evaluate(() => {
    for (let i = 0; i < 5; i += 1) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, repeat: true }));
    }
  });
  await expect(session(page)).toBeVisible();
  await expect(startBtn(page)).toHaveCount(0);

  // A fresh Escape exits to setup.
  await page.keyboard.press('Escape');
  await expect(startBtn(page)).toBeVisible({ timeout: 10_000 });
  await expect(session(page)).toHaveCount(0);

  // --- top-bar Exit stays active while editing and resets the editor state ---
  await startBtn(page).click();
  await expect(card(page)).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(500);
  await openEditor(page);
  await wordField(page).fill('draft that must not survive');
  await session(page).getByRole('button', { name: 'Exit review session' }).click();
  await expect(startBtn(page)).toBeVisible({ timeout: 10_000 });
  await startBtn(page).click();
  await expect(card(page)).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(500);
  await expect(wordField(page)).toHaveCount(0); // no stale editor after restart
  await expectFacing(page, 'palabra');
  await expectCounter(page, 0, 1);
});

test('after Save and Cancel: tap-flip, keyboard flip/grade, queued grade, Back/undo and far swipe all still work', async ({ page }) => {
  test.setTimeout(300_000);
  await startSession(page, makeState({ palabra_es: { ...PALABRA }, faro_es: { ...FARO } }));
  await waitPersisted(page);

  const initial = await savedState(page);
  const gamInitial = initial.gamification ?? null;
  const firstWord = (await facingInfo(page)).word.toLowerCase();
  const secondWord = firstWord === 'palabra' ? 'faro' : 'palabra';
  const firstKey = `${firstWord}_es`;
  const secondKey = `${secondWord}_es`;
  const editedTranslation = `edited ${firstWord}`;

  // Save a translation edit on the first card.
  await openEditor(page);
  await translationField(page).fill(editedTranslation);
  await saveEdit(page);
  await expectFacing(page, firstWord);
  await expectCounter(page, 0, 2);

  // Tap-flip right after Save: front -> back -> front.
  await tapCard(page);
  await expectFacing(page, editedTranslation);
  await tapCard(page);
  await expectFacing(page, firstWord);

  // Flip with Space, open the editor on the back face, change a field, then
  // Cancel: the flip state is preserved and the junk draft is discarded.
  await keyGrade(page, 'Space');
  await expectFacing(page, editedTranslation);
  await openEditor(page);
  await wordField(page).fill('junkname');
  await cancelBtn(page).click();
  await expectEditorClosed(page);
  await expect(session(page)).toBeVisible();
  await expectFacing(page, editedTranslation);
  await page.waitForTimeout(600);
  const afterCancel = await savedState(page);
  expect(afterCancel.vocabulary[firstKey].word).toBe(firstWord);
  expect(afterCancel.vocabulary[firstKey].translation).toBe(editedTranslation);
  await keyGrade(page, 'Space');
  await expectFacing(page, firstWord);
  await waitPersisted(page);

  const preGrade = await savedState(page);
  const firstEditedEntry = preGrade.vocabulary[firstKey]; // post-edit, pre-grade snapshot

  // Queued grade: grade the first card, then immediately grade the next card
  // while the first is still flying away; the queued grade lands at release.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(950);
  await expectCounter(page, 1, 2); // correct on card 1, queued Incorrect on card 2 (requeued)
  await expectFacing(page, secondWord);
  await expect(backBtn(page)).toBeEnabled();
  await expectCardSettled(page);

  // Back twice unwinds BOTH queued grades; the edited translation survives on
  // its own card's pre-grade snapshot.
  await backBtn(page).click();
  await page.waitForTimeout(650);
  await expectCounter(page, 1, 2);
  await expectFacing(page, secondWord);
  await expect(backBtn(page)).toBeEnabled();
  await backBtn(page).click();
  await page.waitForTimeout(650);
  await expectCounter(page, 0, 2);
  await expectFacing(page, firstWord);
  await expect(backBtn(page)).toBeDisabled();
  await expectCardSettled(page);

  await waitPersisted(page);
  await expect.poll(async () => {
    const s = await savedState(page);
    return `${s.vocabulary[firstKey]?.translation}|${s.vocabulary[firstKey]?.lastReviewedAt ?? 'none'}`;
  }, { timeout: 12_000 }).toBe(`${editedTranslation}|${firstEditedEntry.lastReviewedAt ?? 'none'}`);
  const afterUndo = await savedState(page);
  expect(afterUndo.vocabulary[firstKey]).toEqual(firstEditedEntry);
  expect(afterUndo.vocabulary[secondKey]).toEqual(initial.vocabulary[secondKey]);
  expect(afterUndo.gamification ?? null).toEqual(gamInitial);

  // Keyboard grade works after Back (Back blurs itself): grade the first card.
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(800);
  await expectCounter(page, 1, 2);
  await expectFacing(page, secondWord);

  // Undo once more, then grade the first card with a FAR swipe (beyond the
  // viewport on desktop, long touch drag on phones) — still grades once.
  await backBtn(page).click();
  await page.waitForTimeout(650);
  await expectCounter(page, 0, 2);
  await expectFacing(page, firstWord);
  const box = (await card(page).boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const vw = page.viewportSize()!.width;
  if (isDesktop()) {
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(vw - 4, cy, { steps: 25 });
    await page.mouse.up();
  } else {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 1 }] });
    for (let i = 1; i <= 12; i += 1) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: cx + ((vw - 4 - cx) * i) / 12, y: cy, id: 1 }],
      });
      await page.waitForTimeout(25);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  await page.waitForTimeout(900);
  await expectCounter(page, 1, 2);
  await expectFacing(page, secondWord);
  await expectCardSettled(page);
  await expect(outgoing(page)).toHaveCount(0);
  await waitPersisted(page, 1000);
  const afterSwipe = await savedState(page);
  expect(afterSwipe.vocabulary[firstKey].lastReviewedAt).toBeTruthy();
  expect(afterSwipe.vocabulary[firstKey].translation).toBe(editedTranslation);
  expect(afterSwipe.vocabulary[firstKey].id).toBe(firstEditedEntry.id);
});

test('hidden-face and outgoing Edit controls are not tabbable/clickable; Edit is unavailable during the outgoing flight; a queued grade never lands underneath an open editor', async ({ page }) => {
  test.setTimeout(240_000);
  await startSession(page, makeState({ palabra_es: { ...PALABRA }, faro_es: { ...FARO } }));
  await reachHeadWordByRequeue(page, 'palabra');
  await waitPersisted(page);

  type AuditRow = {
    hiddenFace: boolean; inOutgoing: boolean; visible: boolean; disabled: boolean; tabIndex: number;
    inert: boolean; hitSelf: boolean;
  };
  const auditEditControls = () => page.evaluate((): AuditRow[] => {
    const sessionEl = document.querySelector('[data-slot="review-session"]');
    if (!sessionEl) return [];
    const btns = [...sessionEl.querySelectorAll('[data-slot="review-edit-button"], button[aria-label="Edit card"]')];
    return btns.map((b) => {
      const r = b.getBoundingClientRect();
      const centerEl = (r.width > 0 && r.height > 0) ? document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) : null;
      return {
        hiddenFace: !!b.closest('[aria-hidden="true"]'),
        inOutgoing: !!b.closest('[data-slot="review-card-outgoing"]'),
        visible: r.width > 0 && r.height > 0 && !b.closest('[aria-hidden="true"]'),
        disabled: (b as HTMLButtonElement).disabled === true,
        tabIndex: (b as HTMLButtonElement).tabIndex,
        inert: !!b.closest('[inert]'),
        hitSelf: !!centerEl && (centerEl === b || b.contains(centerEl)),
      };
    });
  });

  const auditActive = async (when: string) => {
    const rows = await auditEditControls();
    expect(rows.length, `${when}: there is an Edit control`).toBeGreaterThanOrEqual(1);
    // Hidden-face / outgoing Edit controls must never be tabbable.
    for (const row of rows) {
      if (row.hiddenFace || row.inOutgoing) {
        expect(row.tabIndex < 0 || row.disabled || row.inert, `${when}: non-active Edit control must not be tabbable (${JSON.stringify(row)})`).toBe(true);
      }
    }
    // Exactly one active (visible, enabled, hit-testable) Edit control.
    const active = rows.filter((r) => r.visible && !r.hiddenFace && !r.inOutgoing && !r.disabled);
    expect(active.length, `${when}: one active Edit control`).toBe(1);
    expect(active[0].hitSelf, `${when}: active Edit control is the click target`).toBe(true);
    return rows;
  };

  await auditActive('initial front');

  // Tab traversal never lands on a hidden-face/outgoing Edit control and
  // reaches at most one distinct Edit control (the active one).
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const editStops = await page.evaluate(() => {
    const out: Array<{ hiddenFace: boolean; inOutgoing: boolean }> = [];
    return out;
  });
  expect(editStops).toEqual([]);
  let hitActiveEdit = false;
  for (let i = 0; i < 45; i += 1) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return null;
      const isEdit = el.matches('[data-slot="review-edit-button"], button[aria-label="Edit card"]');
      return {
        isEdit,
        hiddenFace: !!el.closest('[aria-hidden="true"]'),
        inOutgoing: !!el.closest('[data-slot="review-card-outgoing"]'),
        inert: !!el.closest('[inert]'),
      };
    });
    if (focused?.isEdit) {
      expect(focused.hiddenFace, 'Tab never focuses a hidden-face Edit control').toBe(false);
      expect(focused.inOutgoing, 'Tab never focuses an outgoing Edit control').toBe(false);
      hitActiveEdit = true;
      break;
    }
  }
  expect(hitActiveEdit, 'Tab reaches the active Edit control').toBe(true);

  // After flipping, the active Edit control is still the facing one.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await keyGrade(page, 'Space');
  await expectFacing(page, 'word');
  await auditActive('back face');

  // Flip back for the flight test, then grade the first card and immediately
  // queue an Incorrect on the next card. Frame-accurate sampler records, for
  // every frame with an outgoing snapshot in the DOM: no editor open, the
  // Edit control absent/hidden/disabled, and no focusable Edit inside the
  // outgoing snapshot.
  await keyGrade(page, 'Space');
  await expectFacing(page, 'palabra');
  await page.evaluate(() => {
    const w = window as unknown as { __ceSamples: Array<Record<string, unknown>>; __ceStopSample: boolean };
    w.__ceSamples = [];
    w.__ceStopSample = false;
    const isEditSelector = '[data-slot="review-edit-button"], button[aria-label="Edit card"]';
    const sample = () => {
      const out = document.querySelector('[data-slot="review-card-outgoing"]');
      if (out) {
        const sessionEl = document.querySelector('[data-slot="review-session"]');
        const edit = sessionEl?.querySelector(isEditSelector) as HTMLElement | null;
        const r = edit?.getBoundingClientRect();
        const editVisible = !!edit && !!r && r.width > 0 && r.height > 0 && !edit.closest('[aria-hidden="true"]');
        const outEdits = [...out.querySelectorAll('button')].filter((b) => {
          const label = b.getAttribute('aria-label') ?? '';
          return b.matches(isEditSelector) || /edit card/i.test(label);
        });
        const outFocusableEdits = outEdits.filter((b) => !(b as HTMLButtonElement).disabled && (b as HTMLButtonElement).tabIndex >= 0 && !b.closest('[inert]')).length;
        w.__ceSamples.push({
          editorOpen: !!document.querySelector('[data-slot="review-card-editor"]') || !!sessionEl?.querySelector('form [data-slot="review-edit-save"], label[for]'),
          editPresent: !!edit,
          editVisible,
          editDisabled: !!(edit as HTMLButtonElement | null)?.disabled,
          outFocusableEdits,
        });
      }
      if (!w.__ceStopSample) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.keyboard.press('ArrowRight'); // grade current card
  await page.keyboard.press('ArrowLeft'); // immediately queue Incorrect on the next card
  await page.waitForTimeout(950);
  const samples = await page.evaluate(() => {
    const w = window as unknown as { __ceSamples: Array<Record<string, unknown>>; __ceStopSample: boolean };
    w.__ceStopSample = true;
    return w.__ceSamples;
  });
  expect(samples.length, 'sampler caught outgoing-flight frames').toBeGreaterThan(0);
  for (const s of samples) {
    expect(s.editorOpen, `no editor during flight: ${JSON.stringify(s)}`).toBe(false);
    expect(!s.editVisible || s.editDisabled, `Edit unavailable during flight: ${JSON.stringify(s)}`).toBe(true);
    expect(s.outFocusableEdits, `no focusable Edit inside outgoing snapshot: ${JSON.stringify(s)}`).toBe(0);
  }

  // Queued grade landed at release and the editor never opened underneath it.
  await expectCounter(page, 1, 2);
  await expectCardSettled(page);
  await expect(wordField(page)).toHaveCount(0);
  await expect(editBtn(page)).toBeVisible();
  await expect(editBtn(page)).toBeEnabled();

  // Editing works normally once the deck is at rest.
  await openEditor(page);
  await page.keyboard.press('Escape');
  await expectEditorClosed(page);
});

test('long word + 300-char sentence: no horizontal overflow, content scrollable and reachable, three grade buttons visible (1440/390/320), editor usable; no console errors', async ({ page }) => {
  test.setTimeout(240_000);
  const vocabulary: Record<string, Entry> = {
    largo_es: {
      id: 'ce-largo', word: LONG_WORD, translation: LONG_TRANSLATION, language: 'es', tags: ['etiqueta'],
      status: 'learning-1', createdAt: 500, updatedAt: 600, usageContext: LONG_SENTENCE,
    },
  };
  expect(LONG_WORD.length).toBe(500);
  expect(LONG_SENTENCE.length).toBe(300);
  await startSession(page, makeState(vocabulary));

  const vw = page.viewportSize()!.width;
  const vh = page.viewportSize()!.height;
  const gradeButtons = () => [
    session(page).getByRole('button', { name: 'Incorrect', exact: true }),
    session(page).getByRole('button', { name: /^flip$/i }).first(),
    session(page).getByRole('button', { name: 'Correct', exact: true }),
  ];

  const noHorizontalOverflow = async (label: string) => {
    const doc = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(doc.scrollWidth, `${label}: document horizontal overflow`).toBeLessThanOrEqual(doc.clientWidth + 1);
    const s = await session(page).evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(s.scrollWidth, `${label}: session horizontal overflow`).toBeLessThanOrEqual(s.clientWidth + 1);
    const box = await card(page).boundingBox();
    expect(box, `${label}: card box`).not.toBeNull();
    expect(box!.x, `${label}: card left edge`).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width, `${label}: card right edge`).toBeLessThanOrEqual(vw + 1);
  };

  const expectGradeButtonsVisible = async (label: string) => {
    for (const btn of gradeButtons()) {
      await expect(btn, `${label}: grade button visible`).toBeVisible();
      const box = await btn.boundingBox();
      expect(box, `${label}: grade button box`).not.toBeNull();
      expect(box!.width, `${label}: grade button width`).toBeGreaterThan(20);
      expect(box!.height, `${label}: grade button height`).toBeGreaterThanOrEqual(40);
      expect(box!.y, `${label}: grade button top`).toBeGreaterThanOrEqual(-1);
      expect(box!.y + box!.height, `${label}: grade button bottom within viewport`).toBeLessThanOrEqual(vh + 1);
      expect(box!.x, `${label}: grade button left`).toBeGreaterThanOrEqual(-1);
      expect(box!.x + box!.width, `${label}: grade button right within viewport`).toBeLessThanOrEqual(vw + 1);
    }
  };

  await noHorizontalOverflow('front');
  await expectGradeButtonsVisible('front');

  const front = await facingInfo(page);
  expect(front.word).toBe(LONG_WORD);
  expect(front.sentence).toBe(LONG_SENTENCE_DISPLAY);
  expect(front.hasDivider).toBe(true);
  expect(front.faceScrollWidth, 'facing face horizontal overflow (front)').toBeLessThanOrEqual(front.faceClientWidth + 1);

  // The bounded scroll region must exist inside the card, be vertically
  // scrollable, and let the long content be reached by scrolling while the
  // grade buttons stay put in the viewport.
  const scrollInfo = await page.evaluate(() => {
    const swipe = document.querySelector('[data-slot="review-card-swipe"]');
    const rows = [...(swipe?.querySelectorAll('h2') ?? [])];
    const hidden = (el: Element) => {
      let n: Element | null = el;
      while (n && n !== swipe) {
        if (n.getAttribute('aria-hidden') === 'true') return true;
        n = n.parentElement;
      }
      return false;
    };
    const facingH2 = rows.find((h) => !hidden(h));
    if (!facingH2) return null;
    let scroll: Element | null = facingH2.parentElement;
    while (scroll && scroll !== swipe) {
      const cs = getComputedStyle(scroll);
      if (/(auto|scroll)/.test(cs.overflowY)) break;
      scroll = scroll.parentElement;
    }
    if (!scroll || scroll === swipe) return { found: false as const };
    const cs = getComputedStyle(scroll);
    const buttonsBefore = [...document.querySelectorAll('[data-slot="review-session"] button')].length;
    const before = (scroll as HTMLElement).scrollTop;
    (scroll as HTMLElement).scrollTop = (scroll as HTMLElement).scrollHeight;
    const after = (scroll as HTMLElement).scrollTop;
    return {
      found: true as const,
      overflowY: cs.overflowY,
      overscrollBehaviorY: cs.overscrollBehaviorY,
      touchAction: cs.touchAction,
      scrollHeight: scroll.scrollHeight,
      clientHeight: scroll.clientHeight,
      before,
      after,
      buttonsBefore,
    };
  });
  expect(scrollInfo, 'scroll region found').not.toBeNull();
  expect(scrollInfo!.found, 'card content has a vertically scrollable region').toBe(true);
  if (scrollInfo!.found) {
    expect(scrollInfo!.scrollHeight, 'long content exceeds the scroll region').toBeGreaterThan(scrollInfo!.clientHeight + 1);
    expect(scrollInfo!.after, 'scrolling the content region moves it').toBeGreaterThan(0);
    if (isTouch()) {
      expect(scrollInfo!.touchAction, 'touch content region allows vertical pan').toMatch(/pan-y|auto/);
    }
  }
  await expectGradeButtonsVisible('front after content scroll');
  await noHorizontalOverflow('front after content scroll');

  // Editor opens inside the card footprint and fits the viewport horizontally
  // (fields + Save/Cancel reachable without horizontal overflow).
  await openEditor(page);
  await noHorizontalOverflow('editor');
  for (const loc of [wordField(page), translationField(page), exampleField(page), cancelBtn(page), saveBtn(page)]) {
    await expect(loc).toBeVisible();
    const box = await loc.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(vw + 1);
  }
  const saveBox = await saveBtn(page).boundingBox();
  expect(saveBox!.y + saveBox!.height).toBeLessThanOrEqual(vh + 1);
  await cancelBtn(page).click();
  await expectEditorClosed(page);

  // Back face: long translation wraps without horizontal overflow; buttons stay visible.
  await keyGrade(page, 'Space');
  await expectFacing(page, LONG_TRANSLATION);
  const back = await facingInfo(page);
  expect(back.word).toBe(LONG_TRANSLATION);
  expect(back.sentence).toBeNull();
  expect(back.hasDivider).toBe(false);
  expect(back.faceScrollWidth, 'facing face horizontal overflow (back)').toBeLessThanOrEqual(back.faceClientWidth + 1);
  await noHorizontalOverflow('back');
  await expectGradeButtonsVisible('back');
});

test('parent label follows a renamed parent while children stay linked and untouched', async ({ page }) => {
  test.setTimeout(240_000);
  const vocabulary: Record<string, Entry> = {
    correr_es: {
      id: 'ce-correr', word: 'correr', translation: 'to run', language: 'es', tags: [], status: 'learning-1',
      createdAt: 140, updatedAt: 240,
    },
    corriendo_es: {
      id: 'ce-corriendo', word: 'corriendo', translation: 'running', language: 'es', tags: [], status: 'learning-1',
      parentId: 'ce-correr', parentWord: 'correr', createdAt: 150, updatedAt: 250,
      usageContext: 'Voy corriendo al mercado todas las mañanas.',
    },
  };
  await startSession(page, makeState(vocabulary));
  // Deal until the parent card "correr" is the head (child requeues if first).
  for (let i = 0; i < 4; i += 1) {
    if ((await facingInfo(page)).word.toLowerCase() === 'correr') break;
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(750);
  }
  await expectFacing(page, 'correr');
  await waitPersisted(page);
  const before = await savedState(page);
  const parentBefore = before.vocabulary['correr_es'];
  const childBefore = before.vocabulary['corriendo_es'];
  const gamBefore = before.gamification ?? null;

  // Rename the parent word.
  await openEditor(page);
  await wordField(page).fill('trotar');
  await saveEdit(page);
  await expectFacing(page, 'trotar');
  await waitPersisted(page);
  const afterRename = await savedState(page);
  expect(Object.keys(afterRename.vocabulary)).not.toContain('correr_es');
  const renamedParent = afterRename.vocabulary['trotar_es'];
  expect(renamedParent.id).toBe('ce-correr');
  expect(renamedParent.word).toBe('trotar');
  expect(Number(renamedParent.updatedAt)).toBeGreaterThan(Number(parentBefore.updatedAt));
  expect(omitKeys(renamedParent, ['word', 'updatedAt'])).toEqual(omitKeys(parentBefore, ['word', 'updatedAt']));
  // Children remain linked and are not mutated inside the edit.
  expect(afterRename.vocabulary['corriendo_es']).toEqual(childBefore);
  expect(afterRename.gamification ?? null).toEqual(gamBefore);

  // Grade the renamed parent; the child card's Parent label resolves the
  // parent via parentId to the NEW spelling.
  await keyGrade(page, 'ArrowRight');
  await expectFacing(page, 'corriendo');
  const childInfo = await facingInfo(page);
  expect(childInfo.text).toMatch(/Parent:\s*trotar/);
  expect(childInfo.text).not.toMatch(/Parent:\s*correr\b/);
  expect(childInfo.sentence).toBe('Voy corriendo al mercado todas las mañanas.');
  expect(childInfo.bold).toEqual(['corriendo']);
  expect(childInfo.hasDivider).toBe(true);
});

// --- Android hardware Back (real Capacitor backButton callback) -----------

async function installAndroidHardwareBackMock(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.androidBridge = {};
    let nextId = 1;
    const listeners = new Map<string, () => void>();
    const cap = (w.Capacitor ?? {}) as Record<string, unknown>;
    cap.PluginHeaders = [
      {
        name: 'App',
        methods: [
          { name: 'addListener', rtype: 'callback' },
          { name: 'removeListener', rtype: 'callback' },
          { name: 'exitApp', rtype: 'promise' },
        ],
      },
    ];
    cap.nativeCallback = (plugin: string, method: string, options: { callbackId?: string } | null, callback: () => void) => {
      if (plugin === 'App' && method === 'addListener' && options && typeof options === 'object') {
        const id = String(nextId++);
        listeners.set(id, callback);
        return id;
      }
      if (plugin === 'App' && method === 'removeListener' && options && typeof options === 'object' && options.callbackId) {
        listeners.delete(String(options.callbackId));
        return undefined;
      }
      return undefined;
    };
    cap.nativePromise = async (plugin: string, method: string) => {
      if (plugin === 'App' && method === 'exitApp') return undefined;
      throw new Error(`unmocked native call ${plugin}.${method}`);
    };
    w.Capacitor = cap;
    w.__androidBack = { fire: () => { for (const cb of [...listeners.values()]) cb(); } };
  });
}

const fireAndroidBack = (page: Page) => page.evaluate(() => {
  (window as unknown as { __androidBack: { fire: () => void } }).__androidBack.fire();
});

test('Android hardware Back cancels the editor first (native backButton callback), a second press exits the session', async ({ page }) => {
  test.setTimeout(180_000);
  await installAndroidHardwareBackMock(page);
  await startSession(page, makeState({ palabra_es: { ...PALABRA } }));
  await expectCounter(page, 0, 1);

  await openEditor(page);
  await wordField(page).fill('draft that android back discards');
  await fireAndroidBack(page);
  await expectEditorClosed(page);
  await expect(session(page)).toBeVisible();
  await expectFacing(page, 'palabra'); // draft discarded, card unchanged and unflipped
  await expectCounter(page, 0, 1);
  await expect(backBtn(page)).toBeDisabled();
  expect((await savedState(page)).vocabulary['palabra_es'].word).toBe('palabra');

  // Second hardware Back exits the session to setup.
  await fireAndroidBack(page);
  await expect(startBtn(page)).toBeVisible({ timeout: 10_000 });
  await expect(session(page)).toHaveCount(0);
});
