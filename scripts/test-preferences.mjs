// Unit tests for persisted per-screen list filters (src/lib/preferences.ts) and
// the word-processing book status (src/lib/bookStatus.ts).
// Run: node scripts/test-preferences.mjs
import { assert } from './test-helpers.mjs';
import {
  defaultViewPreferences,
  normalizeViewPreferences,
  isKnownLanguageFilter,
  safeLanguageFilter,
  DEFAULT_LIBRARY_LAYOUT,
  normalizeLibraryLayout,
} from '../src/lib/preferences.ts';
import { completionFromCoverage, deriveBookCompletion, completionLabels } from '../src/lib/bookStatus.ts';
import { textWordCoverage, calculateTextProgress } from '../src/lib/progress.ts';

// --- defaults ---------------------------------------------------------------

// String filters default to 'all'; the BRK-02 review practice defaults are
// typed: dueOnly true, 20-card sessions (intentional update, ARCH §5.6).
for (const [key, value] of Object.entries(defaultViewPreferences)) {
  if (key === 'reviewDueOnly') {
    assert(value === true, 'default reviewDueOnly is true');
  } else if (key === 'reviewSessionLimit') {
    assert(value === 20, 'default reviewSessionLimit is 20');
  } else {
    assert(value === 'all', `default ${key} is 'all' (got ${String(value)})`);
  }
}
assert(defaultViewPreferences.reviewStatus === 'all', 'default reviewStatus is all');
assert(typeof defaultViewPreferences.reviewDueOnly === 'boolean', 'reviewDueOnly default is boolean');
assert(typeof defaultViewPreferences.reviewSessionLimit === 'number', 'reviewSessionLimit default is a number');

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

// --- review fields strict validation (BRK-02, Gate A-G12) -------------------

assert(normalizeViewPreferences({}).reviewDueOnly === true, 'missing reviewDueOnly defaults true');
assert(normalizeViewPreferences({ reviewDueOnly: false }).reviewDueOnly === false, 'reviewDueOnly false preserved');
assert(normalizeViewPreferences({ reviewDueOnly: 'yes' }).reviewDueOnly === true, 'non-boolean reviewDueOnly → true');
assert(normalizeViewPreferences({}).reviewSessionLimit === 20, 'missing reviewSessionLimit defaults 20');
for (const allowed of [0, 10, 20, 50, 100]) {
  assert(normalizeViewPreferences({ reviewSessionLimit: allowed }).reviewSessionLimit === allowed, `sessionLimit ${allowed} preserved`);
}
assert(normalizeViewPreferences({ reviewSessionLimit: 1000 }).reviewSessionLimit === 0, 'legacy sessionLimit 1000 → 0 (all)');
assert(normalizeViewPreferences({ reviewSessionLimit: 999 }).reviewSessionLimit === 20, 'invalid sessionLimit → 20');
assert(normalizeViewPreferences({ reviewSessionLimit: '20' }).reviewSessionLimit === 20, 'string sessionLimit → 20');
assert(normalizeViewPreferences({ reviewStatus: 'learning' }).reviewStatus === 'learning', 'grouped learning status preserved');
assert(normalizeViewPreferences({ reviewStatus: 'learning-2' }).reviewStatus === 'learning-2', 'legacy single level preserved');
assert(normalizeViewPreferences({ reviewStatus: 'new' }).reviewStatus === 'new', 'new status preserved');
assert(normalizeViewPreferences({ reviewStatus: 'ignore' }).reviewStatus === 'all', "reviewStatus 'ignore' → all (never a filter)");
assert(normalizeViewPreferences({ reviewStatus: 'bogus' }).reviewStatus === 'all', 'unknown reviewStatus → all');
assert(normalizeViewPreferences({ reviewStatus: 42 }).reviewStatus === 'all', 'non-string reviewStatus → all');

