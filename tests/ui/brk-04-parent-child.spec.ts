import { expect, test, type Page } from '@playwright/test';

/**
 * BRK-04 acceptance (RECONCILED D3/D4, BATCH-A-UX §3): per-language review
 * policies, child-first translation, decoupled family updates, the
 * encountered-form save contract, picker cycle/self guards, and backup
 * round-trips (v11, v10 legacy, cyclic rejection).
 *
 * Fixture (all Spanish, all due): parent `querer` with children
 * `quiero` (own translation), `quieras` (own translation, also recorded
 * in the parent's forms[]), `quieres` (empty own translation), plus
 * standalone `casa`/`hablar`, the independent expression `de acuerdo`,
 * and attach-flow parents `empezar` (full metadata) / `llegar` (empty
 * own translation). Eligibility: both = 9 due, parents-only = 6
 * (children dropped), forms-only = 8 (the parent with linked children
 * dropped).
 */

const NOW = Date.now();

const vocabulary = {
  querer_es: {
    id: 'id-padre', word: 'querer', translation: 'to want', tags: [], status: 'learning-1',
    language: 'es', createdAt: NOW - 1000, updatedAt: NOW - 1000, dueAt: NOW - 5000,
    forms: [{ form: 'quieras', addedAt: NOW - 500 }],
  },
  quiero_es: {
    // Status `new` (with retained SRS fields) makes this child the single
    // card of the Spanish + New deck, so the grading test is deterministic
    // without storage tweaks (boot reconciliation would discard them).
    id: 'id-quiero', word: 'quiero', translation: 'I want', tags: [], status: 'new',
    language: 'es', parentId: 'id-padre', parentWord: 'querer',
    createdAt: NOW - 1000, updatedAt: NOW - 1000, dueAt: NOW - 4000,
    repetitions: 1, interval: 1, easeFactor: 2.5,
  },
  quieras_es: {
    id: 'id-quieras', word: 'quieras', translation: 'you want', tags: [], status: 'learning-2',
    language: 'es', parentId: 'id-padre', parentWord: 'querer',
    createdAt: NOW - 1000, updatedAt: NOW - 1000, dueAt: NOW - 3000,
  },
  quieres_es: {
    id: 'id-quieres', word: 'quieres', translation: '', tags: [], status: 'learning-1',
    language: 'es', parentId: 'id-padre', parentWord: 'querer',
    createdAt: NOW - 1000, updatedAt: NOW - 1000, dueAt: NOW - 2000,
  },
  casa_es: {
    id: 'id-casa', word: 'casa', translation: 'house', tags: [], status: 'known',
    language: 'es', createdAt: NOW - 1000, updatedAt: NOW - 1000, dueAt: NOW - 1000,
  },
  'de acuerdo_es': {
    id: 'id-expr', word: 'de acuerdo', translation: 'agreed', tags: [], status: 'known',
    language: 'es', createdAt: NOW - 1000, updatedAt: NOW - 1000,
  },
  hablar_es: {
    id: 'id-hablar', word: 'hablar', translation: 'to speak', tags: [], status: 'learning-3',
    language: 'es', createdAt: NOW - 1000, updatedAt: NOW - 1000, dueAt: NOW - 6000,
  },
  empezar_es: {
    id: 'id-empezar', word: 'empezar', translation: 'to begin', definition: 'comenzar',
    tags: ['verbs'], usageContext: 'empezar a + infinitivo', status: 'learning-1',
    language: 'es', createdAt: NOW - 1000, updatedAt: NOW - 1000, dueAt: NOW - 4000,
  },
  llegar_es: {
    id: 'id-llegar', word: 'llegar', translation: '', tags: [], status: 'learning-2',
    language: 'es', createdAt: NOW - 1000, updatedAt: NOW - 1000, dueAt: NOW - 3000,
  },
};

