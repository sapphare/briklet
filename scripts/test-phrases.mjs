// Smoke test for multi-word phrase support: src/lib/phrases.ts.
// Run: npm run test:phrases
// Uses jsdom as the DOM so the REAL src/lib code runs unmodified.
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>');
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.DOMParser = dom.window.DOMParser;
globalThis.Node = dom.window.Node;
globalThis.NodeFilter = dom.window.NodeFilter;
globalThis.Element = dom.window.Element;

const { isPhrase, phraseParts, findPhraseMatches, collectDomTokens, applyPhraseMarks } = await import('../src/lib/phrases.ts');
const { wrapWordsInHtml } = await import('../src/lib/chapterHtml.ts');

import { assert } from './test-helpers.mjs';

// Build a flat token stream from text (same word regex the reader uses).
const tokenize = (text) => {
  const regex = /([\p{L}\p{M}]+)|([^\p{L}\p{M}]+)/gu;
  return Array.from(text.matchAll(regex)).map(m => ({
    text: m[0],
    isWord: !!m[1],
  }));
};

const vocab = (entries) => {
  const v = {};
  for (const [word, language] of entries) v[`${word.toLowerCase()}_${language}`] = { word, language };
  return v;
};

// --- isPhrase / phraseParts -------------------------------------------------

assert(isPhrase('vor allem'), 'two words is a phrase');
assert(isPhrase('look up to'), 'three words is a phrase');
assert(!isPhrase('allem'), 'single word is not a phrase');
assert(!isPhrase('  '), 'whitespace is not a phrase');
assert(JSON.stringify(phraseParts('Vor  allem')) === JSON.stringify(['vor', 'allem']), 'phraseParts normalizes case + spacing');

// --- Flat token stream matching ---------------------------------------------

const V = vocab([
  ['vor allem', 'de'],
  ['allem', 'de'],
  ['look up', 'en'],
  ['look up to', 'en'],
]);

// Basic match: words only, separators (spaces) skipped.
{
  const tokens = tokenize('Er sagte vor allem, dass ...');
  const m = findPhraseMatches(tokens, V, 'de');
  const run = m.get(4); // 'vor' is token 4 (Er=0, ' '=1, sagte=2, ' '=3, vor=4, ' '=5, allem=6)
  assert(run && run.word === 'vor allem', 'basic phrase matched');
  assert(run.start === 4 && run.end === 6, `phrase spans word tokens only, got ${run.start}-${run.end}`);
  assert(m.size === 3, `all tokens in the run covered (got ${m.size}): ${JSON.stringify([...m.keys()])}`);
}

// Fuzzy: case + punctuation between words does not break the match.
{
  const tokens = tokenize('Vor allem,');
  const m = findPhraseMatches(tokens, V, 'de');
  assert(m.get(0)?.word === 'vor allem', 'capitalized phrase start matches');
}

// Longest match wins, and the longer phrase claims the run.
{
  const tokens = tokenize('I look up to you.');
  const m = findPhraseMatches(tokens, V, 'en');
  const run = m.get(2); // 'look' at token 2 (I=0, ' '=1, look=2, ' '=3, up=4, ' '=5, to=6)
  assert(run && run.word === 'look up to', `longest phrase wins, got ${run?.word}`);
  assert(m.get(6)?.word === 'look up to', 'run fully claimed by the longer phrase');
}

// A shorter phrase does not match inside an already-claimed run.
{
  const tokens = tokenize('look up there');
  const m = findPhraseMatches(tokens, V, 'en');
  assert(m.get(0)?.word === 'look up', 'shorter phrase matches when it is the longest available');
  assert(m.size === 3, 'the whole "look up" run (word, space, word) claimed');
}

// Paragraph break (blank line) ends a run — no match across paragraphs.
{
  const tokens = tokenize('vor\n\n allem');
  const m = findPhraseMatches(tokens, V, 'de');
  assert(m.size === 0, 'no match across a paragraph break');
}

// A single newline (line break within a paragraph) is a fine separator.
{
  const tokens = tokenize('vor\n allem');
  const m = findPhraseMatches(tokens, V, 'de');
  assert(m.get(0)?.word === 'vor allem', 'single line break still matches');
}

