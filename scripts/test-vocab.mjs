// Smoke test for vocabulary state transitions: src/lib/vocab.ts.
// Run: npm run test:vocab
import { applySaveWord, applyDeleteWord, resolveTranslation, parentWordKeys } from '../src/lib/vocab.ts';

import { assert } from './test-helpers.mjs';

// --- Parent auto-resolution (the free-typed parent bug) ---------------------

// Manually typed parent that does NOT exist yet → auto-created as a real
// vocabulary entry, inheriting the child's status, child linked to it.
{
  const vocab = applySaveWord({}, 'Vorgänge', 'de', {
    translation: 'processes',
    status: 'learning-1',
    parentWord: 'Vorgang',
  });

  const child = vocab['vorgänge_de'];
  const parent = vocab['vorgang_de'];

  assert(child && child.parentWord === 'Vorgang', `child stored with linked parent (got ${child?.parentWord})`);
  assert(parent, 'parent entry auto-created');
  assert(parent.word === 'Vorgang', `parent word canonical (got ${parent?.word})`);
  assert(parent.language === 'de', 'parent in the same language');
  assert(parent.status === 'learning-1', `parent inherits child status (got ${parent?.status})`);
  assert(parent.id && parent.id.length > 0, 'parent has its own id');
  assert(Object.keys(vocab).length === 2, `exactly two entries (got ${Object.keys(vocab).length})`);
}

// Existing parent is NOT overwritten — later occurrences resolve to it and its
// own learning state is preserved.
{
  let vocab = applySaveWord({}, 'hatte', 'de', { status: 'learning-2', parentWord: 'haben' });
  const habenId = vocab['haben_de'].id;
  assert(vocab['haben_de'].status === 'learning-2', 'auto-created parent inherited learning-2');

  // User later annotates "haben" directly and reviews it to known.
  vocab = applySaveWord(vocab, 'haben', 'de', { translation: 'to have', status: 'known' });
  assert(vocab['haben_de'].status === 'known', 'existing parent keeps its own updated state');
  assert(vocab['haben_de'].id === habenId, 'existing parent identity preserved (no duplicate)');
  assert(Object.keys(vocab).length === 2, `no duplicate parent entries (got ${Object.keys(vocab).length})`);
  assert(vocab['hatte_de'].parentWord === 'haben', 'child link intact after parent update');
}

// Quick-status saves (no parentWord field) keep the parent entry + link
// intact, and (BRK-04) change ONLY the targeted entry — no propagation.
{
  let vocab = applySaveWord({}, 'Vorgänge', 'de', { status: 'learning-1', parentWord: 'Vorgang' });
  const parentId = vocab['vorgang_de'].id;

  vocab = applySaveWord(vocab, 'Vorgänge', 'de', { status: 'learning-2' }); // quick-status save
  assert(vocab['vorgang_de'].id === parentId, 'quick-status save keeps the parent entry');
  assert(vocab['vorgänge_de'].parentWord === 'Vorgang', 'quick-status save keeps the child link');
  assert(vocab['vorgänge_de'].status === 'learning-2', 'status-only save updates the targeted child');
  assert(vocab['vorgang_de'].status === 'learning-1', 'status-only save does NOT propagate to the parent (BRK-04)');
}

// Parent trimmed on save; whitespace-only parent treated as cleared.
{
  const vocab = applySaveWord({}, 'macht', 'de', { status: 'new', parentWord: '  machen  ' });
  assert(vocab['macht_de'].parentWord === 'machen', `parent trimmed (got "${vocab['macht_de'].parentWord}")`);
  assert(!!vocab['machen_de'], 'trimmed parent entry created');

  const cleared = applySaveWord(vocab, 'macht', 'de', { status: 'new', parentWord: '   ' });
  assert(cleared['macht_de'].parentWord === '', 'whitespace-only parent clears the link');
  assert(cleared['machen_de'], 'previously created parent entry stays in the dictionary');
}

