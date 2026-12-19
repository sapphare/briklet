// Review context + in-session edit unit tests
// (briklet-brk-review-context-edit-impl, review-context-edit-spec.md + arch
// addendum). Pure helpers only — no App/React/store needed.
// Run: npm run test:review-edit
import { applyReviewEdit } from '../src/lib/reviewEdit.ts';
import {
  highlightReviewContext,
  resolveParentLabel,
  resolveReviewContext,
} from '../src/lib/reviewContext.ts';
import {
  USAGE_CONTEXT_MAX_CHARS,
  WORD_MAX_CHARS,
  vocabularyKey,
} from '../src/lib/vocab.ts';
import { foldForLookup } from '../src/lib/fold.ts';
import { assert } from './test-helpers.mjs';

const NOW = 1_700_000_000_000;
const LATER = NOW + 5_000;

const makeEntry = (overrides = {}) => ({
  id: 'e-1',
  word: 'alpha',
  translation: 'first',
  definition: 'the first letter',
  imageUrl: 'https://example.com/alpha.png',
  tags: ['greek', 'letter'],
  status: 'learning-2',
  language: 'en',
  sourceTextId: 'text-1',
  parentWord: 'parent-old',
  parentId: 'p-1',
  usageContext: 'Alpha is the first letter.',
  forms: [
    { form: 'alphas', context: 'Many alphas here.', addedAt: 11 },
    { form: 'alphaed', addedAt: 12 },
  ],
  repetitions: 4,
  interval: 9,
  easeFactor: 2.3,
  dueAt: NOW + 86_400_000,
  lastReviewedAt: NOW - 1_000,
  createdAt: NOW - 100_000,
  updatedAt: NOW - 100,
  ...overrides,
});

// --- applyReviewEdit: narrow update, copy-spread preservation ----------------

{
  const original = makeEntry();
  const vocab = { alpha_en: original };
  const snapshot = structuredClone(vocab);
  const result = applyReviewEdit(
    vocab,
    { id: 'e-1', language: 'en' },
    { word: 'beta', translation: '  second  ', usageContext: '  Beta is next.  ' },
    LATER,
  );
  assert(result.ok === true, 'edit: rename + translation + example succeeds');
  if (result.ok) {
    assert(result.previousKey === 'alpha_en' && result.key === 'beta_en', 'edit: rename re-keys alpha_en -> beta_en');
    assert(!('alpha_en' in result.vocabulary), 'edit: old key deleted after rename');
    assert(!!result.vocabulary.beta_en, 'edit: new key present after rename');
    const e = result.vocabulary.beta_en;
    assert(result.entry === e, 'edit: returns the updated entry stored in vocabulary');
    assert(e.id === 'e-1' && e.language === 'en', 'edit: id + language preserved');
    assert(e.word === 'beta' && e.translation === 'second' && e.usageContext === 'Beta is next.', 'edit: only edited fields trimmed/changed');
    assert(e.updatedAt === LATER, 'edit: updatedAt bumped to now');
    for (const field of ['status', 'definition', 'imageUrl', 'sourceTextId', 'parentWord', 'parentId', 'repetitions', 'interval', 'easeFactor', 'dueAt', 'lastReviewedAt', 'createdAt']) {
      assert(e[field] === original[field], `edit: ${field} preserved`);
    }
    assert(e.tags === original.tags && e.forms === original.forms, 'edit: tags/forms keep same references (no merge/sort/mutation)');
    assert(JSON.stringify(e.tags) === JSON.stringify(['greek', 'letter']), 'edit: tags content untouched');
    assert(e.forms.length === 2 && e.forms[0].form === 'alphas', 'edit: forms content untouched');
  }
  assert(JSON.stringify(vocab) === JSON.stringify(snapshot), 'edit: input vocabulary never mutated');
  assert(vocab.alpha_en === original && original.word === 'alpha' && original.updatedAt === NOW - 100, 'edit: original entry object untouched');
}

