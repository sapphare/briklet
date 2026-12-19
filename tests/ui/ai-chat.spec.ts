import { expect, test, type Page } from '@playwright/test';

/**
 * bai13-chat (§5, §8, §16, §17/§19):
 *  - §5 P0: attachment toggles must match the actual outgoing request in all
 *    four attachText x attachWords combinations (the audited caller omitted
 *    both flags, so enabled toggles sent nothing).
 *  - §8: opening Brikky deep in a text/book attaches the visible passage at
 *    the reading position, never the opening paragraphs.
 *  - §16: closing and reopening Brikky preserves the conversation in app
 *    memory; clearing stays explicit.
 *  - Stop cancels generation; assistant text renders paragraphs/lists/
 *    bold/code safely (no raw HTML from model output).
 * Synthetic seeds, mocked provider only, intercepted requests asserted.
 */

const NOW = 1_700_000_000_000;
const EXCERPT_MARKER = 'Zebra quantum harbor lantern';
const VOCAB_MARKER = 'harbor (Hafen)';

const baseVocabulary = {
  harbor_en: {
    id: 'v-harbor', word: 'harbor', translation: 'Hafen', tags: [], status: 'learning-1',
    language: 'en', createdAt: NOW - 9000, updatedAt: NOW - 9000, dueAt: NOW - 1000,
  },
  lantern_en: {
    id: 'v-lantern', word: 'lantern', translation: 'Laterne', tags: [], status: 'known',
    language: 'en', createdAt: NOW - 8000, updatedAt: NOW - 8000,
  },
  bruecke_de: {
    id: 'v-bruecke', word: 'Brücke', translation: 'bridgeBond', tags: [], status: 'new',
    language: 'de', createdAt: NOW - 7000, updatedAt: NOW - 7000,
  },
};

function makeState(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 8,
    settings: {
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
    readerMode: 'scrolled',
    fontSize: 18,
    lineHeight: 1.6,
    useBookFont: true,
    },
    languages: [{ id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' }],
    texts: [{
      id: 'flat-a',
      title: 'Alpha Flat',
      language: 'en',
      createdAt: NOW - 5000,
      updatedAt: NOW - 5000,
      content: 'Opening ferry lights crossed the quiet river. '
        + `${EXCERPT_MARKER} glows at dawn beside wooden boats. `
        + 'Closing bells rang softly over the sleeping town. '
        + 'Alpha beta gamma delta epsilon zeta eta theta words fill the page for reading.',
    }],
    vocabulary: baseVocabulary,
    ...overrides,
  };
}

const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];

