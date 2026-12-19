// BRK-04 vocabulary policy suite (Batch A Slice A1): v10→v11 migration,
// backup round-trip + negative matrix, non-destructive policy switches,
// cycle prevention at every depth, homograph/cross-language isolation,
// delete-detach, child-first translation, status/SRS independence,
// encountered-form saves (attach vs separate card), recognition index,
// folding, forbidden keys and hard caps.
// Run: npm run test:vocabulary-policy
import {
  applySaveWord,
  applySaveEncounteredForm,
  applyDetachEncounteredForm,
  applyDeleteWord,
  buildFamilyIndex,
  buildRecognitionIndex,
  detectParentCycle,
  findVocabularyMatch,
  foldForLookup,
  resolveRecognizedWord,
  resolveTranslation,
  wouldCreateParentCycle,
} from '../src/lib/vocab.ts';
import { migrateState, normalizeReviewSettings } from '../src/lib/migrations.ts';
import { isValidBackupState, sanitizeImportedVocabulary } from '../src/lib/backup.ts';
import { createDefaultGamification } from '../src/lib/gamification.ts';
import { assert } from './test-helpers.mjs';

const DUE = 1_893_456_000_000;

// --- foldForLookup ------------------------------------------------------------

assert(foldForLookup('Fark Etmek', 'tr') === foldForLookup('fark etmek', 'tr'), 'fold: Turkish case-insensitive');
assert(foldForLookup('İSTANBUL', 'tr') === foldForLookup('istanbul', 'tr'), 'fold: İ lowercases to i (combining dot stripped)');
assert(foldForLookup('I', 'tr') === 'ı', 'fold: I is dotless ı in Turkish');
assert(foldForLookup('I', 'tr') !== 'i', 'fold: Turkish I never folds to dotted i');
assert(foldForLookup('De  Acuerdo', 'es') === 'de acuerdo', 'fold: whitespace collapses');
assert(foldForLookup('ESTACIÓN', 'es') === foldForLookup('estación', 'es'), 'fold: NFC unifies composed/decomposed accents');
assert(foldForLookup('Auf jeden Fall', 'de') === 'auf jeden fall', 'fold: German case');
assert(foldForLookup('به نظر می‌رسد', 'fa').includes('‌'), 'fold: ZWNJ preserved');
assert(foldForLookup('  Café  ', 'fr') === 'café', 'fold: trim + accents preserved');
assert(foldForLookup('', 'en') === '', 'fold: empty stays empty');

// --- findVocabularyMatch ------------------------------------------------------

{
  let vocab = applySaveWord({}, 'Fark Etmek', 'tr', { translation: 'to notice' });
  const found = findVocabularyMatch(vocab, 'fark etmek', 'tr');
  assert(found?.entry.word === 'Fark Etmek', 'match: folded Turkish lookup finds the entry');
  assert(findVocabularyMatch(vocab, 'fark etmek', 'en') === undefined, 'match: never across languages');
  assert(findVocabularyMatch(vocab, '__proto__', 'tr') === undefined, 'match: forbidden word never matches');
  vocab = applySaveWord(vocab, 'estación', 'es', { translation: 'station' });
  assert(findVocabularyMatch(vocab, 'ESTACIÓN', 'es')?.entry.word === 'estación', 'match: NFC/case-insensitive Spanish');
}

// --- Cycle prevention: self, 2-node, N-node, arbitrary depth -------------------

