/**
 * §32 Multilingual AI verification across all 8 required languages:
 * English (en), German (de), Spanish (es), Russian (ru),
 * Persian (fa), Arabic (ar), Turkish (tr), and Tajik (tg).
 *
 * Pure unit assertions over contextBuilder, cloze, story, and cards.
 * No live network, no credentials.
 */
import { assert } from './test-helpers.mjs';
import {
  buildChatContext,
  buildTranslationContext,
  sentenceAroundOffset,
} from '../src/lib/ai/contextBuilder.ts';
import {
  isClozeAnswerCorrect,
  isClozeExercise,
  isClozeSetResponse,
  normalizeClozeAnswer,
} from '../src/lib/ai/cloze.ts';
import { verifyStoryWords } from '../src/lib/ai/story.ts';
import { passageWindow, wordAppearsInExcerpt } from '../src/lib/ai/cards.ts';

// ---- 1. English (en): whole-word sentence match over partial-word hit -------
{
  const surrounding = 'The embankment is steep. They sat on the river bank.';
  assert(
    buildTranslationContext('bank', surrounding).context === 'They sat on the river bank.',
    'en: whole-token match picks river bank instead of embankment',
  );
  assert(
    buildTranslationContext('river bank', 'A bank of clouds rolled in. They sat on the river bank.').context === 'They sat on the river bank.',
    'en: multi-word phrase matches whole token sequence',
  );
}

// ---- 2. German (de): umlauts and Eszett -------------------------------------
{
  const storyCheck = verifyStoryWords(
    'Große Straße, viele Äpfel liegen dort.',
    [
      { word: 'Straße', translation: 'street' },
      { word: 'Äpfel', translation: 'apples' },
      { word: 'Apfel', translation: 'apple' },
    ],
    'de',
  );
  assert(
    storyCheck.used.map(w => w.word).join(',') === 'Straße,Äpfel' && storyCheck.missing[0]?.word === 'Apfel',
    'de: umlauts and Eszett match exactly without conflating singular/plural',
  );
  assert(wordAppearsInExcerpt('Straße', 'Die große Straße führt heim.', 'de'), 'de: Eszett found in passage');
  assert(!wordAppearsInExcerpt('Strasse', 'Die große Straße führt heim.', 'de'), 'de: Eszett stays distinct from ss');
  assert(
    isClozeExercise(
      { prompt: 'Die ______ ist lang.', answer: 'Straße', sourceWord: 'Straße', variants: ['Strasse'] },
      ['Straße'],
      'de',
    ),
    'de: cloze accepts Eszett answer and explicit ss variant',
  );
  assert(isClozeAnswerCorrect('straße', 'Straße', [], 'de'), 'de: case-insensitive Eszett matches');
}

// ---- 3. Spanish (es): inverted punctuation leaks + NFC/NFD accents ----------
{
  assert(
    !isClozeExercise(
      { prompt: '¿Hablas ______? ¡Hablas bien!', answer: 'hablas', sourceWord: 'hablas' },
      ['hablas'],
      'es',
    ),
    'es: answer leaked next to ¡ is rejected',
  );
  assert(
    isClozeExercise(
      { prompt: '¿Dónde está la ______?', answer: 'estación', sourceWord: 'estación' },
      ['estación'],
      'es',
    ),
    'es: clean prompt with inverted question mark is accepted',
  );
  assert(
    isClozeAnswerCorrect('estacio\u0301n', 'estación', [], 'es'),
    'es: NFD decomposed accent equals NFC answer',
  );
  assert(
    isClozeAnswerCorrect('ESTACIÓN', 'estación', [], 'es'),
    'es: uppercase accented answer matches',
  );
}

// ---- 4. Russian (ru): Cyrillic casing & occurrence isolation ----------------
{
  const ruText = 'Маленький ёж спит под кустом. Зелёная ёлка стоит рядом.';
  const second = ruText.indexOf('ёлка');
  assert(
    sentenceAroundOffset(ruText, second) === 'Зелёная ёлка стоит рядом.',
    'ru: second sentence isolated cleanly',
  );
  const ruUsage = verifyStoryWords(
    'Маленький ёж спит под ёлкой.',
    [
      { word: 'Ёж', translation: 'hedgehog' },
      { word: 'ёлка', translation: 'spruce' },
    ],
    'ru',
  );
  assert(
    ruUsage.used.map(w => w.word).join(',') === 'Ёж' && ruUsage.missing[0]?.word === 'ёлка',
    'ru: case-folded exact match found while inflected form stays marked missing',
  );
  assert(
    isClozeExercise({ prompt: 'Маленький ______ спит.', answer: 'Ёж', sourceWord: 'Ёж' }, ['Ёж'], 'ru')
      && isClozeAnswerCorrect('ёж', 'Ёж', [], 'ru'),
    'ru: Cyrillic cloze validation and grading pass',
  );
}