async function prepare(page: Page, state: unknown, opts: { delayFirst?: boolean; failFirst?: boolean; markdownSecond?: boolean; controlledStream?: boolean; failFirstStatus?: number; interruptFirst?: boolean; whitespaceFirst?: boolean } = {}) {
  bodies.length = 0;
  await page.addInitScript((s) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(s));
    sessionStorage.setItem('briklet_ai_key_openrouter', 'sk-or-v1-test-key-for-mocked-provider');
  }, state);
  if (opts.controlledStream) {
    // Deterministic SSE for the L1 Stop regression: window.__pushStreamChunk
    // enqueues one provider event at a time under test control, and the
    // request signal errors the stream exactly like a real aborted fetch.
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      const originalFetch = window.fetch.bind(window);
      w.__streamController = null;
      w.__pushStreamChunk = (text: string) => {
        const controller = w.__streamController as ReadableStreamDefaultController<Uint8Array> | null;
        if (!controller) throw new Error('no controlled stream yet');
        const payload = JSON.stringify({ choices: [{ delta: { content: text } }] });
        controller.enqueue(new TextEncoder().encode(`data: ${payload}\n\n`));
      };
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const body = typeof init?.body === 'string' ? init.body : '';
        if (!url.includes('openrouter.ai') || !body.includes('"stream":true')) {
          return originalFetch(input, init);
        }
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            w.__streamController = controller;
            init?.signal?.addEventListener('abort', () => {
              try { controller.error(new DOMException('Aborted', 'AbortError')); } catch { /* already closed */ }
            }, { once: true });
          },
        });
        return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      };
    });
  }
  await page.route('**/api/v1/chat/completions', async route => {
    const index = bodies.length;
    bodies.push(route.request().postDataJSON());
    try {
      if (opts.whitespaceFirst && index === 0) {
        // Whitespace guard fixture: padding-only deltas, clean stop + [DONE].
        // The transport settles this as invalid-response; the caller must
        // not leave a blank assistant turn behind.
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream',
          body: 'data: {"choices":[{"delta":{"content":"   "}}]}\n\n'
            + 'data: {"choices":[{"delta":{"content":"\\n"}}]}\n\n'
            + 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n'
            + 'data: [DONE]\n\n',
        });
        return;
      }
      if (opts.interruptFirst && index === 0) {
        // AI-03 fixture: one streamed partial, then the output cap ends the
        // reply mid-answer (`finish_reason: "length"` -> interrupted).
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream',
          body: 'data: {"choices":[{"delta":{"content":"Partial lantern "}}]}\n\n'
            + 'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n',
        });
        return;
      }
      if (opts.failFirstStatus && index === 0) {
        const message = opts.failFirstStatus === 402
          ? 'Insufficient credits'
          : opts.failFirstStatus === 404
            ? 'No endpoints found for this model'
            : opts.failFirstStatus === 401
              ? 'Invalid API key'
              : 'mock provider failure';
        await route.fulfill({
          status: opts.failFirstStatus,
          contentType: 'application/json',
          body: JSON.stringify({ error: { message } }),
        });
        return;
      }
      if (opts.failFirst && index === 0) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { message: 'mock provider failure' } }),
        });
        return;
      }
      if (opts.delayFirst && index === 0) await new Promise(resolve => setTimeout(resolve, 5000));
      const content = opts.markdownSecond && index >= 1
        ? '**bold** word\n\n- first item\n- second `code`'
        : 'Mock answer';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ choices: [{ message: { content } }] }),
      });
    } catch { /* client cancelled the hanging first request: nothing to fulfill */ }
  });
  await page.goto('/');
}

async function goToLibrary(page: Page) {
  // The immersive phone reader hides the bottom nav. Use its own Back action.
  if (await page.locator('[data-slot="reader-scroll"]').isVisible()) {
    const back = page.getByRole('button', { name: /Back to library/i }).first();
    if (!await back.isVisible()) await page.keyboard.press('Escape');
    await back.click();
    await expect(page.locator('[data-slot="reader-scroll"]')).toHaveCount(0);
    return;
  }
  const sidebar = page.locator('aside').getByRole('button', { name: /^Library/ });
  if (await sidebar.isVisible()) await sidebar.click();
  else await page.locator('nav.app-bottom-bar').getByRole('button', { name: /^Library/ }).click();
}

async function openBook(page: Page, title: string) {
  await goToLibrary(page);
  const card = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: title });
  await card.getByRole('button', { name: `Open book: ${title}` }).click();
  await expect(page.locator('span[data-start], span[data-word]').first()).toBeVisible();
}

async function openChatFromReader(page: Page) {
  // Hovering the top edge reveals/stabilizes the immersive chrome; without
  // this the auto-hiding bar can detach mid-click on a reopen.
  await page.mouse.move(720, 24);
  const chromeTop = page.locator('[data-slot="reader-chrome-top"]');
  try {
    await expect(chromeTop).toBeVisible({ timeout: 1500 });
  } catch {
    await page.keyboard.press('Escape');
    await expect(chromeTop).toBeVisible();
  }
  const settingsBtn = page.getByRole('button', { name: 'Display settings' });
  await expect(settingsBtn).toBeVisible();
  // Popover/chrome transitions never settle to Playwright's stability
  // check; the buttons' own click handlers are what matter here (popover
  // presence/layout is covered by android-reader.spec.ts).
  await settingsBtn.evaluate(el => (el as HTMLElement).click());
  const brikkyEntry = page.locator('[data-slot="reader-brikky"]');
  await expect(brikkyEntry).toBeVisible();
  await brikkyEntry.evaluate(el => (el as HTMLElement).click());
  await expect(page.locator('[role="dialog"] textarea')).toBeVisible();
}