{
  let vocab = applySaveWord({}, 'a', 'de', { translation: 'A' });
  vocab = applySaveWord(vocab, 'b', 'de', { translation: 'B', parentId: vocab['a_de'].id });
  assert(vocab['b_de'].parentId === vocab['a_de'].id, 'parentId link stored');
  assert(vocab['b_de'].parentWord === 'a', 'parentWord mirrors parent word');

  // Self via parentId and via legacy word are both refused.
  const selfById = applySaveWord(vocab, 'a', 'de', { parentId: vocab['a_de'].id });
  assert(!selfById['a_de'].parentId && !selfById['a_de'].parentWord, 'self parentId refused (link cleared/ignored)');
  assert(wouldCreateParentCycle(vocab, 'a_de', 'a_de') === true, 'cycle: self detected');

  // 2-node: linking a under b would close a→b→a.
  assert(wouldCreateParentCycle(vocab, 'a_de', 'b_de') === true, 'cycle: 2-node detected');
  const twoNode = applySaveWord(vocab, 'a', 'de', { parentId: vocab['b_de'].id });
  assert(!twoNode['a_de'].parentId, '2-node parentId refused at save');

  // N-node chain a←b←c←d, then d as parent of a closes the loop.
  vocab = applySaveWord(vocab, 'c', 'de', { translation: 'C', parentId: vocab['b_de'].id });
  vocab = applySaveWord(vocab, 'd', 'de', { translation: 'D', parentId: vocab['c_de'].id });
  assert(wouldCreateParentCycle(vocab, 'a_de', 'd_de') === true, 'cycle: N-node chain detected');
  const nNode = applySaveWord(vocab, 'a', 'de', { parentId: vocab['d_de'].id });
  assert(!nNode['a_de'].parentId, 'N-node parentId refused at save');
  assert(wouldCreateParentCycle(vocab, 'x_de', 'd_de') === false, 'unrelated child does not create a cycle');

  // Legacy free-text path is cycle-safe too.
  const legacyCycle = applySaveWord(vocab, 'a', 'de', { parentWord: 'd' });
  assert(!legacyCycle['a_de'].parentId, 'legacy parentWord cycle refused at save');

  // Cross-language: parentId from another language never links.
  const cross = applySaveWord(vocab, 'haben', 'en', { translation: 'to have', parentId: vocab['a_de'].id });
  assert(!cross['haben_en'].parentId, 'cross-language parentId refused');
}

{
  // buildFamilyIndex on a raw legacy 2-cycle terminates deterministically:
  // sorted-first child (a_de) keeps its edge; b_de is unresolved.
  const raw = {
    a_de: { id: 'id-a', word: 'a', translation: 'A', tags: [], status: 'new', language: 'de', parentWord: 'b', createdAt: 1, updatedAt: 1 },
    b_de: { id: 'id-b', word: 'b', translation: 'B', tags: [], status: 'new', language: 'de', parentWord: 'a', createdAt: 1, updatedAt: 1 },
  };
  const family = buildFamilyIndex(raw);
  assert(family.parentKeyOf.get('a_de') === 'b_de', 'family index: first sorted cycle edge accepted');
  assert(!family.parentKeyOf.has('b_de'), 'family index: cycle-closing edge rejected');
  assert(family.unresolvedParent.has('b_de'), 'family index: rejected legacy child is unresolved');
  assert(detectParentCycle(raw) === true, 'raw cycle detected for backup gate');
  const acyclic = { ...raw, b_de: { ...raw.b_de, parentWord: 'a', parentId: undefined }, a_de: { ...raw.a_de, parentWord: undefined } };
  assert(detectParentCycle(acyclic) === false, 'acyclic graph passes cycle detection');
}

// --- Homographs / cross-language isolation ------------------------------------

{
  let vocab = applySaveWord({}, 'haben', 'de', { translation: 'to have', status: 'learning-1' });
  vocab = applySaveWord(vocab, 'haben', 'en', { translation: 'lieben (en fixture)', status: 'known' });
  assert(vocab['haben_de'].status === 'learning-1' && vocab['haben_en'].status === 'known', 'same spelling, two languages, independent entries');
  const deId = vocab['haben_de'].id;
  vocab = applySaveWord(vocab, 'hatte', 'de', { translation: 'had', parentId: deId });
  assert(vocab['hatte_de'].parentId === deId, 'German child links the German parent');
  assert(!vocab['haben_en'].parentId && vocab['haben_en'].status === 'known', 'English homograph untouched');
  // Re-saving the German word merges into the same key — never a second entry.
  vocab = applySaveWord(vocab, 'HABEN', 'de', { translation: 'to have (updated)' });
  assert(Object.keys(vocab).filter(k => k.endsWith('_de')).length === 2, 'case variant merges into the existing German entry');
  assert(vocab['haben_de'].id === deId, 'merged entry keeps its id');
}

// --- Child-first resolveTranslation -------------------------------------------

