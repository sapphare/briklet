/**
 * bai13-ui unit checks (§7 copy contract lives in the browser spec; this file
 * covers the pure generated-learning logic). No network, no credentials.
 */
import { assert } from './test-helpers.mjs';
import {
  STORY_LENGTHS,
  buildStoryMessages,
  isStoryDraft,
  storyLengthBudget,
  verifyStoryWords,
} from '../src/lib/ai/story.ts';
import {
  annotateExisting,
  buildCardsMessages,
  passageWindow,
  wordAppearsInExcerpt,
} from '../src/lib/ai/cards.ts';
import {
  CLOZE_VARIANTS_MAX,
  buildClozeMessages,
  isClozeAnswerCorrect,
  isClozeExercise,
  isClozeSetResponse,
  isNearMiss,
  normalizeClozeAnswer,
} from '../src/lib/ai/cloze.ts';

const words = (count, word = 'wort') => Array.from({ length: count }, () => word).join(' ');
const story = (content, title = 'Titel') => ({ title, content });

// ---- §22 story length budgets -------------------------------------------------
assert(STORY_LENGTHS.short.maxWords === 150 && STORY_LENGTHS.long.minWords === 300, 'length budgets are bounded');
assert(isStoryDraft(story(words(100)), 'short'), 'short accepts 100 words');
assert(!isStoryDraft(story(words(99)), 'short'), 'short rejects 99 words');
assert(isStoryDraft(story(words(150)), 'short'), 'short accepts its upper bound');
assert(!isStoryDraft(story(words(151)), 'short'), 'short rejects 151 words');
assert(isStoryDraft(story(words(300)), 'long'), 'long accepts 300 words');
assert(!isStoryDraft(story(words(451)), 'long'), 'long rejects 451 words');
assert(isStoryDraft(story(words(200))), 'medium default still accepts 150-300 words');
assert(!isStoryDraft(story('<p>hello</p>' + ' ' + words(200))), 'HTML still rejected');
const shortPrompt = buildStoryMessages({ language: 'de', length: 'short' }).map(message => message.content).join(' ');
assert(shortPrompt.includes('100-150 words'), 'prompt carries the short budget');
assert(buildStoryMessages({ language: 'de', length: 'long' }).map(m => m.content).join(' ').includes('300-450 words'), 'prompt carries the long budget');
assert(storyLengthBudget(undefined).maxTokens === 768 + 256, 'unknown length falls back to medium');

// ---- §22 honest word inclusion -------------------------------------------------
const usage = verifyStoryWords('Der Koffer steht am Bahnhof. Der Bahnhof ist nah. Ich packe den Koffer.', [
  { word: 'der Koffer', translation: 'case' },
  { word: 'der Bahnhof', translation: 'station' },
  { word: 'einpacken', translation: 'pack' },
]);
assert(usage.used.map(entry => entry.word).join(',') === 'der Koffer,der Bahnhof', 'exact forms found, inflected form not claimed');
assert(usage.missing.length === 1 && usage.missing[0].word === 'einpacken', 'missing word reported');
assert(verifyStoryWords('Die Koffer sind da.', [{ word: 'der Koffer', translation: '' }]).missing.length === 1, 'article change is not an exact match');
assert(verifyStoryWords('Ein KOFFER, ein koffer.', [{ word: 'der Koffer', translation: '' }]).used.length === 0, 'case-insensitive tokens still require the article');

// ---- §23 passage from the saved position ---------------------------------------
const flat = {
  content: `${'A sentence before. '.repeat(10)}THE SAVED PARAGRAPH begins here. It continues with meaning. ${'Later text. '.repeat(20)}`,
};
const savedAt = flat.content.indexOf('THE SAVED PARAGRAPH');
const flatWindow = passageWindow(flat, { chapterIndex: -1, anchor: savedAt });
assert(flatWindow.atSavedPosition, 'saved position flagged');
assert(flatWindow.excerpt.includes('THE SAVED PARAGRAPH'), 'excerpt starts at the saved position, not the book start');
assert(flat.content.indexOf(flatWindow.excerpt) > 0, 'excerpt starts after the beginning when a later position is saved');
assert(flatWindow.excerpt.length <= 700, 'excerpt stays within the 700-char cap');

const neverOpened = passageWindow(flat, undefined);
assert(!neverOpened.atSavedPosition && neverOpened.excerpt.startsWith('A sentence before.'), 'never-opened text falls back to the start');

const book = {
  content: '',
  chapters: [
    { id: 'c1', title: 'Chapter One', html: '<p>Opening chapter words here.</p>' },
    { id: 'c2', title: 'Chapter Two', html: '<p>Chapter two opening.</p><p>The river bank was quiet. The other bank was busy.</p>' },
  ],
};
const chapterWindow = passageWindow(book, { chapterIndex: 1, anchor: 40 });
assert(chapterWindow.chapterIndex === 1 && chapterWindow.chapterTitle === 'Chapter Two', 'chapter context reported');
assert(chapterWindow.excerpt.includes('river bank'), 'chapter excerpt uses the saved chapter text');

