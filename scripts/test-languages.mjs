// Smoke test for language state transitions: src/lib/languages.ts.
// Run: npm run test:languages
import { deriveLanguageId, normalizeLanguageCode, applyUpdateLanguage } from '../src/lib/languages.ts';

import { assert } from './test-helpers.mjs';

const mkWord = (word, language, extra = {}) => ({
  id: `v-${word}-${language}`,
  word,
  language,
  translation: '',
  tags: [],
  status: 'new',
  createdAt: 1,
  updatedAt: 1,
  ...extra,
});

// --- deriveLanguageId / normalizeLanguageCode ---------------------------------

{
  assert(deriveLanguageId('Russian', 'ru') === 'ru', 'explicit code wins');
  assert(deriveLanguageId('Russian', '  RU  ') === 'ru', 'code trimmed + lowercased');
  assert(deriveLanguageId('Persian', 'fa_IR') === 'fa-ir', 'underscore codes become hyphens');
  assert(deriveLanguageId('Persian', 'fa!!') === 'fa', 'invalid chars stripped');
  assert(deriveLanguageId('German', '') === 'german', 'empty code falls back to name');
  assert(deriveLanguageId('German', '   ') === 'german', 'whitespace code falls back to name');
  assert(deriveLanguageId('New Language', undefined) === 'new-language', 'no code → kebab-case name');
  assert(normalizeLanguageCode('!!') === null, 'garbage-only code normalizes to null');
  assert(deriveLanguageId('Ukrainian', 'UA') === 'ua', 'uppercase short form normalized');
}

// --- applyUpdateLanguage: name-only edit keeps the id -------------------------

{
  const res = applyUpdateLanguage(
    [{ id: 'it', name: 'Italian' }],
    [],
    {},
    'it',
    { name: 'Italiano', code: 'it' },
  );
  assert(res, 'name-only edit returns a result');
  assert(res.languages[0].id === 'it', 'id unchanged when code field unchanged');
  assert(res.languages[0].name === 'Italiano', 'name updated');
}

// Code undefined keeps the id too (caller didn't touch the code).
{
  const res = applyUpdateLanguage(
    [{ id: 'it', name: 'Italian', dictionaryUrlTemplate: 'https://x/{word}' }],
    [],
    {},
    'it',
    { name: 'Italian' },
  );
  assert(res && res.languages[0].id === 'it', 'undefined code → id kept');
  assert(res.languages[0].dictionaryUrlTemplate === 'https://x/{word}', 'existing URL preserved when not provided');
}

// --- applyUpdateLanguage: code rename migrates everything atomically ----------

{
  const res = applyUpdateLanguage(
    [{ id: 'it', name: 'Italian' }],
    [{ id: 't1', title: 'T', content: '…', language: 'it', createdAt: 1, updatedAt: 1 }],
    {
      'ciao_it': mkWord('ciao', 'it', { translation: 'hi', status: 'learning-1' }),
      'bella_it': mkWord('bella', 'it'),
      'hola_es': mkWord('hola', 'es'),
    },
    'it',
    { name: 'Italian', code: 'ita' },
  );
  assert(res, 'rename returns a result');
  assert(res.languages[0].id === 'ita', 'language id renamed');
  assert(res.texts[0].language === 'ita', 'texts re-tagged to the new id');
  assert(res.vocabulary['ciao_ita'] && res.vocabulary['ciao_ita'].language === 'ita', 'vocab entry re-keyed');
  assert(res.vocabulary['ciao_ita'].translation === 'hi' && res.vocabulary['ciao_ita'].status === 'learning-1', 'moved entry keeps its fields');
  assert(res.vocabulary['bella_ita'], 'second entry re-keyed');
  assert(!res.vocabulary['ciao_it'] && !res.vocabulary['bella_it'], 'old keys removed');
  assert(res.vocabulary['hola_es'] && res.vocabulary['hola_es'].language === 'es', 'other languages untouched');
  assert(Object.keys(res.vocabulary).length === 3, 'total entry count preserved');
}

// Empty code re-derives the id from the (edited) name.
{
  const res = applyUpdateLanguage(
    [{ id: 'italian', name: 'Italian' }],
    [],
    {},
    'italian',
    { name: 'Italiano', code: '' },
  );
  assert(res && res.languages[0].id === 'italiano', 'empty code → id derived from the name');
}

// --- guards -------------------------------------------------------------------

// Renaming onto an existing language's id is blocked (null = no-op).
{
  const res = applyUpdateLanguage(
    [{ id: 'it', name: 'Italian' }, { id: 'es', name: 'Spanish' }],
    [],
    {},
    'it',
    { name: 'Italian', code: 'es' },
  );
  assert(res === null, 'rename to an existing language id returns null');
}

// Unknown language id → null.
{
  assert(applyUpdateLanguage([], [], {}, 'xx', { name: 'X' }) === null, 'unknown language returns null');
}

console.log('ALL LANGUAGE ASSERTIONS PASSED ✅');
console.log(JSON.stringify({
  deriveId: 'short code wins (trim/lowercase/underscore→hyphen), else name-derived slug',
  nameOnly: 'name/URL edits keep the id; existing URL preserved when not provided',
  rename: 'code rename re-keys vocabulary + re-tags texts atomically, other languages untouched',
  guard: 'duplicate id (add or rename) is blocked; unknown language is a no-op',
}, null, 2));
