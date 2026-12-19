import { expect, test, type Page } from '@playwright/test';

/**
 * Step 0 pre-modification baseline (BRK initiative, ARCHITECTURE-SPEC §5.1 #5).
 *
 * Lands on the UNMODIFIED v10 / r11 tree and freezes today's behaviour so the
 * Batch A vocabulary work (parent/child review policies, shared review
 * selector, child-first translations) can be measured against it:
 *
 *  - a mixed v10 fixture renders in Vocabulary: a parent (`erklären`) with two
 *    children (`erklärt`, `erkläre`), an ignored word, a standalone word, a
 *    multi-word expression, and a not-yet-due word;
 *  - Batch A flips translation resolution to CHILD-FIRST (RECONCILED D3):
 *    `erklärt` carries its own translation in storage and the row now shows
 *    that own translation, never the parent's "to explain" (the empty-child
 *    fallback case is covered by brk-04-parent-child.spec.ts);
 *  - the ignored word is hidden by default (Show Ignored reveals it) and the
 *    summary total excludes it;
 *  - Review (due-only on, all languages/statuses, "Hide Parent Words" OFF)
 *    deals exactly the 5 due, non-ignored words — never the ignored word and
 *    never the not-yet-due word — and the hero/badge counts agree (5);
 *  - the retired v10 global "Hide Parent Words" switch is replaced by the
 *    per-language Review policy radio group (Batch A D4): choosing
 *    `parents-only` for German drops the linked child forms from the deck
 *    (5 → 3 due) while Vocabulary keeps every row visible.
 *
 * Behaviours that intentionally change in Batch A (touch long-press
 * WordStatusArc release, multi-word selection gestures) are deliberately NOT
 * covered by this file.
 */

// Far-future dueAt (2100-01-01) — a fixed, permanently not-due schedule.
const NOT_DUE_AT = 4_102_444_800_000;

const vocab = {
  // Parent lemma — own translation, no parentWord.
  'erklären_de': {
    id: 'brk-parent', word: 'erklären', translation: 'to explain', tags: [],
    status: 'learning-1', language: 'de', createdAt: 1000, updatedAt: 1000,
  },
  // Child 1 — own distinct translation in storage (shadowed by the parent's
  // in v10 display; see header comment).
  'erklärt_de': {
    id: 'brk-child-1', word: 'erklärt', translation: 'explains (child own)', tags: [],
    status: 'learning-2', language: 'de', parentWord: 'erklären',
    createdAt: 2000, updatedAt: 2000,
  },
  // Child 2 — no own translation; resolves to the parent's in v10.
  'erkläre_de': {
    id: 'brk-child-2', word: 'erkläre', translation: '', tags: [],
    status: 'new', language: 'de', parentWord: 'erklären',
    createdAt: 3000, updatedAt: 3000,
  },
  // Ignored — hidden by default, excluded from totals and from Review.
  'weglassen_de': {
    id: 'brk-ignored', word: 'weglassen', translation: 'to omit', tags: [],
    status: 'ignore', language: 'de', createdAt: 4000, updatedAt: 4000,
  },
  // Standalone word — no parent, due (never reviewed).
  'laufen_de': {
    id: 'brk-standalone', word: 'laufen', translation: 'to walk', tags: [],
    status: 'learning-3', language: 'de', createdAt: 5000, updatedAt: 5000,
  },
  // Independent multi-word expression.
  'auf jeden fall_de': {
    id: 'brk-phrase', word: 'auf jeden Fall', translation: 'in any case', tags: [],
    status: 'new', language: 'de', createdAt: 6000, updatedAt: 6000,
  },
  // Not yet due — visible in Vocabulary, excluded from the due-only deck.
  'gestern_de': {
    id: 'brk-not-due', word: 'gestern', translation: 'yesterday', tags: [],
    status: 'known', language: 'de', repetitions: 2, interval: 6, easeFactor: 2.5,
    dueAt: NOT_DUE_AT, lastReviewedAt: 9000,
    createdAt: 7000, updatedAt: 7000,
  },
};

// The deck Batch A must reproduce under "both" policy + due-only: every due,
// non-ignored word above except `gestern` (not due) and `weglassen` (ignored).
const DUE_WORDS = ['erklären', 'erklärt', 'erkläre', 'laufen', 'auf jeden Fall'];

const state = {
  schemaVersion: 10,
  texts: [{
    id: 'brk-baseline-text',
    title: 'Baseline Reader',
    content: 'Erklären erklärt heute alles. Auf jeden Fall laufen wir gestern los.',
    language: 'de',
    createdAt: 1,
    updatedAt: 1,
  }],
  vocabulary: vocab,
  languages: [
    { id: 'en', name: 'English', dictionaryUrlTemplate: 'https://example.com/{word}' },
    { id: 'de', name: 'German', dictionaryUrlTemplate: 'https://example.com/de/{word}' },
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
  },
  readingProgress: {},
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript((seed) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(seed));
    localStorage.setItem('briklet-theme', 'light');
  }, state);
});