const state = {
  schemaVersion: 11,
  texts: [{
    id: 'brk04-text',
    title: 'BRK04 Reader',
    content: 'Si quieras comer y queriendo pensar, querido amigo, hablamos otro rato. Yo empiezo hoy y llego temprano; empezar sin prisa, quieran lo que quieran.',
    language: 'es',
    createdAt: 1,
    updatedAt: 1,
  }, {
    id: 'brk04-book',
    title: 'BRK04 Book',
    language: 'es', format: 'epub', content: '',
    chapters: [
      { id: 'bb1', title: 'Capítulo Uno', html: '<p>Hoy empiezo el viaje y quiero empezar sin prisa.</p><p>Empiezo de nuevo y llego al puerto.</p>' },
    ],
    createdAt: 1,
    updatedAt: 1,
  }],
  vocabulary,
  languages: [{ id: 'es', name: 'Spanish' }],
  settings: {
    fontSize: 18,
    lineHeight: 1.6,
    useBookFont: true,
    readerMode: 'scrolled',
    doubleTapAction: 'ignore',
    ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
    sidebarCollapsed: false,
    reviewPolicyByLanguage: {},
    homeLanguage: 'es',
  },
  preferences: {
    libraryLanguage: 'all',
    libraryCompletion: 'all',
    vocabularyLanguage: 'all',
    vocabularyStatus: 'all',
    reviewLanguage: 'es',
    reviewStatus: 'all',
    reviewDueOnly: true,
    reviewSessionLimit: 20,
    statsLanguage: 'all',
  },
  readingProgress: {},
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript((seed) => {
    if (!sessionStorage.getItem('__brk04_seeded')) {
      localStorage.setItem('briklet_app_state', JSON.stringify(seed));
      sessionStorage.setItem('__brk04_seeded', '1');
    }
    localStorage.setItem('briklet-theme', 'light');
  }, state);
});

async function clickNav(page: Page, name: RegExp) {
  const sidebarButton = page.locator('aside').getByRole('button', { name });
  if (await sidebarButton.isVisible()) {
    await sidebarButton.click();
    return;
  }
  await page.locator('nav.app-bottom-bar').getByRole('button', { name }).click();
}

const vocabRows = (page: Page) => page.locator('[data-slot="vocab-row"]');

async function rowTexts(page: Page): Promise<string[]> {
  return page.locator('[data-slot="vocab-row"]').evaluateAll((els) =>
    els.map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim()),
  );
}

function savedVocabulary(page: Page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}').vocabulary ?? {});
}

function savedState(page: Page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}'));
}

const isDesktop = () => test.info().project.name === 'desktop-chromium';

async function tapWord(page: Page, word: string) {
  const span = page.locator('span[data-start], span[data-word]', { hasText: word }).first();
  await expect(span).toBeVisible();
  if (isDesktop()) await span.click();
  else await span.tap();
}

async function openReader(page: Page) {
  await page.goto('/');
  await clickNav(page, /^Library/);
  const card = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: 'BRK04 Reader' });
  await card.getByRole('button', { name: 'Open book: BRK04 Reader' }).click();
  await expect(page.locator('span[data-start], span[data-word]').first()).toBeVisible();
}