// Punctuation between words is fine ("don't look, up" style runs work word-wise).
{
  const tokens = tokenize('look, up');
  const m = findPhraseMatches(tokens, V, 'en');
  assert(m.get(0)?.word === 'look up', 'punctuation between phrase words ignored');
}

// --- DOM variant (chapter reader) -------------------------------------------

const domTokensFromHtml = (html) => {
  const wrapped = wrapWordsInHtml(html);
  const el = document.createElement('div');
  el.innerHTML = wrapped;
  return { tokens: collectDomTokens(el), el };
};

// Words inside inline elements (<em>) still form a phrase within a paragraph.
{
  const { tokens } = domTokensFromHtml('<p><em>vor</em> allem gesehen</p>');
  const m = findPhraseMatches(tokens, vocab([['vor allem', 'de']]), 'de');
  assert(m.get(0)?.word === 'vor allem', `inline element boundary allowed within a block, got ${m.get(0)?.word}`);
  const run = m.get(0);
  const covered = tokens.slice(run.start, run.end + 1).map(t => (t.el && t.el.textContent) || t.text);
  assert(JSON.stringify(covered) === JSON.stringify(['vor', 'allem']), `both words covered, got ${JSON.stringify(covered)}`);
}

// No match across block boundaries.
{
  const { tokens } = domTokensFromHtml('<p>vor</p><p>allem</p>');
  const m = findPhraseMatches(tokens, vocab([['vor allem', 'de']]), 'de');
  assert(m.size === 0, 'no phrase match across paragraphs (blocks)');
}

// No match across <br>.
{
  const { tokens } = domTokensFromHtml('<p>vor<br/>allem</p>');
  const m = findPhraseMatches(tokens, vocab([['vor allem', 'de']]), 'de');
  assert(m.size === 0, 'no phrase match across <br>');
}

// No match across an inline image.
{
  const { tokens } = domTokensFromHtml('<p>vor<img src="x" alt="pic"/>allem</p>');
  const m = findPhraseMatches(tokens, vocab([['vor allem', 'de']]), 'de');
  assert(m.size === 0, 'no phrase match across an inline image');
}

// Full pipeline: sanitize -> wrap -> collect -> match (as the reader does).
{
  const html = '<p>Sie hat vor allem auf dich gewartet.</p><p>Nächster Absatz.</p>';
  const wrapped = wrapWordsInHtml(html);
  const el = document.createElement('div');
  el.innerHTML = wrapped;
  const tokens = collectDomTokens(el);
  const m = findPhraseMatches(tokens, vocab([['vor allem', 'de']]), 'de');
  assert(m.size >= 2, `phrase matched in a real sentence, claimed ${m.size} token(s)`);
  const claimed = Array.from(m.values())[0];
  assert(claimed.word === 'vor allem', 'correct phrase claimed');
}

// --- applyPhraseMarks (the reader's DOM marking step) -----------------------

// Marks the exact span run of a saved phrase.
{
  const el = document.createElement('div');
  el.innerHTML = wrapWordsInHtml('<p>Er sagte vor allem, dass ...</p>');
  const affected = applyPhraseMarks(el, vocab([['vor allem', 'de']]), 'de');
  const spans = el.querySelectorAll('span[data-word]');
  const marked = Array.from(spans).filter(s => s.dataset.phrase === 'vor allem');
  assert(marked.length === 2, `exactly the two words of the phrase are marked, got ${marked.length}`);
  assert(spans[0].dataset.phrase === undefined, 'words outside the phrase are unmarked');
  assert(affected.size === 2, `affected set matches the run (got ${affected.size})`);
}

// Re-marks when the vocabulary changes (phrase added/removed), returning only
// the spans that changed.
{
  const el = document.createElement('div');
  el.innerHTML = wrapWordsInHtml('<p>vor allem gesehen</p>');
  applyPhraseMarks(el, vocab([['vor allem', 'de']]), 'de');
  const spans = el.querySelectorAll('span[data-word]');
  assert(spans[0].dataset.phrase === 'vor allem' && spans[1].dataset.phrase === 'vor allem', 'phrase marked after add');

  // Remove the phrase → marks cleared, affected = the old run.
  const affected = applyPhraseMarks(el, vocab([]), 'de');
  assert(spans[0].dataset.phrase === undefined && spans[1].dataset.phrase === undefined, 'marks cleared after phrase removal');
  assert(affected.size === 2, 'affected set = spans whose membership changed');
}