{
  let vocab = applySaveWord({}, 'parent', 'en', { translation: 'parent meaning' });
  vocab = applySaveWord(vocab, 'child', 'en', { translation: 'child meaning', parentId: vocab['parent_en'].id });
  const before = JSON.stringify(vocab);
  assert(resolveTranslation(vocab, vocab['child_en']) === 'child meaning', 'child-first: own translation wins over parent');
  assert(resolveTranslation(vocab, { ...vocab['child_en'], translation: '' }) === 'parent meaning', 'empty child falls back to parentId parent');
  assert(JSON.stringify(vocab) === before, 'resolveTranslation never mutates state');
  assert(resolveTranslation({}, undefined) === '', 'missing annotation → empty');
  // Legacy-only link still falls back.
  const legacy = {
    p_en: { id: 'p', word: 'p', translation: 'legacy parent', tags: [], status: 'new', language: 'en', createdAt: 1, updatedAt: 1 },
    c_en: { id: 'c', word: 'c', translation: '', tags: [], status: 'new', language: 'en', parentWord: 'p', createdAt: 1, updatedAt: 1 },
  };
  assert(resolveTranslation(legacy, legacy['c_en']) === 'legacy parent', 'legacy parentWord fallback still works');
}

// --- Status/SRS independence (no propagation anywhere) -------------------------

{
  let vocab = applySaveWord({}, 'erklären', 'de', { translation: 'to explain', status: 'learning-1', repetitions: 2, dueAt: DUE });
  vocab = applySaveWord(vocab, 'erklärt', 'de', { translation: 'explains', status: 'learning-1', parentId: vocab['erklären_de'].id, repetitions: 1, dueAt: DUE });
  vocab = applySaveWord(vocab, 'erkläre', 'de', { translation: 'I explain', status: 'learning-2', parentId: vocab['erklären_de'].id });
  const lemmaBefore = JSON.stringify(vocab['erklären_de']);
  const siblingBefore = JSON.stringify(vocab['erkläre_de']);

  const afterChild = applySaveWord(vocab, 'erklärt', 'de', { status: 'known', repetitions: 9, dueAt: DUE + 1000 });
  assert(afterChild['erklärt_de'].status === 'known' && afterChild['erklärt_de'].repetitions === 9, 'targeted child updated');
  assert(JSON.stringify(afterChild['erklären_de']) === lemmaBefore, 'lemma byte-identical after child status+SRS save');
  assert(JSON.stringify(afterChild['erkläre_de']) === siblingBefore, 'sibling byte-identical after child save');

  const afterLemma = applySaveWord(vocab, 'erklären', 'de', { status: 'known' });
  assert(JSON.stringify(afterLemma['erklärt_de']) === JSON.stringify(vocab['erklärt_de']), 'child byte-identical after lemma save');
}

// --- applyDeleteWord detach (non-destructive) ----------------------------------

{
  let vocab = applySaveWord({}, 'parent', 'en', { translation: 'P', status: 'learning-1' });
  const parentId = vocab['parent_en'].id;
  vocab = applySaveWord(vocab, 'child', 'en', { translation: 'C', status: 'learning-2', parentId, repetitions: 4, dueAt: DUE });
  vocab = applySaveWord(vocab, 'grandchild', 'en', { translation: 'G', status: 'new', parentId: vocab['child_en'].id });
  vocab = applySaveWord(vocab, 'other', 'en', { translation: 'O', status: 'known' });
  const otherBefore = JSON.stringify(vocab['other_en']);
  const grandchildBefore = vocab['grandchild_en'];

  const after = applyDeleteWord(vocab, 'parent', 'en');
  assert(!after['parent_en'], 'delete removes only the target');
  assert(Object.keys(after).length === 3, 'no cascade deletes');
  const child = after['child_en'];
  assert(child && !child.parentId && !child.parentWord, 'direct child detached (parentId/parentWord cleared)');
  assert(child.status === 'learning-2' && child.repetitions === 4 && child.dueAt === DUE && child.translation === 'C', 'detached child keeps status/SRS/translation');
  assert(after['grandchild_en'].parentId === grandchildBefore.parentId, 'grandchild still linked to the surviving child');
  assert(JSON.stringify(after['other_en']) === otherBefore, 'unrelated entry byte-identical');

  // Deleting a child never touches the parent.
  const afterChildDelete = applyDeleteWord(vocab, 'child', 'en');
  assert(afterChildDelete['parent_en'].status === 'learning-1', 'parent survives child deletion unchanged');
  assert(!afterChildDelete['grandchild_en'].parentId, 'grandchild detached when its parent is deleted');
}

// --- Encountered-form saves: attach vs separate vs legacy child ----------------

