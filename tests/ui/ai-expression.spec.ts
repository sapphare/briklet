import { expect, test, type Page } from '@playwright/test';

/**
 * bai13-expression (§18/§24): explicit saving of useful expressions from
 * roleplay replies (and tutor replies where practical).
 *  - A compact "Save expression" action on a reply opens ONE inline editor
 *    prefilled with that reply; the expression and translation stay
 *    editable and nothing is written until the learner confirms.
 *  - Confirming is a purely local saveWord write (no AI request, works
 *    offline, no XP/streak), preserving the target language and, for a
 *    duplicate, the existing entry's status, notes and SRS schedule.
 * Synthetic seeds, mocked provider only; provider request bodies counted.
 */

const NOW = 1_700_000_000_000;

const baseVocabulary = {
  harbor_en: {
    id: 'v-harbor', word: 'harbor', translation: 'Hafen', tags: ['travel'], status: 'learning-1',
    language: 'en', usageContext: 'The ferry crossed the harbor at dawn.',
    definition: 'a sheltered place for ships',
    repetitions: 3, interval: 7, easeFactor: 2.5, dueAt: NOW - 1000,
    createdAt: NOW - 9000, updatedAt: NOW - 9000,
  },
  lantern_en: {
    id: 'v-lantern', word: 'lantern', translation: 'Laterne', tags: [], status: 'known',
    language: 'en', createdAt: NOW - 8000, updatedAt: NOW - 8000,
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
        + 'Zebra quantum harbor lantern glows at dawn beside wooden boats. '
        + 'Closing bells rang softly over the sleeping town.',
    }],
    vocabulary: baseVocabulary,
    ...overrides,
  };
}

const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];

async function prepare(page: Page, state: unknown, opts: { replyText?: string; replyTexts?: string[] } = {}) {
  bodies.length = 0;
  await page.addInitScript((s) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(s));
    sessionStorage.setItem('briklet_ai_key_openrouter', 'sk-or-v1-test-key-for-mocked-provider');
  }, state);
  await page.route('**/api/v1/chat/completions', async route => {
    bodies.push(route.request().postDataJSON());
    const content = opts.replyTexts?.[bodies.length - 1] ?? opts.replyText ?? 'Mock answer';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ choices: [{ message: { content } }] }),
    });
  });
  await page.goto('/');
}

type PersistedState = {
  vocabulary: Record<string, Record<string, unknown>>;
  gamification: { xp: { total: number; history: unknown[] }; streak: { current: number }; goals: unknown };
};

async function readState(page: Page): Promise<PersistedState> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}') as PersistedState);
}

async function goToLibrary(page: Page) {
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
  await settingsBtn.evaluate(el => (el as HTMLElement).click());
  const brikkyEntry = page.locator('[data-slot="reader-brikky"]');
  await expect(brikkyEntry).toBeVisible();
  await brikkyEntry.evaluate(el => (el as HTMLElement).click());
  await expect(page.locator('[role="dialog"] textarea')).toBeVisible();
}

const editorForm = (page: Page) =>
  page.locator('[role="dialog"] form[aria-label="Save expression to vocabulary"]');

async function startRoleplay(page: Page) {
  const dialog = page.locator('[role="dialog"]');
  await dialog.getByRole('tab', { name: 'Roleplay' }).click();
  await dialog.getByRole('radio', { name: /Café/ }).click();
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  await expect.poll(() => bodies.length).toBe(1);
  await expect(dialog.locator('p', { hasText: 'Mock answer' })).toBeVisible();
  return dialog;
}

async function tutorReplyAndOpenSave(page: Page) {
  const dialog = page.locator('[role="dialog"]');
  await dialog.locator('textarea').fill('What does harbor mean?');
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => bodies.length).toBe(1);
  await expect(dialog.locator('p', { hasText: 'harbor' }).first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Save expression', exact: true }).click();
  await expect(editorForm(page)).toBeVisible();
  return dialog;
}