// ---- §23 card annotation --------------------------------------------------------
assert(wordAppearsInExcerpt('der Koffer', 'Der Koffer steht hier.'), 'phrase match in passage');
assert(!wordAppearsInExcerpt('der Koffer', 'Kofferraum und Reise.'), 'partial words do not match');
const annotated = annotateExisting(
  [
    { word: 'der Koffer', translation: 'case' },
    { word: 'Der Koffer', translation: 'case again' },
    { word: 'die Reise', translation: 'trip' },
  ],
  {},
  'de',
  'Der Koffer steht hier. Die Reise beginnt.',
);
assert(annotated[0].duplicateInBatch === false && annotated[1].duplicateInBatch === true, 'in-batch duplicate flagged');
assert(annotated[0].extracted === true && annotated[2].extracted === true, 'words present in the passage are marked extracted');
assert(annotateExisting([{ word: 'der Koffer', translation: 'x' }], { 'der koffer_de': { translation: 'y' } }, 'de')[0].existing?.translation === 'y', 'existing detection preserved');
const topicPrompt = buildCardsMessages({ language: 'de', translationLanguage: 'ru', topic: 'Reisen', count: 3 }).map(m => m.content).join(' ');
assert(!topicPrompt.includes('verbatim'), 'topic mode does not claim passage extraction');
const passagePrompt = buildCardsMessages({ language: 'de', translationLanguage: 'ru', excerpt: 'Der Koffer steht da.', count: 3 }).map(m => m.content).join(' ');
assert(passagePrompt.includes('verbatim'), 'passage mode asks for verbatim words');

// ---- §25 cloze grading ----------------------------------------------------------
assert(normalizeClozeAnswer('  Der\u00A0 Koffer ') === 'der koffer', 'NBSP and repeated spaces collapse');
assert(normalizeClozeAnswer('İSTANBUL', 'tr') === 'istanbul', 'Turkish dotted I lowercases with the language locale');
assert(normalizeClozeAnswer('ISTANBUL', 'tr') === 'ıstanbul', 'Turkish dotless I lowercases correctly');
assert(normalizeClozeAnswer('می‌روم') === 'می‌روم', 'Persian ZWNJ is preserved');
assert(normalizeClozeAnswer('می‌روم') !== normalizeClozeAnswer('میروم'), 'ZWNJ is not stripped');
assert(isClozeAnswerCorrect('Koffer', 'Koffer'), 'exact answer accepted');
assert(isClozeAnswerCorrect('koffer', 'Koffer', [], 'de'), 'case-insensitive answer accepted');
const variants = ['den Koffer', 'dem Koffer'];
assert(isClozeAnswerCorrect('den Koffer', 'der Koffer', variants, 'de'), 'accepted variant passes');
assert(!isClozeAnswerCorrect('die Reise', 'der Koffer', variants, 'de'), 'unrelated word fails');
assert(isNearMiss('Kof fer', 'Koffer'), 'near miss stays descriptive only');
assert(!isNearMiss('Reise', 'Koffer'), 'unrelated word is not a near miss');

const baseExercise = { prompt: 'Ich packe ___ ein.', answer: 'der Koffer', sourceWord: 'der Koffer', variants: ['den Koffer'] };
assert(isClozeExercise(baseExercise, ['der Koffer']), 'exercise with variants is valid');
assert(isClozeExercise({ ...baseExercise, variants: undefined }, ['der Koffer']), 'variants stay optional');
assert(!isClozeExercise({ ...baseExercise, variants: Array.from({ length: CLOZE_VARIANTS_MAX + 1 }, () => 'x') }, ['der Koffer']), 'too many variants rejected');
assert(!isClozeExercise({ ...baseExercise, variants: ['___'] }, ['der Koffer']), 'blank marker in a variant rejected');
// §25 F12/F13 — variants cannot leak the answer or detach from it.
assert(!isClozeExercise(
  { prompt: 'She runs every day. Yesterday she ______ fast.', answer: 'run', sourceWord: 'run', variants: ['runs'] },
  ['run'],
), 'F12: a variant appearing in the prompt is rejected');
assert(!isClozeExercise(
  { prompt: 'Ich ______ nach Hause.', answer: 'gehe', sourceWord: 'gehe', variants: ['schwimme'] },
  ['gehe'],
), 'F13: an unrelated variant is rejected');
assert(!isClozeExercise(
  { prompt: 'Ich ______ nach Hause.', answer: 'gehe', sourceWord: 'gehe', variants: ['komme'] },
  ['gehe', 'komme'],
), 'F13: a variant equal to another target word is rejected');
assert(isClozeExercise(
  { prompt: 'Ich ______ nach Hause.', answer: 'gehen', sourceWord: 'gehen', variants: ['gehe'] },
  ['gehen'],
), 'F13: a real inflection variant is still accepted');
const okBatch = { exercises: [baseExercise, { prompt: 'Die ___ beginnt.', answer: 'die Reise', sourceWord: 'die Reise' }] };
assert(isClozeSetResponse(okBatch, ['der Koffer', 'die Reise'], 5), 'valid batch accepted');
assert(!isClozeSetResponse({ exercises: [baseExercise, { ...baseExercise, prompt: 'Anders ___ hier.' }] }, ['der Koffer'], 5), 'duplicate answers rejected even with different prompts');
const clozePrompt = buildClozeMessages({ language: 'de', words: ['der Koffer'], count: 1 }).map(m => m.content).join(' ');
assert(clozePrompt.includes('variants'), 'cloze prompt documents the optional variants contract');

console.log('bai13-ui unit checks passed');
