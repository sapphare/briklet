import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * bai13-selection — explicit reader selection → AI card review (§23/§31).
 *
 * Synthetic session key + mocked provider. Asserts: selection alone sends
 * nothing, the dialog preview is editable and bounded in the text's language,
 * the outgoing payload carries exactly the edited preview, Cancel sends and
 * saves nothing, and saving cards leaves the reading position untouched.
 */

const KEY = 'sk-or-v1-0123456789abcdef0123456789abcdef';
const CHAT_URL = '**/api/v1/chat/completions';

const plainContent = Array.from({ length: 70 }, (_, index) => `Sentence ${index + 1} alpha beta gamma delta epsilon zeta eta theta.`).join(' ');

const state = (texts: unknown[], progress: Record<string, unknown>) => ({
  schemaVersion: 8,
  settings: {
    uiLocale: 'en',
    homeLanguage: 'en',
    ai: {
      enabled: true,
      mode: 'own-key',
      provider: 'openrouter',
      openRouterModel: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      anthropicModel: 'claude-sonnet-4-5',
      translationTarget: 'en',
    },
    fontSize: 18,
    lineHeight: 1.6,
    useBookFont: true,
    readerMode: 'scrolled',
    doubleTapAction: 'ignore',
    sidebarCollapsed: false,
    hideParentWords: false,
    gamification: { enabled: false },
  },
  languages: [{ id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' }],
  texts,
  vocabulary: {},
  readingProgress: progress,
});

const plainText = {
  id: 'selection-flat',
  title: 'Selection Flat',
  content: plainContent,
  language: 'en',
  createdAt: 1,
  updatedAt: 1,
};

const bookText = {
  id: 'selection-book',
  title: 'Selection Book',
  content: 'Alpha beta gamma delta.',
  language: 'en',
  format: 'epub',
  chapters: [
    { id: 'c1', title: 'First Chapter', html: '<p>Alpha beta gamma delta one.</p><p>Epsilon zeta eta theta.</p>' },
    { id: 'c2', title: 'Second Chapter', html: '<p>Kappa lambda mu nu xi omicron.</p><p>Pi rho sigma tau upsilon.</p>' },
  ],
  createdAt: 2,
  updatedAt: 2,
};

/**
 * Punctuation fixture for source fidelity: inline emphasis, smart quotes,
 * an em dash, semicolon/question mark, a visually hidden span between two
 * selected words, and a paragraph boundary inside the range.
 * Selecting from "Kappa" to "sigma" must reproduce exactly this prose.
 */
const PUNCTUATED_SHORT = 'Kappa, “lambda” — mu; nu xi? Omicron';

const punctuatedBook = {
  id: 'selection-punctuated',
  title: 'Punctuated Selection',
  content: 'Kappa lambda mu.',
  language: 'en',
  format: 'epub',
  chapters: [
    { id: 'p1', title: 'Opening', html: '<p>Prelude alpha beta.</p>' },
    {
      id: 'p2',
      title: 'Second Chapter',
      html: '<p>Before <em>Kappa</em>, “lambda” — mu; nu xi? Omicron.</p>'
        + '<p>Visible <span style="display:none">SECRET HIDDEN</span>bridge: <strong>sigma</strong>, tau.</p>'
        + '<p>Afterward, pi rho.</p>',
    },
  ],
  createdAt: 3,
  updatedAt: 3,
};

function completion(content: string) {
  return JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] });
}

const cardsPayload = (word: string) => completion(JSON.stringify({
  cards: [{ word, translation: 'a selected word' }],
}));

async function bootReader(page: Page, data: ReturnType<typeof state>, title: string) {
  await page.addInitScript(({ saved, key }) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(saved));
    localStorage.setItem('briklet-theme', 'light');
    sessionStorage.setItem('briklet_ai_key_openrouter', key);
  }, { saved: data, key: KEY });
  await page.goto('/');
  const width = page.viewportSize()?.width ?? 1280;
  if (width < 768) await page.locator('nav.app-bottom-bar').getByRole('button').nth(1).click();
  else await page.locator('aside').getByRole('button', { name: 'Library' }).click();
  const card = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: title });
  await card.getByRole('button', { name: `Open book: ${title}` }).click();
  await expect(page.locator('span[data-start], span[data-word]').first()).toBeVisible();
}