{
  // Absent optional SRS fields stay absent; omitted fields untouched.
  const minimal = {
    id: 'm-1', word: 'gamma', translation: 'g', tags: [], status: 'new', language: 'en',
    usageContext: 'Gamma ray.', createdAt: 1, updatedAt: 1,
  };
  const vocab = { gamma_en: minimal };
  const onlyTranslation = applyReviewEdit(vocab, { id: 'm-1', language: 'en' }, { translation: 'G' }, LATER);
  assert(onlyTranslation.ok, 'edit: translation-only succeeds');
  if (onlyTranslation.ok) {
    const e = onlyTranslation.entry;
    for (const field of ['repetitions', 'interval', 'easeFactor', 'dueAt', 'lastReviewedAt', 'definition', 'imageUrl', 'parentId', 'parentWord', 'sourceTextId', 'forms']) {
      assert(!(field in e), `edit: absent optional ${field} stays absent`);
    }
    assert(e.usageContext === 'Gamma ray.', 'edit: omitted usageContext untouched');
    assert(e.translation === 'G' && e.updatedAt === LATER, 'edit: translation updated + timestamp bumped');
    assert(e.id === 'm-1' && e.createdAt === 1 && e.status === 'new', 'edit: identity/status/createdAt untouched');
  }
}

{
  // Unknown/extra fields preserved via copy-spread.
  const extra = makeEntry({ id: 'x-1', word: 'extra', customNote: 'keep me' });
  const vocab = { extra_en: extra };
  const result = applyReviewEdit(vocab, { id: 'x-1', language: 'en' }, { translation: 'x' }, LATER);
  assert(result.ok && result.entry.customNote === 'keep me', 'edit: copy-spread preserves unknown fields');
}

// --- key/position stability, clearing, omitted usageContext ------------------

{
  const a = makeEntry({ id: 'a', word: 'aaa', translation: 'a' });
  const b = makeEntry({ id: 'b', word: 'bbb', translation: 'b' });
  const c = makeEntry({ id: 'c', word: 'ccc', translation: 'c' });
  const vocab = { aaa_en: a, bbb_en: b, ccc_en: c };
  const result = applyReviewEdit(vocab, { id: 'b', language: 'en' }, { translation: 'bee', usageContext: '' }, LATER);
  assert(result.ok === true, 'edit: translation/example-only change succeeds');
  if (result.ok) {
    assert(result.key === 'bbb_en' && result.previousKey === 'bbb_en', 'edit: non-rename keeps same key');
    assert(result.entry.usageContext === '', 'edit: cleared example stores empty string');
    assert(result.entry.word === 'bbb' && result.entry.id === 'b', 'edit: word/id unchanged on translation-only edit');
    assert(Object.keys(result.vocabulary).join(',') === 'aaa_en,bbb_en,ccc_en', 'edit: key position unchanged when no rename');
    assert(result.entry.forms === b.forms && result.entry.tags === b.tags, 'edit: forms/tags preserved');
  }
}

{
  // Empty patch still returns a new object + bumped timestamp, fields intact.
  const original = makeEntry();
  const vocab = { alpha_en: original };
  const result = applyReviewEdit(vocab, { id: 'e-1', language: 'en' }, {}, LATER);
  assert(result.ok && result.entry.updatedAt === LATER && result.entry.word === 'alpha' && result.entry.usageContext === original.usageContext, 'edit: empty patch only bumps updatedAt');
  assert(result.entry !== original && result.vocabulary !== vocab, 'edit: returns fresh entry/vocabulary objects');
}

// --- rename: case-only stays in place; Turkish İ/i re-keys via vocabularyKey --

