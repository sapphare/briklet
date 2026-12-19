// Unit tests for content-based monotonic reading progress
// (src/lib/readingProgress.ts). Pure derivations — no DOM needed except
// chapterPlainText's regex fallback path for HTML chapters.
// Run: node scripts/test-reading-progress.mjs
import { assert } from './test-helpers.mjs';

const {
  chapterCharOffsets,
  chapterPlainTextLength,
  deriveReadingState,
  formatReadingLabel,
  mergeReadingProgress,
  textTotalChars,
  toGlobalOffset,
} = await import('../src/lib/readingProgress.ts');

const plain = (content) => ({
  id: 't1', title: 'T', content, language: 'en', createdAt: 0, updatedAt: 0,
});
const chaptered = (chaptersHtml) => ({
  id: 'b1', title: 'B', content: 'fallback content', language: 'en', format: 'epub',
  chapters: chaptersHtml.map((html, i) => ({ id: `c${i}`, title: `Ch ${i + 1}`, html })),
  createdAt: 0, updatedAt: 0,
});
const t = (key, opts = {}) => {
  const table = {
    'common.completion.completed': 'Completed',
    'common.completion.notStarted': 'Not started',
    'reading.chapterIndicator': ({ chapter, total }) => `${chapter} / ${total}`,
    'home.readPercent': ({ percent }) => `${percent}% read`,
  };
  const v = table[key];
  if (typeof v === 'function') return v(opts);
  return v ?? key;
};
const NOW = 1_700_000_000_000;

// --- textTotalChars / chapterCharOffsets / toGlobalOffset ------------------

const book = chaptered(['<p>aaaa bbbb</p>', '<p>cc</p><p>dddd eeee</p>']);
const offs = chapterCharOffsets(book.chapters);
assert(offs.lengths.length === 2, 'two chapter lengths');
assert(offs.lengths[0] === chapterPlainTextLength('<p>aaaa bbbb</p>'), 'chapter 1 length via plain text');
assert(offs.offsets[0] === 0 && offs.offsets[1] === offs.lengths[0], 'chapter 2 starts after chapter 1');
assert(offs.total === offs.lengths[0] + offs.lengths[1], 'total is the sum');
assert(textTotalChars(book) === offs.total, 'chaptered totalChars sums chapters');
assert(textTotalChars(plain('hello world')) === 11, 'plain totalChars is content length');
assert(textTotalChars(chaptered(['<p></p>'])) === 'fallback content'.length, 'empty chapters fall back to content length');
assert(toGlobalOffset(book, 1, 2) === offs.offsets[1] + 2, 'global offset adds chapter start');
assert(toGlobalOffset(book, 1, 99999) === offs.offsets[1] + offs.lengths[1], 'local offset clamps to chapter end');
assert(toGlobalOffset(book, 0, -5) === 0, 'local offset clamps at 0');
assert(toGlobalOffset(plain('hello'), 0, 99) === 5, 'plain global offset clamps to content');

// --- deriveReadingState: absence + completed + explicit not-started --------

const longPlain = plain('x'.repeat(1000));
assert(
  JSON.stringify(deriveReadingState(undefined, longPlain)) === JSON.stringify({
    status: 'not-started', progressPercent: 0, chapterIndex: 0, totalChapters: 0, isCompleted: false, hasOpened: false,
  }),
  'never opened → not-started 0, totalChapters 0 for plain',
);
const completed = deriveReadingState({ chapterIndex: -1, scrollTop: 9, status: 'completed', progressPercent: 40, updatedAt: NOW }, longPlain);
assert(completed.status === 'completed' && completed.progressPercent === 100 && completed.isCompleted, 'explicit completed forces 100%');
const completedAt = deriveReadingState({ chapterIndex: -1, scrollTop: 9, completedAt: NOW, updatedAt: NOW }, longPlain);
assert(completedAt.status === 'completed' && completedAt.progressPercent === 100, 'completedAt alone marks completed');
const touched = deriveReadingState(
  { chapterIndex: -1, scrollTop: 0, anchor: 0, furthestAnchor: 0, progressPercent: 0, status: 'not-started', updatedAt: NOW },
  longPlain,
);
assert(touched.status === 'not-started' && touched.progressPercent === 0 && touched.hasOpened, 'touched (opened, not read) stays not-started 0');

// --- deriveReadingState: legacy entries ------------------------------------

// Legacy plain record WITH chapterIndex: 0 must still resolve as plain.
const legacyPlain = deriveReadingState({ chapterIndex: 0, scrollTop: 100, anchor: 250, updatedAt: NOW }, longPlain);
assert(legacyPlain.status === 'in-progress' && legacyPlain.progressPercent === 25 && legacyPlain.totalChapters === 0,
  `legacy plain chapterIndex 0 branches on chapters, not the field (got ${JSON.stringify(legacyPlain)})`);