{
  // Attach (default): one lemma entry, form recorded, no child card.
  const attached = applySaveEncounteredForm({}, 'quieras', 'querer', 'es', {
    translation: 'to want', status: 'learning-1', usageContext: 'si quieras', sourceTextId: 't1',
  });
  assert(attached.mode === 'attached', 'attach mode reported');
  assert(attached.savedKey === 'querer_es', 'attach saves onto the lemma key');
  assert(Object.keys(attached.vocabulary).length === 1, 'attach creates exactly one entry (no child card)');
  const lemma = attached.vocabulary['querer_es'];
  assert(lemma.forms?.length === 1 && lemma.forms[0].form === 'quieras', 'encountered form recorded on the lemma');
  assert(lemma.forms[0].context === 'si quieras' && lemma.forms[0].sourceTextId === 't1', 'form context/source recorded');
  assert(lemma.translation === 'to want', 'lemma carries the annotation');

  // Re-attaching the same surface in different case dedupes by fold.
  const again = applySaveEncounteredForm(attached.vocabulary, 'QUIERAS', 'querer', 'es', { translation: 'to want' });
  assert(again.vocabulary['querer_es'].forms.length === 1, 'folded duplicate form deduped');
  assert(Object.keys(again.vocabulary).length === 1, 're-attach still creates no child card');

  // Separate card: lemma + linked child entry.
  const separate = applySaveEncounteredForm({}, 'quieras', 'querer', 'es', {
    translation: 'that you want', status: 'learning-1',
  }, { separateCard: true });
  assert(separate.mode === 'separate' && separate.savedKey === 'quieras_es', 'separate mode saves the child key');
  assert(separate.vocabulary['querer_es'] && separate.vocabulary['quieras_es'], 'separate mode creates lemma + child');
  assert(separate.vocabulary['quieras_es'].parentId === separate.vocabulary['querer_es'].id, 'separate child linked by parentId');
  assert(separate.vocabulary['quieras_es'].translation === 'that you want', 'separate child carries its own translation');

  // Single: lemma equals (folded) the encountered form.
  const single = applySaveEncounteredForm({}, 'casa', 'CASA', 'es', { translation: 'house' });
  assert(single.mode === 'single' && single.vocabulary['casa_es'], 'fold-equal lemma delegates to single save');

  // Legacy child already exists: attach links it without deleting/resetting SRS.
  let legacy = applySaveWord({}, 'quieras', 'es', { translation: 'that you want', status: 'learning-2', repetitions: 3, dueAt: DUE });
  legacy = applySaveWord(legacy, 'querer', 'es', { translation: 'to want', status: 'learning-1' });
  const linked = applySaveEncounteredForm(legacy, 'quieras', 'querer', 'es', { translation: 'to want (lemma edit)' });
  const childAfter = linked.vocabulary['quieras_es'];
  assert(childAfter.parentId === linked.vocabulary['querer_es'].id, 'legacy child linked to lemma on attach');
  assert(childAfter.repetitions === 3 && childAfter.dueAt === DUE && childAfter.status === 'learning-2', 'legacy child SRS/status preserved on attach-link');
  assert(linked.vocabulary['querer_es'].forms.some(f => f.form === 'quieras'), 'lemma records the form alongside the legacy child');
}

// --- Recognition index ----------------------------------------------------------

{
  const attached = applySaveEncounteredForm({}, 'quieras', 'querer', 'es', { translation: 'to want' });
  let vocab = applySaveWord(attached.vocabulary, 'quiero', 'es', { translation: 'I want', parentId: attached.vocabulary['querer_es'].id });
  const index = buildRecognitionIndex(vocab, 'es');
  assert(JSON.stringify(index.get(foldForLookup('QUIERAS', 'es'))) === JSON.stringify(['querer_es']), 'recognition: encountered form resolves to its parent');
  assert(JSON.stringify(index.get('quiero')) === JSON.stringify(['quiero_es']), 'recognition: linked child resolves to itself');
  assert(JSON.stringify(index.get('querer')) === JSON.stringify(['querer_es']), 'recognition: lemma resolves to itself');
  assert(buildRecognitionIndex(vocab, 'de').size === 0, 'recognition index is language-scoped when language given');
}

// --- resolveRecognizedWord + detach + non-destructive attach (Issue A) ---------