const answerParagraphs = (page: Page) => page.locator('[role="dialog"] p', { hasText: 'Mock answer' });

async function sendAndWait(page: Page, prompt: string, expectedAnswers: number) {
  const dialog = page.locator('[role="dialog"]');
  await dialog.locator('textarea').fill(prompt);
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(async () => (await answerParagraphs(page).count())).toBe(expectedAnswers);
  return JSON.stringify(bodies[bodies.length - 1]);
}

test('§5 attachment toggles match the outgoing request in all four combinations', async ({ page }) => {
  await prepare(page, makeState());
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  const dialog = page.locator('[role="dialog"]');
  const attachText = dialog.getByRole('button', { name: /Attach current text/ });
  const attachWords = dialog.getByRole('button', { name: /Attach due words/ });
  await expect(attachText).toBeVisible();
  await expect(attachText).toHaveAttribute('aria-pressed', 'false');
  await expect(attachWords).toHaveAttribute('aria-pressed', 'false');

  // 1. Neither enabled: no excerpt, no vocabulary subset in the request.
  let body = await sendAndWait(page, 'What does harbor mean?', 1);
  expect(bodies).toHaveLength(1);
  expect(body).not.toContain(EXCERPT_MARKER);
  expect(body).not.toContain('Learner vocabulary');

  // 2. Reading only. (Excerpt assembly may collapse sentence joins to
  // double spaces; normalize before matching the marker sentence.)
  await attachText.click();
  await expect(attachText).toHaveAttribute('aria-pressed', 'true');
  body = await sendAndWait(page, 'What does harbor mean?', 2);
  expect(body.replace(/\s+/g, ' ')).toContain(EXCERPT_MARKER);
  expect(body).not.toContain('Learner vocabulary');

  // 3. Vocabulary only.
  await attachText.click();
  await attachWords.click();
  await expect(attachText).toHaveAttribute('aria-pressed', 'false');
  await expect(attachWords).toHaveAttribute('aria-pressed', 'true');
  body = await sendAndWait(page, 'What does harbor mean?', 3);
  expect(body).not.toContain(EXCERPT_MARKER);
  expect(body).toContain(VOCAB_MARKER);

  // 4. Both enabled.
  await attachText.click();
  body = await sendAndWait(page, 'What does harbor mean?', 4);
  expect(body.replace(/\s+/g, ' ')).toContain(EXCERPT_MARKER);
  expect(body).toContain(VOCAB_MARKER);
  expect(body).not.toContain('bridgeBond');
  expect(bodies).toHaveLength(4);
});

test('§8 flat reader capture attaches the visible passage, not the opening', async ({ page }) => {
  const filler = 'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu. ';
  const content = 'Openingmarker first paragraph sits at the very start. '
    + filler.repeat(70)
    + 'Latermarker quill sentence rests in the middle. '
    + filler.repeat(70)
    + 'Final closing sentence stays short and plain.';
  await prepare(page, makeState({
    texts: [{ id: 'flat-a', title: 'Alpha Flat', language: 'en', createdAt: NOW - 5000, updatedAt: NOW - 5000, content }],
    // Saved position at the marker sentence: restore lands it at the top,
    // so the visible passage for Brikky capture starts there.
    readingProgress: { 'flat-a': { chapterIndex: -1, scrollTop: 0, anchor: content.indexOf('Latermarker'), updatedAt: NOW - 1000 } },
  }));
  await openBook(page, 'Alpha Flat');
  await expect.poll(async () => page.locator('[data-slot="reader-scroll"]').evaluate(el => {
    const marker = [...el.querySelectorAll('span[data-start]')].find(s => s.textContent?.includes('Latermarker'));
    return marker ? Math.round(marker.getBoundingClientRect().top) : -1;
  }), { timeout: 5000 }).toBeLessThan(300);
  await openChatFromReader(page);
  const dialog = page.locator('[role="dialog"]');
  const attachText = dialog.getByRole('button', { name: /Attach current text/ });
  await attachText.click();
  await expect(attachText).toHaveAttribute('aria-pressed', 'true');
  const body = await sendAndWait(page, 'Please explain this passage', 1);
  const normalized = body.replace(/\s+/g, ' ');
  expect(normalized).toContain('Latermarker quill sentence');
  expect(normalized).not.toContain('Openingmarker first paragraph');
});