{
  const a = makeEntry({ id: 'a', word: 'alpha', translation: 'a' });
  const b = makeEntry({ id: 'b', word: 'beta', translation: 'b' });
  const vocab = { alpha_en: a, beta_en: b };
  const result = applyReviewEdit(vocab, { id: 'a', language: 'en' }, { word: 'Alpha' }, LATER);
  assert(result.ok === true, 'edit: case-only change succeeds');
  if (result.ok) {
    assert(result.key === 'alpha_en' && result.previousKey === 'alpha_en', 'edit: case-only keeps the same key');
    assert(Object.keys(result.vocabulary).join(',') === 'alpha_en,beta_en', 'edit: case-only keeps key position');
    assert(result.entry.word === 'Alpha' && result.entry.id === 'a' && result.entry.updatedAt === LATER, 'edit: case-only updates spelling + timestamp');
  }
  const padded = applyReviewEdit(vocab, { id: 'a', language: 'en' }, { word: '  alpha  ' }, LATER);
  assert(padded.ok && padded.key === 'alpha_en' && padded.entry.word === 'alpha', 'edit: trimmed word stored');
}

{
  // vocabularyKey lowercases (not foldForLookup): Turkish dotted İ -> i + combining dot differs from plain i.
  const oldWord = 'İstanbul';
  const oldKey = vocabularyKey(oldWord, 'tr');
  assert(oldKey !== vocabularyKey('Istanbul', 'tr'), 'edit: Turkish İ/i keys differ under vocabularyKey');
  const entry = makeEntry({ id: 'tr-1', word: oldWord, language: 'tr', translation: 'city', forms: undefined, parentId: undefined, parentWord: undefined });
  const vocab = { [oldKey]: entry };
  const result = applyReviewEdit(vocab, { id: 'tr-1', language: 'tr' }, { word: 'Istanbul' }, LATER);
  assert(result.ok === true, 'edit: Turkish İ -> i rename succeeds');
  if (result.ok) {
    assert(result.previousKey === oldKey, 'edit: located actual old key by id, not recomputed');
    assert(result.key === vocabularyKey('Istanbul', 'tr') && result.key !== oldKey, 'edit: re-keyed to vocabularyKey(newWord, lang)');
    assert(!(oldKey in result.vocabulary) && !!result.vocabulary[result.key], 'edit: Turkish rename deletes old key, writes new key');
    assert(result.entry.word === 'Istanbul' && result.entry.id === 'tr-1', 'edit: Turkish entry keeps id');
  }
}

{
  // Legacy/drifted storage key: locate by id+language, not by recomputing from word.
  const drifted = makeEntry({ id: 'd-1', word: 'delta', language: 'en' });
  const vocab = { legacy_delta_key: drifted, other_en: makeEntry({ id: 'o-1', word: 'other' }) };
  const result = applyReviewEdit(vocab, { id: 'd-1', language: 'en' }, { word: 'delta' }, LATER);
  assert(result.ok && result.previousKey === 'legacy_delta_key', 'edit: locates drifted actual key by id+language');
  if (result.ok) {
    assert(!('legacy_delta_key' in result.vocabulary) && !!result.vocabulary.delta_en, 'edit: drift rename writes canonical new key');
  }
}

// --- collisions --------------------------------------------------------------

const collisionCase = (label, vocab, target, word) => {
  const snapshot = structuredClone(vocab);
  const result = applyReviewEdit(vocab, target, { word }, LATER);
  assert(result.ok === false && result.reason === 'collision', `collision: ${label} rejected as collision`);
  assert(JSON.stringify(vocab) === JSON.stringify(snapshot), `collision: ${label} leaves vocabulary untouched`);
};