test('policies switch counts non-destructively; Vocabulary keeps every row; child-first + fallback display', async ({ page }) => {
  await page.goto('/');
  await clickNav(page, /^Review/);
  await expect(page.locator('[data-slot="review-hero"]')).toBeVisible();

  const group = page.locator('[data-slot="review-policy-group"]');
  await expect(group).toBeVisible();
  await expect(group.locator('[data-policy="both"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('[data-slot="review-count-deck"]')).toHaveText('9');
  await expect(page.locator('[data-slot="review-count-due"]')).toHaveText('9');
  await expect(page.locator('[data-slot="review-count-matching"]')).toHaveText('9');

  const vocabBefore = JSON.stringify(await savedVocabulary(page));

  await group.locator('[data-policy="parents-only"]').click();
  await expect(group.locator('[data-policy="parents-only"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('[data-slot="review-count-deck"]')).toHaveText('6');
  await expect(page.locator('[data-slot="review-count-matching"]')).toHaveText('6');

  await group.locator('[data-policy="forms-only"]').click();
  await expect(page.locator('[data-slot="review-count-deck"]')).toHaveText('8');
  await expect(page.locator('[data-slot="review-count-matching"]')).toHaveText('8');

  await group.locator('[data-policy="both"]').click();
  await expect(page.locator('[data-slot="review-count-deck"]')).toHaveText('9');

  // Switching policies persisted entries/parentId/translations/contexts/
  // statuses/SRS are byte-identical: only settings changed.
  expect(JSON.stringify(await savedVocabulary(page))).toBe(vocabBefore);

  // The retired Hide-Parent-Words switch is gone; every row stays visible
  // in Vocabulary under every policy.
  await clickNav(page, /^Vocabulary/);
  await expect(page.getByText('Hide Parent Words', { exact: true })).toHaveCount(0);
  await expect(vocabRows(page)).toHaveCount(9);
  const rows = (await rowTexts(page)).join('\n');
  for (const word of ['querer', 'quiero', 'quieras', 'quieres', 'casa', 'de acuerdo', 'hablar', 'empezar', 'llegar']) {
    expect(rows).toContain(word);
  }

  // Child-first: `quiero` shows its OWN translation, never the parent's.
  const search = page.getByPlaceholder('Search vocabulary...');
  await search.fill('quiero');
  await expect(vocabRows(page)).toHaveCount(1);
  const [childRow] = await rowTexts(page);
  expect(childRow).toContain('I want');
  expect(childRow).not.toContain('to want');

  // Empty-child fallback: `quieres` (own translation '') displays the
  // parent's, without mutating the stored empty value.
  await search.fill('quieres');
  await expect(vocabRows(page)).toHaveCount(1);
  const [emptyChildRow] = await rowTexts(page);
  expect(emptyChildRow).toContain('to want');
  expect((await savedVocabulary(page)).quieres_es.translation).toBe('');
});

test('reviewing a child never alters its parent or siblings', async ({ page }) => {
  test.setTimeout(180_000);
  // Deterministic single-card deck: the seed makes `quiero` the only
  // Spanish `new` card, so the Spanish + New filter deals it alone
  // (the deck is shuffled, so a multi-card walk would be luck-based).
  await page.goto('/');
  const before = await savedVocabulary(page);

  await clickNav(page, /^Review/);
  const statusTrigger = page.locator(
    'xpath=//*[normalize-space()="Learning Status"]/following::button[@data-slot="select-trigger"][1]',
  );
  await statusTrigger.scrollIntoViewIfNeeded();
  await statusTrigger.click();
  await page.getByRole('option', { name: 'New', exact: true }).click();
  await expect(page.locator('[data-slot="review-count-deck"]')).toHaveText('1');

  await page.getByRole('button', { name: 'Start Review Session' }).click();
  const session = page.locator('[data-slot="review-session"]');
  await expect(session).toBeVisible();
  // Both faces stay mounted since the D4 deck change; read the FACING
  // face's heading (the non-facing wrapper is aria-hidden).
  await expect(session.locator('xpath=.//h2[not(ancestor::*[@aria-hidden="true"])]')).toHaveText('quiero');
  await session.getByRole('button', { name: 'Correct', exact: true }).click();
  // Grading persists through the debounced save queue; wait for it to land.
  await expect.poll(async () => (await savedVocabulary(page)).quiero_es?.updatedAt)
    .not.toBe(before.quiero_es.updatedAt);
  await page.keyboard.press('Escape');
  await expect(session).toHaveCount(0);

  const after = await savedVocabulary(page);
  // Parent and siblings byte-identical (status, SRS, updatedAt untouched).
  expect(after.querer_es).toEqual(before.querer_es);
  expect(after.quieras_es).toEqual(before.quieras_es);
  expect(after.quieres_es).toEqual(before.quieres_es);
  expect(after.casa_es).toEqual(before.casa_es);
  // The graded child itself did move (SRS applied by the shared scheduler).
  expect(after.quiero_es.dueAt).not.toBe(before.quiero_es.dueAt);
  expect(after.quiero_es.updatedAt).not.toBe(before.quiero_es.updatedAt);
});

async function pickParentInDialog(page: Page, dialog: ReturnType<Page['locator']>, search: string, optionText: string) {
  const picker = dialog.getByRole('button', { name: 'Parent vocabulary item', exact: true });
  await picker.click();
  await page.getByLabel('Search your vocabulary...').fill(search);
  await page.locator('[data-slot="parent-word-option"]', { hasText: optionText }).first().click();
  await expect(picker).toContainText(optionText);
}

test('encountered-form dialog defaults to Attach (forms[] only) and separate-card opt-in links a child', async ({ page }) => {
  test.setTimeout(240_000);
  await openReader(page);

  // 1) New form `queriendo` with parent `querer`: default Attach records
  // the form on the parent and creates NO separate child entry.
  await tapWord(page, 'queriendo');
  let dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await expect(dialog.getByText('Encountered form')).toBeVisible();
  await pickParentInDialog(page, dialog, 'querer', 'querer');
  const saveMode = dialog.locator('[data-slot="dialogs-save-mode"]');
  await expect(saveMode).toBeVisible();
  await expect(saveMode.locator('[data-save-mode="attach"]')).toHaveAttribute('aria-checked', 'true');
  // No translation typed: the parent's own translation must survive attach.
  await dialog.getByRole('button', { name: 'Familiar' }).click();
  await dialog.getByRole('button', { name: /Save Annotation/ }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => {
    const saved = await savedVocabulary(page);
    return saved.querer_es?.forms?.some((f: { form: string }) => f.form === 'queriendo') ?? false;
  }).toBe(true);
  let saved = await savedVocabulary(page);
  expect(saved.queriendo_es).toBeUndefined();
  expect(saved.querer_es.translation).toBe('to want');

  // 2) New form `querido` with the explicit separate-card opt-in: a linked
  // child entry is created (parentId + parentWord mirror).
  await tapWord(page, 'querido');
  dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await pickParentInDialog(page, dialog, 'querer', 'querer');
  await dialog.locator('[data-save-mode="separate"]').click();
  await expect(dialog.locator('[data-save-mode="separate"]')).toHaveAttribute('aria-checked', 'true');
  await dialog.locator('#translation').fill('wanted');
  await dialog.getByRole('button', { name: 'Familiar' }).click();
  await dialog.getByRole('button', { name: /Save Annotation/ }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await savedVocabulary(page)).querido_es?.translation ?? null).toBe('wanted');
  saved = await savedVocabulary(page);
  expect(saved.querido_es.parentId).toBe('id-padre');
  expect(saved.querido_es.parentWord).toBe('querer');
});

test('ParentWordPicker excludes self and descendants when editing the parent', async ({ page }) => {
  await page.goto('/');
  await clickNav(page, /^Vocabulary/);
  const search = page.getByPlaceholder('Search vocabulary...');
  await search.fill('querer');
  // Desktop table edits via the row-actions menu; the mobile list row
  // itself is the edit button.
  if (isDesktop()) {
    await page.getByRole('button', { name: 'Actions for querer' }).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
  } else {
    await page.getByRole('button', { name: 'querer, Edit', exact: true }).click();
  }
  const dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Encountered form')).toBeVisible();

  const picker = dialog.getByRole('button', { name: 'Parent vocabulary item', exact: true });
  await picker.click();
  const searchBox = page.getByLabel('Search your vocabulary...');
  const options = page.locator('[data-slot="parent-word-option"]');

  // Descendants can never be chosen (would close a cycle): filtered out.
  await searchBox.fill('quiero');
  await expect(options.filter({ hasText: 'quiero' })).toHaveCount(0);
  await searchBox.fill('quieras');
  await expect(options.filter({ hasText: 'quieras' })).toHaveCount(0);
  // Self is excluded too.
  await searchBox.fill('querer');
  await expect(options.filter({ hasText: 'querer' })).toHaveCount(0);
  // A standalone entry remains choosable.
  await searchBox.fill('casa');
  await expect(options.filter({ hasText: 'casa' })).toHaveCount(1);

  await page.keyboard.press('Escape');
  await dialog.getByRole('button', { name: 'Cancel' }).click().catch(() => undefined);
});

async function openSettings(page: Page) {
  const entry = page.getByRole('button', { name: 'Settings', exact: true }).filter({ visible: true }).first();
  await expect(entry).toBeVisible();
  await entry.click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
}

async function importBackupPayload(page: Page, payload: unknown, name = 'briklet_backup_import.json') {
  await page.locator('input[type="file"][accept=".json"]').setInputFiles({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(payload), 'utf8'),
  });
}

test('backup v11 round-trip, v10 legacy hideParentWords mapping, and cyclic backup rejection', async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto('/');
  await openSettings(page);

  // Export the seeded v11 state and keep the payload for the round-trip.
  // Capture the <a download> blob in-page (backup-share pattern): the
  // headless download-manager event is not reliable here.
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const blobs = new Map<string, Blob>();
    const originalCreate = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      const url = originalCreate(obj as Blob);
      if (obj instanceof Blob) blobs.set(url, obj);
      return url;
    };
    w.__brk04Download = null;
    document.addEventListener('click', (event) => {
      const target = event.target as { closest?: (sel: string) => HTMLAnchorElement | null } | null;
      const anchor = target?.closest?.('a[download]') ?? null;
      if (!anchor) return;
      const record = { filename: anchor.download, text: null as string | null };
      w.__brk04Download = record;
      const blob = blobs.get(anchor.href);
      if (blob) void blob.text().then((text) => { record.text = text; });
    }, true);
  });
  await page.reload();
  await openSettings(page);
  await page.getByRole('button', { name: 'Export Backup', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => {
    const record = (window as unknown as { __brk04Download?: { text: string | null } }).__brk04Download;
    return record?.text ?? null;
  }), { timeout: 15_000 }).not.toBeNull();
  const exportedText = await page.evaluate(() =>
    (window as unknown as { __brk04Download?: { text: string | null } }).__brk04Download?.text ?? '');
  const exportedPayload = JSON.parse(exportedText);
  expect(exportedPayload.schemaVersion).toBe(11);
  expect(exportedPayload.vocabulary.querer_es.parentId ?? null).toBeNull();

  // v10 legacy import: hideParentWords:true maps to forms-only, and the
  // legacy parentWord link derives a parentId without touching entries.
  const legacyParent = {
    id: 'legacy-parent', word: 'padre10', translation: 'father', tags: [], status: 'learning-1',
    language: 'es', createdAt: 1, updatedAt: 1,
  };
  const legacyChild = {
    id: 'legacy-child', word: 'hijo10', translation: '', tags: [], status: 'learning-2',
    language: 'es', parentWord: 'padre10', createdAt: 1, updatedAt: 1,
  };
  await importBackupPayload(page, {
    schemaVersion: 10,
    texts: [],
    vocabulary: { padre10_es: legacyParent, hijo10_es: legacyChild },
    languages: [{ id: 'es', name: 'Spanish' }],
    settings: { hideParentWords: true },
    readingProgress: {},
  }, 'legacy-v10.json');
  // The import path preserves the legacy parentWord label; the family
  // index resolves it at runtime (storage keeps parentId undefined until
  // a later saveWord re-link), so assert the label + the mapped policy.
  await expect.poll(async () => {
    const saved = await savedState(page);
    return saved.vocabulary?.hijo10_es?.parentWord ?? null;
  }).toBe('padre10');
  await expect.poll(async () => {
    const saved = await savedState(page);
    return saved.settings?.reviewPolicyByLanguage?.es ?? null;
  }).toBe('forms-only');
  expect((await savedState(page)).settings?.hideParentWords).toBeUndefined();
  expect((await savedVocabulary(page)).padre10_es.translation).toBe('father');

  // Cyclic backup (a -> b -> a via parentId) is rejected with importFailed
  // and the current data survives untouched.
  const cyclic = {
    schemaVersion: 11,
    texts: [],
    vocabulary: {
      aa_es: {
        id: 'id-aa', word: 'aa', translation: 'a', tags: [], status: 'new', language: 'es',
        parentId: 'id-bb', createdAt: 1, updatedAt: 1,
      },
      bb_es: {
        id: 'id-bb', word: 'bb', translation: 'b', tags: [], status: 'new', language: 'es',
        parentId: 'id-aa', createdAt: 1, updatedAt: 1,
      },
    },
    languages: [{ id: 'es', name: 'Spanish' }],
    settings: {},
    readingProgress: {},
  };
  await importBackupPayload(page, cyclic, 'cyclic-backup.json');
  await expect(page.getByText('Failed to import data. Invalid file format.', { exact: true })).toBeVisible();
  expect((await savedVocabulary(page)).hijo10_es).toBeTruthy();
  expect((await savedVocabulary(page)).aa_es).toBeUndefined();
  await expect(page.getByText('Failed to import data. Invalid file format.', { exact: true })).toHaveCount(0, { timeout: 15_000 });

  // Round-trip: importing the exported v11 backup restores the fixture.
  await importBackupPayload(page, exportedPayload, 'brk04-roundtrip.json');
  await expect.poll(async () => (await savedVocabulary(page)).querer_es?.id ?? null).toBe('id-padre');
  const restored = await savedVocabulary(page);
  expect(restored.quiero_es.parentId).toBe('id-padre');
  expect(restored.querer_es.forms?.some((f: { form: string }) => f.form === 'quieras')).toBe(true);
});