test('§8 chaptered capture attaches the current chapter passage', async ({ page }) => {
  const filler = 'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu. ';
  const state = makeState({
    texts: [{
      id: 'book-a', title: 'Gamma Book', language: 'en', format: 'epub', content: 'unused',
      chapters: [
        { id: 'bc-1', title: 'Book Chapter One', html: `<p>Openingchapter marker starts the book. ${filler.repeat(30)}</p>` },
        { id: 'bc-2', title: 'Book Chapter Two', html: `<p>${("Secondchapter marker lives here. " + filler).repeat(22)}</p>` },
      ],
      createdAt: NOW - 3000, updatedAt: NOW - 3000,
    }],
    readingProgress: { 'book-a': { chapterIndex: 1, scrollTop: 0, anchor: 0, pageIndex: 0, updatedAt: NOW - 1000 } },
  });
  await prepare(page, state);
  await openBook(page, 'Gamma Book');
  await page.locator('[data-slot="reader-scroll"]').evaluate(el => { el.scrollTop = Math.min(400, el.scrollHeight); });
  await page.waitForTimeout(150);
  await openChatFromReader(page);
  const dialog = page.locator('[role="dialog"]');
  await dialog.getByRole('button', { name: /Attach current text/ }).click();
  const body = await sendAndWait(page, 'Please explain this passage', 1);
  const normalized = body.replace(/\s+/g, ' ');
  expect(normalized).toContain('Secondchapter marker lives here');
  expect(normalized).toContain('Book Chapter Two');
  expect(normalized).not.toContain('Openingchapter marker');
});

test('§16 closing and reopening Brikky preserves the conversation', async ({ page }) => {
  await prepare(page, makeState());
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  await sendAndWait(page, 'What does harbor mean?', 1);

  const dialog = page.locator('[role="dialog"]');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('[role="dialog"]')).toHaveCount(0);

  await openChatFromReader(page);
  await expect.poll(async () => (await answerParagraphs(page).count())).toBe(1);

  // Clearing stays explicit and local to this conversation.
  await page.locator('[role="dialog"]').getByRole('button', { name: 'New conversation' }).click();
  await expect.poll(async () => (await answerParagraphs(page).count())).toBe(0);
});

test('§9 Ask Brikky from the tapped word sends that word\'s sentence', async ({ page }) => {
  await prepare(page, makeState());
  await openBook(page, 'Alpha Flat');
  // A touch tap on an annotated word opens the info card (synthetic touch
  // pointerdown + click: the desktop project has no touchscreen).
  await page.locator('span[data-start]').filter({ hasText: /^harbor$/ }).first().evaluate(el => {
    el.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true, cancelable: true }));
    el.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', bubbles: true, cancelable: true }));
    (el as HTMLElement).click();
  });
  const popup = page.locator('[data-slot="word-info-popup"]');
  await expect(popup).toBeVisible();
  const ask = popup.getByRole('button', { name: /Ask Brikky about “harbor”/ });
  await expect(ask).toBeVisible();
  await ask.evaluate(el => (el as HTMLElement).click());
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog.locator('textarea')).toBeVisible();
  await dialog.getByRole('button', { name: /Attach current text/ }).click();
  const body = await sendAndWait(page, 'What does harbor mean here?', 1);
  const normalized = body.replace(/\s+/g, ' ');
  expect(normalized).toContain('Zebra quantum harbor lantern glows at dawn');
  expect(normalized).not.toContain('Opening ferry lights');
});

