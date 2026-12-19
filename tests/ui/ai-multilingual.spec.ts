import { expect, test, type Page, type Route, type TestInfo } from '@playwright/test';

/**
 * §32 Multilingual UI integration checks & residual regression gates:
 *  - Arabic (ar): RTL reader surface, `؟` sentence isolation, combining
 *    diacritics kept in the outgoing prompt, mixed RTL/LTR Brikky chat with
 *    zero horizontal overflow at 320px/desktop.
 *  - Persian (fa): RTL reader, U+200C ZWNJ preserved in translation context
 *    and strict ZWNJ grading in Cloze (`میروم` rejected, `می‌روم` accepted).
 *  - Spanish (es): NFD/NFC accented grading in Cloze (`estacio\u0301n`).
 *  - Turkish (tr): locale-aware İ/i vs I/ı grading in Cloze.
 *  - Tajik (tg): Cyrillic distinctive letters (`ӣ ӯ қ ғ ҷ ҳ`) preserved end
 *    to end in contextual translation and offline Save expression.
 *  - Residuals: `not-configured` translation error renders actionable Settings
 *    guidance; F17 blocks cross-turn drag selection and abandoned pointerdown +
 *    keyboard Enter seeding across chat replies.
 *
 * Synthetic state and mocked providers only; zero live requests.
 */

const NOW = 1_700_000_000_000;
const CHAT_URL = '**/api/v1/chat/completions';
const TEST_KEY = 'sk-or-v1-test-key-multilingual-123456';

interface MockControl {
  bodies: string[];
  mode: 'word-echo' | 'chat-reply' | 'cloze';
  chatReply?: string;
  clozeExercises?: Array<{ prompt: string; answer: string; sourceWord: string; variants?: string[] }>;
}

function makeBaseState(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 10,
    settings: {
      fontSize: 18,
      lineHeight: 1.6,
      useBookFont: true,
      readerMode: 'scrolled',
      doubleTapAction: 'none',
      ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
      sidebarCollapsed: false,
      hideParentWords: false,
      uiLocale: 'en',
      homeLanguage: 'en',
      ai: {
        enabled: true,
        mode: 'own-key',
        provider: 'openrouter',
        openRouterModel: 'test/model',
        anthropicModel: 'test/anthropic',
        translationTarget: 'en',
      },
      ...(overrides.settings as Record<string, unknown> | undefined),
    },
    languages: overrides.languages ?? [
      { id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' },
      { id: 'ar', name: 'Arabic', dictionaryUrlTemplate: 'https://example.com/{word}' },
      { id: 'fa', name: 'Persian', dictionaryUrlTemplate: 'https://example.com/{word}' },
      { id: 'es', name: 'Spanish', dictionaryUrlTemplate: 'https://example.com/{word}' },
      { id: 'tr', name: 'Turkish', dictionaryUrlTemplate: 'https://example.com/{word}' },
      { id: 'tg', name: 'Tajik', dictionaryUrlTemplate: 'https://example.com/{word}' },
    ],
    texts: overrides.texts ?? [],
    vocabulary: overrides.vocabulary ?? {},
    readingProgress: overrides.readingProgress ?? {},
  };
}

async function attachMock(page: Page, mock: MockControl) {
  await page.route(CHAT_URL, async (route: Route) => {
    const body = route.request().postData() ?? '';
    mock.bodies.push(body);
    let content = mock.chatReply ?? 'Mock reply';
    if (mock.mode === 'word-echo') {
      let prompt = body;
      try {
        const parsed = JSON.parse(body);
        prompt = parsed?.messages?.map((m: { content?: string }) => m.content ?? '').join('\n') ?? body;
      } catch { /* keep raw body */ }
      const match = prompt.match(/Word: ([^\n]+)/);
      content = `AI:${match ? match[1].trim() : '?'}`;
    } else if (mock.mode === 'cloze') {
      content = JSON.stringify({ exercises: mock.clozeExercises ?? [] });
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }),
    });
  });
}

