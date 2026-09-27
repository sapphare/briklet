// Smoke test for the chapter-reader HTML pipeline: DOMPurify sanitization
// + word wrapping. Run: npm run test:chapter
// Uses jsdom as the DOM (DOMPurify's supported Node environment) so the
// REAL src/lib code runs unmodified.
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>');
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.DOMParser = dom.window.DOMParser;
globalThis.Node = dom.window.Node;
globalThis.Element = dom.window.Element;

const { sanitizeHtml } = await import('../src/lib/sanitize.ts');
const { wrapWordsInHtml } = await import('../src/lib/chapterHtml.ts');

import { assert } from './test-helpers.mjs';

// --- Sanitization -----------------------------------------------------------

const dirty = [
  '<p>Hello <b>world</b> <em>italic</em></p>',
  '<script>alert(1)</script>',
  '<img src="evil.png" alt="a cute cat"/>',
  '<p data-x="1" onclick="steal()">Data attr &amp; inline handler</p>',
  '<a href="javascript:alert(2)">bad link</a>',
  '<iframe src="https://evil.example"></iframe>',
  '<img src="https://evil.example/remote.jpg" alt="remote pic"/>',
  '<img src="data:image/svg+xml;utf8,<svg onload=alert(1)></svg>" alt="svg trap"/>',
  '<img src="data:image/png;base64,iVBORw0KGgo" alt="inline pic" class="evil" style="position:fixed" onclick="hack()"/>',
  '<p>Un texte français avec des accents — très <b>beau</b>.</p>',
].join('');

const clean = sanitizeHtml(dirty);
assert(!clean.includes('<script'), 'script tags removed');
assert(!clean.includes('onclick'), 'inline event handlers removed');
assert(!clean.includes('data-x'), 'data attributes stripped');
assert(!clean.includes('javascript:'), 'javascript: hrefs stripped');
assert(!clean.includes('<iframe'), 'iframe removed');
assert(clean.includes('<b>world</b>'), 'inline <b> formatting kept');
assert(clean.includes('<em>italic</em>'), 'inline <em> formatting kept');
assert(clean.includes('Un texte français'), 'accents/unicode text preserved');

// --- Image policy -----------------------------------------------------------

assert(clean.includes('[a cute cat]'), 'relative img src degrades to alt placeholder text');
assert(!clean.includes('evil.png'), 'relative img src is not kept');
assert(clean.includes('[remote pic]'), 'remote https img degrades to alt placeholder text');
assert(!clean.includes('remote.jpg'), 'remote img src is not hotlinked');
assert(clean.includes('[svg trap]'), 'non-base64 data: URL (svg+xml) degrades to alt placeholder');
assert(!clean.includes('<svg') && !clean.includes('data:image/svg'), 'no raw svg markup or svg data URL survives');
assert(clean.includes('<img src="data:image/png;base64,iVBORw0KGgo" alt="inline pic"'),
  `inline base64 raster img is preserved, got: ${clean}`);
assert(!clean.includes('class="evil"') && !clean.includes('position:fixed'), 'class/style stripped from inline img');

// width/height clamped, junk values dropped
const clamped = sanitizeHtml('<img src="data:image/png;base64,iVBORw0KGgo" width="999999" height="abc" alt="c"/>');
assert(clamped.includes('width="2000"'), `width clamped to 2000, got: ${clamped}`);
assert(!clamped.includes('height='), 'non-numeric height dropped');

// --- Word wrapping ----------------------------------------------------------

// --- Word wrapping ----------------------------------------------------------

const wrapped = wrapWordsInHtml('<p>Le <em>réveil</em> est facile !</p><p>Bonjour 123 &amp; au revoir.</p>');
const doc = new DOMParser().parseFromString(wrapped, 'text/html');
const spans = doc.querySelectorAll('span[data-word]');
const words = Array.from(spans).map(s => s.dataset.word);
assert(spans.length === 7, `expected 7 word spans, got ${spans.length}: [${words.join(', ')}]`);
assert(words[0] === 'le' && words[1] === 'réveil', 'first words wrapped + lowercased');
assert(words.includes('bonjour') && words.includes('revoir'), 'all words wrapped across block boundaries');
assert(wrapped.includes('<em>'), 'inline em preserved through wrapping');
assert(wrapped.includes('123'), 'digits kept as plain text (not word spans)');
assert(wrapped.includes('!'), 'punctuation kept');
assert(wrapped.includes('&amp;'), 'entities preserved');
assert(wrapped.includes('class="reader-word"'), 'word spans carry reader-word class');

// data-display keeps original case
const first = spans[0];
assert(first.dataset.display === 'Le', `data-display preserves case, got "${first.dataset.display}"`);

// --- Full pipeline: sanitize -> wrap (as the reader does) -------------------

const bookHtml = '<h2>Chapitre Deux</h2><p>Mon style est <b>clinquant</b>.</p><img src="x" alt="illustration"/><p>Suite.</p>';
const rendered = wrapWordsInHtml(sanitizeHtml(bookHtml));
assert(rendered.includes('data-word="clinquant"'), 'sanitized+filtered html wraps words');
assert(rendered.includes('data-word="illustration"'), 'img alt flows through sanitize into the wrapped output');
assert(rendered.includes('<h2>') && rendered.includes('data-word="chapitre"'), 'h2 preserved by sanitizer and its text word-wrapped');

// data: images survive the FULL pipeline (sanitize -> word wrap) untouched
const withImage = wrapWordsInHtml(sanitizeHtml('<p>Début.</p><img src="data:image/jpeg;base64,/9j/4AAQ" alt="photo" width="300"/><p>Fin.</p>'));
assert(withImage.includes('<img src="data:image/jpeg;base64,/9j/4AAQ" alt="photo" width="300"'),
  `data: img survives wrap pipeline intact, got: ${withImage}`);
assert(withImage.includes('data-word="début"') && withImage.includes('data-word="fin"'), 'text around the image still word-wrapped');

console.log('ALL CHAPTER PIPELINE ASSERTIONS PASSED ✅');
console.log(JSON.stringify({
  sanitized: clean.slice(0, 120),
  wordSpanCount: spans.length,
  sampleWords: words.slice(0, 8),
}, null, 2));
