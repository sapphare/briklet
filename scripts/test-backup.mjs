// Smoke test for backup helpers: src/lib/backup.ts.
// Run: npm run test:backup
import { getLastBackupTime, downloadBackup, exportBackup, backupFilename, BACKUP_STORAGE_KEY, sanitizeImportedReadingProgress, applyImportAiConsent, isValidBackupState, sanitizeImportedTexts, sanitizeImportedVocabulary, sanitizeImportedGamification } from '../src/lib/backup.ts';
import { createDefaultGamification, updateStreak } from '../src/lib/gamification.ts';

import { migrateState, normalizeReviewSettings } from '../src/lib/migrations.ts';
import { assert } from './test-helpers.mjs';

// --- minimal browser-global stubs (Node has no DOM/localStorage) ------------

const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => {
    storage.set(k, String(v));
  },
  removeItem: (k) => {
    storage.delete(k);
  },
};

let capturedBlob = null;
let capturedUrl = null;
const fakeLink = { href: '', download: '', clicked: false, click() { this.clicked = true; } };
let removedLinkCount = 0;
globalThis.document = {
  createElement: (tag) => (tag === 'a' ? fakeLink : null),
  body: { appendChild() {}, removeChild() { removedLinkCount++; } },
};
URL.createObjectURL = (blob) => {
  capturedBlob = blob;
  capturedUrl = 'blob:mock-url';
  return capturedUrl;
};
URL.revokeObjectURL = () => {};

// --- getLastBackupTime ------------------------------------------------------

{
  storage.clear();
  assert(getLastBackupTime() === 0, 'no stored timestamp → 0');
}

{
  storage.clear();
  storage.set(BACKUP_STORAGE_KEY, String(Date.now() - 1000));
  const t = getLastBackupTime();
  assert(t > 0 && t <= Date.now(), `valid past timestamp returned (got ${t})`);
}

{
  storage.clear();
  storage.set(BACKUP_STORAGE_KEY, 'not-a-number');
  assert(getLastBackupTime() === 0, 'garbage timestamp → 0');
}

// A future/clock-skewed timestamp must clamp to 0 so auto-backup can never be
// disabled forever by a wrong clock.
{
  storage.clear();
  storage.set(BACKUP_STORAGE_KEY, String(Date.now() + 24 * 60 * 60 * 1000));
  assert(getLastBackupTime() === 0, `future timestamp clamps to 0 (got ${getLastBackupTime()})`);
}

// --- downloadBackup ---------------------------------------------------------

{
  storage.clear();
  const state = {
    texts: [{ id: 't1', title: 'Test', content: 'hallo welt', language: 'de', createdAt: 1, updatedAt: 2 }],
    vocabulary: {
      hallo_de: {
        id: 'w1', word: 'hallo', language: 'de', translation: 'hello', tags: [], status: 'known',
        createdAt: 1, updatedAt: 2,
      },
    },
    languages: [{ id: 'de', name: 'German' }],
    settings: { fontSize: 18, lineHeight: 1.6, libraryLayout: 'list', ankiExportFields: { definition: true, imageUrl: false, tags: true, sourceText: true } },
    gamification: createDefaultGamification(),
    readingProgress: { t1: { chapterIndex: -1, scrollTop: 0, updatedAt: 1 } },
  };
  downloadBackup(state);

  // Payload shape: durable state slices + version + exportedAt, including
  // portable readingProgress (Batch C; sanitized against texts on import).
  const payload = JSON.parse(await capturedBlob.text());
  assert(Array.isArray(payload.texts) && payload.texts.length === 1, 'texts included');
  assert(payload.vocabulary.hallo_de, 'vocabulary included');
  assert(payload.languages.length === 1, 'languages included');
  assert(payload.settings.fontSize === 18, 'settings included');
  assert(JSON.stringify(payload.gamification) === JSON.stringify(state.gamification), 'gamification round-trips through backup JSON');
  const restored = migrateState(payload);
  assert(JSON.stringify(restored.gamification) === JSON.stringify(state.gamification), 'restore preserves streak availability and preferences');
  assert(payload.schemaVersion === restored.schemaVersion, 'backup stamps the current schema so importing does not replay old migrations');
  assert(payload.settings.libraryLayout === 'list', 'library layout choice included in backup settings');
  assert(restored.settings.libraryLayout === 'list', 'library layout round-trips through backup import');
  // An older backup taken before the layout existed imports with the grid
  // default instead of an undefined layout.
  const oldPayload = JSON.parse(JSON.stringify(payload));
  delete oldPayload.settings.libraryLayout;
  oldPayload.schemaVersion = 8;
  assert(migrateState(oldPayload).settings.libraryLayout === 'grid', 'pre-layout backup imports with the grid default');
  const freeze = createDefaultGamification();
  freeze.settings.streakFreeze = true;
  freeze.streak = { current: 3, longest: 3, lastActiveDate: '2026-01-01', history: ['2026-01-01'], freezeAvailable: true };
  const imported = migrateState(JSON.parse(JSON.stringify({ ...payload, gamification: freeze })));
  const resumed = updateStreak(imported.gamification.streak, new Date(2026, 0, 3, 12).getTime(), imported.gamification.settings.streakFreeze);
  assert(resumed.current === 4 && !resumed.freezeAvailable, 'imported earned freeze bridges one missed day and counts the return');
  const spent = migrateState(JSON.parse(JSON.stringify({ ...payload, gamification: { ...freeze, streak: resumed } })));
  assert(updateStreak(spent.gamification.streak, new Date(2026, 0, 5, 12).getTime(), true).current === 1, 'restoring a consumed freeze cannot spend it again');
  assert(payload.version === '1.0.0', 'version stamped');
  assert(Number.isFinite(payload.exportedAt), 'exportedAt is a timestamp');
  assert('readingProgress' in payload, 'readingProgress is included in backups (Batch C)');
  assert(
    JSON.stringify(payload.readingProgress) === JSON.stringify(state.readingProgress),
    'readingProgress round-trips through the backup payload',
  );
  assert(
    JSON.stringify(sanitizeImportedReadingProgress(payload.readingProgress, payload.texts))
      === JSON.stringify(state.readingProgress),
    'imported readingProgress survives sanitization against the imported texts',
  );

  // Download mechanics: an <a> with the dated filename was created + clicked.
  assert(capturedUrl === 'blob:mock-url', 'object URL created');
  assert(
    /^briklet_backup_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.json$/.test(fakeLink.download),
    `filename carries date+time (got "${fakeLink.download}")`,
  );
  assert(fakeLink.clicked === true, 'link clicked');
  // Anchor removal is DEFERRED with the URL revoke (Safar 2026-12-15: a
  // synchronous removeChild after click() cancels the not-yet-started
  // download in Safari/Firefox-class engines — toast said downloaded but
  // no file ever landed). Nothing may be removed synchronously.
  assert(removedLinkCount === 0, 'anchor not removed synchronously after click (deferred cleanup)');

  // The once-per-24h gate timestamp was recorded.
  const recorded = storage.get(BACKUP_STORAGE_KEY);
  assert(recorded && Number(recorded) > 0 && Number(recorded) <= Date.now(), 'backup timestamp recorded');
}