test('§17/§19 stop cancels generation and assistant text renders safely', async ({ page }) => {
  await prepare(page, makeState(), { delayFirst: true, markdownSecond: true });
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  const dialog = page.locator('[role="dialog"]');
  await dialog.locator('textarea').fill('A long question');
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dialog.getByText('Thinking…')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect.poll(async () => dialog.getByText('Thinking…').count()).toBe(0);
  expect(bodies).toHaveLength(1);

  await dialog.locator('textarea').fill('Show formatting please');
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => bodies.length).toBeGreaterThanOrEqual(2);
  await expect(dialog.locator('strong', { hasText: 'bold' })).toBeVisible();
  await expect(dialog.locator('p', { hasText: '**bold** word' })).toHaveCount(0);
  await expect(dialog.locator('li', { hasText: 'first item' })).toBeVisible();
  await expect(dialog.locator('code', { hasText: 'code' })).toBeVisible();
});

test('§17 Stop keeps the final unflushed streamed slice (L1)', async ({ page }) => {
  await prepare(page, makeState(), { controlledStream: true });
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  const dialog = page.locator('[role="dialog"]');
  await dialog.locator('textarea').fill('Stream something long');
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => !!(window as unknown as Record<string, unknown>).__streamController)).toBe(true);

  // First chunk flushes to the turns immediately.
  await page.evaluate(() => (window as unknown as { __pushStreamChunk: (t: string) => void }).__pushStreamChunk('Partial lantern '));
  await expect(dialog.getByText('Partial lantern')).toBeVisible();

  // Two chunks back-to-back: the first flushes (>50ms after the first),
  // the second lands inside the 50ms throttle window, so it reaches the
  // stream accumulator but is never flushed to the rendered turns.
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const w = window as unknown as { __pushStreamChunk: (t: string) => void };
    w.__pushStreamChunk('glows ');
    w.__pushStreamChunk('atdawnmarker');
  });
  await expect(dialog.getByText(/Partial lantern glows/)).toBeVisible();
  // Give the reader loop ample time to consume the throttled chunk; with
  // no new delta there is no later flush before Stop is pressed.
  await page.waitForTimeout(250);
  // Pin (review): the final slice really is unflushed before Stop.
  await expect(dialog.locator('p', { hasText: 'atdawnmarker' })).toHaveCount(0);

  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect.poll(async () => dialog.getByText('Thinking…').count()).toBe(0);
  // L1: the final slice survives Stop instead of vanishing with the abort.
  // (Paragraph-scoped: the sr-only live region echoes the same announcement.)
  await expect(dialog.locator('p', { hasText: 'atdawnmarker' })).toBeVisible();
  await expect(dialog.locator('p', { hasText: 'Partial lantern glows atdawnmarker' })).toBeVisible();
});

test('F10 text toggle stays inactive without a current capture (empty chapter)', async ({ page }) => {
  const state = makeState({
    texts: [{
      id: 'delta-a', title: 'Delta Book', language: 'en', format: 'epub', content: 'unused',
      chapters: [
        { id: 'dc-1', title: 'Normal Chapter', html: '<p>Openingmarker words fill the first chapter for reading.</p>' },
        { id: 'dc-2', title: 'Empty Chapter', html: '<p></p>' },
      ],
      createdAt: NOW - 3000, updatedAt: NOW - 3000,
    }],
    readingProgress: { 'delta-a': { chapterIndex: 1, scrollTop: 0, anchor: 0, pageIndex: 0, updatedAt: NOW - 1000 } },
  });
  await prepare(page, state);
  await goToLibrary(page);
  const card = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: 'Delta Book' });
  await card.getByRole('button', { name: 'Open book: Delta Book' }).click();
  await expect(page.locator('[data-slot="reader-scroll"]')).toBeVisible();
  await openChatFromReader(page);
  const dialog = page.locator('[role="dialog"]');
  const toggle = dialog.getByRole('button', { name: /Attach current text/ });
  await expect(toggle).toBeVisible();
  // No capture exists for the empty chapter: the toggle can never read
  // "attached", and no attachment preview claims a passage.
  await expect(toggle).toBeDisabled();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(dialog.locator('p', { hasText: 'Empty Chapter' })).toHaveCount(0);
  await dialog.locator('textarea').fill('What is this about?');
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(JSON.stringify(bodies[0])).not.toContain('Openingmarker');
});