/** Facing-face heading text (both faces mounted since D4; the non-facing
 *  face wrapper is aria-hidden, so a bare h2 locator resolves twice). */
async function facingCardWord(session: ReturnType<Page['locator']>): Promise<string> {
  return session.evaluate((wrap) => {
    const h2s = [...wrap.querySelectorAll('h2')];
    const facing = h2s.find((h) => {
      let el: HTMLElement | null = h;
      while (el && el !== wrap) {
        if (el.getAttribute('aria-hidden') === 'true') return false;
        el = el.parentElement;
      }
      return true;
    }) ?? h2s[0];
    return facing?.textContent?.trim() ?? '';
  });
}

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

/** Same labelled-summary reader history-counts.spec.ts uses. */
async function labeledValue(page: Page, label: string) {
  return page.evaluate((labelText) => {
    const els = [...document.querySelectorAll('div,section')];
    const hits = els.filter((e) => {
      const direct = [...e.querySelectorAll(':scope > div, :scope > p, :scope > span')].map((c) => c.textContent?.trim());
      return direct.includes(labelText);
    });
    const hit = hits.find((e) => /(^|\D)\d+(\D|$)/.test(e.textContent ?? '')) ?? hits[0];
    return hit?.textContent ?? '';
  }, label);
}

function savedVocabulary(page: Page) {
  return page.evaluate(() => {
    const blob = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return blob.vocabulary ?? {};
  });
}

test('Vocabulary renders the mixed v10 fixture with child-first translations and migrated counts', async ({ page }) => {
  await page.goto('/');
  await clickNav(page, /^Vocabulary/);
  await expect(page.getByRole('heading', { name: 'Vocabulary', level: 1 })).toBeVisible();

  // Default view: ignored word hidden; parent + children + standalone +
  // phrase + not-due are all listed (6 rows from 7 records).
  await expect(vocabRows(page)).toHaveCount(6);
  const rows = await rowTexts(page);
  const joined = rows.join('\n');
  for (const word of ['erklären', 'erklärt', 'erkläre', 'laufen', 'auf jeden Fall', 'gestern']) {
    expect(joined).toContain(word);
  }
  expect(joined).not.toContain('weglassen');
  expect(joined).not.toContain('to omit');

  // The multi-word entry renders as one phrase row with the PHRASE badge.
  const phraseRow = rows.find((t) => t.includes('auf jeden Fall')) ?? '';
  expect(phraseRow).toContain('PHRASE');
  expect(phraseRow).toContain('in any case');

  // Summary counts (shared countVocabulary): total excludes the ignored
  // record; learning = erklären/erklärt/laufen; known = gestern; ignored = 1.
  expect(await labeledValue(page, 'Total Words')).toContain('6');
  expect(await labeledValue(page, 'Learning')).toContain('3');
  expect(await labeledValue(page, 'Known')).toContain('1');
  expect(await labeledValue(page, 'Ignored')).toContain('1');

  // Batch A child-first resolution: searching the child's own surface finds
  // the child row, which displays its OWN translation, never the parent's.
  const search = page.getByPlaceholder('Search vocabulary...');
  await search.fill('erklärt');
  await expect(vocabRows(page)).toHaveCount(1);
  const childRows = await rowTexts(page);
  expect(childRows[0]).toContain('explains (child own)');
  expect(childRows[0]).not.toContain('to explain');

  // Searching the lemma finds the parent plus both children (children match
  // via their parentWord) — the v10 family link, layout-agnostic.
  await search.fill('erklären');
  await expect(vocabRows(page)).toHaveCount(3);
  await search.fill('');
  await expect(vocabRows(page)).toHaveCount(6);

  // Show Ignored reveals the ignored record intact; nothing else changes.
  await page.getByText('Show Ignored', { exact: true }).click();
  await expect(vocabRows(page)).toHaveCount(7);
  const withIgnored = (await rowTexts(page)).join('\n');
  expect(withIgnored).toContain('weglassen');
  expect(withIgnored).toContain('to omit');

  // Stored own translations / links / statuses survive untouched in the
  // persisted state (child-first display never mutates the stored values).
  await expect.poll(async () => (await savedVocabulary(page))['erklärt_de']?.translation).toBe('explains (child own)');
  const saved = await savedVocabulary(page);
  expect(saved['erklären_de'].translation).toBe('to explain');
  expect(saved['erklärt_de'].parentWord).toBe('erklären');
  expect(saved['erkläre_de'].parentWord).toBe('erklären');
  expect(saved['erkläre_de'].translation).toBe('');
  expect(saved['weglassen_de'].status).toBe('ignore');
  expect(saved['auf jeden fall_de'].word).toBe('auf jeden Fall');
  expect(saved['gestern_de'].dueAt).toBe(NOT_DUE_AT);
});