// Self-parent (BRK-04 intentionally changed): creates no extra entry and
// stores NO link — parentWord is cleared instead of kept as a self-reference.
{
  const vocab = applySaveWord({}, 'laufen', 'de', { status: 'known', parentWord: 'LAUFEN' });
  assert(Object.keys(vocab).length === 1, `self-parent creates nothing extra (got ${Object.keys(vocab).length})`);
  assert(!vocab['laufen_de'].parentWord, 'self-parent stores no link (cleared, BRK-04)');
  assert(!vocab['laufen_de'].parentId, 'self-parent stores no parentId');
}

// Case-insensitive resolution: parent typed with different case links to the
// existing entry instead of creating a second one.
{
  let vocab = applySaveWord({}, 'Vorgänge', 'de', { status: 'learning-1', parentWord: 'vorgang' });
  assert(vocab['vorgang_de'], 'lowercase parent resolves to the same canonical key');
  assert(vocab['vorgänge_de'].parentWord === 'vorgang', 'child links to the typed (canonicalized) key');
  assert(Object.keys(vocab).length === 2, `no duplicate from case variation (got ${Object.keys(vocab).length})`);
}

// Phrases work as parents too.
{
  const vocab = applySaveWord({}, 'aufpassen', 'de', { status: 'learning-1', parentWord: 'auf passen' });
  assert(vocab['auf passen_de'], 'multi-word parent entry created');
  assert(vocab['auf passen_de'].status === 'learning-1', 'phrase parent inherits status');
}

// --- saveWord basics preserved ----------------------------------------------

// Fields saved/merged exactly as before the refactor.
{
  let vocab = applySaveWord({}, 'laufen', 'de', {
    translation: 'to run',
    definition: 'move fast',
    tags: ['verb'],
    status: 'learning-3',
    sourceTextId: 't1',
    repetitions: 2,
    interval: 6,
    easeFactor: 2.5,
    dueAt: 123,
    lastReviewedAt: 456,
  });
  const w = vocab['laufen_de'];
  assert(w.translation === 'to run' && w.definition === 'move fast', 'translation + definition saved');
  assert(w.tags.join() === 'verb' && w.status === 'learning-3', 'tags + status saved');
  assert(w.sourceTextId === 't1', 'sourceTextId saved');
  assert(w.repetitions === 2 && w.interval === 6 && w.easeFactor === 2.5 && w.dueAt === 123 && w.lastReviewedAt === 456, 'SRS fields saved');

  // Merge: partial update keeps existing fields.
  const updated = applySaveWord(vocab, 'laufen', 'de', { status: 'known' });
  assert(updated['laufen_de'].status === 'known', 'status updated');
  assert(updated['laufen_de'].translation === 'to run', 'translation preserved on partial update');
  assert(updated['laufen_de'].id === w.id, 'id stable across updates');
  assert(updated['laufen_de'].createdAt === w.createdAt, 'createdAt preserved');
}

// Empty parentWord clears a previous link.
{
  const vocab = applySaveWord(applySaveWord({}, 'hatte', 'de', { parentWord: 'haben' }), 'hatte', 'de', { parentWord: '' });
  assert(vocab['hatte_de'].parentWord === '', 'explicit empty parent clears the link');
}

// --- Family groups: the translation attaches to the PARENT (Aug 14) ---------

// User annotates 'does' with a translation + parent 'do' (parent doesn't exist
// yet) → the new parent entry is created WITH the translation, and the family
// resolves to it for display.
{
  const vocab = applySaveWord({}, 'does', 'en', { translation: 'to do', parentWord: 'do' });
  const child = vocab['does_en'];
  const parent = vocab['do_en'];
  assert(parent && parent.translation === 'to do', `parent auto-created WITH the child's translation (got ${parent?.translation})`);
  assert(child.parentWord === 'do', 'child linked to parent');
  assert(resolveTranslation(vocab, child) === 'to do', 'child resolves the family translation for display');
  assert(resolveTranslation(vocab, parent) === 'to do', 'parent resolves its own translation');
}

// Existing parent with an EMPTY translation receives the child's translation.
{
  let vocab = applySaveWord({}, 'hatte', 'de', { parentWord: 'haben' }); // parent auto-created, no translation
  assert(vocab['haben_de'].translation === '', 'parent starts with no translation');
  vocab = applySaveWord(vocab, 'hatte', 'de', { translation: 'had', parentWord: 'haben' });
  assert(vocab['haben_de'].translation === 'had', `parent backfilled from the child (got ${vocab['haben_de'].translation})`);
  assert(vocab['hatte_de'].translation === 'had', 'child keeps its own translation as fallback');
  assert(resolveTranslation(vocab, vocab['hatte_de']) === 'had', 'child displays the family translation');
}