async function dragAcross(page: Page, selector: string) {
  // :visible only means a non-empty box; after restoring a saved scroll
  // position the first DOM words can sit above the viewport or under the
  // overlay chrome. Pick spans whose boxes are inside the safe reading area.
  const boxes = await page.evaluate((sel) => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(sel));
    return nodes
      .map(node => {
        const rect = node.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      })
      .filter(box => box.width > 2 && box.height > 4
        && box.y > 90 && box.y + box.height < window.innerHeight - 90
        && box.x > 40 && box.x + box.width < window.innerWidth - 10);
  }, selector);
  if (boxes.length < 4) throw new Error(`only ${boxes.length} in-viewport spans for ${selector}`);
  const from = boxes[0];
  const to = boxes[3];
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
}

/** Drag from the first span whose word is `fromWord` to a later `toWord`. */
async function dragBetweenWords(page: Page, fromWord: string, toWord: string) {
  const points = await page.evaluate(({ from, to }) => {
    const spans = Array.from(document.querySelectorAll<HTMLElement>('span[data-word]'));
    const start = spans.findIndex(span => span.dataset.word === from.toLowerCase());
    const end = spans.findIndex((span, index) => index > start && span.dataset.word === to.toLowerCase());
    if (start < 0 || end < 0) throw new Error(`word span not found: ${from} -> ${to}`);
    // Keep the drag start clear of the reader chrome overlay.
    spans[start].scrollIntoView({ block: 'center' });
    const a = spans[start].getBoundingClientRect();
    const b = spans[end].getBoundingClientRect();
    // Native (Copy Mode) ranges start/end at the press/release point, so
    // anchor inside the edge runs rather than their centres; the unified
    // run-based selection resolves the same runs either way.
    return {
      from: { x: a.x + 1, y: a.y + a.height / 2 },
      to: { x: b.x + b.width - 1, y: b.y + b.height / 2 },
    };
  }, { from: fromWord, to: toWord });
  if (points.from.y < 0 || points.to.y > (page.viewportSize()?.height ?? 900)) {
    throw new Error(`word drag outside viewport: ${JSON.stringify(points)}`);
  }
  await page.mouse.move(points.from.x, points.from.y);
  await page.mouse.down();
  await page.mouse.move(points.to.x, points.to.y, { steps: 12 });
  await page.mouse.up();
}


function storedState(page: Page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}'));
}

async function anchorOf(page: Page, textId: string) {
  return page.evaluate((id) => {
    const saved = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return saved.readingProgress?.[id]?.anchor ?? null;
  }, textId);
}