test('roleplay: explicit editable save writes locally, no XP, zero extra requests', async ({ page }) => {
  await prepare(page, makeState());
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  const dialog = await startRoleplay(page);

  const before = await readState(page);
  await dialog.getByRole('button', { name: 'Save expression', exact: true }).click();

  // Editor opens prefilled with the tapped reply; nothing saved yet, and
  // confirming stays disabled until a translation is provided.
  const form = editorForm(page);
  await expect(form).toBeVisible();
  await expect(page.getByLabel('Expression', { exact: true })).toHaveValue('Mock answer');
  await expect(page.getByLabel('Translation', { exact: true })).toHaveValue('');
  const confirm = form.getByRole('button', { name: 'Save to vocabulary' });
  await expect(confirm).toBeDisabled();
  expect((await readState(page)).vocabulary['mock answer_en']).toBeUndefined();

  // Both fields are editable before the explicit confirmation.
  await page.getByLabel('Expression', { exact: true }).fill('the ferry leaves at dawn');
  await page.getByLabel('Translation', { exact: true }).fill('die Fähre fährt bei Morgengrauen');
  await expect(confirm).toBeEnabled();
  await confirm.click();

  await expect(form).toHaveCount(0);
  await expect(page.getByText('Saved to vocabulary')).toBeVisible();
  // Persistence is debounced (~500ms): poll until the entry lands.
  await expect.poll(async () =>
    (await readState(page)).vocabulary['the ferry leaves at dawn_en']?.translation,
  ).toBe('die Fähre fährt bei Morgengrauen');
  const after = await readState(page);
  const entry = after.vocabulary['the ferry leaves at dawn_en'];
  expect(entry).toMatchObject({
    word: 'the ferry leaves at dawn',
    translation: 'die Fähre fährt bei Morgengrauen',
    language: 'en',
    status: 'new',
    usageContext: 'Mock answer',
  });
  // No XP, streak or goal movement for an AI-reply save.
  expect(after.gamification.xp.total).toBe(before.gamification.xp.total);
  expect(after.gamification.xp.history).toHaveLength(before.gamification.xp.history.length);
  expect(after.gamification.streak.current).toBe(before.gamification.streak.current);
  expect(after.gamification.goals).toEqual(before.gamification.goals);
  // Saving made no provider request at all.
  expect(bodies).toHaveLength(1);
});

test('tutor: cancelling the editor saves nothing', async ({ page }) => {
  await prepare(page, makeState());
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  const dialog = page.locator('[role="dialog"]');
  await dialog.locator('textarea').fill('Give me a useful phrase');
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => bodies.length).toBe(1);
  await expect(dialog.locator('p', { hasText: 'Mock answer' })).toBeVisible();

  await dialog.getByRole('button', { name: 'Save expression', exact: true }).click();
  const form = editorForm(page);
  await expect(form).toBeVisible();
  await page.getByLabel('Expression', { exact: true }).fill('should not be saved');
  await page.getByLabel('Translation', { exact: true }).fill('darf nicht gespeichert werden');
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();

  await expect(form).toHaveCount(0);
  const after = await readState(page);
  expect(Object.keys(after.vocabulary).sort()).toEqual(Object.keys(baseVocabulary).sort());
  expect(bodies).toHaveLength(1);
});