// Existing parent WITH a translation is NOT overwritten by a different child
// translation. BRK-04 intentionally changed display precedence: the child's
// OWN non-empty translation now wins; the parent is only a fallback.
{
  let vocab = applySaveWord({}, 'do', 'en', { translation: 'to do' });
  vocab = applySaveWord(vocab, 'does', 'en', { translation: 'does (3rd person)', parentWord: 'do' });
  assert(vocab['do_en'].translation === 'to do', 'existing parent translation preserved');
  assert(vocab['does_en'].translation === 'does (3rd person)', 'child keeps its own more-specific translation');
  assert(resolveTranslation(vocab, vocab['does_en']) === 'does (3rd person)', 'child-first: own translation wins when both exist (BRK-04)');
  // Empty child translation still falls back to the parent for display.
  const emptyChild = { ...vocab['does_en'], translation: '' };
  assert(resolveTranslation(vocab, emptyChild) === 'to do', 'child with empty translation falls back to the parent');
  assert(emptyChild.translation === '', 'resolveTranslation never mutates the stored child translation');
}

// resolveTranslation is a no-op for words without a parent.
{
  const vocab = applySaveWord({}, 'laufen', 'de', { translation: 'to run' });
  assert(resolveTranslation(vocab, vocab['laufen_de']) === 'to run', 'standalone word resolves its own translation');
  assert(resolveTranslation(vocab, undefined) === '', 'missing annotation resolves to empty');
}

// --- Status/SRS independence (BRK-04 replaces Aug 15 propagation) -----------
// Auto-creation still seeds a NEW lemma with the child's initial status,
// but every later save touches ONLY its targeted entry.

{
  let vocab = applySaveWord({}, 'erklärt', 'de', { status: 'learning-1', parentWord: 'erklären' });
  assert(vocab['erklären_de'].status === 'learning-1', 'auto-created lemma inherits initial child status');
  const lemmaBefore = vocab['erklären_de'];

  // Child later reviewed to Known → only the child changes.
  vocab = applySaveWord(vocab, 'erklärt', 'de', { status: 'known' });
  assert(vocab['erklärt_de'].status === 'known', 'child status updated');
  assert(vocab['erklären_de'].status === 'learning-1', 'lemma status NOT changed by child save (BRK-04)');
  assert(vocab['erklären_de'].updatedAt === lemmaBefore.updatedAt, 'lemma entry untouched by child save');
}

// Lemma save changes only the lemma — forms keep their own statuses.
{
  let vocab = applySaveWord({}, 'erklärt', 'de', { status: 'learning-1', parentWord: 'erklären' });
  vocab = applySaveWord(vocab, 'erkläre', 'de', { status: 'learning-1', parentWord: 'erklären' });
  assert(vocab['erkläre_de'].status === 'learning-1', 'second child saved');

  vocab = applySaveWord(vocab, 'erklären', 'de', { status: 'known' });
  assert(vocab['erklären_de'].status === 'known', 'lemma status updated');
  assert(vocab['erklärt_de'].status === 'learning-1', 'first form NOT changed by lemma save (BRK-04)');
  assert(vocab['erkläre_de'].status === 'learning-1', 'second form NOT changed by lemma save (BRK-04)');
}

// Sibling independence: one form's status change reaches nobody else.
{
  let vocab = applySaveWord({}, 'erklärt', 'de', { status: 'learning-1', parentWord: 'erklären' });
  vocab = applySaveWord(vocab, 'erkläre', 'de', { status: 'learning-1', parentWord: 'erklären' });
  vocab = applySaveWord(vocab, 'erkläre', 'de', { status: 'learning-3' });
  assert(vocab['erkläre_de'].status === 'learning-3', 'targeted sibling updated');
  assert(vocab['erklären_de'].status === 'learning-1', 'lemma NOT changed by sibling save (BRK-04)');
  assert(vocab['erklärt_de'].status === 'learning-1', 'other sibling NOT changed (BRK-04)');
}

