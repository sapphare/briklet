import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * bai13-touch — explicit passage selection for touch-only readers.
 *
 * All page interactions below use real emulated touch (locator.tap /
 * touchscreen.tap / CDP touch events), never page.mouse. The tests verify that
 * touch drag stays a reading gesture, the explicit two-tap mode opens the same
 * reviewed card preview with exact prose, nothing is sent before Generate,
 * and Cancel saves nothing.
 */

const KEY = 'sk-or-v1-0123456789abcdef0123456789abcdef';
const CHAT_URL = '**/api/v1/chat/completions';

// This spec is deliberately touch-only; a desktop run has no touch input.
test.skip(({ hasTouch }) => !hasTouch, 'touch-only selection spec');

const plainContent = 'The quick brown fox, “jumps” — over the lazy dog. Punctuation matters, doesn’t it? '
  + 'Second sentence: alpha beta gamma; delta epsilon zeta. Third sentence follows with more words to drag across. '
  + 'Fourth sentence gives the page enough lines for a stable touch gesture on a narrow phone.';

// (The pre-Batch-A cross-paragraph expectation is superseded by the §1.4
// block clamp; see PUNCTUATED_SHORT below.)
// Batch A (§1.4 block clamp): tapping into the next paragraph clamps to
// the anchor block's last run, so the two-tap passage ends at `Omicron`.
const PUNCTUATED_SHORT = 'Kappa, “lambda” — mu; nu xi? Omicron';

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
  id: 'touch-flat',
  title: 'Touch Flat',
  content: plainContent,
  language: 'en',
  createdAt: 1,
  updatedAt: 1,
};

const punctuatedBook = {
  id: 'touch-punctuated',
  title: 'Touch Punctuated',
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
  if (width < 768) await page.locator('nav.app-bottom-bar').getByRole('button').nth(1).tap();
  else await page.locator('aside').getByRole('button', { name: 'Library' }).tap();
  const card = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: title });
  await card.getByRole('button', { name: `Open book: ${title}` }).tap();
  await expect(page.locator('span[data-start], span[data-word]').first()).toBeVisible();
}

/** Open the immersive toolbar with a real touch tap on the blank page margin. */
async function showChromeByTouch(page: Page) {
  const vp = page.viewportSize()!;
  await page.touchscreen.tap(8, Math.floor(vp.height / 2));
  await expect(page.locator('[data-slot="reader-chrome-bottom"]')).toBeVisible();
}

type TouchDragRange = { from: { x: number; y: number }; to: { x: number; y: number }; expected: string };

/** Drag with a real touch pointer (CDP), not page.mouse. */
async function touchDragAcross(page: Page, selector: string): Promise<TouchDragRange> {
  const range = await page.evaluate((sel) => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(sel));
    const boxes = nodes
      .map(node => {
        const rect = node.getBoundingClientRect();
        return {
          el: node,
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        };
      })
      .filter(box => box.width > 2 && box.height > 4
        && box.y > 90 && box.y + box.height < window.innerHeight - 110
        && box.x > 30 && box.x + box.width < window.innerWidth - 8);
    if (boxes.length < 4) throw new Error(`only ${boxes.length} touch-drag spans for ${sel}`);
    const a = boxes[0];
    const b = boxes[3];
    // Source expectation from the rendered DOM range itself: the visible
    // prose between the first and last dragged word, independent of preview.
    const docRange = document.createRange();
    docRange.setStart(a.el.firstChild ?? a.el, 0);
    const endNode = b.el.lastChild ?? b.el;
    docRange.setEnd(endNode, endNode.nodeType === Node.TEXT_NODE ? (endNode.textContent?.length ?? 0) : endNode.childNodes.length);
    return {
      from: { x: a.x + a.width / 2, y: a.y + a.height / 2 },
      to: { x: b.x + b.width / 2, y: b.y + b.height / 2 },
      expected: docRange.toString().trim(),
    };
  }, selector);

  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: range.from.x, y: range.from.y, id: 1 }],
    });
    for (let step = 1; step <= 12; step++) {
      const x = range.from.x + ((range.to.x - range.from.x) * step) / 12;
      const y = range.from.y + ((range.to.y - range.from.y) * step) / 12;
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y, id: 1 }],
      });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await cdp.detach();
  }
  return range;
}

