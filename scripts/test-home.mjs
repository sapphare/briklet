// Unit tests for the Home page data derivation (src/lib/home.ts) and the
// shared progress calculation it reuses (src/lib/progress.ts).
// Run: npm run test:home
import { assert } from './test-helpers.mjs';
import { deriveHomeData, greetingFor } from '../src/lib/home.ts';
import { calculateTextProgress } from '../src/lib/progress.ts';

const NOW = 1_700_000_000_000;

const langs = [
  { id: 'en', name: 'English' },
  { id: 'de', name: 'German' },
];

// Minimal TextContent + vocab helpers.
const text = (id, title, content, language = 'en', extra = {}) => ({
  id, title, content, language, createdAt: NOW, updatedAt: NOW, ...extra,
});
const word = (w, language, status, extra = {}) => ({
  id: `${w}-${language}`, word: w, translation: 'x', tags: [], status, language,
  createdAt: NOW, updatedAt: NOW, ...extra,
});
const vocab = (...entries) => Object.fromEntries(entries.map(e => [`${e.word.toLowerCase()}_${e.language}`, e]));

const home = (args) => deriveHomeData({ texts: [], vocabulary: {}, languages: langs, readingProgress: {}, now: NOW, ...args });

// --- greeting ---------------------------------------------------------------
// greetingFor uses the LOCAL hour — build timestamps from local Date objects so
// the assertion is timezone-independent.
const atHour = h => new Date(2026, 0, 1, h, 0, 0).getTime();
assert(greetingFor(atHour(6)) === 'morning', '6am → morning');
assert(greetingFor(atHour(11)) === 'morning', '11am → morning');
assert(greetingFor(atHour(12)) === 'afternoon', 'noon → afternoon');
assert(greetingFor(atHour(16)) === 'afternoon', '4pm → afternoon');
assert(greetingFor(atHour(19)) === 'evening', '7pm → evening');
assert(greetingFor(atHour(23)) === 'night', '11pm → night');
assert(greetingFor(atHour(3)) === 'night', '3am → night');

// --- empty state (no texts) -------------------------------------------------
{
  const d = home({});
  assert(d.hasTexts === false, 'no texts → hasTexts false');
  assert(d.continueReading === null, 'no texts → no continue reading');
  assert(d.recent.length === 0, 'no texts → no recent');
  assert(d.dueCount === 0 && d.totalWords === 0 && d.learningCount === 0 && d.knownCount === 0,
    'no texts → zero vocabulary counts');
}

// --- continue reading: most recently opened unfinished text -----------------
{
  const older = text('a', 'Older', 'alpha beta gamma delta');
  const newer = text('b', 'Newer', 'one two three four');
  const d = home({
    texts: [older, newer],
    readingProgress: {
      a: { chapterIndex: -1, scrollTop: 10, updatedAt: NOW - 1000 },
      b: { chapterIndex: -1, scrollTop: 20, updatedAt: NOW },
    },
  });
  assert(d.continueReading?.text.id === 'b', 'newest opened text wins continue reading');
  assert(d.recent[0].text.id === 'b' && d.recent[1].text.id === 'a', 'recent sorted newest first');
  // Reading position rides along separately from vocabulary coverage.
  assert(d.continueReading?.reading?.chapterIndex === -1 && d.continueReading?.reading?.scrollTop === 20,
    'continue reading carries its saved readingProgress entry');
  assert(d.recent[0].reading?.updatedAt === NOW && d.recent[1].reading?.scrollTop === 10,
    'recent entries carry their saved readingProgress entries');
}