// --- blob download vs the global click handler (Badbin root cause) --------
// src/main.tsx capture-intercepts anchor clicks and preventDefault()ed every
// non-http(s) URL — blob: backup/CSV downloads were cancelled before they
// could start (unit tests never load main.tsx, so only a real browser saw it).
{
  const { readFileSync } = await import('node:fs');
  const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
  const exemptAt = main.indexOf("anchor.hasAttribute('download')");
  const blockAt = main.indexOf("url.protocol !== 'http:'");
  assert(exemptAt > 0 && blockAt > 0 && exemptAt < blockAt, 'main.tsx exempts download anchors BEFORE the protocol block');
  const vocab = readFileSync(new URL('../src/views/VocabularyView.tsx', import.meta.url), 'utf8');
  const csvAt = vocab.indexOf('briklet_anki_export_');
  const csvSegment = vocab.slice(csvAt, csvAt + 700);
  assert(csvSegment.includes('setTimeout'), 'CSV export defers anchor cleanup');
  assert(csvSegment.indexOf('removeChild') > csvSegment.indexOf('setTimeout'), 'CSV anchor removed only inside the deferred cleanup');
  assert(csvSegment.includes('revokeObjectURL'), 'CSV object URL revoked in cleanup');
}

// --- exportBackup routing ---------------------------------------------------
// Native (injected BackupSharePlugin stand-in), Web Share Level 2, and the
// <a download> fallback. The auto-backup timestamp is stamped only on
// 'shared'/'downloaded' — never on cancel or error.

const sampleState = {
  texts: [
    { id: 'en1', title: 'Harbour at dawn', content: 'The harbour was quiet before dawn.', language: 'en', createdAt: 1, updatedAt: 2 },
    { id: 'it1', title: 'Il porto all’alba', content: 'Il porto era tranquillo prima dell’alba.', language: 'it', createdAt: 1, updatedAt: 2 },
    { id: 'ru1', title: 'Гавань на рассвете', content: 'Гавань была тихой перед рассветом.', language: 'ru', createdAt: 1, updatedAt: 2 },
    { id: 'tg1', title: 'Бандар дар саҳар', content: 'Бандар пеш аз саҳар ором буд.', language: 'tg', createdAt: 1, updatedAt: 2 },
    { id: 'fa1', title: 'بندر در سحر', content: 'بندر پیش از سحر آرام بود. می\u200Cروم به خانه.', language: 'fa', createdAt: 1, updatedAt: 2 },
    { id: 'ar1', title: 'الميناء عند الفجر', content: 'كان الميناء هادئًا قبل الفجر.', language: 'ar', createdAt: 1, updatedAt: 2 },
  ],
  vocabulary: {
    hallo_de: {
      id: 'w1', word: 'hallo', language: 'de', translation: 'hello', tags: [], status: 'known',
      createdAt: 1, updatedAt: 2,
    },
    ktab_fa: {
      id: 'w2', word: 'کتاب', language: 'fa', translation: 'book', tags: ['n'], status: 'learning',
      createdAt: 1, updatedAt: 2,
    },
  },
  languages: [
    { id: 'en', name: 'English' },
    { id: 'it', name: 'Italiano' },
    { id: 'ru', name: 'Русский' },
    { id: 'tg', name: 'Тоҷикӣ' },
    { id: 'fa', name: 'فارسی' },
    { id: 'ar', name: 'العربية' },
  ],
  settings: { fontSize: 18, lineHeight: 1.6, libraryLayout: 'list', ankiExportFields: { definition: true, imageUrl: false, tags: true, sourceText: true } },
  gamification: createDefaultGamification(),
};

const originalNavigator = globalThis.navigator;
const stubNavigator = (value) => {
  Object.defineProperty(globalThis, 'navigator', { value, configurable: true, writable: true });
};
const resetDownloadFake = () => {
  fakeLink.clicked = false;
  fakeLink.download = '';
  capturedBlob = null;
};

// Filename format is deterministic for a fixed local timestamp.
{
  assert(
    backupFilename(new Date(2026, 0, 2, 3, 4, 5)) === 'briklet_backup_2026-01-02_03-04-05.json',
    'backupFilename pads local date+time components',
  );
}

// Browser fallback: no Web Share at all → <a download>, stamped.
{
  stubNavigator({});
  storage.clear();
  resetDownloadFake();
  const result = await exportBackup(sampleState, { now: new Date(2026, 11, 14, 13, 5, 9), title: 'Export Backup' });
  assert(result.outcome === 'downloaded', 'fallback outcome is downloaded');
  assert(result.filename === 'briklet_backup_2026-12-14_13-05-09.json', `fallback filename (got "${result.filename}")`);
  assert(fakeLink.clicked === true && fakeLink.download === result.filename, 'fallback link clicked with the dated name');
  assert(JSON.parse(await capturedBlob.text()).texts.length === 6, 'fallback payload carries every sample text');
  assert(storage.has(BACKUP_STORAGE_KEY), 'downloaded stamps the auto-backup timestamp');
}