async function seedAndMock(page: Page, state: unknown, mock: MockControl, opts: { withKey?: boolean } = {}) {
  const withKey = opts.withKey ?? true;
  await page.addInitScript(({ data, key, hasKey }) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(data));
    localStorage.setItem('briklet-theme', 'light');
    sessionStorage.clear();
    if (hasKey) sessionStorage.setItem('briklet_ai_key_openrouter', key);
  }, { data: state, key: TEST_KEY, hasKey: withKey });
  await attachMock(page, mock);
}

async function openNavSection(page: Page, namePattern: RegExp) {
  const sidebarBtn = page.locator('aside').getByRole('button', { name: namePattern }).first();
  const bottomBtn = page.locator('nav.app-bottom-bar').getByRole('button', { name: namePattern });
  await sidebarBtn.or(bottomBtn).filter({ visible: true }).first().click();
}

async function openBook(page: Page, title: string) {
  await page.goto('/');
  await openNavSection(page, /^Library/);
  const card = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: title });
  await card.getByRole('button', { name: `Open book: ${title}` }).click();
  await expect(page.locator('[data-slot="reader-content"] span[data-start]').first()).toBeVisible();
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Resolve once the DOM has been mutation-free for `ms`. Used before keyboard
 * activation: if a React commit lands between focus and the key event, the
 * focused button is replaced and Enter goes to the body. Waiting for a quiet
 * window makes the press deterministic (F17, workers=2).
 */
async function waitForDomQuiet(page: Page, ms = 200) {
  await page.evaluate((quietMs) => new Promise<void>((resolve) => {
    let timer = window.setTimeout(done, quietMs);
    const observer = new MutationObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(done, quietMs);
    });
    function done() { observer.disconnect(); resolve(); }
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  }), ms);
}

async function openWordDialog(page: Page, testInfo: TestInfo, wordText: string, nth = 0) {
  const word = page.locator('span[data-start]')
    .filter({ hasText: new RegExp(`^${escapeRegExp(wordText)}\\s*$`) })
    .nth(nth);
  await expect(word).toBeVisible();
  if (testInfo.project.name.includes('mobile') || testInfo.project.name.includes('phone')) {
    await word.tap();
  } else {
    await word.click();
  }
  const dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: wordText, exact: true })).toBeVisible();
  return dialog;
}

async function openChatFromReader(page: Page) {
  const chromeTop = page.locator('[data-slot="reader-chrome-top"]');
  if (!(await chromeTop.isVisible())) {
    await page.keyboard.press('Escape');
  }
  await expect(chromeTop).toBeVisible();
  const settingsBtn = page.getByRole('button', { name: 'Display settings' });
  await expect(settingsBtn).toBeVisible();
  await settingsBtn.evaluate(el => (el as HTMLElement).click());
  const brikkyEntry = page.locator('[data-slot="reader-brikky"]');
  await expect(brikkyEntry).toBeVisible();
  await brikkyEntry.evaluate(el => (el as HTMLElement).click());
  await expect(page.locator('[role="dialog"] textarea')).toBeVisible();
}

async function openClozeDialog(page: Page) {
  await page.goto('/');
  await openNavSection(page, /^Review/);
  // Two controls share the accessible name: the disclosure header
  // (aria-expanded) and the inner "Practice with AI" button that opens the
  // dialog. Clicking `.last()` raced the expand animation: right after the
  // header click the inner button is not mounted yet, `.last()` re-resolved to
  // the header, and the second click collapsed the section again. Target each
  // control by its own attribute and wait for the inner one to exist.
  const header = page.locator('button[aria-expanded]', { hasText: 'Practice with AI' }).first();
  if ((await header.getAttribute('aria-expanded')) !== 'true') {
    await header.click();
  }
  const inner = page.locator('button:not([aria-expanded])', { hasText: 'Practice with AI' }).first();
  await expect(inner).toBeVisible();
  await inner.click();
  await expect(page.getByRole('button', { name: 'Generate practice' })).toBeVisible();
}