function storedState(page: Page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}'));
}

/**
 * Set the native selection between two visible word spans exactly as the
 * browser would after a touch long-press + handle adjustment. Headless
 * Chromium cannot form a touch selection from synthetic CDP drags (they
 * scroll the page instead, which is precisely the Copy Mode contract:
 * touchAction stays normal), and the native handles are not scriptable —
 * so the range is applied programmatically and everything downstream
 * (selectionchange → action bar → exact preview) is the real app path.
 */
async function selectWordsNative(page: Page, selector: string): Promise<string> {
  return page.evaluate((sel) => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(sel));
    const visible = nodes.filter(node => {
      const rect = node.getBoundingClientRect();
      return rect.width > 2 && rect.height > 4
        && rect.y > 90 && rect.y + rect.height < window.innerHeight - 110
        && rect.x > 30 && rect.x + rect.width < window.innerWidth - 8;
    });
    if (visible.length < 4) throw new Error(`only ${visible.length} visible spans for ${sel}`);
    const a = visible[0];
    const b = visible[3];
    const range = document.createRange();
    range.setStart(a.firstChild ?? a, 0);
    const endNode = b.lastChild ?? b;
    range.setEnd(endNode, endNode.nodeType === Node.TEXT_NODE ? (endNode.textContent?.length ?? 0) : endNode.childNodes.length);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    return range.toString().trim();
  }, selector);
}

test('plain touch: copy-mode drag opens the exact prose preview; cancel sends and saves nothing', async ({ page }) => {
  const data = state([plainText], { 'touch-flat': { chapterIndex: -1, scrollTop: 0, anchor: 0, updatedAt: Date.now() } });
  const posted: string[] = [];
  await bootReader(page, data, 'Touch Flat');
  await page.route(CHAT_URL, async (route: Route) => {
    posted.push(route.request().postData() ?? '');
    await route.fulfill({ status: 200, contentType: 'application/json', body: cardsPayload('quick') });
  });

  await showChromeByTouch(page);
  await page.getByRole('button', { name: 'Enter copy mode' }).tap();
  const expected = await selectWordsNative(page, 'span[data-start]');
  const selectButton = page.getByRole('button', { name: 'Create cards from selected text' });
  await expect(selectButton).toBeVisible();
  expect(posted).toEqual([]);
  expect(expected.length).toBeGreaterThan(8);

  await selectButton.tap();
  const dialog = page.getByRole('dialog').last();
  await expect(dialog).toBeVisible();
  await expect(page.locator('#cards-selection')).toHaveValue(expected);
  expect(posted).toEqual([]);

  await dialog.getByRole('button', { name: 'Cancel', exact: true }).tap();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await storedState(page)).vocabulary).toEqual({});
  expect(posted).toEqual([]);
});