test('duplicate: hint shown, changed translation only, status/SRS/notes preserved', async ({ page }) => {
  await prepare(page, makeState(), { replyText: 'harbor' });
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  const dialog = page.locator('[role="dialog"]');
  await dialog.locator('textarea').fill('What does harbor mean?');
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => bodies.length).toBe(1);
  await expect(dialog.locator('p', { hasText: 'harbor' }).first()).toBeVisible();

  const before = await readState(page);
  await dialog.getByRole('button', { name: 'Save expression', exact: true }).click();
  const form = editorForm(page);
  await expect(form).toBeVisible();
  // Prefilled from the reply and from the existing entry, with the hint.
  await expect(page.getByLabel('Expression', { exact: true })).toHaveValue('harbor');
  await expect(page.getByLabel('Translation', { exact: true })).toHaveValue('Hafen');
  await expect(form.getByText('Already in your vocabulary')).toBeVisible();

  await page.getByLabel('Translation', { exact: true }).fill('port (updated)');
  await form.getByRole('button', { name: 'Save to vocabulary' }).click();
  await expect(form).toHaveCount(0);
  await expect.poll(async () =>
    (await readState(page)).vocabulary['harbor_en']?.translation,
  ).toBe('port (updated)');

  const after = await readState(page);
  // Still exactly the seeded entries: no duplicate record was created.
  expect(Object.keys(after.vocabulary).sort()).toEqual(Object.keys(before.vocabulary).sort());
  expect(after.vocabulary['harbor_en']).toMatchObject({
    word: 'harbor',
    translation: 'port (updated)',
    language: 'en',
    status: 'learning-1',
    tags: ['travel'],
    usageContext: 'The ferry crossed the harbor at dawn.',
    definition: 'a sheltered place for ships',
    repetitions: 3,
    interval: 7,
    easeFactor: 2.5,
    dueAt: NOW - 1000,
  });
  expect(after.gamification.xp.total).toBe(before.gamification.xp.total);
  expect(bodies).toHaveLength(1);
});

test('offline: roleplay expression saves locally with no network', async ({ page }) => {
  await prepare(page, makeState());
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  const dialog = await startRoleplay(page);

  await page.context().setOffline(true);
  try {
    await dialog.getByRole('button', { name: 'Save expression', exact: true }).click();
    const form = editorForm(page);
    await expect(form).toBeVisible();
    await page.getByLabel('Expression', { exact: true }).fill('see you at the pier');
    await page.getByLabel('Translation', { exact: true }).fill('bis zum Pier');
    const confirm = form.getByRole('button', { name: 'Save to vocabulary' });
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(form).toHaveCount(0);
    await expect.poll(async () =>
      (await readState(page)).vocabulary['see you at the pier_en']?.translation,
    ).toBe('bis zum Pier');
    const after = await readState(page);
    expect(after.vocabulary['see you at the pier_en']).toMatchObject({
      word: 'see you at the pier',
      translation: 'bis zum Pier',
      language: 'en',
      status: 'new',
    });
    expect(bodies).toHaveLength(1);
  } finally {
    await page.context().setOffline(false);
  }
});

test('editor fits the viewport (narrow layout: stacked fields, buttons inside)', async ({ page }) => {
  await prepare(page, makeState());
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  const dialog = page.locator('[role="dialog"]');
  await dialog.locator('textarea').fill('Give me a useful phrase');
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => bodies.length).toBe(1);
  await expect(dialog.locator('p', { hasText: 'Mock answer' })).toBeVisible();

  await dialog.getByRole('button', { name: 'Save expression', exact: true }).click();
  const form = editorForm(page);
  await expect(form).toBeVisible();
  const geometry = await page.evaluate(() => {
    const formEl = document.querySelector('[role="dialog"] form[aria-label="Save expression to vocabulary"]');
    const expression = document.getElementById('save-expression-text');
    const translation = document.getElementById('save-expression-translation');
    const rect = (el: Element | null) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
    };
    return { viewport: window.innerWidth, form: rect(formEl), expression: rect(expression), translation: rect(translation) };
  });
  expect(geometry.form).not.toBeNull();
  expect(geometry.expression).not.toBeNull();
  expect(geometry.translation).not.toBeNull();
  // Everything sits inside the viewport width (the 320px narrow project is
  // the tight case; desktop passes the same geometry trivially).
  expect(geometry.form!.left).toBeGreaterThanOrEqual(0);
  expect(geometry.form!.right).toBeLessThanOrEqual(geometry.viewport + 1);
  expect(geometry.expression!.right).toBeLessThanOrEqual(geometry.viewport + 1);
  expect(geometry.translation!.right).toBeLessThanOrEqual(geometry.viewport + 1);
  // Fields stack vertically instead of overflowing sideways.
  expect(geometry.translation!.top).toBeGreaterThanOrEqual(geometry.expression!.bottom - 1);
});