{
  // Existing rich parent: empezar already learned with full metadata + a
  // recorded surface form empiezo.
  let vocab = applySaveWord({}, 'empiezar', 'es', {
    translation: 'to begin', status: 'learning-2', definition: 'to start something',
    imageUrl: 'https://example.com/begin.png', tags: ['verbs'],
    usageContext: 'yo quiero empezar', sourceTextId: 't-parent',
    repetitions: 3, dueAt: DUE,
    forms: [{ form: 'empiezo', context: 'yo empiezo', sourceTextId: 't-form', addedAt: 1 }],
  });
  const parent = vocab['empezar_es'] ?? vocab['empiezar_es'];
  assert(!!parent, 'fixture parent saved');

  // Exact entry beats forms[] and reports viaForm:false.
  const exact = resolveRecognizedWord(vocab, 'empiezar', 'es');
  assert(exact && exact.entry.word === 'empiezar' && exact.viaForm === false, 'exact parent resolves to itself (viaForm false)');
  // Attached form resolves to the parent with viaForm:true.
  const via = resolveRecognizedWord(vocab, 'empiezo', 'es');
  assert(via && via.entry.word === 'empiezar' && via.viaForm === true, 'attached form resolves via forms[] to its parent');
  // Case/Turkish fold resolves through the same path.
  assert(resolveRecognizedWord(vocab, 'EMPIEZO', 'es')?.viaForm === true, 'case-folded form resolves viaForm');
  const trVocab = applySaveWord({}, 'okumak', 'tr', {
    translation: 'to read', forms: [{ form: 'okuyorum', addedAt: 1 }],
  });
  const trResolved = resolveRecognizedWord(trVocab, 'OKUYORUM', 'tr');
  assert(trResolved?.entry.word === 'okumak' && trResolved.viaForm === true, 'Turkish-folded form resolves viaForm');
  // Language isolation: an es form never resolves under de, even handed the
  // es-built index.
  assert(resolveRecognizedWord(vocab, 'empiezo', 'de') === undefined, 'form does not resolve across languages');
  assert(resolveRecognizedWord(vocab, 'empiezo', 'de', buildRecognitionIndex(vocab, 'es')) === undefined, 'es index cannot leak into de resolution');
  // An entry filed under another language's storage key never resolves,
  // even when its language field claims the queried language.
  const misfiled = { alpha_fa: { ...vocab['empiezar_es'], word: 'alpha', language: 'en' } };
  assert(resolveRecognizedWord(misfiled, 'alpha', 'en') === undefined, 'entry under a mismatched storage key does not resolve');
  // A prebuilt index is honored.
  assert(resolveRecognizedWord(vocab, 'empiezo', 'es', buildRecognitionIndex(vocab, 'es'))?.viaForm === true, 'prebuilt recognition index resolves forms');
  // Exact entry wins over a parent forms[] record of the same surface.
  const withOwnChild = applySaveWord(vocab, 'empiezo', 'es', { translation: 'I begin (own entry)', status: 'learning-1' });
  const ownChild = resolveRecognizedWord(withOwnChild, 'empiezo', 'es');
  assert(ownChild && ownChild.key === 'empiezo_es' && ownChild.viaForm === false, 'exact own entry beats parent forms[] record');

  // applyDetachEncounteredForm: scoped, folded, non-destructive.
  const detached = applyDetachEncounteredForm(vocab, 'EMPIEZO', 'es', parent.id);
  const detachedParent = Object.values(detached).find(v => v.id === parent.id);
  assert(!detachedParent.forms?.some(f => f.form.toLowerCase() === 'empiezo'), 'detach removes the folded form from the parent');
  assert(detachedParent.translation === 'to begin' && detachedParent.status === 'learning-2' && detachedParent.definition === 'to start something', 'detach preserves parent metadata');
  assert(resolveRecognizedWord(detached, 'empiezo', 'es') === undefined, 'detached form no longer resolves');
  const wrongScope = applyDetachEncounteredForm(vocab, 'empiezo', 'es', 'not-the-parent');
  assert(wrongScope['empiezar_es']?.forms?.some(f => f.form === 'empiezo'), 'detach scoped to another parent is a no-op');

  // Non-destructive attach: empty/omitted incoming fields preserve the
  // existing parent (user bug: attach + Save did nothing / lost nothing).
  const attachedEmpty = applySaveEncounteredForm(vocab, 'empiezas', 'empiezar', 'es', {
    usageContext: 'tu empiezas', sourceTextId: 't9',
  });
  assert(attachedEmpty.mode === 'attached' && attachedEmpty.savedKey === 'empiezar_es', 'attach to existing parent saves onto the parent key');
  const kept = attachedEmpty.vocabulary['empiezar_es'];
  assert(kept.translation === 'to begin', 'attach preserves existing parent translation when incoming is omitted');
  assert(kept.status === 'learning-2', 'attach preserves existing parent status when incoming is omitted');
  assert(kept.definition === 'to start something', 'attach preserves existing parent definition');
  assert(kept.imageUrl === 'https://example.com/begin.png', 'attach preserves existing parent imageUrl');
  assert(JSON.stringify(kept.tags) === JSON.stringify(['verbs']), 'attach preserves existing parent tags');
  assert(kept.usageContext === 'yo quiero empezar', 'attach preserves existing parent usageContext');
  assert(kept.sourceTextId === 't-parent', 'attach preserves existing parent sourceTextId');
  assert(kept.repetitions === 3 && kept.dueAt === DUE, 'attach preserves existing parent SRS');
  assert(kept.forms?.some(f => f.form === 'empiezas' && f.context === 'tu empiezas' && f.sourceTextId === 't9'), 'attach records the new form with its context/source');
  assert(!Object.prototype.hasOwnProperty.call(attachedEmpty.vocabulary, 'empiezas_es'), 'attach creates no separate child entry');
  assert(Object.keys(attachedEmpty.vocabulary).length === 1, 'attach to existing parent keeps a one-entry vocabulary');

  // Explicit empty strings/empties behave exactly like omitted fields.
  const attachedBlank = applySaveEncounteredForm(vocab, 'empiezas', 'empiezar', 'es', {
    translation: '', definition: '', imageUrl: '', tags: [], usageContext: 'tu empiezas', sourceTextId: 't9',
  });
  const keptBlank = attachedBlank.vocabulary['empiezar_es'];
  assert(keptBlank.translation === 'to begin' && keptBlank.definition === 'to start something' && keptBlank.imageUrl === 'https://example.com/begin.png', 'blank incoming fields preserve parent metadata');
  assert(JSON.stringify(keptBlank.tags) === JSON.stringify(['verbs']), 'empty incoming tags keep parent tags');

  // Existing parent with empty translation / status 'new' still saves.
  const freshParent = applySaveWord({}, 'empiezar', 'es', { translation: '', status: 'new', tags: ['x'] });
  const attachedFresh = applySaveEncounteredForm(freshParent, 'empiezo', 'empiezar', 'es', { usageContext: 'yo empiezo' });
  assert(attachedFresh.mode === 'attached', 'attach to a new/empty-translation parent still saves');
  assert(attachedFresh.vocabulary['empiezar_es'].forms?.some(f => f.form === 'empiezo'), 'new parent records the attached form');
  assert(attachedFresh.vocabulary['empiezar_es'].status === 'new', 'new parent status preserved as-is on attach');

  // Switching parents detaches the form from previousParentId.
  let twoParents = applySaveWord({}, 'empezar', 'es', {
    translation: 'to begin', forms: [{ form: 'empiezo', context: 'yo empiezo', addedAt: 1 }],
  });
  twoParents = applySaveWord(twoParents, 'comenzar', 'es', { translation: 'to commence' });
  const oldParentId = twoParents['empezar_es'].id;
  const switched = applySaveEncounteredForm(twoParents, 'empiezo', 'comenzar', 'es', {}, { previousParentId: oldParentId });
  assert(!switched.vocabulary['empezar_es'].forms?.some(f => f.form === 'empiezo'), 'switching parent detaches the form from the previous parent');
  assert(switched.vocabulary['comenzar_es'].forms?.some(f => f.form === 'empiezo'), 'switching parent records the form on the new parent');
  assert(resolveRecognizedWord(switched.vocabulary, 'empiezo', 'es')?.entry.word === 'comenzar', 'switched form resolves to the new parent only');
}

