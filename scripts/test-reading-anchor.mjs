// Unit tests for stable reading anchors (src/lib/readingAnchor.ts).
// jsdom has no layout engine, so element rects are stubbed — the point here is
// the offset math and the "which word is at the top" scan, not real rendering.
// Run: node scripts/test-reading-anchor.mjs
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>');
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.Node = dom.window.Node;
globalThis.NodeFilter = dom.window.NodeFilter;

const {
  firstVisibleWordElement,
  textOffsetOf,
  elementAtTextOffset,
  scrollElementToTop,
} = await import('../src/lib/readingAnchor.ts');

import { assert } from './test-helpers.mjs';

/** Give an element a fake layout rect (jsdom reports all zeros otherwise). */
const rect = (el, top, bottom) => {
  el.getBoundingClientRect = () => ({
    top, bottom, left: 0, right: 10, width: 10, height: bottom - top, x: 0, y: top,
  });
  return el;
};

// --- character offsets ------------------------------------------------------

const container = document.createElement('div');
// Deliberately mixed markup: text outside spans, nested formatting inside one.
container.innerHTML =
  'Alpha <span data-word="beta">beta</span> <b>x</b> <span data-word="gamma">ga<i>m</i>ma</span> tail';
const spans = [...container.querySelectorAll('span[data-word]')];
assert(spans.length === 2, 'two word spans');

const beta = spans[0];
const gamma = spans[1];

// Offsets are counted over ALL text nodes in render order:
// "Alpha " (6) + "beta" (4) + " " (1) + "x" (1) + " " (1) = 13.
const betaOffset = textOffsetOf(container, beta);
const gammaOffset = textOffsetOf(container, gamma);
assert(betaOffset === 6, `beta starts at offset 6 (got ${betaOffset})`);
assert(gammaOffset === 13, `gamma starts at offset 13 (got ${gammaOffset})`);
assert(betaOffset < gammaOffset, 'offsets are ascending in document order');

// Round-trip: offset → element → offset.
assert(elementAtTextOffset(container, betaOffset, 'span[data-word]') === beta, 'offset maps back to beta');
assert(elementAtTextOffset(container, gammaOffset, 'span[data-word]') === gamma, 'offset maps back to gamma');
// The middle of a nested span still resolves to the enclosing word span.
assert(elementAtTextOffset(container, gammaOffset + 2, 'span[data-word]') === gamma, 'inner offset resolves to the word');
// Text outside any word span (the " tail" tail) has no word element.
assert(elementAtTextOffset(container, container.textContent.length - 1, 'span[data-word]') === null, 'trailing text has no word');
// An offset past the end is safely null.
assert(elementAtTextOffset(container, 9999, 'span[data-word]') === null, 'out-of-range offset → null');

// --- "which word is at the top of the scroller" ------------------------------

const scroller = document.createElement('div');
scroller.appendChild(container);
// Three stacked word spans, 20px tall each. The scroller is a fixed viewport
// (top 0); scrolling moves the WORDS up through it, exactly like the browser.
const stacked = document.createElement('div');
stacked.innerHTML = '<span data-word="a">a</span><span data-word="b">b</span><span data-word="c">c</span>';
const words = [...stacked.querySelectorAll('span[data-word]')];
const placeWords = (scrollTop) =>
  words.forEach((w, i) => rect(w, i * 20 - scrollTop, i * 20 + 20 - scrollTop));
scroller.appendChild(stacked);

rect(container, 0, 60);
rect(scroller, 0, 200);

// Nothing scrolled: the first word is at the top.
placeWords(0);
assert(firstVisibleWordElement(scroller, stacked, 'span[data-word]') === words[0], 'top of the text → first word');

// Scrolled 30px: the first word's bottom (−10) is above the viewport top, so
// the word at the top is the second one.
placeWords(30);
assert(firstVisibleWordElement(scroller, stacked, 'span[data-word]') === words[1], 'scrolled 30px → second word');

// Scrolled past the end: clamp to the last word instead of returning nothing.
placeWords(10_000);
assert(firstVisibleWordElement(scroller, stacked, 'span[data-word]') === words[2], 'scrolled past the end → last word');

// No words at all is not an error.
const empty = document.createElement('div');
rect(empty, 0, 10);
assert(firstVisibleWordElement(scroller, empty, 'span[data-word]') === null, 'no word elements → null');

// --- restoring: scroll a word to the top ------------------------------------

const target = document.createElement('span');
rect(target, 240, 260); // 240px down the page
const view = document.createElement('div');
rect(view, 40, 640); // viewport starts at 40px
view.scrollTop = 0;

scrollElementToTop(view, target);
assert(view.scrollTop === 200, `word scrolled from 240px to a 40px viewport top (−200) (got ${view.scrollTop})`);

// Already at the top: no movement.
const atTop = document.createElement('span');
rect(atTop, 40, 60);
view.scrollTop = 0;
scrollElementToTop(view, atTop);
assert(view.scrollTop === 0, 'a word already at the top needs no scroll');

// Scrolling back UP from below (negative delta is allowed).
const above = document.createElement('span');
rect(above, 20, 40);
view.scrollTop = 500;
scrollElementToTop(view, above);
assert(view.scrollTop === 480, `scrolling up adjusts by the negative delta (got ${view.scrollTop})`);

console.log('ALL READING ANCHOR ASSERTIONS PASSED ✅');
