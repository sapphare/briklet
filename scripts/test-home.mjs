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
assert(greetingFor(atHour(6)) === 'Good morning', '6am → Good morning');
assert(greetingFor(atHour(11)) === 'Good morning', '11am → Good morning');
assert(greetingFor(atHour(12)) === 'Good afternoon', 'noon → Good afternoon');
assert(greetingFor(atHour(16)) === 'Good afternoon', '4pm → Good afternoon');
assert(greetingFor(atHour(19)) === 'Good evening', '7pm → Good evening');
assert(greetingFor(atHour(23)) === 'Good night', '11pm → Good night');
assert(greetingFor(atHour(3)) === 'Good night', '3am → Good night');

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
}

// --- completed texts are excluded from continue reading ---------------------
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
  assert(d.continueReading?.text.id === 'b', 'completed text skipped — unfinished text takes the slot');
  assert(d.continueReading.progress === 0, 'unfinished text reports its own progress (0 here)');
}

// --- no recent reading ------------------------------------------------------
{
  const d = home({ texts: [text('a', 'Unopened', 'hello world')] });
  assert(d.continueReading === null, 'text exists but never opened → no continue reading');
  assert(d.recent.length === 0, 'text exists but never opened → no recent');
}

// --- everything finished → no continue reading ------------------------------
{
  const d = home({
    texts: [text('a', 'Done', 'alpha beta gamma delta')],
    vocabulary: vocab(
      word('alpha', 'en', 'known'), word('beta', 'en', 'known'),
      word('gamma', 'en', 'known'), word('delta', 'en', 'known'),
    ),
    readingProgress: { a: { chapterIndex: -1, scrollTop: 10, updatedAt: NOW } },
  });
  assert(d.continueReading === null, 'only completed texts → no continue reading');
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

// --- vocabulary counts (total includes ignored, like Review Deck Stats) -----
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
  assert(d.totalWords === 5, 'total words counts everything incl. ignored');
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