// ---- 5. Persian (fa): ZWNJ preservation and ؟ sentence splitting ------------
{
  const faPassage = 'دیروز کجا رفتی؟ من امروز به خانه می‌روم.';
  const offset = faPassage.indexOf('می‌روم');
  assert(
    sentenceAroundOffset(faPassage, offset) === 'من امروز به خانه می‌روم.',
    'fa: sentenceAroundOffset splits at Persian question mark ؟',
  );

  const ranked = buildChatContext({
    history: [{ role: 'user', content: 'معنی می‌روم چیست؟' }],
    vocabulary: {
      other_fa: { id: '1', word: 'خانه', translation: 'house', status: 'known', language: 'fa', tags: [], createdAt: 0, updatedAt: 0 },
      go_fa: { id: '2', word: 'می‌روم', translation: 'I go', status: 'known', language: 'fa', tags: [], createdAt: 0, updatedAt: 0 },
    },
    attachWords: true,
    vocabularyLanguage: 'fa',
    now: 0,
  });
  const sys = ranked[0].content;
  assert(
    sys.includes('می‌روم (I go)') && sys.indexOf('می‌روم (I go)') < sys.indexOf('خانه (house)'),
    'fa: buildChatContext keeps ZWNJ intact when matching question words',
  );

  const faStory = verifyStoryWords(
    'من می‌روم و او می آید.',
    [
      { word: 'می‌روم', translation: 'I go' },
      { word: 'میروم', translation: 'joined' },
      { word: 'می‌آید', translation: 'comes' },
    ],
    'fa',
  );
  assert(
    faStory.used.map(w => w.word).join(',') === 'می‌روم' && faStory.missing.length === 2,
    'fa: ZWNJ word matches exact ZWNJ form and never merges with space or stripped form',
  );
  assert(wordAppearsInExcerpt('می‌روم', 'امروز به خانه می‌روم.', 'fa'), 'fa: ZWNJ word matched in excerpt');
  assert(!wordAppearsInExcerpt('میروم', 'امروز به خانه می‌روم.', 'fa'), 'fa: stripped ZWNJ does not falsely match ZWNJ word');
  assert(
    normalizeClozeAnswer('می‌روم', 'fa') === 'می‌روم'
      && normalizeClozeAnswer('می‌روم', 'fa') !== normalizeClozeAnswer('میروم', 'fa'),
    'fa: cloze normalization preserves ZWNJ',
  );
  assert(
    !isClozeExercise(
      { prompt: 'آیا می‌روم؟ او گفت ______.', answer: 'می‌روم', sourceWord: 'می‌روم' },
      ['می‌روم'],
      'fa',
    ),
    'fa: answer leaked next to ؟ is rejected',
  );
}

// ---- 6. Arabic (ar): diacritics, ؟ boundary, and script separation ----------
{
  const arPassage = 'هل حضر الطالب القديم؟ نعم، حضر مُدَرِّس المدرسة مبكرا.';
  assert(
    buildTranslationContext('مُدَرِّس', arPassage).context === 'نعم، حضر مُدَرِّس المدرسة مبكرا.',
    'ar: buildTranslationContext splits at ؟ and preserves diacritics',
  );
  assert(
    sentenceAroundOffset(arPassage, arPassage.indexOf('مُدَرِّس')) === 'نعم، حضر مُدَرِّس المدرسة مبكرا.',
    'ar: sentenceAroundOffset stops at Arabic question mark ؟',
  );

  const longArPrefix = `${'كلام طويل في البداية؟ '.repeat(6)}`;
  const anchorPos = longArPrefix.length + 130;
  const longArText = `${longArPrefix}${'مقدمة طويلة جدا قبل الجملة. '.repeat(5)}النهاية هنا.`;
  const arWin = passageWindow({ content: longArText }, { chapterIndex: -1, anchor: anchorPos });
  assert(!arWin.excerpt.startsWith('لطويل'), 'ar: passageWindow snaps cleanly to Arabic/Latin sentence boundary');

  const arStory = verifyStoryWords(
    'حضر مُدَرِّس المدرسة.',
    [{ word: 'مُدَرِّس', translation: 'teacher' }],
    'ar',
  );
  assert(
    arStory.used.length === 1 && wordAppearsInExcerpt('مُدَرِّس', 'حضر مُدَرِّس المدرسة.', 'ar'),
    'ar: combining diacritics stay attached as one word token',
  );
  assert(
    !isClozeExercise(
      { prompt: 'نعم، هذا مُدَرِّس، ______ ماهر!', answer: 'مُدَرِّس', sourceWord: 'مُدَرِّس' },
      ['مُدَرِّس'],
      'ar',
    ),
    'ar: answer leaked next to Arabic comma ، is rejected',
  );
  // Orthographic integrity: Arabic ك/ي vs Persian ک/ی stay distinct.
  assert(
    !wordAppearsInExcerpt('كتاب', 'این کتاب خوب است.', 'fa')
      && normalizeClozeAnswer('كتاب', 'ar') !== normalizeClozeAnswer('کتاب', 'fa'),
    'ar/fa: Arabic and Persian letter variants are not collapsed together',
  );
}