// SRS schedule fields stay PER-ENTRY under every save kind.
{
  let vocab = applySaveWord({}, 'erklärt', 'de', { status: 'learning-1', parentWord: 'erklären', repetitions: 3, interval: 10, dueAt: 999, easeFactor: 2.2 });
  const lemmaBefore = vocab['erklären_de'];
  const childBefore = vocab['erklärt_de'];

  vocab = applySaveWord(vocab, 'erklärt', 'de', { status: 'known' });
  assert(vocab['erklärt_de'].repetitions === childBefore.repetitions, 'child repetitions untouched by status save');
  assert(vocab['erklärt_de'].dueAt === childBefore.dueAt, 'child dueAt untouched');
  assert(vocab['erklären_de'].repetitions === lemmaBefore.repetitions, 'lemma repetitions untouched');
  assert(vocab['erklären_de'].dueAt === lemmaBefore.dueAt, 'lemma dueAt untouched');
}

// SRS-only saves (NO status field) do NOT ripple — e.g. a review re-schedule
// that doesn't change the ladder position.
{
  let vocab = applySaveWord({}, 'erklärt', 'de', { status: 'learning-1', parentWord: 'erklären' });
  const lemmaBefore = vocab['erklären_de'];
  vocab = applySaveWord(vocab, 'erklärt', 'de', { repetitions: 5, dueAt: 555 }); // no status
  assert(vocab['erklären_de'].status === 'learning-1', 'lemma status unchanged by SRS-only save');
  assert(vocab['erklären_de'].updatedAt === lemmaBefore.updatedAt, 'lemma untouched by SRS-only save');
}

// --- parentWordKeys (hide-parent-words switch) ------------------------------

{
  let vocab = applySaveWord({}, 'erklärt', 'de', { status: 'learning-1', parentWord: 'erklären' });
  vocab = applySaveWord(vocab, 'hatte', 'de', { status: 'learning-1', parentWord: 'haben' });
  vocab = applySaveWord(vocab, 'laufen', 'de', { status: 'known' }); // standalone

  const parents = parentWordKeys(vocab);
  assert(parents.has('erklären_de'), 'lemma erklären is a parent key');
  assert(parents.has('haben_de'), 'lemma haben is a parent key');
  assert(!parents.has('laufen_de'), 'standalone word is not a parent key');
  assert(!parents.has('erklärt_de'), 'inflected form is not a parent key');
}

// --- deleteWord -------------------------------------------------------------

{
  const vocab = applySaveWord({}, 'laufen', 'de', { translation: 'to run' });
  const after = applyDeleteWord(vocab, 'laufen', 'de');
  assert(!after['laufen_de'], 'word deleted');
  assert(Object.keys(after).length === 0, 'no leftovers');
}

// Delete is case-insensitive and keyed by word_language.
{
  const vocab = applySaveWord({}, 'Laufen', 'de', { translation: 'to run' });
  const after = applyDeleteWord(vocab, 'laufen', 'de');
  assert(!after['laufen_de'], 'delete resolves the same canonical key');
}

console.log('ALL VOCAB ASSERTIONS PASSED ✅');
console.log(JSON.stringify({
  parentAutoCreate: 'Vorgänge (learning-1) → parent Vorgang auto-created, inherits learning-1, child linked',
  parentPreserve: 'existing parent keeps its own state/identity (no duplicate)',
  quickStatus: 'status-only saves touch only the targeted entry (BRK-04 independence)',
  selfParent: 'self-parent creates no duplicate entry and stores no link (BRK-04)',
  familyTranslation: "'does' + translation + parent 'do' → parent created WITH the translation; child display prefers its own translation (BRK-04)",
  familyBackfill: 'existing parent with empty translation receives the child\'s translation',
  familyPreserve: 'existing parent translation is never overwritten by a child\'s',
  familyStatusBoth: 'status saves are per-entry only — no propagation in any direction (BRK-04)',
  familyStatusSrs: 'SRS schedule fields stay per-entry under every save kind',
  srsOnlySave: 'saves without a status field do not ripple',
  parentKeys: 'parentWordKeys() returns exactly the lemma keys (legacy compat; selector lives in reviewQueue.ts)',
}, null, 2));