test('§32 Arabic RTL: ؟ sentence isolation, diacritics, and mixed RTL Brikky chat', async ({ page }, testInfo) => {
  const mock: MockControl = { bodies: [], mode: 'word-echo' };
  const state = makeBaseState({
    texts: [{
      id: 'ar-1',
      title: 'Arabic Reader',
      content: 'أين مُدَرِّسُ السفر القديم؟ حضر مُدَرِّسُ اليوم مع الطلاب.',
      language: 'ar',
      createdAt: NOW,
      updatedAt: NOW,
    }],
  });
  await seedAndMock(page, state, mock);
  await openBook(page, 'Arabic Reader');

  await expect(page.locator('[data-slot="reader-content"]')).toHaveAttribute('dir', 'rtl');
  const dialog = await openWordDialog(page, testInfo, 'مُدَرِّسُ', 1);
  await dialog.getByRole('button', { name: /translate/i }).first().click();
  await expect.poll(() => dialog.locator('#translation').inputValue()).toBe('AI:مُدَرِّسُ');

  const payload = JSON.parse(mock.bodies[0]).messages.map((m: { content: string }) => m.content).join('\n');
  expect(payload).toContain('حضر مُدَرِّسُ اليوم مع الطلاب.');
  expect(payload).not.toContain('السفر القديم');

  await dialog.getByRole('button', { name: /^Cancel$/ }).click();
  await expect(dialog).toBeHidden();

  mock.mode = 'chat-reply';
  mock.chatReply = 'الكلمة word تعني معلم المدرسة.';
  await openChatFromReader(page);
  const chat = page.locator('[role="dialog"]');
  await chat.locator('textarea').fill('ما معنى word في هذا النص؟');
  await chat.getByRole('button', { name: 'Send', exact: true }).click();
  // The same text also lives in the sr-only live region (aria announcement);
  // scope to the visible assistant paragraph so the check is unambiguous.
  await expect(chat.locator('p', { hasText: 'الكلمة word تعني معلم المدرسة.' })).toBeVisible();

  const overflow = await page.evaluate(() => ({
    docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    dialogOverflow: (() => {
      const d = document.querySelector('[role="dialog"]');
      return d ? d.scrollWidth > d.clientWidth + 1 : false;
    })(),
  }));
  expect(overflow).toEqual({ docOverflow: false, dialogOverflow: false });
});

test('§32 Persian RTL + ZWNJ preserved in translation context and strict Cloze grading', async ({ page }, testInfo) => {
  const mock: MockControl = {
    bodies: [],
    mode: 'word-echo',
    clozeExercises: [
      { prompt: 'من به خانه ______.', answer: 'می‌روم', sourceWord: 'می‌روم' },
      { prompt: 'او زود ______.', answer: 'می‌آید', sourceWord: 'می‌آید' },
    ],
  };
  const state = makeBaseState({
    settings: { homeLanguage: 'fa' },
    texts: [{
      id: 'fa-1',
      title: 'Persian Reader',
      content: 'دیروز کجا رفتی؟ من امروز به خانه می‌روم.',
      language: 'fa',
      createdAt: NOW,
      updatedAt: NOW,
    }],
    vocabulary: {
      go_fa: { id: 'v-fa-1', word: 'می‌روم', translation: 'I go', language: 'fa', status: 'learning-1', tags: [], createdAt: 1, updatedAt: 1, dueAt: 1 },
      come_fa: { id: 'v-fa-2', word: 'می‌آید', translation: 'comes', language: 'fa', status: 'learning-1', tags: [], createdAt: 1, updatedAt: 1, dueAt: 1 },
    },
  });
  await seedAndMock(page, state, mock);
  await openBook(page, 'Persian Reader');

  await expect(page.locator('[data-slot="reader-content"]')).toHaveAttribute('dir', 'rtl');
  const dialog = await openWordDialog(page, testInfo, 'خانه', 0);
  await dialog.getByRole('button', { name: /translate/i }).first().click();
  await expect.poll(() => dialog.locator('#translation').inputValue()).toBe('AI:خانه');
  const payload = JSON.parse(mock.bodies[0]).messages.map((m: { content: string }) => m.content).join('\n');
  expect(payload).toContain('من امروز به خانه می‌روم.');
  expect(payload).toContain('می\u200Cروم');
  expect(payload).not.toContain('دیروز کجا');

  await dialog.getByRole('button', { name: /^Cancel$/ }).click();
  mock.mode = 'cloze';
  await openClozeDialog(page);
  await page.getByRole('button', { name: 'Generate practice' }).click();
  await expect(page.locator('#cloze-answer')).toBeVisible();

  // Without ZWNJ must fail.
  await page.locator('#cloze-answer').fill('میروم');
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(page.getByText(/Expected:\s*می‌روم/)).toBeVisible();

  // Exact ZWNJ passes on the next item.
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.locator('#cloze-answer').fill('می‌آید');
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(page.getByText('Correct', { exact: true })).toBeVisible();
});