{
  const a = makeEntry({ id: 'a', word: 'alpha' });
  const b = makeEntry({ id: 'b', word: 'beta' });
  collisionCase('exact existing key', { alpha_en: a, beta_en: b }, { id: 'a', language: 'en' }, 'beta');
  collisionCase('case-insensitive exact key', { alpha_en: a, beta_en: b }, { id: 'a', language: 'en' }, 'BETA');

  // NFC vs NFD: stored word uses decomposed e + combining acute; rename to NFC é.
  const nfd = makeEntry({ id: 'cafe-nfd', word: 'cafe\u0301', language: 'fr', translation: 'coffee', forms: undefined, parentId: undefined, parentWord: undefined });
  const plain = makeEntry({ id: 'cafe-plain', word: 'cafe', language: 'fr', translation: 'coffee' });
  const nfcKey = vocabularyKey('café', 'fr');
  assert(nfcKey !== vocabularyKey('cafe\u0301', 'fr'), 'collision: NFC/NFD storage keys differ (folded guard still catches)');
  collisionCase(
    'NFC/NFD folded duplicate',
    { [vocabularyKey('cafe\u0301', 'fr')]: nfd, [nfcKey]: plain },
    { id: 'cafe-plain', language: 'fr' },
    'cafe\u0301',
  );

  // Accent/whitespace folded duplicates through findVocabularyMatch.
  collisionCase(
    'collapsed whitespace duplicate',
    { 'ice cream_en': makeEntry({ id: 'ice', word: 'ice cream' }), 'cafe_en': makeEntry({ id: 'cafe', word: 'cafe' }) },
    { id: 'cafe', language: 'en' },
    'ice  cream',
  );
  collisionCase(
    'accent-folded duplicate (café vs cafe)',
    { 'cafe_en': makeEntry({ id: 'plain', word: 'cafe' }), 'café_en': makeEntry({ id: 'accent', word: 'café' }) },
    { id: 'plain', language: 'en' },
    'café',
  );
}

{
  // Another entry's recorded form is a surface collision.
  const owner = makeEntry({
    id: 'owner', word: 'run', language: 'en', forms: [{ form: 'runner', addedAt: 1 }],
  });
  const other = makeEntry({ id: 'other', word: 'sprint', language: 'en', forms: [] });
  collisionCase('recorded form of another entry', { run_en: owner, sprint_en: other }, { id: 'other', language: 'en' }, 'Runner');
}

{
  // Allowed: self rename onto own recorded form, self case-only, cross-language spelling, own same-entry folded self.
  const own = makeEntry({ id: 'own', word: 'run', language: 'en', forms: [{ form: 'runner', addedAt: 1 }] });
  const selfOwnForm = applyReviewEdit({ run_en: own }, { id: 'own', language: 'en' }, { word: 'runner' }, LATER);
  assert(selfOwnForm.ok === true && selfOwnForm.key === 'runner_en', 'edit: renaming onto own recorded form allowed');

  const en = makeEntry({ id: 'en-1', word: 'hola', language: 'en', forms: [] });
  const es = makeEntry({ id: 'es-1', word: 'hola', language: 'es', forms: [] });
  const cross = applyReviewEdit({ hola_en: en, hola_es: es }, { id: 'en-1', language: 'en' }, { word: 'adios' }, LATER);
  assert(cross.ok === true && cross.key === 'adios_en', 'edit: same spelling in another language is not a collision');
  const crossBack = applyReviewEdit({ adios_en: cross.entry, hola_es: es }, { id: 'en-1', language: 'en' }, { word: 'hola' }, LATER);
  assert(crossBack.ok === true && !!crossBack.vocabulary.hola_es && !!crossBack.vocabulary.hola_en, 'edit: rename into another language spelling allowed with distinct keys');

  // Case-only edit is allowed even when another entry recorded the old folded spelling as a form.
  const a = makeEntry({ id: 'a', word: 'alpha', forms: [] });
  const b = makeEntry({ id: 'b', word: 'other', forms: [{ form: 'alpha', addedAt: 1 }] });
  const caseOnly = applyReviewEdit({ alpha_en: a, other_en: b }, { id: 'a', language: 'en' }, { word: 'Alpha' }, LATER);
  assert(caseOnly.ok === true && caseOnly.key === 'alpha_en', 'edit: case-only change not blocked by existing forms');
}

// --- validation failures -----------------------------------------------------

