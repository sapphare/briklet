// Unit tests for persisted per-screen list filters (src/lib/preferences.ts) and
// the word-processing book status (src/lib/bookStatus.ts).
// Run: node scripts/test-preferences.mjs
import { assert } from './test-helpers.mjs';
import {
  defaultViewPreferences,
  normalizeViewPreferences,
  isKnownLanguageFilter,
  safeLanguageFilter,
} from '../src/lib/preferences.ts';
import { completionFromCoverage, deriveBookCompletion, completionLabels } from '../src/lib/bookStatus.ts';
import { textWordCoverage, calculateTextProgress } from '../src/lib/progress.ts';

// --- defaults ---------------------------------------------------------------

for (const [key, value] of Object.entries(defaultViewPreferences)) {
  assert(value === 'all', `default ${key} is 'all' (got ${String(value)})`);
}

// --- normalizing a loaded / older state -------------------------------------

const normalized = normalizeViewPreferences({ libraryLanguage: 'de', vocabularyLanguage: 'fa' });
assert(normalized.libraryLanguage === 'de', 'known language filter preserved');
assert(normalized.vocabularyLanguage === 'fa', 'vocabulary filter preserved independently');
assert(normalized.libraryCompletion === 'all', 'missing completion filter falls back to all');
assert(normalized.reviewStatus === 'all', 'missing review filter falls back to all');

assert(normalizeViewPreferences(undefined).libraryLanguage === 'all', 'undefined normalized to defaults');
assert(normalizeViewPreferences(null).statsLanguage === 'all', 'null normalized to defaults');
assert(normalizeViewPreferences({}).libraryCompletion === 'all', 'empty object normalized to defaults');
assert(
  Object.keys(normalizeViewPreferences({})).length === Object.keys(defaultViewPreferences).length,
  'normalize never drops or invents keys',
);

// --- language filter validity (deleted languages) ---------------------------

const ids = ['de', 'fa'];
assert(isKnownLanguageFilter('all', ids), "'all' is always known");
assert(isKnownLanguageFilter('de', ids), 'configured language is known');
assert(!isKnownLanguageFilter('ru', ids), 'unconfigured language is unknown');

assert(safeLanguageFilter('de', [{ id: 'de' }]) === 'de', 'safe filter keeps a configured language');
assert(safeLanguageFilter('ru', [{ id: 'de' }]) === 'all', 'safe filter coerces a deleted language to all');
assert(safeLanguageFilter('all', []) === 'all', 'safe filter keeps all with no languages');
assert(safeLanguageFilter('', []) === 'all', 'safe filter coerces an empty value to all');

// --- word-processing status from a coverage pair ----------------------------

assert(completionFromCoverage(0, 0) === 'not-started', 'no words at all → not started');
assert(completionFromCoverage(10, 0) === 'not-started', 'nothing processed → not started');
assert(completionFromCoverage(10, 1) === 'in-progress', 'one word processed → in progress');
assert(completionFromCoverage(10, 9) === 'in-progress', 'most words processed → in progress');
assert(completionFromCoverage(10, 10) === 'finished', 'every word processed → finished');
assert(completionFromCoverage(10, 12) === 'finished', 'over-count still finished (never regresses)');

assert(completionLabels['not-started'] === 'Not started', 'label: Not started');
assert(completionLabels['in-progress'] === 'In progress', 'label: In progress');
assert(completionLabels.finished === 'Finished', 'label: Finished');

// --- status of a real text (vocabulary is the only input) -------------------

const CONTENT = 'Alpha beta gamma delta.';
const word = (w, status = 'learning-1', language = 'en') => ({
  id: w, word: w, translation: 'x', tags: [], status, language, createdAt: 1, updatedAt: 1,
});

assert(deriveBookCompletion(CONTENT, 'en', {}) === 'not-started', 'unread, unannotated text → not started');
assert(
  deriveBookCompletion(CONTENT, 'en', { alpha_en: word('alpha') }) === 'in-progress',
  'one annotated word → in progress',
);
assert(
  deriveBookCompletion(CONTENT, 'en', {
    alpha_en: word('alpha'), beta_en: word('beta'), gamma_en: word('gamma'), delta_en: word('delta'),
  }) === 'finished',
  'every unique word annotated → finished',
);

// Case-insensitivity / normalization: the content's casing must not create a
// second "word" that can never be annotated.
assert(
  deriveBookCompletion('Alpha ALPHA alpha', 'en', { alpha_en: word('alpha') }) === 'finished',
  'repeated occurrences collapse to one normalized word',
);

// Other languages and other texts' vocabulary do not count.
assert(
  deriveBookCompletion('Alpha beta', 'en', { alpha_fa: word('alpha') }) === 'not-started',
  'vocabulary in another language does not count',
);

// Ignored words ARE annotation (the user made a decision about them).
assert(
  deriveBookCompletion('Alpha', 'en', { alpha_en: word('alpha', 'ignore') }) === 'finished',
  'ignoring a word counts as processing it',
);

// Phrases cover their parts (matching the reader's longest-match semantics).
const PHRASE = 'vor allem gut';
assert(
  deriveBookCompletion(PHRASE, 'de', { 'vor allem_de': word('vor allem', 'learning-1', 'de') }) === 'in-progress',
  'a saved phrase covers its words → in progress while others remain',
);
assert(
  deriveBookCompletion(PHRASE, 'de', {
    'vor allem_de': word('vor allem', 'learning-1', 'de'),
    gut_de: word('gut', 'learning-1', 'de'),
  }) === 'finished',
  'phrase + remaining word → finished',
);

// --- status is NOT reading progress ----------------------------------------

// The function takes content + language + vocabulary and nothing else: there is
// no reading-position argument, so "reached the end of the text" cannot finish
// a text and "marked every word" finishes it anywhere.
assert(deriveBookCompletion.length === 3, 'book status depends on content/language/vocabulary only');
assert(
  deriveBookCompletion(CONTENT, 'en', {}) === 'not-started',
  'text read to the end with nothing annotated stays not started',
);

// --- the bar and the status share one coverage calculation ------------------

const all = { alpha_en: word('alpha'), beta_en: word('beta'), gamma_en: word('gamma'), delta_en: word('delta') };
assert(textWordCoverage(CONTENT, 'en', all).total === 4, 'coverage counts unique words');
assert(textWordCoverage(CONTENT, 'en', all).annotated === 4, 'coverage counts annotated words');
assert(calculateTextProgress(CONTENT, 'en', all) === 100, 'full coverage is 100%');
assert(
  deriveBookCompletion(CONTENT, 'en', all) === 'finished',
  '100% coverage and Finished always agree',
);

console.log('ALL PREFERENCES / BOOK STATUS ASSERTIONS PASSED ✅');