// Web Share Level 2 success: the File itself is shared, then stamped.
{
  let sharedData = null;
  stubNavigator({
    canShare: (data) => Boolean(data?.files?.length),
    share: async (data) => { sharedData = data; },
  });
  storage.clear();
  resetDownloadFake();
  const result = await exportBackup(sampleState, { title: 'Export Backup' });
  assert(result.outcome === 'shared', 'web share outcome is shared');
  assert(sharedData?.files?.length === 1, 'web share receives exactly one file');
  assert(sharedData.files[0].name === result.filename, 'shared file keeps the backup filename');
  assert(sharedData.files[0].type === 'application/json', 'shared file is application/json');
  assert(JSON.parse(await sharedData.files[0].text()).schemaVersion !== undefined, 'shared file parses as a backup payload');
  assert(fakeLink.clicked === false, 'web share path does not click a download link');
  assert(storage.has(BACKUP_STORAGE_KEY), 'web share stamps the auto-backup timestamp');
}

// Web Share cancellation (AbortError) → cancelled, never stamped.
{
  stubNavigator({
    canShare: () => true,
    share: async () => { throw new DOMException('The user aborted a share request.', 'AbortError'); },
  });
  storage.clear();
  resetDownloadFake();
  const result = await exportBackup(sampleState);
  assert(result.outcome === 'cancelled', 'AbortError maps to cancelled');
  assert(!storage.has(BACKUP_STORAGE_KEY), 'cancelled web share does not stamp');
}

// Web Share failure (non-abort) → falls back to <a download>, stamped.
// (Contract change: desktop Safari/Chromium share stacks fail
// transiently; rejecting here surfaced a false 'export failed' toast
// even though a plain download would have worked.)
{
  stubNavigator({
    canShare: () => true,
    share: async () => { throw new Error('share unavailable'); },
  });
  storage.clear();
  resetDownloadFake();
  const result = await exportBackup(sampleState);
  assert(result.outcome === 'downloaded', 'non-abort web share error falls back to download');
  assert(fakeLink.clicked === true && fakeLink.download === result.filename, 'fallback clicks the download link with the dated name');
  assert(storage.has(BACKUP_STORAGE_KEY), 'fallback download stamps');
}

// canShare refuses files → clean fall-through to the download, share untouched.
{
  let shareCalled = false;
  stubNavigator({
    canShare: () => false,
    share: async () => { shareCalled = true; },
  });
  storage.clear();
  resetDownloadFake();
  const result = await exportBackup(sampleState);
  assert(result.outcome === 'downloaded', 'canShare=false falls through to download');
  assert(shareCalled === false, 'canShare=false never invokes share');
  assert(storage.has(BACKUP_STORAGE_KEY), 'fall-through download stamps');
}

// Native Android share (injected plugin): shared → stamped, payload intact.
let nativeCaptured = null;
{
  storage.clear();
  resetDownloadFake();
  const result = await exportBackup(sampleState, {
    title: 'Export Backup',
    nativeShare: async (options) => { nativeCaptured = options; return { status: 'shared' }; },
  });
  assert(result.outcome === 'shared', 'native shared outcome is shared');
  assert(/^briklet_backup_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.json$/.test(nativeCaptured.filename), 'native filename is the dated safe basename');
  assert(nativeCaptured.title === 'Export Backup', 'native share receives the caller title');
  const payload = JSON.parse(nativeCaptured.content);
  assert(payload.texts.length === 6, 'native payload carries every sample text');
  assert(JSON.stringify(payload.readingProgress) === '{}', 'native payload carries readingProgress ({} when the caller supplies none)');
  assert(fakeLink.clicked === false, 'native path does not click a download link');
  assert(storage.has(BACKUP_STORAGE_KEY), 'native shared stamps the auto-backup timestamp');
}

// Native cancellation → cancelled, never stamped.
{
  storage.clear();
  resetDownloadFake();
  const result = await exportBackup(sampleState, {
    nativeShare: async () => ({ status: 'cancelled' }),
  });
  assert(result.outcome === 'cancelled', 'native cancelled passes through');
  assert(!storage.has(BACKUP_STORAGE_KEY), 'native cancel does not stamp');
}

// Native failure → rejects, never stamped.
{
  storage.clear();
  let threw = false;
  try {
    await exportBackup(sampleState, {
      nativeShare: async () => { throw new Error('no activity'); },
    });
  } catch { threw = true; }
  assert(threw, 'native share error rejects');
  assert(!storage.has(BACKUP_STORAGE_KEY), 'native failure does not stamp');
}

// Desktop SAVE-dialog route: saved → downloaded+stamped, cancelled →
// silent, errors reject loudly (WKWebView <a download> fake-succeeds).
{
  storage.clear();
  resetDownloadFake();
  let desktopCaptured = null;
  const saved = await exportBackup(sampleState, {
    desktopSave: async (filename, content) => { desktopCaptured = { filename, content }; return { status: 'saved' }; },
  });
  assert(saved.outcome === 'downloaded', 'desktop saved maps to downloaded');
  assert(/^briklet_backup_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.json$/.test(desktopCaptured.filename), 'desktop filename is the dated safe basename');
  assert(JSON.parse(desktopCaptured.content).texts.length === 6, 'desktop payload carries every sample text');
  assert(fakeLink.clicked === false, 'desktop path never clicks a download link');
  assert(storage.has(BACKUP_STORAGE_KEY), 'desktop saved stamps');

  storage.clear();
  const cancelled = await exportBackup(sampleState, { desktopSave: async () => ({ status: 'cancelled' }) });
  assert(cancelled.outcome === 'cancelled', 'desktop cancel passes through');
  assert(!storage.has(BACKUP_STORAGE_KEY), 'desktop cancel does not stamp');

  for (const [label, desktopSave] of [
    ['write error', async () => ({ error: 'BACKUP_WRITE_FAILED' })],
    ['older shell without save_backup', async () => null],
    ['bridge rejection', async () => { throw new Error('bridge gone'); }],
  ]) {
    storage.clear();
    let threw = false;
    try { await exportBackup(sampleState, { desktopSave }); } catch { threw = true; }
    assert(threw, `desktop ${label} rejects instead of fake-succeeding`);
    assert(!storage.has(BACKUP_STORAGE_KEY), `desktop ${label} does not stamp`);
  }
}