// --- Attach-to-parent recognition (Issue A): an encountered form attached
// to an existing parent resolves everywhere the parent does: reader
// highlight, popup/tooltip linkage, dialog prefill, Vocabulary forms search.

async function openBook(page: Page) {
  await page.goto('/');
  await clickNav(page, /^Library/);
  const card = page.locator('[data-slot="library-card-grid"], [data-slot="library-card-list"]').filter({ hasText: 'BRK04 Book' });
  await card.getByRole('button', { name: 'Open book: BRK04 Book' }).click();
  await expect(page.locator('span[data-word]').first()).toBeVisible();
}

async function expectParentHighlight(page: Page, word: string) {
  // empezar is learning-1: its reading fill is bg-[#E36F1C]; the gray
  // unannotated treatment (text-gray-500) must be gone immediately.
  const span = page.locator('span[data-start], span[data-word]', { hasText: word }).first();
  await expect.poll(async () => span.evaluate((el) => el.className), { timeout: 10_000 })
    .toContain('bg-[#E36F1C]');
  expect(await span.evaluate((el) => el.className)).not.toContain('text-gray-500');
}

async function exerciseEmpezarAttach(page: Page) {
  const before = (await savedVocabulary(page)).empezar_es;
  expect(before?.translation).toBe('to begin');

  // Attach the encountered form `empiezo` to the existing parent `empezar`
  // (default Attach mode; no status chip or translation typed).
  await tapWord(page, 'empiezo');
  const dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await expect(dialog.getByText('Encountered form')).toBeVisible();
  await pickParentInDialog(page, dialog, 'empezar', 'empezar');
  await expect(dialog.locator('[data-save-mode="attach"]')).toHaveAttribute('aria-checked', 'true');
  const saveButton = dialog.getByRole('button', { name: /Save Annotation/ });
  await expect(saveButton).toBeEnabled();
  await saveButton.click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => {
    const saved = await savedVocabulary(page);
    return saved.empezar_es?.forms?.some((f: { form: string }) => f.form === 'empiezo') ?? false;
  }).toBe(true);

  // No separate child card; the parent's own metadata is intact (only
  // forms[] gained the new surface).
  const afterAttach = await savedVocabulary(page);
  expect(afterAttach.empiezo_es).toBeUndefined();
  for (const key of ['id', 'word', 'translation', 'definition', 'tags', 'usageContext', 'status', 'language'] as const) {
    expect(afterAttach.empezar_es[key], `empezar.${key} unchanged`).toEqual(before[key]);
  }

  // Immediate recognition in the reader: empezar's learning-1 highlight.
  await expectParentHighlight(page, 'empiezo');

  // Popup (touch tap) / hover tooltip (desktop) resolves to the parent:
  // empezar's translation plus the Linked-to line.
  const popup = page.locator('[data-slot="word-info-popup"]');
  let reopenDialog: ReturnType<Page['locator']>;
  if (isDesktop()) {
    await page.locator('span[data-start], span[data-word]', { hasText: 'empiezo' }).first().hover();
    await expect(popup).toBeVisible({ timeout: 10_000 });
    await expect(popup).toContainText('to begin');
    await expect(popup).toContainText('Linked to empezar');
    await page.mouse.move(5, 5);
    await page.waitForTimeout(300);
    await tapWord(page, 'empiezo');
    reopenDialog = page.locator('[data-slot="dialog-content"]');
  } else {
    await tapWord(page, 'empiezo');
    await expect(popup).toBeVisible({ timeout: 10_000 });
    await expect(popup).toContainText('to begin');
    await expect(popup).toContainText('Linked to empezar');
    await popup.getByRole('button', { name: /More details/ }).click();
    reopenDialog = page.locator('[data-slot="dialog-content"]');
  }
  await expect(reopenDialog).toBeVisible({ timeout: 10_000 });
  // Re-opening pre-populates empezar as the parent (attachedParent init).
  const picker = reopenDialog.getByRole('button', { name: 'Parent vocabulary item', exact: true });
  await expect(picker).toContainText('empezar');
  await reopenDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(reopenDialog).toBeHidden();

  // Vocabulary search by the attached surface finds the parent row, with
  // the forms indicator naming the surface.
  await page.goto('/');
  await clickNav(page, /^Vocabulary/);
  await page.getByPlaceholder('Search vocabulary...').fill('empiezo');
  await expect(vocabRows(page)).toHaveCount(1);
  const row = vocabRows(page).first();
  await expect(row).toContainText('empezar');
  await expect(row.locator('[data-slot="vocab-forms"]')).toContainText('empiezo');
}