// Legacy plain opened at the very top (anchor 0) reads not-started, not a fake in-progress.
const legacyTop = deriveReadingState({ chapterIndex: -1, scrollTop: 0, updatedAt: NOW }, longPlain);
assert(legacyTop.status === 'not-started' && legacyTop.progressPercent === 0 && legacyTop.hasOpened, 'legacy top-of-text entry is not-started');
// Legacy chaptered mid-book: global percent across chapters, at least 1%.
const legacyBook = deriveReadingState({ chapterIndex: 1, scrollTop: 0, anchor: 0, updatedAt: NOW }, book);
assert(legacyBook.status === 'in-progress' && legacyBook.progressPercent >= 1 && legacyBook.totalChapters === 2,
  `legacy chaptered entry derives global percent (got ${JSON.stringify(legacyBook)})`);
// Monotonic fields win over the resume anchor.
const mono = deriveReadingState(
  { chapterIndex: -1, scrollTop: 0, anchor: 100, furthestAnchor: 600, progressPercent: 60, status: 'in-progress', updatedAt: NOW },
  longPlain,
);
assert(mono.progressPercent === 60, 'stored progressPercent wins over anchor');
const furthestOnly = deriveReadingState(
  { chapterIndex: -1, scrollTop: 0, anchor: 100, furthestAnchor: 600, updatedAt: NOW },
  longPlain,
);
assert(furthestOnly.progressPercent === 60 && furthestOnly.status === 'in-progress', 'furthestAnchor derives percent when progressPercent absent');

// --- mergeReadingProgress ---------------------------------------------------

const total = 1000;
const firstSave = mergeReadingProgress(undefined, {
  chapterIndex: -1, scrollTop: 0, anchor: 0, reachedGlobalOffset: 0, totalChars: total, userNavigated: false, now: NOW,
});
assert(firstSave.status === 'not-started' && firstSave.progressPercent === 0 && firstSave.furthestAnchor === 0,
  'bare first save (open) stays not-started 0');

const navigated = mergeReadingProgress(firstSave, {
  chapterIndex: -1, scrollTop: 400, anchor: 400, reachedGlobalOffset: 500, totalChars: total, userNavigated: true, canAutoComplete: true, now: NOW + 1,
});
assert(navigated.status === 'in-progress' && navigated.progressPercent === 50 && navigated.furthestAnchor === 500,
  'navigating halfway is in-progress 50%');

// Scrolling BACK up: resume position follows, furthest/percent/status do not regress.
const backUp = mergeReadingProgress(navigated, {
  chapterIndex: -1, scrollTop: 50, anchor: 50, reachedGlobalOffset: 150, totalChars: total, userNavigated: true, canAutoComplete: true, now: NOW + 2,
});
assert(backUp.anchor === 50 && backUp.scrollTop === 50, 'resume position follows the user back up');
assert(backUp.furthestAnchor === 500 && backUp.progressPercent === 50 && backUp.status === 'in-progress',
  'backward scroll never lowers furthest progress');

// Reaching the end of a scrollable document completes it.
const finished = mergeReadingProgress(navigated, {
  chapterIndex: -1, scrollTop: 900, anchor: 900, reachedGlobalOffset: 1000, totalChars: total, userNavigated: true, canAutoComplete: true, now: NOW + 3,
});
assert(finished.status === 'completed' && finished.progressPercent === 100 && finished.completedAt === NOW + 3,
  'navigating to the end of a scrollable text completes it');

// ...but reaching the end WITHOUT navigation rights (short 1-viewport text) does not.
const shortEnd = mergeReadingProgress(firstSave, {
  chapterIndex: -1, scrollTop: 0, anchor: 900, reachedGlobalOffset: 1000, totalChars: total, userNavigated: true, canAutoComplete: false, now: NOW + 4,
});
assert(shortEnd.status === 'in-progress' && shortEnd.progressPercent === 100 && shortEnd.completedAt === undefined,
  'reaching the end of a non-scrollable text is 100% in-progress, not auto-completed');

// Completed is sticky: later saves (even back at the top) cannot downgrade.
const afterDone = mergeReadingProgress(finished, {
  chapterIndex: -1, scrollTop: 0, anchor: 0, reachedGlobalOffset: 10, totalChars: total, userNavigated: true, canAutoComplete: true, now: NOW + 5,
});
assert(afterDone.status === 'completed' && afterDone.progressPercent === 100 && afterDone.completedAt === NOW + 3,
  'completed survives scrolling back to the top');