test('retarget A→B untouched: prefill follows B and never overwrites it with A translation', async ({ page }) => {
  await prepare(page, makeState(), { replyText: 'harbor' });
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  await tutorReplyAndOpenSave(page);
  const form = editorForm(page);
  await expect(page.getByLabel('Expression', { exact: true })).toHaveValue('harbor');
  await expect(page.getByLabel('Translation', { exact: true })).toHaveValue('Hafen');

  const before = await readState(page);
  await page.getByLabel('Expression', { exact: true }).fill('lantern');
  // Untouched prefill follows the new target entry; no approval is needed
  // because nothing edited is being carried into it.
  await expect(page.getByLabel('Translation', { exact: true })).toHaveValue('Laterne');
  await expect(form.getByRole('checkbox')).toHaveCount(0);
  await form.getByRole('button', { name: 'Save to vocabulary' }).click();
  await expect(form).toHaveCount(0);
  await expect.poll(async () =>
    (await readState(page)).vocabulary['lantern_en']?.updatedAt,
  ).toBeGreaterThan(before.vocabulary['lantern_en'].updatedAt as number);

  const after = await readState(page);
  // Regression pin: B keeps its own translation/status — the stale A
  // prefill ("Hafen") must not overwrite it.
  expect(after.vocabulary['lantern_en']).toMatchObject({
    word: 'lantern', translation: 'Laterne', language: 'en', status: 'known',
  });
  expect(after.vocabulary['harbor_en']).toMatchObject({ translation: 'Hafen', status: 'learning-1' });
  expect(bodies).toHaveLength(1);
});

test('retarget A→new untouched: prefill clears and confirm waits for a translation', async ({ page }) => {
  await prepare(page, makeState(), { replyText: 'harbor' });
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  await tutorReplyAndOpenSave(page);
  const form = editorForm(page);

  await page.getByLabel('Expression', { exact: true }).fill('brand new phrase');
  await expect(page.getByLabel('Translation', { exact: true })).toHaveValue('');
  await expect(form.getByRole('checkbox')).toHaveCount(0);
  await expect(form.getByRole('button', { name: 'Save to vocabulary' })).toBeDisabled();

  await page.getByLabel('Translation', { exact: true }).fill('ganz neu');
  await form.getByRole('button', { name: 'Save to vocabulary' }).click();
  await expect(form).toHaveCount(0);
  await expect.poll(async () =>
    (await readState(page)).vocabulary['brand new phrase_en']?.translation,
  ).toBe('ganz neu');

  const after = await readState(page);
  expect(after.vocabulary['brand new phrase_en']).toMatchObject({
    word: 'brand new phrase', translation: 'ganz neu', language: 'en', status: 'new',
  });
  expect(after.vocabulary['harbor_en']).toMatchObject({ translation: 'Hafen', status: 'learning-1' });
  expect(bodies).toHaveLength(1);
});

test('cleaned-empty word is rejected: confirm stays disabled', async ({ page }) => {
  await prepare(page, makeState(), { replyText: 'harbor' });
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  await tutorReplyAndOpenSave(page);
  const form = editorForm(page);

  // "** **" is non-blank raw text but cleans to an empty expression.
  await page.getByLabel('Expression', { exact: true }).fill('** **');
  await page.getByLabel('Translation', { exact: true }).fill('etwas');
  await expect(form.getByRole('button', { name: 'Save to vocabulary' })).toBeDisabled();

  // Restoring a real word (the opening entry itself) re-enables confirm
  // with no approval step: the gate was the cleaned-empty word.
  await page.getByLabel('Expression', { exact: true }).fill('harbor');
  await expect(form.getByRole('checkbox')).toHaveCount(0);
  await expect(form.getByRole('button', { name: 'Save to vocabulary' })).toBeEnabled();
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(Object.keys((await readState(page)).vocabulary).sort()).toEqual(Object.keys(baseVocabulary).sort());
  expect(bodies).toHaveLength(1);
});