// reviewLanguage: configured ids kept when a language list is available.
assert(normalizeViewPreferences({ reviewLanguage: 'de' }, [{ id: 'de' }]).reviewLanguage === 'de', 'configured reviewLanguage kept');
assert(normalizeViewPreferences({ reviewLanguage: 'ru' }, [{ id: 'de' }]).reviewLanguage === 'all', 'unconfigured reviewLanguage → all when languages known');
assert(normalizeViewPreferences({ reviewLanguage: 'all' }, []).reviewLanguage === 'all', "'all' always valid");
assert(normalizeViewPreferences({ reviewLanguage: '__proto__' }).reviewLanguage === 'all', 'forbidden reviewLanguage → all (string guard)');
assert(normalizeViewPreferences({ reviewLanguage: 7 }).reviewLanguage === 'all', 'non-string reviewLanguage → all');

// Prototype-pollution keys in a crafted preferences object are stripped.
{
  const crafted = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"x":1},"reviewLanguage":"de"}');
  const cleaned = normalizeViewPreferences(crafted);
  assert(!Object.prototype.hasOwnProperty.call(cleaned, '__proto__'), '__proto__ key stripped from preferences');
  assert(!Object.prototype.hasOwnProperty.call(cleaned, 'constructor'), 'constructor key stripped from preferences');
  assert({}.polluted === undefined, 'Object.prototype not polluted by crafted preferences');
  assert(cleaned.reviewLanguage === 'de', 'legitimate keys survive forbidden-key stripping');
}

// --- language filter validity (deleted languages) ---------------------------

const ids = ['de', 'fa'];
assert(isKnownLanguageFilter('all', ids), "'all' is always known");
assert(isKnownLanguageFilter('de', ids), 'configured language is known');
assert(!isKnownLanguageFilter('ru', ids), 'unconfigured language is unknown');

assert(safeLanguageFilter('de', [{ id: 'de' }]) === 'de', 'safe filter keeps a configured language');
assert(safeLanguageFilter('ru', [{ id: 'de' }]) === 'all', 'safe filter coerces a deleted language to all');
assert(safeLanguageFilter('all', []) === 'all', 'safe filter keeps all with no languages');
assert(safeLanguageFilter('', []) === 'all', 'safe filter coerces an empty value to all');

// --- library layout (settings.libraryLayout) --------------------------------

assert(DEFAULT_LIBRARY_LAYOUT === 'grid', 'library layout default is the bookshelf grid');
assert(normalizeLibraryLayout('list') === 'list', 'saved list layout preserved');
assert(normalizeLibraryLayout('grid') === 'grid', 'saved grid layout preserved');
assert(normalizeLibraryLayout(undefined) === 'grid', 'missing layout (older backup) defaults to grid');
assert(normalizeLibraryLayout(null) === 'grid', 'null layout defaults to grid');
assert(normalizeLibraryLayout('bookshelf') === 'grid', 'unrecognized layout coerces to grid');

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

// --- coverage counts words recognized via a parent entry's forms[] ----------

{
  // 'empiezo' has no entry of its own; it counts because empezar recorded
  // it in forms[] (the attach-to-parent flow). 'ayer' stays uncovered.
  const formVocab = {
    empezar_es: {
      ...word('empezar', 'learning-2', 'es'),
      translation: 'to begin',
      forms: [{ form: 'empiezo', context: 'yo empiezo', addedAt: 1 }],
    },
  };
  const coverage = textWordCoverage('Empiezo ayer empezar', 'es', formVocab);
  assert(coverage.total === 3, 'forms coverage counts the three unique words');
  assert(coverage.annotated === 2, 'forms coverage counts the exact word and the forms[]-recognized word');
  assert(calculateTextProgress('Empiezo ayer empezar', 'es', formVocab) === 67, 'text progress reflects forms[] recognition (2/3)');
  assert(deriveBookCompletion('Empiezo ayer empezar', 'es', formVocab) === 'in-progress', 'book status reflects forms[] recognition');
  assert(
    calculateTextProgress('Empiezo ayer empezar', 'es', { ...formVocab, ayer_es: word('ayer', 'learning-1', 'es') }) === 100,
    'covering the remaining word completes a forms[]-recognized text',
  );
  // Language isolation: the same es forms never count toward an en text.
  assert(calculateTextProgress('Empiezo ayer empezar', 'en', formVocab) === 0, 'forms[] recognition is language-scoped');
}

console.log('ALL PREFERENCES / BOOK STATUS ASSERTIONS PASSED ✅');