test('plain: selection opens an editable preview, sends only on Generate, saves without moving the reader', async ({ page }) => {
  const anchor = plainContent.indexOf('Sentence 30');
  const data = state([plainText], { 'selection-flat': { chapterIndex: -1, scrollTop: 0, anchor, updatedAt: Date.now() } });
  const posted: string[] = [];
  // The selected words depend on the restored scroll position; the mock card
  // word is chosen from the actual preview after it opens.
  let cardWord = 'alpha';
  await bootReader(page, data, 'Selection Flat');
  await page.route(CHAT_URL, async (route: Route) => {
    posted.push(route.request().postData() ?? '');
    await route.fulfill({ status: 200, contentType: 'application/json', body: cardsPayload(cardWord) });
  });
  await page.waitForTimeout(500);
  const before = await anchorOf(page, 'selection-flat');

  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Enter copy mode' }).click();
  await dragAcross(page, 'span[data-start]');
  await expect(page.getByRole('button', { name: 'Create cards from selected text' })).toBeVisible();
  expect(posted).toEqual([]);

  await page.getByRole('button', { name: 'Create cards from selected text' }).click();
  const dialog = page.getByRole('dialog').last();
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('button', { name: 'Selected passage' })).toHaveAttribute('aria-pressed', 'true');
  const preview = page.locator('#cards-selection');
  await expect(preview).toBeVisible();
  const previewText = await preview.inputValue();
  expect(previewText.length).toBeGreaterThan(8);
  expect(previewText).toContain(' ');
  expect(posted).toEqual([]);

  // The preview is editable in the text's language and bounded.
  await preview.fill(`${previewText} Edited.`);
  await expect(page.locator('#cards-language')).toContainText('English');
  const edited = await preview.inputValue();
  cardWord = edited.split(/\s+/).map(part => part.replace(/[^\p{L}]/gu, '')).find(Boolean) ?? cardWord;

  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect.poll(() => posted.length).toBe(1);
  const request = posted[0];
  expect(request).toContain(`Passage: ${edited}`);
  expect(request).toContain('Words in: en');
  expect(request).toContain('Translations in: en');

  const include = page.getByRole('checkbox', { name: `Include ${cardWord}`, exact: true });
  await expect(include).toBeChecked();
  await expect(page.getByText('In passage').first()).toBeVisible();
  await page.getByRole('button', { name: 'Save 1 cards', exact: true }).click();
  await page.getByRole('button', { name: 'Save 1 cards', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await expect.poll(async () => (await storedState(page)).vocabulary?.[`${cardWord.toLocaleLowerCase('en')}_en`]?.translation).toBe('a selected word');
  const after = await anchorOf(page, 'selection-flat');
  expect(after).toBe(before);
});

test('plain: cancel during generation closes the dialog and saves nothing', async ({ page }) => {
  const data = state([plainText], { 'selection-flat': { chapterIndex: -1, scrollTop: 0, anchor: 0, updatedAt: Date.now() } });
  const posted: string[] = [];
  await bootReader(page, data, 'Selection Flat');
  await page.route(CHAT_URL, async (route: Route) => {
    posted.push(route.request().postData() ?? '');
    await new Promise(resolve => setTimeout(resolve, 900));
    await route.fulfill({ status: 200, contentType: 'application/json', body: cardsPayload('alpha') }).catch(() => undefined);
  });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Enter copy mode' }).click();
  await dragAcross(page, 'span[data-start]');
  await page.getByRole('button', { name: 'Create cards from selected text' }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.getByText('Drafting cards…')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.waitForTimeout(1200);
  expect((await storedState(page)).vocabulary).toEqual({});
  expect(posted.length).toBe(1);
});

test('chaptered: selection text keeps punctuation, inline markup, paragraphs and skips hidden copy', async ({ page }) => {
  const data = state([punctuatedBook], {
    'selection-punctuated': { chapterIndex: 1, scrollTop: 0, anchor: 0, updatedAt: Date.now() },
  });
  const posted: string[] = [];
  await bootReader(page, data, 'Punctuated Selection');
  await page.route(CHAT_URL, async (route: Route) => {
    posted.push(route.request().postData() ?? '');
    await route.fulfill({ status: 200, contentType: 'application/json', body: cardsPayload('kappa') });
  });
  await page.waitForTimeout(400);

  // Batch A: Annotate lives on the Copy Mode bar (native selection). The
  // annotation still receives the selected words joined as before, without
  // punctuation or hidden copy, so phrase keys do not change.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Enter copy mode' }).click();
  await dragBetweenWords(page, 'kappa', 'omicron');
  const copyActions = page.locator('[data-slot="reader-native-selection-actions"]');
  await expect(copyActions).toBeVisible();
  await copyActions.getByRole('button', { name: 'Annotate selected text' }).click();
  const annotateDialog = page.getByRole('dialog').last();
  // Batch A: Copy Annotate of a multi-word passage opens expression mode
  // with the raw visible prose in the editable Expression field (the old
  // space-joined words-only title is retired); hidden copy stays out.
  const expressionInput = annotateDialog.locator('[data-slot="dialogs-expression-input"]');
  await expect(expressionInput).toBeVisible();
  const expressionValue = await expressionInput.inputValue();
  expect(expressionValue).toContain('Kappa');
  expect(expressionValue).toContain('Omicron');
  expect(expressionValue).not.toContain('SECRET');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // That Escape also leaves Copy Mode (banner gone); a second Escape would
  // leave the reader entirely, so assert the banner instead of clicking out.
  await expect(page.locator('[data-slot="copy-mode-banner"]')).toHaveCount(0);

  // Outside Copy Mode the same drag now opens the unified selection bar.
  // Batch A (§1.4 block clamp): the drag end clamps to Kappa's paragraph,
  // so the preview is the first block only — the old cross-paragraph
  // expectation (PUNCTUATED_EXPECTED) is superseded by the block rule.
  const actions = page.locator('[data-slot="word-selection-bar"]');
  await dragBetweenWords(page, 'kappa', 'sigma');
  await expect(actions).toBeVisible();
  await actions.getByRole('button', { name: 'Create cards from selected text' }).click();

  const preview = page.locator('#cards-selection');
  await expect(preview).toBeVisible();
  await expect(preview).toHaveValue(PUNCTUATED_SHORT);
  const previewText = await preview.inputValue();
  expect(previewText).not.toContain('SECRET');
  expect(previewText).not.toContain('HIDDEN');
  expect(previewText).not.toContain('Before ');
  expect(previewText).not.toContain('tau.');
  expect(posted).toEqual([]);

  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect.poll(() => posted.length).toBe(1);
  const prompt = JSON.parse(posted[0]).messages.find((message: { role: string }) => message.role === 'user').content as string;
  expect(prompt).toContain(`Passage: ${PUNCTUATED_SHORT}`);
  expect(prompt).not.toContain('SECRET HIDDEN');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Same-block selection in the paragraph carrying the hidden span: exact
  // prose with the display:none copy filtered, replacing the preview
  // (the F15 different-selection-replaces-preview intent, block-scoped).
  // The cancelled dialog kept the old selection (§1.5), which would anchor
  // the next drag — clear it explicitly first.
  await actions.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(actions).toBeHidden();
  await dragBetweenWords(page, 'visible', 'sigma');
  await expect(actions).toBeVisible();
  await actions.getByRole('button', { name: 'Create cards from selected text' }).click();
  await expect(page.locator('#cards-selection')).toHaveValue('Visible bridge: sigma');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('chaptered: drag selection opens actions, preview carries the chapter, save keeps chapter and anchor', async ({ page }) => {
  const data = state([bookText], { 'selection-book': { chapterIndex: 1, scrollTop: 0, anchor: 0, updatedAt: Date.now() } });
  const posted: string[] = [];
  await bootReader(page, data, 'Selection Book');
  await page.route(CHAT_URL, async (route: Route) => {
    posted.push(route.request().postData() ?? '');
    await route.fulfill({ status: 200, contentType: 'application/json', body: cardsPayload('kappa') });
  });
  await page.waitForTimeout(400);
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}').readingProgress?.['selection-book']);

  // Batch A: a chaptered drag now opens the unified selection bar (the old
  // three-icon chapter menu is retired); Annotate remains on the Copy Mode
  // bar (covered above + flat tests).
  await dragAcross(page, 'span[data-word]');
  const actions = page.locator('[data-slot="word-selection-bar"]');
  await expect(actions).toBeVisible();
  await page.waitForTimeout(350); // let the bar entrance settle before measuring
  const box = (await actions.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(-16);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 16);
  const docOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(docOverflow).toBeLessThanOrEqual(1);
  expect(posted).toEqual([]);

  await expect(actions.getByRole('button', { name: 'Translate' })).toBeVisible();
  await expect(actions.getByRole('button', { name: 'Save expression' })).toBeVisible();
  await actions.getByRole('button', { name: 'Create cards from selected text' }).click();
  await expect(page.getByText(/Selected in Selection Book · Second Chapter/)).toBeVisible();
  const preview = page.locator('#cards-selection');
  const previewText = await preview.inputValue();
  expect(previewText.length).toBeGreaterThan(4);
  expect(posted).toEqual([]);

  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0]).toContain(`Passage: ${previewText}`);
  expect(posted[0]).toContain('Words in: en');

  await page.getByRole('button', { name: 'Save 1 cards', exact: true }).click();
  await page.getByRole('button', { name: 'Save 1 cards', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(async () => (await storedState(page)).vocabulary?.kappa_en?.translation).toBe('a selected word');

  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}').readingProgress?.['selection-book']);
  expect(after?.chapterIndex).toBe(1);
  expect(after?.anchor).toBe(before?.anchor);
});