// --- completed texts still take continue reading when newest (data13 #3) ---
{
  // 4 unique words, all annotated (non-ignored) → 100%.
  const done = text('a', 'Done', 'alpha beta gamma delta');
  const started = text('b', 'Started', 'one two three four');
  const d = home({
    texts: [done, started],
    vocabulary: vocab(
      word('alpha', 'en', 'known'), word('beta', 'en', 'known'),
      word('gamma', 'en', 'known'), word('delta', 'en', 'known'),
    ),
    readingProgress: {
      a: { chapterIndex: -1, scrollTop: 10, updatedAt: NOW },
      b: { chapterIndex: -1, scrollTop: 20, updatedAt: NOW - 500 },
    },
  });
  // data13 #3: coverage never gates the slot — the newest opened text wins
  // even at 100% (progress rides along as a label).
  assert(d.continueReading?.text.id === 'a', 'newest opened wins even when completed');
  assert(d.continueReading.progress === 100, 'completed text reports its own progress (100 here)');
  assert(d.continueReading?.reading?.updatedAt === NOW, 'continue reading position is the newest entry');
  assert(d.recent[0].text.id === 'a' && d.recent[0].reading?.updatedAt === NOW,
    'completed text still appears in recent with its reading position');
}

// --- no recent reading ------------------------------------------------------
{
  const d = home({ texts: [text('a', 'Unopened', 'hello world')] });
  assert(d.continueReading === null, 'text exists but never opened → no continue reading');
  assert(d.recent.length === 0, 'text exists but never opened → no recent');
}

// --- everything finished → newest still continues ---------------------------
{
  const d = home({
    texts: [text('a', 'Done', 'alpha beta gamma delta')],
    vocabulary: vocab(
      word('alpha', 'en', 'known'), word('beta', 'en', 'known'),
      word('gamma', 'en', 'known'), word('delta', 'en', 'known'),
    ),
    readingProgress: { a: { chapterIndex: -1, scrollTop: 10, updatedAt: NOW } },
  });
  assert(d.continueReading?.text.id === 'a', 'only completed texts → newest still continues');
  assert(d.continueReading.progress === 100, 'continue reports 100% coverage as a label');
  assert(d.recent.length === 1, 'completed texts still count as recently opened');
}

// --- readingProgress referencing a deleted text -----------------------------
{
  const d = home({
    texts: [text('a', 'Alive', 'hello world')],
    readingProgress: {
      a: { chapterIndex: -1, scrollTop: 10, updatedAt: NOW },
      ghost: { chapterIndex: -1, scrollTop: 10, updatedAt: NOW + 1000 },
    },
  });
  assert(d.continueReading?.text.id === 'a', 'deleted-text progress entry is ignored');
  assert(d.recent.length === 1, 'deleted-text progress entry is ignored in recent');
}

// --- recent cap -------------------------------------------------------------
{
  const texts = Array.from({ length: 8 }, (_, i) => text(`t${i}`, `Text ${i}`, 'hello'));
  const readingProgress = Object.fromEntries(
    texts.map((t, i) => [t.id, { chapterIndex: -1, scrollTop: 0, updatedAt: NOW - i * 1000 }]),
  );
  const d = home({ texts, readingProgress });
  assert(d.recent.length === 6, 'recent capped at 6');
  assert(d.recent[0].text.id === 't0' && d.recent[5].text.id === 't5', 'cap keeps the newest six');
}

// --- review due count -------------------------------------------------------
{
  const d = home({
    vocabulary: vocab(
      word('due1', 'en', 'new'),                                // never reviewed → due
      word('due2', 'en', 'learning-1', { dueAt: NOW - 1000 }),  // past dueAt → due
      word('future', 'en', 'known', { dueAt: NOW + 1000 }),     // future → not due
      word('ignored', 'en', 'ignore'),                          // ignored → never due
    ),
  });
  assert(d.dueCount === 2, 'due count = never-reviewed + past-due, excludes ignored and future');
}