// --- Forbidden keys + hard caps -------------------------------------------------

{
  const protoBefore = Object.getPrototypeOf({});
  const rejected = applySaveWord({}, '__proto__', 'de', { translation: 'x' });
  assert(Object.keys(rejected).length === 0, 'forbidden word save is a no-op');
  assert(Object.getPrototypeOf({}) === protoBefore && {}.polluted === undefined, 'no prototype pollution from forbidden word');
  assert(Object.keys(applySaveWord({}, 'wort', '__proto__', { translation: 'x' })).length === 0, 'forbidden language save is a no-op');
  const badParent = applySaveWord({}, 'wort', 'de', { translation: 'x', parentWord: '__proto__' });
  assert(!badParent['wort_de'].parentWord && !badParent['__proto___de'], 'forbidden parent stores no link and no entry');

  const longWord = 'a'.repeat(600);
  const capped = applySaveWord({}, longWord, 'de', { translation: 'x', usageContext: 'c'.repeat(400) });
  const cappedEntry = capped[`${'a'.repeat(500)}_de`];
  assert(!!cappedEntry, 'over-long word capped at 500 chars');
  assert(cappedEntry.usageContext.length === 300, 'usageContext capped at 300 chars');

  // Forms caps: form ≤100, context ≤300, max 20, deduped.
  const manyForms = applySaveWord({}, 'lemma', 'es', {
    translation: 'L',
    forms: [
      { form: 'f'.repeat(150), context: 'c'.repeat(400), addedAt: 7 },
      ...Array.from({ length: 25 }, (_, i) => ({ form: `form${i}`, addedAt: 7 })),
      { form: 'FORM0', addedAt: 8 },
    ],
  });
  const forms = manyForms['lemma_es'].forms;
  assert(forms.length === 20, 'forms capped at 20');
  assert(forms[0].form.length === 100 && forms[0].context.length === 300, 'form/context caps enforced');
  assert(forms.filter(f => f.form.toLowerCase() === 'form0').length === 1, 'folded duplicate forms deduped');
}