// A non-navigation save never advances status (exit capture right after open).
const exitCapture = mergeReadingProgress(firstSave, {
  chapterIndex: -1, scrollTop: 0, anchor: 0, reachedGlobalOffset: 0, totalChars: total, userNavigated: false, now: NOW + 6,
});
assert(exitCapture.status === 'not-started', 'non-navigation save keeps not-started');

// Chaptered: reached offset is global across chapters.
const chTotal = textTotalChars(book);
const chSave = mergeReadingProgress(undefined, {
  chapterIndex: 1, scrollTop: 0, anchor: 0,
  reachedGlobalOffset: toGlobalOffset(book, 1, offs.lengths[1]), totalChars: chTotal,
  userNavigated: true, canAutoComplete: true, now: NOW + 7,
});
assert(chSave.status === 'completed' && chSave.progressPercent === 100, 'reaching the last chapter end completes the book');

// --- Legacy (pre-M10) entries: first save must never downgrade (P1-1) ------

// Legacy paged entry (pageIndex only, no anchor/status/monotonic fields):
// a NON-navigation save (the paged anchor effect on open) used to flip it to
// not-started 0%. It must stay in-progress at the newly reached percent.
const legacyPagedPrev = { chapterIndex: 0, scrollTop: 0, pageIndex: 1, updatedAt: NOW };
const legacyPagedSaved = mergeReadingProgress(legacyPagedPrev, {
  chapterIndex: 0, scrollTop: 0, pageIndex: 1, anchor: 400,
  reachedGlobalOffset: 600, totalChars: 2000, userNavigated: false, now: NOW + 20,
});
assert(legacyPagedSaved.status === 'in-progress' && legacyPagedSaved.progressPercent === 30 && legacyPagedSaved.furthestAnchor === 600,
  `legacy paged non-navigation save stays in-progress (got ${JSON.stringify(legacyPagedSaved)})`);
const legacyPagedDerived = deriveReadingState(legacyPagedSaved, longPlain);
assert(legacyPagedDerived.status === 'in-progress' && legacyPagedDerived.progressPercent === 30,
  'legacy paged entry still derives in-progress after the first M10 save');

// Legacy flat entry at 25% (anchor 250/1000): scrolling BACK must not drop
// below the pre-upgrade percent (plain anchor seeds the baseline).
const legacyFlatPrev = { chapterIndex: -1, scrollTop: 250, anchor: 250, updatedAt: NOW };
const legacyFlatBack = mergeReadingProgress(legacyFlatPrev, {
  chapterIndex: -1, scrollTop: 40, anchor: 120, reachedGlobalOffset: 120,
  totalChars: 1000, userNavigated: true, canAutoComplete: true, now: NOW + 21,
});
assert(legacyFlatBack.anchor === 120 && legacyFlatBack.furthestAnchor === 250 && legacyFlatBack.progressPercent === 25 && legacyFlatBack.status === 'in-progress',
  `legacy flat backward scroll keeps 25% (got ${JSON.stringify(legacyFlatBack)})`);

// Legacy chaptered entry at 75% (chapter 2, local anchor 5 of a 10+10 book):
// with the text supplied, the baseline is the GLOBAL offset (15), so a
// backward save at global 11 keeps 75%. Without the text the local anchor
// is only a coarse seed, but status must still not downgrade.
const legacyBook2 = chaptered(['<p>aaaaaaaaaa</p>', '<p>bbbbbbbbbb</p>']);
assert(textTotalChars(legacyBook2) === 20, 'legacy two-chapter fixture totals 20 chars');
const legacyChPrev = { chapterIndex: 1, scrollTop: 0, anchor: 5, updatedAt: NOW };
assert(deriveReadingState(legacyChPrev, legacyBook2).progressPercent === 75, 'legacy chaptered fixture derives 75% pre-upgrade');
const legacyChBack = mergeReadingProgress(legacyChPrev, {
  chapterIndex: 1, scrollTop: 0, anchor: 1, reachedGlobalOffset: 11,
  totalChars: 20, userNavigated: true, canAutoComplete: true, text: legacyBook2, now: NOW + 22,
});
assert(legacyChBack.furthestAnchor === 15 && legacyChBack.progressPercent === 75 && legacyChBack.status === 'in-progress',
  `legacy chaptered backward scroll keeps 75% via global baseline (got ${JSON.stringify(legacyChBack)})`);
const legacyChBackNoText = mergeReadingProgress(legacyChPrev, {
  chapterIndex: 1, scrollTop: 0, anchor: 1, reachedGlobalOffset: 11,
  totalChars: 20, userNavigated: false, now: NOW + 23,
});
assert(legacyChBackNoText.status === 'in-progress',
  'legacy chaptered non-navigation save without text never downgrades to not-started');