// Multilingual round-trip: the exact bytes handed to the native plugin
// import back through migrateState (SettingsView.importData's path) with
// EN/IT/RU/TG/FA/AR titles, contents, vocabulary and languages intact.
{
  const exported = JSON.parse(nativeCaptured.content);
  const restored = migrateState(exported);
  assert(restored.texts.length === sampleState.texts.length, 'round-trip keeps every text');
  assert(
    JSON.stringify(restored.texts.map((t) => t.id)) === JSON.stringify(sampleState.texts.map((t) => t.id)),
    'round-trip keeps text ids in order',
  );
  for (const sample of sampleState.texts) {
    const restoredText = restored.texts.find((t) => t.id === sample.id);
    assert(restoredText?.title === sample.title, `round-trip keeps ${sample.language} title`);
    assert(restoredText?.content === sample.content, `round-trip keeps ${sample.language} content byte-for-byte`);
  }
  assert(restored.vocabulary.hallo_de?.word === 'hallo', 'round-trip keeps Latin vocabulary');
  assert(restored.vocabulary.ktab_fa?.word === 'کتاب', 'round-trip keeps RTL vocabulary');
  assert(
    JSON.stringify(restored.languages.map((l) => l.id)) === JSON.stringify(sampleState.languages.map((l) => l.id)),
    'round-trip keeps every language',
  );
  assert(restored.settings.fontSize === 18, 'round-trip keeps settings');
  assert(
    JSON.stringify(restored.gamification) === JSON.stringify(sampleState.gamification),
    'round-trip keeps gamification',
  );
}

// --- sanitizeImportedReadingProgress (Batch C portable progress) -----------

{
  const sanitizeTexts = [
    { id: 'flat1', title: 'Flat', content: 'alpha beta', language: 'en', createdAt: 1, updatedAt: 2 },
    {
      id: 'book1', title: 'Book', content: '', language: 'en', format: 'epub', createdAt: 1, updatedAt: 2,
      chapters: [
        { id: 'c1', title: 'One', html: '<p>one</p>' },
        { id: 'c2', title: 'Two', html: '<p>two</p>' },
        { id: 'c3', title: 'Three', html: '<p>three</p>' },
      ],
    },
  ];

  // Legacy backups without readingProgress import cleanly as {}.
  assert(JSON.stringify(sanitizeImportedReadingProgress(undefined, sanitizeTexts)) === '{}', 'missing readingProgress sanitizes to {}');
  assert(JSON.stringify(sanitizeImportedReadingProgress(null, sanitizeTexts)) === '{}', 'null readingProgress sanitizes to {}');
  assert(JSON.stringify(sanitizeImportedReadingProgress('nope', sanitizeTexts)) === '{}', 'non-object readingProgress sanitizes to {}');
  assert(JSON.stringify(sanitizeImportedReadingProgress([1, 2], sanitizeTexts)) === '{}', 'array readingProgress sanitizes to {}');

  // Orphans and malformed entries are dropped.
  const dropped = sanitizeImportedReadingProgress({
    ghost: { chapterIndex: -1, scrollTop: 10, updatedAt: 5 },
    flat1: 'junk',
    book1: null,
  }, sanitizeTexts);
  assert(JSON.stringify(dropped) === '{}', 'orphan ids and malformed entries are dropped');

  // Flat text: chapter forced to -1, negatives fall back, percent clamps,
  // bogus status/optionals are omitted, updatedAt falls back to now.
  const flat = sanitizeImportedReadingProgress({
    flat1: {
      chapterIndex: 7, scrollTop: -25, pageIndex: -1, anchor: 42,
      furthestAnchor: Number.NaN, progressPercent: 250, status: 'bogus',
      completedAt: 'soon', updatedAt: 'whenever',
    },
  }, sanitizeTexts).flat1;
  assert(flat.chapterIndex === -1, 'flat text chapterIndex forced to -1');
  assert(flat.scrollTop === 0, 'negative scrollTop falls back to 0');
  assert(flat.anchor === 42, 'finite non-negative anchor preserved');
  assert(!('pageIndex' in flat), 'negative pageIndex omitted');
  assert(!('furthestAnchor' in flat), 'non-finite furthestAnchor omitted');
  assert(flat.progressPercent === 100, 'progressPercent clamped to 100');
  assert(!('status' in flat), 'unknown status omitted');
  assert(!('completedAt' in flat), 'non-finite completedAt omitted');
  assert(Number.isFinite(flat.updatedAt) && flat.updatedAt > 0, 'invalid updatedAt falls back to now');

  // Chaptered text: index clamped into range, -1 allowed, missing defaults
  // to 0, percent clamps at 0, valid status/completedAt preserved.
  const book = sanitizeImportedReadingProgress({
    book1: {
      chapterIndex: 99, scrollTop: 12.5, pageIndex: 3, anchor: 0,
      furthestAnchor: 900, progressPercent: -5, status: 'completed',
      completedAt: 12345, updatedAt: 999,
    },
  }, sanitizeTexts).book1;
  assert(book.chapterIndex === 2, 'chapterIndex clamped to the last chapter');
  assert(book.scrollTop === 12.5 && book.pageIndex === 3 && book.anchor === 0, 'valid position fields preserved');
  assert(book.furthestAnchor === 900, 'furthestAnchor preserved');
  assert(book.progressPercent === 0, 'progressPercent clamped to 0');
  assert(book.status === 'completed' && book.completedAt === 12345 && book.updatedAt === 999, 'valid status/timestamps preserved');

  const bookDefault = sanitizeImportedReadingProgress({
    book1: { scrollTop: 0, updatedAt: 5 },
  }, sanitizeTexts).book1;
  assert(bookDefault.chapterIndex === 0, 'missing chapterIndex defaults to 0 for chaptered texts');
  const bookFlat = sanitizeImportedReadingProgress({
    book1: { chapterIndex: -1, scrollTop: 0, updatedAt: 5 },
  }, sanitizeTexts).book1;
  assert(bookFlat.chapterIndex === -1, 'chapterIndex -1 preserved for chaptered texts');
}

// --- applyImportAiConsent (PRIV-03) -----------------------------------------