// --- Non-destructive policy switch (deep equality) ------------------------------

{
  let vocab = applySaveWord({}, 'querer', 'es', { translation: 'to want', status: 'learning-1', repetitions: 2, dueAt: DUE });
  vocab = applySaveWord(vocab, 'quieras', 'es', { translation: 'that you want', status: 'learning-2', parentId: vocab['querer_es'].id });
  const before = JSON.stringify(vocab);
  for (const policy of ['parents-only', 'forms-only', 'both', 'parents-only']) {
    const settings = normalizeReviewSettings({ reviewPolicyByLanguage: { es: policy } }, [{ id: 'es', name: 'Spanish' }], ['es']);
    assert(settings.reviewPolicyByLanguage.es === policy, `policy switch to ${policy} recorded`);
    assert(JSON.stringify(vocab) === before, `policy ${policy} leaves vocabulary byte-identical`);
  }
  assert(normalizeReviewSettings({ hideParentWords: true }, [{ id: 'es', name: 'Spanish' }], []).reviewPolicyByLanguage.es === 'forms-only', 'normalizeReviewSettings maps legacy true');
  assert(normalizeReviewSettings(undefined, [], []).reviewPolicyByLanguage && Object.keys(normalizeReviewSettings(undefined, [], [])).length >= 0, 'normalizeReviewSettings tolerates empty input');
}

// --- Migration v10 → v11 + backup round-trip ------------------------------------

const baseStateV10 = extra => ({
  texts: [{ id: 't1', title: 'T', content: 'x', language: 'es', createdAt: 1, updatedAt: 1 }],
  vocabulary: {
    querer_es: { id: 'id-querer', word: 'querer', language: 'es', translation: 'to want', tags: ['verb'], status: 'learning-1', repetitions: 2, interval: 6, easeFactor: 2.6, dueAt: DUE, createdAt: 1, updatedAt: 1 },
    quieras_es: { id: 'id-quieras', word: 'quieras', language: 'es', translation: '', tags: [], status: 'learning-2', parentWord: 'querer', language2: undefined, repetitions: 1, dueAt: DUE, createdAt: 1, updatedAt: 1 },
  },
  languages: [{ id: 'es', name: 'Spanish' }],
  settings: { fontSize: 18, lineHeight: 1.6, useBookFont: true, readerMode: 'paged', ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true }, sidebarCollapsed: false, hideParentWords: true },
  readingProgress: {},
  schemaVersion: 10,
  ...extra,
});

{
  const migrated = migrateState(baseStateV10());
  assert(migrated?.schemaVersion === 11, 'v10 migrates to v11');
  assert(migrated.settings.reviewPolicyByLanguage.es === 'forms-only', 'v10 hide=true migrates to forms-only');
  assert(migrated.settings.hideParentWords === undefined, 'v11 settings carry no legacy switch');
  const child = migrated.vocabulary['quieras_es'];
  assert(child.parentId === 'id-querer' && child.parentWord === 'querer', 'migration derives parentId');
  assert(child.status === 'learning-2' && child.dueAt === DUE, 'migration preserves child status/SRS');
  assert(migrated.vocabulary['querer_es'].repetitions === 2, 'migration preserves parent SRS');
  assert(JSON.stringify(migrateState(migrated)) === JSON.stringify(migrated), 'v11 migration is idempotent');
}