const failureCase = (label, patch, reason, target = { id: 'e-1', language: 'en' }, vocab = { alpha_en: makeEntry() }) => {
  const before = structuredClone(vocab);
  const result = applyReviewEdit(vocab, target, patch, LATER);
  assert(result.ok === false && result.reason === reason, `validation: ${label} -> ${reason} (got ${JSON.stringify(result.ok ? 'ok' : result.reason)})`);
  assert(JSON.stringify(vocab) === JSON.stringify(before), `validation: ${label} leaves vocabulary untouched`);
  assert(!('vocabulary' in result), `validation: ${label} returns no vocabulary on failure`);
};

failureCase('empty word', { word: '' }, 'empty_word');
failureCase('whitespace-only word', { word: '   \t\n  ' }, 'empty_word');
failureCase('501-char word', { word: 'a'.repeat(WORD_MAX_CHARS + 1) }, 'word_too_long');
failureCase('forbidden word __proto__', { word: '__proto__' }, 'forbidden');
failureCase('forbidden word Constructor', { word: 'Constructor' }, 'forbidden');
failureCase('forbidden word PROTOTYPE', { word: ' PROTOTYPE ' }, 'forbidden');
failureCase('301-char example', { usageContext: 'c'.repeat(USAGE_CONTEXT_MAX_CHARS + 1) }, 'context_too_long');
failureCase('301-char example after trim', { usageContext: `  ${'c'.repeat(USAGE_CONTEXT_MAX_CHARS + 1)}  ` }, 'context_too_long');
failureCase('unknown id', { translation: 'x' }, 'not_found', { id: 'missing', language: 'en' });
failureCase('translation not stored for unknown target', { word: '' }, 'empty_word');

{
  // Wrong language for an existing id -> not_found.
  const result = applyReviewEdit({ alpha_en: makeEntry() }, { id: 'e-1', language: 'de' }, { translation: 'x' }, LATER);
  assert(result.ok === false && result.reason === 'not_found', 'validation: wrong language is not_found');
}

{
  // Ambiguous duplicate ids: never guess.
  const one = makeEntry({ id: 'dup', word: 'one' });
  const two = makeEntry({ id: 'dup', word: 'two', language: 'en' });
  const vocab = { one_en: one, two_en: two };
  const before = structuredClone(vocab);
  const result = applyReviewEdit(vocab, { id: 'dup', language: 'en' }, { translation: 'x' }, LATER);
  assert(result.ok === false && result.reason === 'ambiguous', 'validation: duplicate id+language -> ambiguous');
  assert(JSON.stringify(vocab) === JSON.stringify(before), 'validation: ambiguous leaves vocabulary untouched');
}

{
  // Boundaries accepted with trimming (caps enforced, not truncated).
  const longWord = 'w'.repeat(WORD_MAX_CHARS);
  const okWord = applyReviewEdit({ alpha_en: makeEntry() }, { id: 'e-1', language: 'en' }, { word: `  ${longWord}  ` }, LATER);
  assert(okWord.ok === true && okWord.entry.word.length === WORD_MAX_CHARS && okWord.key === `${longWord}_en`, 'validation: 500-char trimmed word accepted');

  const longContext = 'c'.repeat(USAGE_CONTEXT_MAX_CHARS);
  const okContext = applyReviewEdit({ alpha_en: makeEntry() }, { id: 'e-1', language: 'en' }, { usageContext: `  ${longContext}  ` }, LATER);
  assert(okContext.ok === true && okContext.entry.usageContext === longContext && okContext.entry.usageContext.length === USAGE_CONTEXT_MAX_CHARS, 'validation: 300-char trimmed example accepted');
}

// --- reviewContext: resolver (string-authoritative usageContext) -------------