{
  const importedOn = {
    fontSize: 20, lineHeight: 1.6, homeLanguage: 'en', uiLocale: 'en',
    ai: {
      enabled: true, mode: 'own-key', provider: 'anthropic',
      openRouterModel: 'x/model', anthropicModel: 'y/model', translationTarget: 'de',
    },
  };
  const keptOff = applyImportAiConsent(importedOn, false);
  assert(keptOff.ai.enabled === false, 'PRIV-03: import never enables AI when it is locally off');
  assert(keptOff.ai.provider === 'anthropic' && keptOff.ai.translationTarget === 'de', 'consent helper preserves the other imported AI choices');
  assert(keptOff.fontSize === 20, 'consent helper preserves non-AI settings');
  assert(importedOn.ai.enabled === true, 'consent helper does not mutate the imported settings');

  const keptOn = applyImportAiConsent(importedOn, true);
  assert(keptOn.ai.enabled === true, 'imported enabled:true preserved when AI is locally on');

  const importedOff = { ...importedOn, ai: { ...importedOn.ai, enabled: false } };
  assert(applyImportAiConsent(importedOff, true).ai.enabled === false, 'imported enabled:false preserved when AI is locally on');
  assert(applyImportAiConsent(importedOff, false).ai.enabled === false, 'enabled:false stays false when AI is locally off');

  // Normalization: a partial ai block gains defaults + home-language target,
  // and the consent rule still wins over the imported enabled flag.
  const partial = applyImportAiConsent({ homeLanguage: 'fr', ai: { enabled: true } }, false);
  assert(partial.ai.enabled === false, 'partial imported ai cannot enable AI locally-off');
  assert(partial.ai.translationTarget === 'fr', 'partial imported ai normalizes target to homeLanguage');
  assert(typeof partial.ai.openRouterModel === 'string' && partial.ai.openRouterModel.length > 0, 'partial imported ai gains default model ids');
}

// --- sanitizeImportedReadingProgress prototype safety (P2-1) ----------------

{
  const protoTexts = [
    { id: '__proto__', title: 'P', content: 'p', language: 'en', createdAt: 1, updatedAt: 2 },
    { id: 'constructor', title: 'C', content: 'c', language: 'en', createdAt: 1, updatedAt: 2 },
    { id: 'prototype', title: 'Pt', content: 'pt', language: 'en', createdAt: 1, updatedAt: 2 },
    { id: 'flat1', title: 'Flat', content: 'alpha beta', language: 'en', createdAt: 1, updatedAt: 2 },
  ];
  const legit = '{"chapterIndex":-1,"scrollTop":11,"progressPercent":33,"status":"in-progress","updatedAt":10}';

  // Early returns are null-prototype maps too.
  for (const invalid of [undefined, null, 'nope', [1, 2]]) {
    const res = sanitizeImportedReadingProgress(invalid, protoTexts);
    assert(Object.getPrototypeOf(res) === null, `invalid input (${String(invalid)}) returns a null-prototype map`);
    assert(Object.keys(res).length === 0, `invalid input (${String(invalid)}) returns no keys`);
  }

  // Each forbidden key as a raw (JSON-parsed, own-property) key AND as a text
  // id: skipped outright, result prototype untouched, legit entries survive.
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    const raw = JSON.parse(`{"${key}":{"chapterIndex":-1,"scrollTop":55,"progressPercent":10,"updatedAt":7},"flat1":${legit}}`);
    const res = sanitizeImportedReadingProgress(raw, protoTexts);
    assert(Object.getPrototypeOf(res) === null, `${key}: result has a null prototype`);
    assert(!Object.prototype.hasOwnProperty.call(res, key), `${key}: forbidden key excluded from result`);
    assert(!(key in res), `${key}: forbidden key not reachable via 'in'`);
    assert(JSON.stringify(Object.keys(res)) === '["flat1"]', `${key}: only the legitimate entry survives`);
    assert(res.flat1.scrollTop === 11 && res.flat1.progressPercent === 33, `${key}: legitimate entry intact`);
    assert(res.constructor === undefined, `${key}: no inherited constructor leaks through`);
  }

  // All three at once (the review probe shape): nothing inherits the crafted
  // fields and Object.prototype itself is untouched.
  const allRaw = JSON.parse('{"__proto__":{"chapterIndex":-1,"scrollTop":55,"updatedAt":7},"constructor":{"chapterIndex":-1,"scrollTop":66,"updatedAt":8},"prototype":{"chapterIndex":-1,"scrollTop":77,"updatedAt":9},"flat1":' + legit + '}');
  const allRes = sanitizeImportedReadingProgress(allRaw, protoTexts);
  assert(Object.getPrototypeOf(allRes) === null, 'combined forbidden keys: null prototype');
  assert(JSON.stringify(Object.keys(allRes)) === '["flat1"]', 'combined forbidden keys: only flat1 survives');
  assert(allRes.scrollTop === undefined && allRes.chapterIndex === undefined, 'combined forbidden keys: crafted fields not inherited');
  assert(Object.prototype.scrollTop === undefined && Object.prototype.polluted === undefined, 'combined forbidden keys: Object.prototype untouched');
  assert(JSON.stringify(allRes) === `{"flat1":${legit}}` || allRes.flat1.scrollTop === 11, 'combined forbidden keys: result serializes to the legitimate entry only');
}

// --- isValidBackupState matrix + sanitizers (P2-2 / R-P2-1) -----------------