test('edited translation carried A→B requires deliberate approval', async ({ page }) => {
  await prepare(page, makeState(), { replyText: 'harbor' });
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  await tutorReplyAndOpenSave(page);
  const form = editorForm(page);

  await page.getByLabel('Translation', { exact: true }).fill('Hafen EDITED');
  await page.getByLabel('Expression', { exact: true }).fill('lantern');
  // The edited text stays, but saving it over B's translation is gated.
  await expect(page.getByLabel('Translation', { exact: true })).toHaveValue('Hafen EDITED');
  await expect(form.getByText('Use my edited translation for this existing entry')).toBeVisible();
  const confirm = form.getByRole('button', { name: 'Save to vocabulary' });
  await expect(confirm).toBeDisabled();

  await form.getByRole('checkbox').check();
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(form).toHaveCount(0);
  await expect.poll(async () =>
    (await readState(page)).vocabulary['lantern_en']?.translation,
  ).toBe('Hafen EDITED');

  const after = await readState(page);
  expect(after.vocabulary['lantern_en']).toMatchObject({ translation: 'Hafen EDITED', status: 'known' });
  expect(after.vocabulary['harbor_en']).toMatchObject({ translation: 'Hafen', status: 'learning-1' });
  expect(bodies).toHaveLength(1);
});

test('F17 selection is scoped to the tapped reply: another reply selection does not seed it', async ({ page }) => {
  await prepare(page, makeState(), {
    replyTexts: ['first reply about lanterns', 'second reply about harbors'],
  });
  await openBook(page, 'Alpha Flat');
  await openChatFromReader(page);
  const dialog = page.locator('[role="dialog"]');
  for (const prompt of ['first question', 'second question']) {
    await dialog.locator('textarea').fill(prompt);
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    await expect.poll(() => bodies.length).toBe(prompt === 'first question' ? 1 : 2);
  }
  await expect(dialog.locator('p', { hasText: 'second reply about harbors' })).toBeVisible();

  const selectWordIn = (needle: string, word: string) => page.evaluate(([n, w]) => {
    const paragraph = [...document.querySelectorAll('[role="dialog"] p')]
      .find(el => el.textContent?.includes(n));
    let node: Node | null = null;
    if (paragraph) {
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      let current: Node | null;
      while ((current = walker.nextNode())) {
        if (current.textContent?.includes(w)) { node = current; break; }
      }
    }
    if (!paragraph || !node) throw new Error(`selection target not found: ${n} / ${w}`);
    const start = (node.textContent ?? '').indexOf(w);
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + w.length);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }, [needle, word] as const);

  // Select inside reply A, then press Save on reply B: the editor must
  // seed from B itself, not from A's leftover selection (F17).
  await selectWordIn('first reply about lanterns', 'lanterns');
  await dialog.getByRole('button', { name: 'Save expression', exact: true }).nth(1).click();
  const form = editorForm(page);
  await expect(form).toBeVisible();
  await expect(page.getByLabel('Expression', { exact: true })).toHaveValue('second reply about harbors');
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(form).toHaveCount(0);

  // A selection inside B itself still seeds B's editor.
  await selectWordIn('second reply about harbors', 'harbors');
  await dialog.getByRole('button', { name: 'Save expression', exact: true }).nth(1).click();
  await expect(editorForm(page)).toBeVisible();
  await expect(page.getByLabel('Expression', { exact: true })).toHaveValue('harbors');
  await editorForm(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(bodies).toHaveLength(2);
});