{
  const base = { id: 'c', word: 'cafe', translation: 'coffee', tags: [], status: 'new', language: 'en', createdAt: 1, updatedAt: 1 };
  assert(resolveReviewContext({ ...base, usageContext: '  The cafe opens early.  ' }) === 'The cafe opens early.', 'context: usageContext trimmed');
  assert(resolveReviewContext({
    ...base,
    usageContext: '  From usageContext.  ',
    forms: [{ form: 'cafes', context: 'From forms[].context.' }],
  }) === 'From usageContext.', 'context: usageContext has priority over forms[].context');
  assert(resolveReviewContext({
    ...base,
    usageContext: '',
    forms: [{ form: 'cafes', context: 'Forms sentence that must NOT leak when cleared.' }],
  }) === '', 'context: empty-string usageContext is authoritative (no forms fallback)');
  assert(resolveReviewContext({
    ...base,
    usageContext: '   ',
    forms: [{ form: 'cafes', context: 'Forms sentence that must NOT leak when cleared.' }],
  }) === '', 'context: whitespace usageContext is authoritative empty');
  assert(resolveReviewContext(base) === '', 'context: no usageContext + no forms -> empty');
  assert(resolveReviewContext({
    ...base,
    usageContext: undefined,
    forms: [
      { form: 'a', context: '   ' },
      { form: 'b', context: '  First non-empty form sentence.  ' },
      { form: 'c', context: 'Second form sentence.' },
    ],
  }) === 'First non-empty form sentence.', 'context: undefined usageContext falls back to first non-empty forms[].context');
  assert(resolveReviewContext({
    ...base,
    forms: [{ form: 'a' }, { form: 'b', context: '' }, { form: 'c', context: 'Only form sentence.' }],
  }) === 'Only form sentence.', 'context: skips forms without/blank context');
  assert(resolveReviewContext(null) === '' && resolveReviewContext(undefined) === '', 'context: null/undefined -> empty');
}

{
  // Parent label resolves current parent.word via parentId, else legacy parentWord.
  const parent = { id: 'p-1', word: 'OldParentRenamed', translation: 'p', tags: [], status: 'known', language: 'en', createdAt: 1, updatedAt: 1 };
  const child = { id: 'c-1', word: 'child', translation: 'c', tags: [], status: 'new', language: 'en', parentId: 'p-1', parentWord: 'stale-old-label', createdAt: 1, updatedAt: 1 };
  const vocab = { oldparentrenamed_en: parent, child_en: child };
  assert(resolveParentLabel(vocab, child) === 'OldParentRenamed', 'parent label: follows parentId to current parent.word');
  const legacy = { ...child, parentId: undefined, parentWord: 'legacyParent' };
  assert(resolveParentLabel(vocab, legacy) === 'legacyParent', 'parent label: falls back to parentWord when no parentId');
  const missing = { ...child, parentId: 'p-missing', parentWord: 'fallback-here' };
  assert(resolveParentLabel(vocab, missing) === 'fallback-here', 'parent label: missing parent falls back to parentWord');
  const wrongLangParent = { ...parent, language: 'de' };
  assert(resolveParentLabel({ p_de: wrongLangParent }, child) === 'stale-old-label', 'parent label: never follows parentId across languages');
  assert(resolveParentLabel(vocab, null) === '', 'parent label: null entry -> empty');
  assert(resolveParentLabel({}, { parentWord: '  only-legacy  ' }) === 'only-legacy', 'parent label: trims fallback parentWord');
}

// --- reviewContext: highlighting ---------------------------------------------

const entryFor = (word, extra = {}) => ({
  id: 'h-1', word, translation: '', tags: [], status: 'learning-1', language: 'en', createdAt: 1, updatedAt: 1, ...extra,
});
const highlightsOf = (sentence, entry) => highlightReviewContext(sentence, entry).filter((s) => s.match).map((s) => s.text);