test('attach empiezo to empezar in the flat reader: highlight, popup, prefill, metadata, vocab search', async ({ page }) => {
  test.setTimeout(300_000);
  await openReader(page);
  await exerciseEmpezarAttach(page);
});

test('attach empiezo to empezar in the chaptered book: highlight, popup, prefill, metadata, vocab search', async ({ page }) => {
  test.setTimeout(300_000);
  await openBook(page);
  await exerciseEmpezarAttach(page);
});

test('attaching to an empty-translation or status-new parent keeps Save enabled and saves cleanly', async ({ page }) => {
  test.setTimeout(300_000);
  await openReader(page);

  // Parent `llegar` exists with an empty own translation: attaching the
  // new form `llego` must not require a typed translation or a status.
  await tapWord(page, 'llego');
  let dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await pickParentInDialog(page, dialog, 'llegar', 'llegar');
  await expect(dialog.locator('[data-save-mode="attach"]')).toHaveAttribute('aria-checked', 'true');
  const saveLlegar = dialog.getByRole('button', { name: /Save Annotation/ });
  await expect(saveLlegar).toBeEnabled();
  await saveLlegar.click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => {
    const saved = await savedVocabulary(page);
    return saved.llegar_es?.forms?.some((f: { form: string }) => f.form === 'llego') ?? false;
  }).toBe(true);
  let saved = await savedVocabulary(page);
  expect(saved.llego_es).toBeUndefined();
  expect(saved.llegar_es.translation).toBe('');

  // Parent `quiero` exists with status `new`: attaching `quieran` likewise
  // keeps Save enabled with no status chip picked first.
  await tapWord(page, 'quieran');
  dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await pickParentInDialog(page, dialog, 'quiero', 'quiero');
  await expect(dialog.locator('[data-save-mode="attach"]')).toHaveAttribute('aria-checked', 'true');
  const saveQuiero = dialog.getByRole('button', { name: /Save Annotation/ });
  await expect(saveQuiero).toBeEnabled();
  await saveQuiero.click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => {
    const current = await savedVocabulary(page);
    return current.quiero_es?.forms?.some((f: { form: string }) => f.form === 'quieran') ?? false;
  }).toBe(true);
  saved = await savedVocabulary(page);
  expect(saved.quieran_es).toBeUndefined();
  expect(saved.quiero_es.status).toBe('new');
  expect(saved.quiero_es.translation).toBe('I want');
});