// --- due count via the shared selector (BRK-02: filters + policies) ---------
{
  const family = vocab(
    word('base', 'en', 'learning-1'),
    word('form', 'en', 'learning-1', { parentId: 'base-en', parentWord: 'base' }),
    word('wort', 'de', 'learning-1'),
  );
  const both = home({ vocabulary: family });
  assert(both.dueCount === 3, 'home due defaults to all languages/statuses under both policy');
  const formsOnly = home({
    vocabulary: family,
    settings: { reviewPolicyByLanguage: { en: 'forms-only', de: 'both' } },
  });
  assert(formsOnly.dueCount === 2, 'home due excludes the parent under forms-only (form + de word remain)');
  const parentsOnly = home({
    vocabulary: family,
    settings: { reviewPolicyByLanguage: { en: 'parents-only', de: 'both' } },
  });
  assert(parentsOnly.dueCount === 2, 'home due excludes the linked form under parents-only');
  const germanOnly = home({
    vocabulary: family,
    preferences: { reviewLanguage: 'de', reviewStatus: 'all', reviewDueOnly: true, reviewSessionLimit: 20 },
  });
  assert(germanOnly.dueCount === 1, 'home due follows the persisted review language filter');
}

// --- vocabulary counts (shared definition: totals EXCLUDE ignored, data13 #1) -
{
  const d = home({
    vocabulary: vocab(
      word('a', 'en', 'known'),
      word('b', 'en', 'learning-1'),
      word('c', 'de', 'learning-2'),
      word('d', 'en', 'new'),
      word('e', 'en', 'ignore'),
    ),
  });
  assert(d.totalWords === 4, 'total words excludes ignored records (shared Home/Vocab/Stats definition)');
  assert(d.learningCount === 2, 'learning counts the learning ladder');
  assert(d.knownCount === 1, 'known counts known only');
}

// --- language name resolution -----------------------------------------------
{
  const d = home({
    texts: [text('a', 'Title', 'hello world', 'de')],
    readingProgress: { a: { chapterIndex: -1, scrollTop: 0, updatedAt: NOW } },
  });
  assert(d.continueReading.langName === 'German', 'language id resolved to display name');
  assert(d.recent[0].langName === 'German', 'recent resolves language name');
}

// --- reading position passthrough (chapter/anchor inputs for the view) -------
{
  const d = home({
    texts: [text('a', 'Anchored', 'alpha beta gamma')],
    readingProgress: { a: { chapterIndex: -1, scrollTop: 0, anchor: 12, updatedAt: NOW } },
  });
  assert(d.continueReading?.reading?.anchor === 12, 'anchor reading position passes through untouched');
  assert(d.recent[0].reading?.anchor === 12, 'recent anchor passes through untouched');
}

// --- progress: phrase coverage + ignored words COUNT -------------------------
{
  const content = 'ich gehe nach hause und ich lese';
  // Unique words: ich, gehe, nach, hause, und, lese → 6.
  // Annotate: "nach hause" as a phrase (2 words covered via the phrase), ich, lese.
  // 'und' is IGNORED — ignoring is a deliberate annotation (known word / name),
  // so it counts as covered too, like any other status.
  const v = vocab(
    word('nach hause', 'de', 'learning-1'),
    word('ich', 'de', 'known'),
    word('lese', 'de', 'known'),
    word('gehe', 'de', 'learning-2'),
    word('und', 'de', 'ignore'),
  );
  const p = calculateTextProgress(content, 'de', v);
  assert(p === 100, `phrase words + ignored words all count (got ${p})`);
}

// --- progress: only ignored annotations still count as covered --------------
{
  const content = 'name bleibt hier';
  const v = vocab(
    word('name', 'en', 'ignore'),
    word('bleibt', 'en', 'ignore'),
    word('hier', 'en', 'ignore'),
  );
  const p = calculateTextProgress(content, 'en', v);
  assert(p === 100, `an ignored-only text reads as 100% — nothing is new (got ${p})`);
}

// --- progress: zero-length / empty content ----------------------------------
{
  assert(calculateTextProgress('', 'en', {}) === 0, 'empty content → 0%');
  assert(calculateTextProgress('!!!', 'en', {}) === 0, 'no words → 0%');
}

console.log('ALL HOME ASSERTIONS PASSED ✅');