// ---- 7. Turkish (tr): dotted İ / dotless ı locale-aware rules ---------------
{
  assert(
    isClozeExercise(
      { prompt: '______ çok güzel bir şehir.', answer: 'İSTANBUL', sourceWord: 'İSTANBUL' },
      ['İSTANBUL'],
      'tr',
    ),
    'tr: valid Turkish uppercase dotted İ cloze passes',
  );
  assert(
    !isClozeExercise(
      { prompt: 'istanbul çok güzel, ______ büyük.', answer: 'İSTANBUL', sourceWord: 'İSTANBUL' },
      ['İSTANBUL'],
      'tr',
    ),
    'tr: locale-aware leak check catches istanbul vs İSTANBUL',
  );
  assert(
    isClozeSetResponse(
      { exercises: [{ prompt: 'Şehir ______.', answer: 'İSTANBUL', sourceWord: 'İSTANBUL' }] },
      ['İSTANBUL'],
      1,
      'tr',
    ),
    'tr: batch validation succeeds with Turkish locale',
  );
  assert(
    isClozeAnswerCorrect('istanbul', 'İSTANBUL', [], 'tr')
      && !isClozeAnswerCorrect('ıstanbul', 'İSTANBUL', [], 'tr'),
    'tr: dotted i passes and dotless ı fails for İSTANBUL',
  );
  const trStory = verifyStoryWords(
    'Işık doğdu.',
    [
      { word: 'ışık', translation: 'light' },
      { word: 'işık', translation: 'wrong' },
    ],
    'tr',
  );
  assert(
    trStory.used.map(w => w.word).join(',') === 'ışık' && trStory.missing[0]?.word === 'işık',
    'tr: story inclusion respects Turkish I -> ı lowercasing',
  );
  assert(
    wordAppearsInExcerpt('ışık', 'Işık burada.', 'tr') && !wordAppearsInExcerpt('işık', 'Işık burada.', 'tr'),
    'tr: excerpt matching respects Turkish I -> ı lowercasing',
  );
}

// ---- 8. Tajik (tg): Cyrillic distinctive letters (ӣ, ӯ, қ, ғ, ҷ, ҳ) ---------
{
  const tgText = 'Оғози рӯз хуб буд. Мо дар китобхонаӣ ҷавоб навиштем.';
  assert(
    sentenceAroundOffset(tgText, tgText.indexOf('ҷавоб')) === 'Мо дар китобхонаӣ ҷавоб навиштем.',
    'tg: sentenceAroundOffset isolates Tajik sentence accurately',
  );
  const tgStory = verifyStoryWords(
    'Мо дар китобхонаӣ ҳастем ва ҷавоб медиҳем.',
    [
      { word: 'китобхонаӣ', translation: 'library' },
      { word: 'ҷавоб', translation: 'answer' },
      { word: 'оғоз', translation: 'start' },
    ],
    'tg',
  );
  assert(
    tgStory.used.map(w => w.word).join(',') === 'китобхонаӣ,ҷавоб' && tgStory.missing[0]?.word === 'оғоз',
    'tg: Tajik letters (ӣ, ҷ, ҳ) preserved in story matching',
  );
  assert(
    wordAppearsInExcerpt('дӯст', 'Ӯ дӯст ва ҳамкор аст.', 'tg')
      && !wordAppearsInExcerpt('дуст', 'Ӯ дӯст ва ҳамкор аст.', 'tg'),
    'tg: ӯ remains distinct from у',
  );
  assert(
    isClozeExercise({ prompt: 'Ин ______ хеле хуб аст.', answer: 'ҷавоб', sourceWord: 'ҷавоб' }, ['ҷавоб'], 'tg')
      && isClozeAnswerCorrect('ҶАВОБ', 'ҷавоб', [], 'tg')
      && !isClozeAnswerCorrect('чавоб', 'ҷавоб', [], 'tg'),
    'tg: Tajik cloze preserves ҷ vs ч distinction',
  );
  assert(
    !wordAppearsInExcerpt('дӯст', 'او دوست است.', 'tg'),
    'tg/fa: Tajik Cyrillic and Persian Arabic script remain strictly distinct',
  );
}

console.log('ALL §32 MULTILINGUAL ASSERTIONS PASSED ✅');