{
  const valid = {
    texts: [{ id: 'a', title: 'Alpha', content: 'x', language: 'en', createdAt: 1, updatedAt: 2 }],
    vocabulary: {
      hello_en: {
        id: 'w1', word: 'hello', language: 'en', translation: 'hi', tags: ['greeting'], status: 'known',
        createdAt: 1, updatedAt: 2,
      },
    },
    languages: [{ id: 'en', name: 'English' }],
    settings: { fontSize: 18 },
  };
  assert(isValidBackupState(valid) === true, 'valid backup accepted');
  assert(isValidBackupState(sampleState) === true, 'sampleState accepted');
  assert(isValidBackupState({ ...valid, readingProgress: { a: { chapterIndex: -1, scrollTop: 0, updatedAt: 1 } } }) === true, 'valid backup with readingProgress accepted');
  assert(isValidBackupState({ ...valid, gamification: { streak: {} } }) === true, 'valid backup with partial gamification accepted');
  assert(isValidBackupState({ ...valid, gamification: null }) === true, 'gamification:null accepted (defaults on import)');
  assert(
    isValidBackupState({ ...valid, texts: [{ id: 'a', title: 'Alpha', content: 'x', language: 'en', chapters: [{ id: 'c1', title: 'T', html: '<p>x</p>' }] }] }) === true,
    'chaptered text with html chapters accepted',
  );

  // v11 (BRK-04): valid policy map + parentId/forms round-trip the gate, and
  // the sanitizer preserves them while normalizing forms (dedupe/caps).
  const v11Vocab = {
    parent_en: {
      id: 'id-parent', word: 'parent', language: 'en', translation: 'to be a parent', tags: [],
      status: 'learning-1', createdAt: 1, updatedAt: 2,
      forms: [{ form: 'parents', sourceTextId: 'a', context: 'ctx', addedAt: 5 }],
    },
    child_en: {
      id: 'id-child', word: 'child', language: 'en', translation: '', tags: [], status: 'new',
      parentId: 'id-parent', parentWord: 'parent', createdAt: 1, updatedAt: 2,
    },
  };
  const v11 = {
    ...valid,
    vocabulary: v11Vocab,
    settings: { fontSize: 18, reviewPolicyByLanguage: { en: 'forms-only' }, hideParentWords: true },
  };
  assert(isValidBackupState(v11) === true, 'v11 payload with policy map + parentId/forms accepted');
  const sanitizedV11 = sanitizeImportedVocabulary(v11Vocab);
  assert(sanitizedV11.child_en.parentId === 'id-parent', 'sanitizer preserves parentId');
  assert(sanitizedV11.parent_en.forms?.length === 1 && sanitizedV11.parent_en.forms[0].form === 'parents', 'sanitizer preserves forms');
  assert(sanitizedV11.parent_en.forms[0].addedAt === 5, 'sanitizer preserves form addedAt');

  // Legacy fixture omitting optional metadata (readingProgress, gamification,
  // vocabulary[k].id, and timestamps) still passes and sanitizes safely.
  const legacy = {
    texts: [{ id: 'leg1', title: 'Legacy', content: 'old text', language: 'en' }],
    vocabulary: {
      old_en: { word: 'old', language: 'en', translation: 'ancient', tags: [], status: 'learning' },
    },
    languages: [{ id: 'en', name: 'English' }],
    settings: { fontSize: 16 },
  };
  assert(isValidBackupState(legacy) === true, 'legacy backup omitting optional metadata accepted');

  const normTexts = sanitizeImportedTexts(legacy.texts);
  assert(normTexts.length === 1 && Number.isFinite(normTexts[0].createdAt) && Number.isFinite(normTexts[0].updatedAt), 'sanitizeImportedTexts fills missing timestamps');
  const untouchedTexts = sanitizeImportedTexts(valid.texts);
  assert(untouchedTexts[0] === valid.texts[0], 'sanitizeImportedTexts preserves complete texts unchanged');

  const normVocab = sanitizeImportedVocabulary(legacy.vocabulary);
  assert(Object.getPrototypeOf(normVocab) === null, 'sanitizeImportedVocabulary builds a null-prototype map');
  assert(normVocab.old_en.id === 'old_en', 'sanitizeImportedVocabulary defaults missing id to key');
  assert(Number.isFinite(normVocab.old_en.createdAt) && Number.isFinite(normVocab.old_en.updatedAt), 'sanitizeImportedVocabulary fills missing timestamps');
  const normVocabWithForbidden = sanitizeImportedVocabulary(
    JSON.parse('{"__proto__":{"word":"x","language":"en","translation":"y","tags":[],"status":"new"},"ok":{"word":"ok","language":"en","translation":"fine","tags":[],"status":"known"}}'),
  );
  assert(Object.getPrototypeOf(normVocabWithForbidden) === null, 'sanitizeImportedVocabulary ignores crafted __proto__ key');
  assert(!('__proto__' in normVocabWithForbidden) && normVocabWithForbidden.ok?.word === 'ok', 'sanitizeImportedVocabulary keeps valid entries while dropping forbidden keys');

  const normGamFromPartial = sanitizeImportedGamification({ streak: {} });
  assert(Array.isArray(normGamFromPartial.xp.history) && normGamFromPartial.xp.history.length === 0, 'sanitizeImportedGamification populates xp.history for partial gamification');
  assert(typeof normGamFromPartial.goals.daily.date === 'string' && typeof normGamFromPartial.goals.weekly.weekStart === 'string', 'sanitizeImportedGamification populates daily/weekly goals for partial gamification');
  assert(Array.isArray(normGamFromPartial.achievements.unlocked) && Array.isArray(normGamFromPartial.settings.streakActions), 'sanitizeImportedGamification populates achievements and settings for partial gamification');
  const normGamFromNull = sanitizeImportedGamification(null);
  assert(JSON.stringify(normGamFromNull) === JSON.stringify(createDefaultGamification()), 'sanitizeImportedGamification(null) returns full defaults');
  const fullGam = createDefaultGamification();
  fullGam.xp.total = 250;
  fullGam.xp.history = [{ timestamp: 123, amount: 10, source: 'review', description: 'test' }];
  assert(isValidBackupState({ ...valid, gamification: fullGam }) === true, 'valid backup with full gamification accepted');
  assert(JSON.stringify(sanitizeImportedGamification(fullGam)) === JSON.stringify(fullGam), 'sanitizeImportedGamification round-trips complete gamification');
  assert(sanitizeImportedGamification({ xp: { history: [{}] } }).xp.history.length === 0, 'sanitizeImportedGamification drops malformed xp.history entries');
  const filteredGam = sanitizeImportedGamification({
    xp: {
      history: [
        {},
        { timestamp: 'bad', amount: 5, source: 'review', description: '' },
        { timestamp: 123, amount: 10, source: 'review', description: 'ok' },
      ],
    },
  });
  assert(filteredGam.xp.history.length === 1 && filteredGam.xp.history[0].timestamp === 123, 'sanitizeImportedGamification keeps only valid XpEvent entries');

  const protoVocab = JSON.parse('{"__proto__":{"id":"p","word":"w","language":"en","translation":"t","tags":[],"status":"new"}}');

  const rejects = [
    ['null root', null],
    ['string root', 'backup'],
    ['array root', []],
    ['texts [null]', { ...valid, texts: [null] }],
    ['texts numeric id', { ...valid, texts: [{ id: 123, title: 'Alpha', content: 'x', language: 'en' }] }],
    ['texts empty id', { ...valid, texts: [{ id: '', title: 'Alpha', content: 'x', language: 'en' }] }],
    ['texts missing title', { ...valid, texts: [{ id: 'a', content: 'x', language: 'en' }] }],
    ['texts non-string title', { ...valid, texts: [{ id: 'a', title: 123, content: 'x', language: 'en' }] }],
    ['texts missing content', { ...valid, texts: [{ id: 'a', title: 'Alpha', language: 'en' }] }],
    ['texts numeric content', { ...valid, texts: [{ id: 'a', title: 'Alpha', content: 42, language: 'en' }] }],
    ['texts missing language', { ...valid, texts: [{ id: 'a', title: 'Alpha', content: 'x' }] }],
    ['texts empty language', { ...valid, texts: [{ id: 'a', title: 'Alpha', content: 'x', language: '' }] }],
    ['texts non-string author', { ...valid, texts: [{ id: 'a', title: 'Alpha', content: 'x', language: 'en', author: 7 }] }],
    ['chapters [null]', { ...valid, texts: [{ id: 'a', title: 'Alpha', content: 'x', language: 'en', chapters: [null] }] }],
    ['chapters non-array', { ...valid, texts: [{ id: 'a', title: 'Alpha', content: 'x', language: 'en', chapters: 'nope' }] }],
    ['chapter missing id', { ...valid, texts: [{ id: 'a', title: 'Alpha', content: 'x', language: 'en', chapters: [{ title: 'T', html: '<p>x</p>' }] }] }],
    ['chapter missing title', { ...valid, texts: [{ id: 'a', title: 'Alpha', content: 'x', language: 'en', chapters: [{ id: 'c1', html: '<p>x</p>' }] }] }],
    ['chapter without string html', { ...valid, texts: [{ id: 'a', title: 'Alpha', content: 'x', language: 'en', chapters: [{ id: 'c1', title: 'T', html: 42 }] }] }],
    ['languages [null]', { ...valid, languages: [null] }],
    ['languages [{}]', { ...valid, languages: [{}] }],
    ['languages empty id', { ...valid, languages: [{ id: '', name: 'English' }] }],
    ['languages missing name', { ...valid, languages: [{ id: 'en' }] }],
    ['languages empty name', { ...valid, languages: [{ id: 'en', name: '' }] }],
    ['languages non-string dictionaryUrlTemplate', { ...valid, languages: [{ id: 'en', name: 'English', dictionaryUrlTemplate: 123 }] }],
    ['vocabulary array', { ...valid, vocabulary: [] }],
    ['vocabulary null', { ...valid, vocabulary: null }],
    ['vocabulary { w: null }', { ...valid, vocabulary: { w: null } }],
    ['vocabulary { w: "x" }', { ...valid, vocabulary: { w: 'x' } }],
    ['vocabulary missing translation/tags/status', { ...valid, vocabulary: { w: { word: 'x', language: 'en' } } }],
    ['vocabulary missing word', { ...valid, vocabulary: { w: { language: 'en', translation: 'y', tags: [], status: 'new' } } }],
    ['vocabulary empty word', { ...valid, vocabulary: { w: { word: '', language: 'en', translation: 'y', tags: [], status: 'new' } } }],
    ['vocabulary missing translation', { ...valid, vocabulary: { w: { word: 'x', language: 'en', tags: [], status: 'new' } } }],
    ['vocabulary non-array tags', { ...valid, vocabulary: { w: { word: 'x', language: 'en', translation: 'y', tags: 'a', status: 'new' } } }],
    ['vocabulary tags [null]', { ...valid, vocabulary: { w: { word: 'x', language: 'en', translation: 'y', tags: [null], status: 'new' } } }],
    ['vocabulary missing status', { ...valid, vocabulary: { w: { word: 'x', language: 'en', translation: 'y', tags: [] } } }],
    ['vocabulary non-string parentWord', { ...valid, vocabulary: { w: { word: 'x', language: 'en', translation: 'y', tags: [], status: 'new', parentWord: 123 } } }],
    ['vocabulary __proto__ own key', { ...valid, vocabulary: protoVocab }],
    ['settings array', { ...valid, settings: [] }],
    ['settings null', { ...valid, settings: null }],
    ['settings ankiExportFields null', { ...valid, settings: { ankiExportFields: null } }],
    ['settings ai null', { ...valid, settings: { ai: null } }],
    ['settings ai openRouterModel numeric', { ...valid, settings: { ai: { openRouterModel: 42 } } }],
    ['gamification array', { ...valid, gamification: [] }],
    ['gamification xp null', { ...valid, gamification: { xp: null } }],
    ['gamification goals.daily null', { ...valid, gamification: { goals: { daily: null } } }],
    ['gamification streak.history null', { ...valid, gamification: { streak: { history: null } } }],
    ['gamification xp.history [null]', { ...valid, gamification: { xp: { history: [null] } } }],
    ['gamification xp.history [{}]', { ...valid, gamification: { xp: { history: [{}] } } }],
    ['gamification xp.history non-numeric timestamp', { ...valid, gamification: { xp: { history: [{ timestamp: 'bad', amount: 1, source: 'review', description: '' }] } } }],
    ['gamification xp.history out-of-range Date timestamp', { ...valid, gamification: { xp: { history: [{ timestamp: 1e20, amount: 1, source: 'review', description: '' }] } } }],
    ['gamification xp.history non-numeric amount', { ...valid, gamification: { xp: { history: [{ timestamp: 1, amount: 'x', source: 'review', description: '' }] } } }],
    ['gamification xp.history unknown source', { ...valid, gamification: { xp: { history: [{ timestamp: 1, amount: 10, source: 'bogus', description: '' }] } } }],
    ['gamification xp.history missing description', { ...valid, gamification: { xp: { history: [{ timestamp: 1, amount: 10, source: 'review' }] } } }],
    ['vocabulary out-of-range updatedAt timestamp', { ...valid, vocabulary: { w: { word: 'x', language: 'en', translation: 'y', tags: [], status: 'known', updatedAt: 1e20 } } }],
    ['gamification achievements.progress non-numeric value', { ...valid, gamification: { achievements: { progress: { a: 'bad' } } } }],
    // v11 (BRK-04) negative matrix: invalid policy, forbidden policy key,
    // parent cycles/self/cross-language/dangling parentId, malformed forms.
    ['settings invalid review policy', { ...valid, settings: { reviewPolicyByLanguage: { en: 'parents' } } }],
    ['settings non-object review policy map', { ...valid, settings: { reviewPolicyByLanguage: 'both' } }],
    ['settings forbidden language in policy map', { ...valid, settings: { reviewPolicyByLanguage: JSON.parse('{"__proto__":"both"}') } }],
    // F-2 (A-G13/C-G09): own FORBIDDEN_KEYS on settings and nested settings
    // plain objects must reject the backup outright.
    ['settings own __proto__', { ...valid, settings: JSON.parse('{"fontSize":18,"__proto__":{"polluted":"yes"}}') }],
    ['settings own constructor', { ...valid, settings: JSON.parse('{"fontSize":18,"constructor":{"polluted":"yes"}}') }],
    ['settings own prototype', { ...valid, settings: JSON.parse('{"fontSize":18,"prototype":{"polluted":"yes"}}') }],
    ['settings ai own __proto__', { ...valid, settings: { ...valid.settings, ai: JSON.parse('{"enabled":false,"__proto__":{"polluted":"yes"}}') } }],
    ['settings ankiExportFields own __proto__', { ...valid, settings: { ...valid.settings, ankiExportFields: JSON.parse('{"definition":true,"__proto__":{"polluted":"yes"}}') } }],
    ['settings atmosphere own __proto__', { ...valid, settings: { ...valid.settings, atmosphere: JSON.parse('{"__proto__":{"polluted":"yes"}}') } }],
    ['settings non-boolean hideParentWords', { ...valid, settings: { hideParentWords: 'yes' } }],
    ['vocabulary numeric parentId', { ...valid, vocabulary: { w_en: { ...valid.vocabulary.hello_en, parentId: 42 } } }],
    ['vocabulary dangling parentId', { ...valid, vocabulary: { w_en: { ...valid.vocabulary.hello_en, parentId: 'missing-id' } } }],
    ['vocabulary self parentId', { ...valid, vocabulary: { w_en: { ...valid.vocabulary.hello_en, parentId: 'w1' } } }],
    ['vocabulary cross-language parentId', { ...valid, vocabulary: {
      a_en: { id: 'id-a', word: 'a', language: 'en', translation: 'A', tags: [], status: 'new', parentId: 'id-b', createdAt: 1, updatedAt: 1 },
      b_de: { id: 'id-b', word: 'b', language: 'de', translation: 'B', tags: [], status: 'new', createdAt: 1, updatedAt: 1 },
    } }],
    ['vocabulary 2-node parentId cycle', { ...valid, vocabulary: {
      a_en: { id: 'id-a', word: 'a', language: 'en', translation: 'A', tags: [], status: 'new', parentId: 'id-b', createdAt: 1, updatedAt: 1 },
      b_en: { id: 'id-b', word: 'b', language: 'en', translation: 'B', tags: [], status: 'new', parentId: 'id-a', createdAt: 1, updatedAt: 1 },
    } }],
    ['vocabulary 3-node legacy parentWord cycle', { ...valid, vocabulary: {
      a_en: { id: 'id-a', word: 'a', language: 'en', translation: 'A', tags: [], status: 'new', parentWord: 'c', createdAt: 1, updatedAt: 1 },
      b_en: { id: 'id-b', word: 'b', language: 'en', translation: 'B', tags: [], status: 'new', parentWord: 'a', createdAt: 1, updatedAt: 1 },
      c_en: { id: 'id-c', word: 'c', language: 'en', translation: 'C', tags: [], status: 'new', parentWord: 'b', createdAt: 1, updatedAt: 1 },
    } }],
    ['vocabulary forms non-array', { ...valid, vocabulary: { w_en: { ...valid.vocabulary.hello_en, forms: 'x' } } }],
    ['vocabulary forms over cap', { ...valid, vocabulary: { w_en: { ...valid.vocabulary.hello_en, forms: Array.from({ length: 21 }, (_, i) => ({ form: `f${i}`, addedAt: 1 })) } } }],
    ['vocabulary form invalid addedAt', { ...valid, vocabulary: { w_en: { ...valid.vocabulary.hello_en, forms: [{ form: 'f', addedAt: 1e20 }] } } }],
    ['vocabulary form non-string context', { ...valid, vocabulary: { w_en: { ...valid.vocabulary.hello_en, forms: [{ form: 'f', context: 3, addedAt: 1 }] } } }],
    ['vocabulary form empty form', { ...valid, vocabulary: { w_en: { ...valid.vocabulary.hello_en, forms: [{ form: '', addedAt: 1 }] } } }],
  ];
  for (const [label, candidate] of rejects) {
    assert(isValidBackupState(candidate) === false, `rejects ${label}`);
  }

  // F-2: normalizeReviewSettings never copies own forbidden keys, so a dirty
  // settings object cannot swap the normalized object's prototype.
  {
    const dirtySettings = JSON.parse('{"fontSize":18,"__proto__":{"polluted":"yes"},"constructor":{"x":1},"prototype":{"y":2}}');
    const normalized = normalizeReviewSettings(dirtySettings, [{ id: 'en', name: 'English' }], []);
    assert(Object.getPrototypeOf(normalized) === Object.prototype, 'F-2 normalized settings keeps Object.prototype');
    assert(normalized.polluted === undefined && ({}).polluted === undefined && Object.prototype.polluted === undefined, 'F-2 no prototype pollution');
    assert(!Object.prototype.hasOwnProperty.call(normalized, '__proto__'), 'F-2 own __proto__ skipped');
    assert(!Object.prototype.hasOwnProperty.call(normalized, 'constructor'), 'F-2 own constructor skipped');
    assert(!Object.prototype.hasOwnProperty.call(normalized, 'prototype'), 'F-2 own prototype skipped');
    assert(normalized.fontSize === 18, 'F-2 legitimate settings fields preserved');
  }
}

try { stubNavigator(originalNavigator); } catch { /* Node may keep the stub; the process exits next. */ }

console.log('ALL BACKUP ASSERTIONS PASSED ✅');
console.log(
  JSON.stringify(
    {
      payload: 'texts + vocabulary + languages + settings + gamification + readingProgress + version + exportedAt',
      filename: 'briklet_backup_YYYY-MM-DD_HH-MM-SS.json',
      routing: 'native Android share → Web Share files → <a download>; stamp only on shared/downloaded',
      gate: 'once-per-24h timestamp recorded; future/garbage timestamps clamp to 0',
    },
    null,
    2,
  ),
);