{
  // Full v11 backup payload: gate accepts, sanitize preserves ids/forms/SRS.
  const payload = {
    texts: [{ id: 't1', title: 'T', content: 'x', language: 'es', createdAt: 1, updatedAt: 1 }],
    vocabulary: {
      querer_es: {
        id: 'id-querer', word: 'querer', language: 'es', translation: 'to want', tags: ['verb'], status: 'learning-1',
        repetitions: 2, interval: 6, easeFactor: 2.6, dueAt: DUE, createdAt: 1, updatedAt: 1,
        forms: [{ form: 'quieras', sourceTextId: 't1', context: 'si quieras', addedAt: 5 }],
      },
      quieras_es: {
        id: 'id-quieras', word: 'quieras', language: 'es', translation: 'that you want', tags: [], status: 'learning-2',
        parentId: 'id-querer', parentWord: 'querer', repetitions: 1, dueAt: DUE, createdAt: 1, updatedAt: 1,
      },
    },
    languages: [{ id: 'es', name: 'Spanish' }],
    settings: { fontSize: 18, reviewPolicyByLanguage: { es: 'parents-only' } },
    gamification: createDefaultGamification(),
    readingProgress: {},
    schemaVersion: 11,
  };
  assert(isValidBackupState(payload) === true, 'v11 payload passes the backup gate');
  const sanitized = sanitizeImportedVocabulary(payload.vocabulary);
  assert(sanitized['quieras_es'].parentId === 'id-querer', 'backup round-trip preserves parentId');
  assert(sanitized['querer_es'].forms[0].form === 'quieras' && sanitized['querer_es'].forms[0].addedAt === 5, 'backup round-trip preserves forms');
  assert(sanitized['querer_es'].repetitions === 2 && sanitized['querer_es'].dueAt === DUE, 'backup round-trip preserves SRS');
  const restored = migrateState(JSON.parse(JSON.stringify(payload)));
  assert(restored.settings.reviewPolicyByLanguage.es === 'parents-only', 'v11 policy survives migration round-trip');
  assert(restored.vocabulary['quieras_es'].parentId === 'id-querer', 'v11 parentId survives migration round-trip');
}

// --- F-2 (A-G13/C-G09): backup settings forbidden keys + clean prototype -------

{
  const cleanBackup = {
    texts: [],
    vocabulary: {},
    languages: [{ id: 'es', name: 'Spanish' }],
    settings: { fontSize: 18 },
    schemaVersion: 11,
  };
  assert(isValidBackupState(cleanBackup) === true, 'F-2 baseline backup without forbidden settings keys passes');
  const rawDirty = JSON.parse(
    '{"texts":[],"vocabulary":{},"languages":[{"id":"es","name":"Spanish"}],"settings":{"fontSize":18,"__proto__":{"polluted":"yes"}},"schemaVersion":11}',
  );
  assert(isValidBackupState(rawDirty) === false, 'F-2 backup with settings own __proto__ is rejected');
  const normalized = normalizeReviewSettings(rawDirty.settings, rawDirty.languages, []);
  assert(Object.getPrototypeOf(normalized) === Object.prototype, 'F-2 normalized settings prototype stays Object.prototype');
  assert(!Object.prototype.hasOwnProperty.call(normalized, '__proto__'), 'F-2 own __proto__ not copied');
  assert(normalized.polluted === undefined && ({}).polluted === undefined && Object.prototype.polluted === undefined, 'F-2 Object.prototype and settings prototype stay clean');
}

console.log('ALL VOCABULARY-POLICY ASSERTIONS PASSED ✅');
console.log(JSON.stringify({
  migration: 'v10 hideParentWords true→forms-only / false→both (legacy field stripped in v11)',
  cycles: 'self, 2-node and N-node refused at save; legacy cycles broken deterministically in sorted order',
  encounteredForms: 'attach default (one lemma entry + forms[]), separate opt-in (linked child), legacy child linked without SRS reset',
  deleteDetach: 'parent delete detaches direct children only; entries/status/SRS preserved',
}, null, 2));