test('§24/L2 roleplay survives temporary navigation in scope, no cross-scope leak, explicit End clears', async ({ page }) => {
  const alpha = {
    id: 'flat-a', title: 'Alpha Flat', language: 'en', createdAt: NOW - 5000, updatedAt: NOW - 5000,
    content: 'Opening ferry lights crossed the quiet river. '
      + `${EXCERPT_MARKER} glows at dawn beside wooden boats. `
      + 'Closing bells rang softly over the sleeping town.',
  };
  const beta = {
    id: 'flat-b', title: 'Beta Flat', language: 'en', createdAt: NOW - 4000, updatedAt: NOW - 4000,
    content: 'Beta opening words sit quietly on the page for reading practice today.',
  };
  await prepare(page, makeState({ texts: [alpha, beta] }));
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  const dialog = page.locator('[role="dialog"]');
  await dialog.getByRole('tab', { name: 'Roleplay' }).click();
  await dialog.getByRole('radio', { name: /Café/ }).click();
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  await expect.poll(() => bodies.length).toBe(1);
  await expect(dialog.locator('p', { hasText: 'Mock answer' })).toBeVisible();
  await dialog.locator('textarea').fill('Hello from Alpha');
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => bodies.length).toBe(2);
  await expect.poll(async () => dialog.locator('p', { hasText: 'Mock answer' }).count()).toBe(2);
  await expect(dialog.locator('p', { hasText: 'Hello from Alpha' })).toBeVisible();

  // Close the dialog and take temporary navigation away from the reader.
  await dialog.getByRole('tab', { name: 'Tutor' }).click();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('[role="dialog"]')).toHaveCount(0);

  // Another book is another scope: no session leaks across.
  await openBook(page, 'Beta Flat');
  await openChatFromReader(page);
  await dialog.getByRole('tab', { name: 'Roleplay' }).click();
  await expect(dialog.getByRole('radio', { name: /Café/ })).toBeVisible();
  await expect(dialog.locator('p', { hasText: 'Mock answer' })).toHaveCount(0);
  await expect(dialog.locator('p', { hasText: 'Hello from Alpha' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('[role="dialog"]')).toHaveCount(0);

  // Back in Alpha the same-scope session is restored, turns intact.
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  await dialog.getByRole('tab', { name: 'Roleplay' }).click();
  await expect(dialog.locator('p', { hasText: 'Hello from Alpha' })).toBeVisible();
  await expect.poll(async () => dialog.locator('p', { hasText: 'Mock answer' }).count()).toBe(2);
  await expect(dialog.getByRole('button', { name: 'End', exact: true })).toBeVisible();

  // Explicit End clears this scope, and stays cleared after navigation.
  await dialog.getByRole('button', { name: 'End', exact: true }).click();
  await dialog.getByRole('button', { name: 'End session' }).click();
  await expect(dialog.getByRole('radio', { name: /Café/ })).toBeVisible();
  await expect(dialog.locator('p', { hasText: 'Mock answer' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('[role="dialog"]')).toHaveCount(0);
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  await dialog.getByRole('tab', { name: 'Roleplay' }).click();
  await expect(dialog.getByRole('radio', { name: /Café/ })).toBeVisible();
  await expect(dialog.locator('p', { hasText: 'Hello from Alpha' })).toHaveCount(0);
  expect(bodies).toHaveLength(2);
});

test('§24 roleplay late opening response cannot resurrect an explicitly ended session', async ({ page }) => {
  await prepare(page, makeState(), { delayFirst: true });
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  const dialog = page.locator('[role="dialog"]');
  await dialog.getByRole('tab', { name: 'Roleplay' }).click();
  await dialog.getByRole('radio', { name: /Café/ }).click();
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  await expect.poll(() => bodies.length).toBe(1);
  // Opening reply is still in flight (mock delays the first response):
  // End with no turns yet clears the session immediately.
  await dialog.getByRole('button', { name: 'End', exact: true }).click();
  await expect(dialog.getByRole('radio', { name: /Café/ })).toBeVisible();
  // Let the delayed response time pass: the aborted late response must
  // neither append a character turn nor resurrect the cleared session.
  await page.waitForTimeout(5500);
  await expect(dialog.getByRole('radio', { name: /Café/ })).toBeVisible();
  await expect(dialog.locator('p', { hasText: 'Mock answer' })).toHaveCount(0);
  expect(bodies).toHaveLength(1);
  // A fresh session can still be started cleanly afterwards.
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  await expect.poll(() => bodies.length).toBe(2);
  await expect(dialog.locator('p', { hasText: 'Mock answer' })).toBeVisible();
});

test('F14 closing during the roleplay opening clears the zero-turn session', async ({ page }) => {
  await prepare(page, makeState(), { delayFirst: true });
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  const dialog = page.locator('[role="dialog"]');
  await dialog.getByRole('tab', { name: 'Roleplay' }).click();
  await dialog.getByRole('radio', { name: /Café/ }).click();
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  await expect.poll(() => bodies.length).toBe(1);
  // Close during the delayed opening: switching tab aborts the request,
  // closing the dialog preserves committed sessions only (there are none).
  await dialog.getByRole('tab', { name: 'Tutor' }).click();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('[role="dialog"]')).toHaveCount(0);
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  await dialog.getByRole('tab', { name: 'Roleplay' }).click();
  // Setup, not a stranded empty session: radios visible, no header/turns.
  await expect(dialog.getByRole('radio', { name: /Café/ })).toBeVisible();
  await expect(dialog.locator('p', { hasText: 'Mock answer' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'End', exact: true })).toHaveCount(0);
});

test('F14 restored zero-turn session offers opening Retry after a failed opening', async ({ page }) => {
  await prepare(page, makeState(), { failFirst: true });
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  const dialog = page.locator('[role="dialog"]');
  await dialog.getByRole('tab', { name: 'Roleplay' }).click();
  await dialog.getByRole('radio', { name: /Café/ }).click();
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  await expect.poll(() => bodies.length).toBe(1);
  // First opening fails: inline error + Retry in the live session.
  await expect(dialog.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  // Navigate away and back: the transient error is gone, but the
  // zero-turn session must still offer a way to request the opening.
  await dialog.getByRole('tab', { name: 'Tutor' }).click();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('[role="dialog"]')).toHaveCount(0);
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  await dialog.getByRole('tab', { name: 'Roleplay' }).click();
  await expect(dialog.getByText('The character has not opened the scene yet.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect.poll(() => bodies.length).toBe(2);
  await expect(dialog.locator('p', { hasText: 'Mock answer' })).toBeVisible();
});

test('AI-03 Retry after an interrupted partial replaces it without duplicating the user turn', async ({ page }) => {
  await prepare(page, makeState(), { interruptFirst: true });
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  const dialog = page.locator('[role="dialog"]');
  await dialog.locator('textarea').fill('Explain the harbor marker');
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  // The dead partial is committed and tagged; the error alert offers Retry.
  await expect(dialog.locator('p', { hasText: 'Partial lantern' })).toBeVisible();
  const retry = dialog.getByRole('button', { name: 'Retry failed question', exact: true });
  await expect(retry).toBeVisible();
  await expect(retry).toBeEnabled();
  // PRIV-02: the footer discloses recent chat messages, not only the question.
  await expect(dialog.getByText('Sent to your provider: your question, recent chat messages, and selected context.')).toBeVisible();

  await retry.click();
  await expect.poll(async () => (await answerParagraphs(page).count())).toBe(1);
  // Partial gone, complete answer in its place, user turn exactly once.
  await expect(dialog.locator('p', { hasText: 'Partial lantern' })).toHaveCount(0);
  await expect(dialog.locator('p', { hasText: 'Explain the harbor marker' })).toHaveCount(1);
  expect(bodies).toHaveLength(2);
  const retryMessages = bodies[1].messages;
  expect(retryMessages.filter(message => message.content.includes('Explain the harbor marker'))).toHaveLength(1);
  expect(JSON.stringify(retryMessages)).not.toContain('Partial lantern');
  expect(JSON.stringify(bodies[1])).not.toContain('interrupted');
});

for (const [status, copy] of [[402, 'out of credits'], [404, 'no available endpoints']] as const) {
  test(`AI-04 ${status} shows the warning yet keeps Retry/send usable and recovers`, async ({ page }) => {
    await prepare(page, makeState(), { failFirstStatus: status });
    await openBook(page, 'Alpha Flat');
    await openChatFromReader(page);
    const dialog = page.locator('[role="dialog"]');
    await dialog.locator('textarea').fill('What does harbor mean?');
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText(copy);
    // Recoverable (AI-04): the composer and Retry stay usable, unlike a
    // hard block (no-key / invalid-key) which removes the form entirely.
    await expect(dialog.locator('textarea')).toBeEnabled();
    const retry = dialog.getByRole('button', { name: 'Retry failed question', exact: true });
    await expect(retry).toBeEnabled();

    await retry.click();
    await expect.poll(async () => (await answerParagraphs(page).count())).toBe(1);
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    expect(bodies).toHaveLength(2);
  });
}

test('PRIV-04 a 401 reported in chat flips the mounted dialog to unavailable live', async ({ page }) => {
  await prepare(page, makeState(), { failFirstStatus: 401 });
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  const dialog = page.locator('[role="dialog"]');
  await dialog.locator('textarea').fill('What does harbor mean?');
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('rejected this key');
  // reportAiError -> subscribeAiReadiness -> this hook re-reads: a hard
  // block removes the composer without a remount or settings change.
  await expect(dialog.locator('[data-slot="chat-unavailable"]')).toBeVisible();
  await expect(dialog.locator('textarea')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Retry failed question', exact: true })).toBeDisabled();
});

test('whitespace-only SSE stream shows the error with no blank assistant turn and Retry recovers', async ({ page }) => {
  await prepare(page, makeState(), { whitespaceFirst: true });
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  const dialog = page.locator('[role="dialog"]');
  await dialog.locator('textarea').fill('Explain the harbor marker');
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();

  // Transport rejects padding-only text as invalid-response...
  await expect(dialog.getByRole('alert')).toContainText('could not be read');
  // ...and the caller-side guard leaves no blank assistant bubble: the
  // only turns are the user's, so Retry stays enabled and usable.
  await expect(dialog.locator('p', { hasText: 'Explain the harbor marker' })).toHaveCount(1);
  await expect(dialog.locator('p', { hasText: 'Brikky AI' })).toHaveCount(0);
  const retry = dialog.getByRole('button', { name: 'Retry failed question', exact: true });
  await expect(retry).toBeEnabled();

  await retry.click();
  await expect.poll(async () => (await answerParagraphs(page).count())).toBe(1);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  expect(bodies).toHaveLength(2);
  expect(bodies[1].messages.filter(message => message.content.includes('Explain the harbor marker'))).toHaveLength(1);
  expect(bodies[1].messages.some(message => message.role === 'assistant')).toBe(false);
});