// Only the language's phrases are marked.
{
  const el = document.createElement('div');
  el.innerHTML = wrapWordsInHtml('<p>vor allem gesehen</p>');
  applyPhraseMarks(el, vocab([['vor allem', 'fr']]), 'de');
  const spans = el.querySelectorAll('span[data-word]');
  assert(spans[0].dataset.phrase === undefined, 'phrase of another language is not marked');
}

// --- BRK-01: Turkish folding + cross-platform ZWNJ rejoining ------------------

// Turkish İ/ı + case fold through foldForLookup on both sides.
{
  const m = findPhraseMatches(tokenize('FARK ETMEK için'), vocab([['fark etmek', 'tr']]), 'tr');
  assert(m.get(0)?.word === 'fark etmek', `Turkish uppercase folds equal, got ${m.get(0)?.word}`);
  assert(JSON.stringify(phraseParts('FARK ETMEK', 'tr')) === JSON.stringify(['fark', 'etmek']), 'phraseParts folds with language');
  assert(phraseParts('İstanbul', 'tr')[0] === 'istanbul', 'Turkish İ folds to plain i');
  const m2 = findPhraseMatches(tokenize('fark etmek istiyorum'), vocab([['Fark Etmek', 'tr']]), 'tr');
  assert(m2.get(0)?.word === 'Fark Etmek', 'saved-casing phrase matches lowercase text');
}

// ZWNJ: flat tokens split at U+200C (joinZwnj=false) rejoin for matching.
{
  const tokens = tokenize('من به نظر می‌رسد که');
  const m = findPhraseMatches(tokens, vocab([['به نظر می‌رسد', 'fa']]), 'fa');
  const run = Array.from(m.values())[0];
  assert(run?.word === 'به نظر می‌رسد', `ZWNJ phrase matches split tokens, got ${run?.word}`);
  // Covered original tokens: به(2) space(3) نظر(4) space(5) می(6) ZWNJ(7) رسد(8)
  assert(run.start === 2 && run.end === 8, `ZWNJ run spans original tokens 2..8, got ${run.start}..${run.end}`);
  assert(m.size === 7, `every original token of the joined run claimed, got ${m.size}`);
}

// ZWNJ in the chapter DOM: adjacent spans + intervening ZWNJ text node join,
// and applyPhraseMarks marks every underlying span.
{
  const el = document.createElement('div');
  el.innerHTML = wrapWordsInHtml('<p>به نظر می‌رسد امروز</p>');
  const tokens = collectDomTokens(el);
  const m = findPhraseMatches(tokens, vocab([['به نظر می‌رسد', 'fa']]), 'fa');
  assert(Array.from(m.values())[0]?.word === 'به نظر می‌رسد', 'chapter DOM ZWNJ phrase matches');
  const affected = applyPhraseMarks(el, vocab([['به نظر می‌رسد', 'fa']]), 'fa');
  const spans = el.querySelectorAll('span[data-word]');
  const marked = Array.from(spans).filter(s => s.dataset.phrase === 'به نظر می‌رسد');
  assert(marked.length === 4, `all four underlying spans marked (به نظر می رسد), got ${marked.length}`);
  assert(spans[4].dataset.phrase === undefined, 'word after the ZWNJ phrase is unmarked');
  assert(affected.size === 4, `affected set = the four phrase spans, got ${affected.size}`);
}

// Spanish NFC/NFD equivalence through folding.
{
  const m = findPhraseMatches(tokenize('ESTACIÓN central'), vocab([['estación central', 'es']]), 'es');
  assert(m.get(0)?.word === 'estación central', `NFC/NFD + case fold equal, got ${m.get(0)?.word}`);
}

console.log('ALL PHRASE ASSERTIONS PASSED ✅');
console.log(JSON.stringify({
  isPhraseChecks: ['vor allem', 'look up to'],
  flatMatch: 'vor allem @ tokens 2..4 (fuzzy, longest-match)',
  domMatch: 'inline <em> allowed, blocks/<br>/<img> block',
}, null, 2));