const assertHighlight = (label, sentence, entry, expected) => {
  const segments = highlightReviewContext(sentence, entry);
  assert(segments.map((s) => s.text).join('') === sentence, `highlight: ${label} — segments reproduce sentence byte-for-byte`);
  assert(segments.filter((s) => s.match).length <= 1, `highlight: ${label} — at most one bold range`);
  const got = segments.filter((s) => s.match).map((s) => s.text);
  assert(JSON.stringify(got) === JSON.stringify(expected), `highlight: ${label} — matched ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
  // No empty segments except an empty sentence.
  assert(segments.every((s) => s.text.length > 0), `highlight: ${label} — no empty segments`);
};

assertHighlight('exact word case-insensitive', 'The Alpha arrives.', entryFor('alpha'), ['Alpha']);
assertHighlight('word punctuation stays outside bold', 'Alpha, then beta!', entryFor('alpha'), ['Alpha']);
assertHighlight('substring of larger unrelated token not bolded', 'The xalpha is long.', entryFor('alpha'), []);
assertHighlight('short word inside longer unrelated word not bolded', 'The category is wide.', entryFor('cat'), []);
assertHighlight('only the first match bolded', 'alpha and alpha again', entryFor('alpha'), ['alpha']);
assertHighlight('whole-token short word not inside another token', 'A cart and an art.', entryFor('art'), ['art']);
assertHighlight('short word under 4 not inflected', 'Many cats sleep.', entryFor('cat'), []);
assertHighlight('recorded irregular form (forms[])', 'She went home yesterday.', entryFor('go', { forms: [{ form: 'went' }] }), ['went']);
assertHighlight('earliest match across word and forms[]', 'He went to go home.', entryFor('go', { forms: [{ form: 'went' }] }), ['went']);
assertHighlight('forms[] case-insensitive whole token', 'RUNNING is fun.', entryFor('run', { forms: [{ form: 'running' }] }), ['RUNNING']);
assertHighlight('multi-word phrase exact', 'I love ice cream.', entryFor('ice cream'), ['ice cream']);
assertHighlight('multi-word phrase flexible whitespace', 'I love ice  cream.', entryFor('ice cream'), ['ice  cream']);
assertHighlight('phrase never matches across punctuation', 'I love ice, cream.', entryFor('ice cream'), []);
assertHighlight('phrase does not match substring of longer token', 'icecream is one word', entryFor('ice cream'), []);

// Accent-folded whole-token fallback (display text preserved exactly).
assertHighlight('accent fallback cafe -> café', 'Le café est ouvert.', entryFor('cafe'), ['café']);
assertHighlight('accent direct match café', 'Le café est ouvert.', entryFor('café'), ['café']);
assertHighlight('accent fallback phrase', 'Una taza de café con leche.', entryFor('cafe con leche', { language: 'es' }), ['café con leche']);
assertHighlight('accent fallback preserves punctuation', '¿Café?', entryFor('cafe', { language: 'es' }), ['Café']);

// Conservative single-token inflection fallback.
assertHighlight('inflection walk -> walked', 'She walked home.', entryFor('walk'), ['walked']);
assertHighlight('inflection test -> testing (diff 3)', 'We are testing it.', entryFor('test'), ['testing']);
assertHighlight('inflection skipped for words under 4 chars', 'The cats ran.', entryFor('cat'), []);
assertHighlight('inflection prefers closest-length candidate', 'walking walked', entryFor('walk'), ['walked']);
assertHighlight('inflection ties choose earliest token', 'walker walked', entryFor('walk'), ['walker']);
assertHighlight('inflection prefers closest length across forms', 'walking walked', entryFor('walk', { forms: [{ form: 'walked' }] }), ['walked']);
assertHighlight('inflection does not match unrelated longer word', 'The car stalled.', entryFor('cabin'), []);
assertHighlight('inflection diff > 5 rejected', 'internationalization', entryFor('inter'), []);
assertHighlight('inflection requires prefix (no suffix-only)', 'unwalked', entryFor('walk'), []);

// Turkish locale folding + ZWNJ + RTL text preservation.
assertHighlight('Turkish dotted İ case fold', 'İSTANBUL çok güzel.', entryFor('İstanbul', { language: 'tr' }), ['İSTANBUL']);
assertHighlight('ZWNJ preserved in direct match', 'او می\u200Cرود home.', entryFor('می\u200Cرود', { language: 'fa' }), ['می\u200Cرود']);
assertHighlight('RTL sentence text preserved around bold', 'کتاب خوبی است', entryFor('خوبی', { language: 'fa' }), ['خوبی']);
assertHighlight('ZWNJ kept in unmatched sentence', 'می\u200Cشود', entryFor('other', { language: 'fa' }), []);

// No match / empty / punctuation-only.
assertHighlight('no match returns whole sentence plain', 'This sentence has nothing in common.', entryFor('zebra'), []);
assert(highlightReviewContext('', entryFor('alpha')).length === 0, 'highlight: empty sentence has zero segments');
{
  const plain = highlightReviewContext('Nothing matches here.', entryFor('zebra'));
  assert(plain.length === 1 && plain[0].match === false && plain[0].text === 'Nothing matches here.', 'highlight: unmatched sentence is one plain segment');
  const punctuation = highlightReviewContext('...!!!', entryFor('alpha'));
  assert(punctuation.length === 1 && punctuation[0].text === '...!!!' && punctuation[0].match === false, 'highlight: punctuation-only sentence stays verbatim plain');
  const emoji = '🙂 alpha 🙂 beta';
  const emojiSegments = highlightReviewContext(emoji, entryFor('alpha'));
  assert(emojiSegments.map((s) => s.text).join('') === emoji, 'highlight: emoji + whitespace preserved verbatim');
  assert(emojiSegments.filter((s) => s.match).map((s) => s.text).join('') === 'alpha', 'highlight: only alpha bolded among emoji');
  const tabs = 'alpha\tbeta\nalpha';
  const tabSegments = highlightReviewContext(tabs, entryFor('alpha'));
  assert(tabSegments.map((s) => s.text).join('') === tabs, 'highlight: tabs/newlines preserved verbatim');
}

{
  // Null/undefined entry or empty word -> plain sentence.
  const sentence = 'Alpha is here.';
  assert(highlightReviewContext(sentence, null).length === 1, 'highlight: null entry -> plain sentence');
  assert(highlightReviewContext(sentence, undefined).length === 1, 'highlight: undefined entry -> plain sentence');
  assertHighlight('empty word matches nothing', sentence, entryFor('   '), []);
}

// --- wiring sanity: package test script includes this suite ------------------
import { readFileSync } from 'node:fs';
{
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert(typeof pkg.scripts['test:review-edit'] === 'string' && pkg.scripts['test:review-edit'].includes('test-review-edit.mjs'), 'package: test:review-edit script present');
  assert(pkg.scripts.test.includes('npm run test:review-edit'), 'package: npm test runs test:review-edit');
}

// --- locale parity for the new keys ------------------------------------------
{
  const en = JSON.parse(readFileSync(new URL('../src/locales/en.json', import.meta.url), 'utf8'));
  const ru = JSON.parse(readFileSync(new URL('../src/locales/ru.json', import.meta.url), 'utf8'));
  const keys = [
    'editCard', 'editWord', 'editTranslation', 'editExample', 'editDuplicateError',
    'editEmptyError', 'editForbiddenError', 'editWordTooLong', 'editExampleTooLong', 'editGenericError',
  ];
  for (const key of keys) {
    assert(typeof en.review[key] === 'string' && en.review[key].length > 0, `locales: en.review.${key} present`);
    assert(typeof ru.review[key] === 'string' && ru.review[key].length > 0, `locales: ru.review.${key} present`);
  }
  assert(en.review.editCard === 'Edit card' && ru.review.editCard === 'Редактировать карточку', 'locales: editCard exact copy');
  assert(en.review.editDuplicateError === 'A card with this word already exists in this language.', 'locales: duplicate error exact EN copy');
  assert(ru.review.editDuplicateError === 'Карточка с таким словом уже есть в этом языке.', 'locales: duplicate error exact RU copy');
  assert(foldForLookup('ALPHA', 'en') === 'alpha', 'sanity: foldForLookup available');
}

console.log('ALL REVIEW-EDIT / CONTEXT ASSERTIONS PASSED ✅');