for (const mode of ['scrolled', 'paged'] as const) {
  test(`chaptered touch (${mode}): two-tap selection opens exact prose, Generate is the only send, cancel saves nothing`, async ({ page }) => {
    const data = state([punctuatedBook], {
      'touch-punctuated': { chapterIndex: 1, scrollTop: 0, anchor: 0, updatedAt: Date.now() },
    });
    data.settings.readerMode = mode;
    const posted: string[] = [];
    await bootReader(page, data, 'Touch Punctuated');
    await page.route(CHAT_URL, async (route: Route) => {
      posted.push(route.request().postData() ?? '');
      await route.fulfill({ status: 200, contentType: 'application/json', body: cardsPayload('kappa') });
    });
    const before = await page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}').readingProgress?.['touch-punctuated']);

    await showChromeByTouch(page);
    const selectMode = page.getByRole('button', { name: 'Select passage' });
    await selectMode.tap();
    await expect(selectMode).toHaveAttribute('aria-pressed', 'true');
    const hint = page.locator('[data-slot="reader-touch-select-hint"]');
    await expect(hint).toContainText('Tap the first word');
    // The explicit mode can be cancelled without touching the prose.
    await hint.getByRole('button', { name: 'Cancel', exact: true }).tap();
    await expect(selectMode).toHaveAttribute('aria-pressed', 'false');
    await expect(hint).toHaveCount(0);
    await selectMode.tap();
    await expect(hint).toContainText('Tap the first word');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    // F16: Escape cancels the mode only. It must not also leave the reader.
    await page.keyboard.press('Escape');
    await expect(selectMode).toHaveAttribute('aria-pressed', 'false');
    await expect(hint).toHaveCount(0);
    await expect(page.locator('span[data-word="kappa"]').first()).toBeVisible();
    await expect(page.getByText('Touch Punctuated', { exact: true }).first()).toBeVisible();
    await selectMode.tap();
    await expect(hint).toContainText('Tap the first word');

    // Batch A (§1.4 block clamp): a selection never crosses a text block,
    // so tapping `sigma` in the next paragraph clamps the end to the last
    // run of Kappa's paragraph. The old cross-paragraph expectation is
    // superseded; hidden-span coverage moves to a same-block selection.
    await page.locator('span[data-word="kappa"]').first().tap();
    await expect(hint).toContainText('Tap the last word');
    await page.locator('span[data-word="sigma"]').first().tap();

    // Batch A: the two-tap session now ends in the unified selection bar.
    const actions = page.locator('[data-slot="word-selection-bar"]');
    await expect(actions).toBeVisible();
    await expect(actions.getByRole('button', { name: 'Translate' })).toBeVisible();
    expect(posted).toEqual([]);

    await actions.getByRole('button', { name: 'Create cards from selected text' }).tap();
    const dialog = page.getByRole('dialog').last();
    await expect(dialog).toBeVisible();
    const preview = page.locator('#cards-selection');
    await expect(preview).toHaveValue(PUNCTUATED_SHORT);
    expect(posted).toEqual([]);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).tap();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // Dialog cancel keeps the selection (§1.5); Cancel on the bar clears it.
    await expect(actions).toBeVisible();
    await actions.getByRole('button', { name: 'Cancel' }).tap();
    await expect(actions).toBeHidden();

    // Same-block selection inside the paragraph carrying the hidden span:
    // exact prose with the display:none copy filtered out.
    const BLOCK2_EXPECTED = 'Visible bridge: sigma';
    await selectMode.tap();
    await expect(hint).toContainText('Tap the first word');
    await page.locator('span[data-word="visible"]').first().tap();
    await expect(hint).toContainText('Tap the last word');
    await page.locator('span[data-word="sigma"]').first().tap();
    await expect(actions).toBeVisible();
    await actions.getByRole('button', { name: 'Create cards from selected text' }).tap();
    await expect(dialog).toBeVisible();
    await expect(preview).toHaveValue(BLOCK2_EXPECTED);
    expect(posted).toEqual([]);

    await dialog.getByRole('button', { name: 'Generate', exact: true }).tap();
    await expect.poll(() => posted.length).toBe(1);
    const prompt = JSON.parse(posted[0]).messages.find((message: { role: string }) => message.role === 'user').content as string;
    expect(prompt).toContain(`Passage: ${BLOCK2_EXPECTED}`);
    expect(prompt).not.toContain('SECRET HIDDEN');

    await dialog.getByRole('button', { name: 'Cancel', exact: true }).tap();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await storedState(page)).vocabulary).toEqual({});
    const after = await page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}').readingProgress?.['touch-punctuated']);
    expect(after?.chapterIndex).toBe(1);
    expect(after?.anchor).toBe(before?.anchor);

    // Ordinary touch drag still belongs to the reader: it must not open the
    // selection action bar now that the explicit mode is off. (The kept
    // selection from the cancelled dialog is cleared first, per §1.5.)
    await actions.getByRole('button', { name: 'Cancel' }).tap();
    await expect(actions).toBeHidden();
    await touchDragAcross(page, 'span[data-word]');
    await expect(actions).toBeHidden();
  });
}