// Untouched legacy entry (chapter 0 / page 0 / anchor 0) and an explicit
// not-started entry both stay not-started on a non-navigation save.
const legacyTopSaved = mergeReadingProgress(
  { chapterIndex: 0, scrollTop: 0, anchor: 0, updatedAt: NOW },
  { chapterIndex: 0, scrollTop: 0, anchor: 0, reachedGlobalOffset: 0, totalChars: 1000, userNavigated: false, now: NOW + 24 },
);
assert(legacyTopSaved.status === 'not-started' && legacyTopSaved.progressPercent === 0,
  'untouched legacy entry stays not-started');
const explicitNotStarted = mergeReadingProgress(touchedEntryShape(), {
  chapterIndex: -1, scrollTop: 0, anchor: 0, reachedGlobalOffset: 0, totalChars: 1000, userNavigated: false, now: NOW + 25,
});
assert(explicitNotStarted.status === 'not-started' && explicitNotStarted.progressPercent === 0,
  'explicit not-started entry is preserved by a non-navigation save');
function touchedEntryShape() {
  return { chapterIndex: -1, scrollTop: 0, anchor: 0, furthestAnchor: 0, progressPercent: 0, status: 'not-started', updatedAt: NOW };
}

// Chaptered short final chapter (P2-1 unit contract): reaching the end of a
// multi-chapter book completes it when the caller passes the document-level
// canAutoComplete (chapters.length > 1), even though the final chapter
// itself fits one page/viewport.
const shortFinalEnd = mergeReadingProgress(undefined, {
  chapterIndex: 1, scrollTop: 0, anchor: 10, reachedGlobalOffset: 20,
  totalChars: 20, userNavigated: true, canAutoComplete: legacyBook2.chapters.length > 1, now: NOW + 26,
});
assert(shortFinalEnd.status === 'completed' && shortFinalEnd.progressPercent === 100,
  'multi-chapter book with a 1-page final chapter auto-completes at the end');

// Zero-length document never divides by zero.
const empty = mergeReadingProgress(undefined, {
  chapterIndex: -1, scrollTop: 0, reachedGlobalOffset: 0, totalChars: 0, userNavigated: true, canAutoComplete: true, now: NOW + 8,
});
assert(empty.progressPercent === 0 && empty.status === 'not-started', 'empty text stays 0% not-started');

// --- formatReadingLabel ------------------------------------------------------

const plainReading = { chapterIndex: -1, scrollTop: 0, anchor: 250, updatedAt: NOW };
assert(formatReadingLabel(plainReading, longPlain, t, { variant: 'library' }) === '25%', 'library plain label keeps bare percent');
assert(formatReadingLabel(undefined, longPlain, t, { variant: 'library' }) === 'Not started', 'library never-opened label');
assert(formatReadingLabel(plainReading, longPlain, t, { variant: 'home-continue' }) === '25% read', 'home-continue plain uses readPercent');
assert(formatReadingLabel(undefined, longPlain, t, { variant: 'home-continue' }) === null, 'home-continue hides never-opened');
assert(formatReadingLabel(
  { chapterIndex: -1, scrollTop: 0, status: 'not-started', updatedAt: NOW }, longPlain, t, { variant: 'home-continue' },
) === 'Not started', 'home-continue shows not-started for an opened entry');
assert(formatReadingLabel(plainReading, longPlain, t, { variant: 'home-tile' }) === '25% read', 'home-tile plain shows percent');
assert(formatReadingLabel(
  { chapterIndex: -1, scrollTop: 0, status: 'not-started', updatedAt: NOW }, longPlain, t, { variant: 'home-tile' },
) === null, 'home-tile never shows Not started');
assert(formatReadingLabel(undefined, longPlain, t, { variant: 'home-tile' }) === null, 'home-tile hides never-opened');
assert(formatReadingLabel(
  { chapterIndex: 0, scrollTop: 0, status: 'completed', updatedAt: NOW }, longPlain, t, { variant: 'library' },
) === 'Completed', 'completed label on every surface');
const bookReading = { chapterIndex: 1, scrollTop: 0, anchor: 0, furthestAnchor: offs.offsets[1], progressPercent: offs.offsets[1] / offs.total * 100, status: 'in-progress', updatedAt: NOW };
const bookPct = Math.round(bookReading.progressPercent);
assert(formatReadingLabel(bookReading, book, t, { variant: 'library' }) === `2 / 2 · ${bookPct}%`, 'library chaptered label is chapter · percent');
assert(formatReadingLabel(bookReading, book, t, { variant: 'home-tile' }) === '2 / 2', 'home-tile chaptered shows chapter only');

console.log('ALL READING PROGRESS ASSERTIONS PASSED ✅');