test('§32 Spanish NFC/NFD accents and Turkish İ/ı locale grading in Cloze', async ({ page }) => {
  const mock: MockControl = {
    bodies: [],
    mode: 'cloze',
    clozeExercises: [
      { prompt: '¿Dónde está la ______?', answer: 'estación', sourceWord: 'estación' },
    ],
  };
  const spanishState = makeBaseState({
    settings: { homeLanguage: 'es' },
    vocabulary: {
      estacion_es: { id: 'v-es-1', word: 'estación', translation: 'station', language: 'es', status: 'learning-1', tags: [], createdAt: 1, updatedAt: 1, dueAt: 1 },
    },
  });
  await seedAndMock(page, spanishState, mock);
  await openClozeDialog(page);
  await page.getByRole('button', { name: 'Generate practice' }).click();
  await page.locator('#cloze-answer').fill('estacio\u0301n');
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(page.getByText('Correct', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click();

  // Turkish needs a genuinely fresh app: IndexedDB is the source of truth and
  // outranks the localStorage mirror, so reloading the Spanish session would
  // hydrate Spanish again (and the Turkish exercises would be rejected as
  // inconsistent). A new browser context starts with empty storage, exactly
  // like a first launch in Turkish.
  const turkishState = makeBaseState({
    settings: { homeLanguage: 'tr' },
    vocabulary: {
      istanbul_tr: { id: 'v-tr-1', word: 'İSTANBUL', translation: 'Istanbul', language: 'tr', status: 'learning-1', tags: [], createdAt: 1, updatedAt: 1, dueAt: 1 },
      izmir_tr: { id: 'v-tr-2', word: 'İZMİR', translation: 'Izmir', language: 'tr', status: 'learning-1', tags: [], createdAt: 1, updatedAt: 1, dueAt: 1 },
    },
  });
  mock.clozeExercises = [
    { prompt: '______ çok güzel.', answer: 'İSTANBUL', sourceWord: 'İSTANBUL' },
    { prompt: '______ sıcak bir şehir.', answer: 'İZMİR', sourceWord: 'İZMİR' },
  ];
  const turkishContext = await page.context().browser()!.newContext({ baseURL: new URL(page.url()).origin });
  const turkishPage = await turkishContext.newPage();
  try {
    await turkishPage.addInitScript(({ data, key }) => {
      localStorage.setItem('briklet_app_state', JSON.stringify(data));
      localStorage.setItem('briklet-theme', 'light');
      sessionStorage.setItem('briklet_ai_key_openrouter', key);
    }, { data: turkishState, key: TEST_KEY });
    await attachMock(turkishPage, mock);
    await openClozeDialog(turkishPage);
    await turkishPage.getByRole('button', { name: 'Generate practice' }).click();

    // Locale-aware grading: plain 'istanbul' must pass for İSTANBUL…
    await turkishPage.locator('#cloze-answer').fill('istanbul');
    await turkishPage.getByRole('button', { name: 'Check', exact: true }).click();
    await expect(turkishPage.getByText('Correct', { exact: true })).toBeVisible();

    // …while dotless 'ızmir' must NOT pass for İZMİR.
    await turkishPage.getByRole('button', { name: 'Next', exact: true }).click();
    await turkishPage.locator('#cloze-answer').fill('ızmir');
    await turkishPage.getByRole('button', { name: 'Check', exact: true }).click();
    await expect(turkishPage.getByText(/Expected:\s*İZMİR/)).toBeVisible();
  } finally {
    await turkishContext.close();
  }
});

test('§32 Tajik Cyrillic (ӣ ӯ қ ғ ҷ ҳ) in contextual translation and offline Save expression', async ({ page }, testInfo) => {
  const tajikReply = 'ҷавоб ба китобхонаӣ бо ӯ ва оғоз бо ҳамкор дар ҳаёт қимат дорад';
  const mock: MockControl = { bodies: [], mode: 'word-echo', chatReply: tajikReply };
  const state = makeBaseState({
    settings: { homeLanguage: 'tg' },
    texts: [{
      id: 'tg-1',
      title: 'Tajik Reader',
      content: 'Оғози кор бо ҳамкор буд. Дӯст дар китобхонаӣ бо ҳамкор ҷавоб навишт.',
      language: 'tg',
      createdAt: NOW,
      updatedAt: NOW,
    }],
  });
  await seedAndMock(page, state, mock);
  await openBook(page, 'Tajik Reader');

  const dialog = await openWordDialog(page, testInfo, 'ҳамкор', 1);
  await dialog.getByRole('button', { name: /translate/i }).first().click();
  await expect.poll(() => dialog.locator('#translation').inputValue()).toBe('AI:ҳамкор');
  const payload = JSON.parse(mock.bodies[0]).messages.map((m: { content: string }) => m.content).join('\n');
  expect(payload).toContain('Дӯст дар китобхонаӣ бо ҳамкор ҷавоб навишт.');
  expect(payload).not.toContain('Оғози кор');

  await dialog.getByRole('button', { name: /^Cancel$/ }).click();
  mock.mode = 'chat-reply';
  await openChatFromReader(page);
  const chat = page.locator('[role="dialog"]');
  await chat.locator('textarea').fill('Маънои ин ҷумла чист?');
  await chat.getByRole('button', { name: 'Send', exact: true }).click();
  // Same duplicate as Arabic: scope to the visible assistant paragraph.
  await expect(chat.locator('p', { hasText: tajikReply })).toBeVisible();

  await page.context().setOffline(true);
  await chat.getByRole('button', { name: 'Save expression', exact: true }).first().click();
  const form = page.locator('[role="dialog"] form[aria-label="Save expression to vocabulary"]');
  await expect(form).toBeVisible();
  await expect(page.getByLabel('Expression', { exact: true })).toHaveValue(tajikReply);
  await page.getByLabel('Translation', { exact: true }).fill('valuable answer');
  await form.getByRole('button', { name: 'Save to vocabulary' }).click();
  await expect(form).toHaveCount(0);

  await expect.poll(async () => {
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}'));
    return saved?.vocabulary?.[`${tajikReply}_tg`]?.translation ?? null;
  }).toBe('valuable answer');
  await page.context().setOffline(false);
});

test('§11 not-configured translation error shows Settings guidance', async ({ page }, testInfo) => {
  const mock: MockControl = {
    bodies: [],
    mode: 'chat-reply',
  };
  const state = makeBaseState({
    texts: [{
      id: 'en-1',
      title: 'English Reader',
      content: 'Quiet lanterns glow along the harbor.',
      language: 'en',
      createdAt: NOW,
      updatedAt: NOW,
    }],
  });
  await seedAndMock(page, state, mock, { withKey: false });
  await openBook(page, 'English Reader');
  const dialog = await openWordDialog(page, testInfo, 'lanterns', 0);
  // P2-2: shared readiness disables Autotranslate proactively when no key is
  // stored and surfaces Settings guidance immediately with zero provider calls.
  await expect(dialog.getByRole('button', { name: /translate/i }).first()).toBeDisabled();
  const err = dialog.locator('[data-slot="ai-translate-error"]');
  await expect(err).toHaveAttribute('data-error-kind', 'not-configured');
  await expect(err).toContainText('Add an API key in Settings to use AI translation.');
  expect(mock.bodies).toHaveLength(0);
});

test('F17 closes cross-turn selection and abandoned pointerdown + keyboard Enter residuals', async ({ page }) => {
  const mock: MockControl = {
    bodies: [],
    mode: 'chat-reply',
  };
  const state = makeBaseState({
    texts: [{
      id: 'en-1',
      title: 'English Reader',
      content: 'Quiet lanterns glow along the harbor.',
      language: 'en',
      createdAt: NOW,
      updatedAt: NOW,
    }],
  });
  await seedAndMock(page, state, mock, { withKey: true });
  let replyIdx = 0;
  const replies = ['first reply about lanterns', 'second reply about harbors'];
  await page.unroute(CHAT_URL);
  await page.route(CHAT_URL, async (route: Route) => {
    mock.bodies.push(route.request().postData() ?? '');
    const content = replies[replyIdx++] ?? 'extra';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }),
    });
  });

  await openBook(page, 'English Reader');
  await openChatFromReader(page);
  const chat = page.locator('[role="dialog"]');
  const sendBtn = chat.getByRole('button', { name: 'Send', exact: true });

  await chat.locator('textarea').fill('first question');
  await sendBtn.click();
  await expect(chat.locator('p', { hasText: 'first reply about lanterns' })).toBeVisible();

  // Send is disabled while the box is empty by design; type the next
  // question first, then prove the reply did not leave the form stuck busy.
  await chat.locator('textarea').fill('second question');
  await expect(sendBtn).toBeEnabled();
  await sendBtn.click();
  await expect(chat.locator('p', { hasText: 'second reply about harbors' })).toBeVisible();

  // 1) Cross-turn drag selection: anchor in reply 0, focus in reply 1.
  await page.evaluate(() => {
    const pA = [...document.querySelectorAll('[role="dialog"] p')].find(el => el.textContent?.includes('first reply about lanterns'));
    const pB = [...document.querySelectorAll('[role="dialog"] p')].find(el => el.textContent?.includes('second reply about harbors'));
    const textNode = (el: Element | undefined) => {
      if (!el) return null;
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      return w.nextNode();
    };
    const tA = textNode(pA);
    const tB = textNode(pB);
    if (!tA || !tB) throw new Error('replies missing');
    const range = document.createRange();
    range.setStart(tA, 0);
    range.setEnd(tB, 6);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  });
  await chat.getByRole('button', { name: 'Save expression', exact: true }).nth(1).click();
  const form = page.locator('[role="dialog"] form[aria-label="Save expression to vocabulary"]');
  await expect(page.getByLabel('Expression', { exact: true })).toHaveValue('second reply about harbors');
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(form).toHaveCount(0);

  // 2) Abandoned pointerdown on reply 0 followed by keyboard Enter on reply 1.
  await page.evaluate(() => {
    const pA = [...document.querySelectorAll('[role="dialog"] p')].find(el => el.textContent?.includes('first reply about lanterns'));
    const w = pA ? document.createTreeWalker(pA, NodeFilter.SHOW_TEXT) : null;
    const tA = w?.nextNode();
    if (!tA) throw new Error('reply A missing');
    const idx = (tA.textContent ?? '').indexOf('lanterns');
    const range = document.createRange();
    range.setStart(tA, idx);
    range.setEnd(tA, idx + 'lanterns'.length);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  });
  const saveBtns = chat.getByRole('button', { name: 'Save expression', exact: true });
  await saveBtns.nth(0).dispatchEvent('pointerdown');
  // Keyboard activation only works on the focused element. `locator.press`
  // re-resolves and focuses in one action, but a React commit between that
  // focus and the key event can still replace the button and drop focus to
  // the body (1/30 at workers=2). Wait for a mutation-free window first, so
  // the press lands on a settled node.
  await waitForDomQuiet(page);
  await saveBtns.nth(1).press('Enter');
  await expect(page.getByLabel('Expression', { exact: true })).toHaveValue('second reply about harbors');
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
});