test('Review hero, badge and session deal exactly the 5 due words', async ({ page }) => {
  await page.goto('/');
  await clickNav(page, /^Review/);
  await expect(page.getByRole('button', { name: 'Start Review Session' })).toBeVisible();

  // Hero (due-only is the local default): 5 due cards; the metrics row
  // agrees (due 5, matching 6 — `gestern` matches but is not due).
  const hero = page.locator('[data-slot="review-hero"]');
  await expect(hero).toContainText('cards due now');
  expect(await hero.locator('[data-slot="review-count-deck"]').textContent()).toBe('5');
  await expect(page.locator('[data-slot="review-count-due"]')).toHaveText('5');
  await expect(page.locator('[data-slot="review-count-matching"]')).toHaveText('6');

  // Navigation due badge agrees (visible badges only; desktop sidebar and
  // mobile bottom bar mount the same badge for their own chrome).
  await expect.poll(async () => page.evaluate(() => {
    const badges = [...document.querySelectorAll('[data-slot="due-badge"]')]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => el.textContent?.trim());
    return badges.length > 0 && badges.every((t) => t === '5') ? badges.join(',') : badges.join(',');
  })).toBe('5');

  // Start the session and walk the whole deck Correct. The deck is shuffled,
  // so assert the dealt SET: exactly the due words — never `weglassen`
  // (ignored) and never `gestern` (not due).
  await page.getByRole('button', { name: 'Start Review Session' }).click();
  const session = page.locator('[data-slot="review-session"]');
  await expect(session).toBeVisible();

  const seen: string[] = [];
  for (let i = 0; i < DUE_WORDS.length; i++) {
    await expect(session.getByText(`${i} / 5`)).toBeVisible();
    if (i > 0) {
      const prev = seen[seen.length - 1];
      await expect.poll(async () => facingCardWord(session), { timeout: 5000 })
        .not.toBe(prev);
    }
    seen.push(await facingCardWord(session));
    await session.getByRole('button', { name: 'Correct', exact: true }).click();
    // Respect the 340ms grading lock: the next grade must wait for the
    // outgoing flight to clear or it is dropped by design.
    await expect(page.locator('[data-slot="review-card-outgoing"]')).toHaveCount(0, { timeout: 5_000 });
  }

  expect(new Set(seen).size).toBe(DUE_WORDS.length);
  expect([...seen].sort()).toEqual([...DUE_WORDS].sort());
  expect(seen).not.toContain('weglassen');
  expect(seen).not.toContain('gestern');

  await expect(page.getByText('Review Complete!')).toBeVisible();
});

test('Review policy parents-only drops child forms from the deck while Vocabulary keeps every row', async ({ page }) => {
  await page.goto('/');
  await clickNav(page, /^Vocabulary/);
  await expect(vocabRows(page)).toHaveCount(6);

  // The retired v10 switch is gone; every parent row stays visible.
  await expect(page.getByText('Hide Parent Words', { exact: true })).toHaveCount(0);
  const search = page.getByPlaceholder('Search vocabulary...');
  await search.fill('erklären');
  await expect(vocabRows(page)).toHaveCount(3);
  await search.fill('');
  await expect(vocabRows(page)).toHaveCount(6);

  // Review: open the per-language policy group via the German summary row
  // (default policy `both` deals the full 5-card due deck).
  await clickNav(page, /^Review/);
  await expect(page.getByRole('button', { name: 'Start Review Session' })).toBeVisible();
  await expect(page.locator('[data-slot="review-count-deck"]')).toHaveText('5');
  await page.locator('[data-slot="review-policy-summary-row"][data-language="de"]').click();
  const group = page.locator('[data-slot="review-policy-group"]');
  await expect(group).toBeVisible();
  await expect(group.locator('[data-policy="both"]')).toHaveAttribute('aria-checked', 'true');

  // parents-only (D4): linked child forms leave the deck; the lemma is
  // reviewed once instead — hero/metrics drop to due 3 (erklären, laufen,
  // phrase), matching 4 (plus the not-yet-due `gestern`).
  await group.locator('[data-policy="parents-only"]').click();
  await expect(page.locator('[data-slot="review-count-deck"]')).toHaveText('3');
  await expect(page.locator('[data-slot="review-count-due"]')).toHaveText('3');
  await expect(page.locator('[data-slot="review-count-matching"]')).toHaveText('4');

  await page.getByRole('button', { name: 'Start Review Session' }).click();
  const session = page.locator('[data-slot="review-session"]');
  await expect(session).toBeVisible();
  await expect(session.getByText('0 / 3')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Start Review Session' })).toBeVisible();
  await expect(session).toHaveCount(0);

  // The policy is review-scoped only: Vocabulary still lists all 6 rows.
  await clickNav(page, /^Vocabulary/);
  await expect(vocabRows(page)).toHaveCount(6);
});
