// Unit tests for the shared in-text search engine (src/lib/search.ts).
// Run: node scripts/test-search.mjs
import { assert } from './test-helpers.mjs';
import { findMatches, spansFromText } from '../src/lib/search.ts';

// Build a span list from words (indices 0..n-1), like the token reader's
// word runs. Non-word separators are implied (the engine joins with spaces).
const spans = words => words.map((w, i) => ({ text: w, index: i }));
const range = m => m.map(x => [x.lo, x.hi]);

// --- basics ---
assert(range(findMatches('wind', spans(['The', 'North', 'Wind', 'and', 'the', 'Sun']))).length === 1, 'single word found');
assert(range(findMatches('wind', spans(['The', 'North', 'Wind', 'and', 'the', 'Sun'])))[0][0] === 2, 'match index is the word position');

// --- case-insensitivity ---
assert(range(findMatches('the', spans(['The', 'North', 'Wind', 'and', 'the', 'Sun']))).length === 2, 'case-insensitive matches both the/The');

// --- multi-word query crossing span boundaries ---
const multi = range(findMatches('north wind', spans(['The', 'North', 'Wind', 'and', 'the', 'Sun'])));
assert(multi.length === 1 && multi[0][0] === 1 && multi[0][1] === 2, 'multi-word query spans two tokens');

// --- no partial-word matches ---
assert(findMatches('cat', spans(['cathedral', 'cat', 'scatter'])).length === 1, 'substring inside a word is not a match');

// --- leading/trailing whitespace ignored ---
assert(findMatches('  wind  ', spans(['The', 'North', 'Wind'])).length === 1, 'whitespace around query trimmed');

// --- non-word spans (punctuation) are excluded by the caller ---
// The engine receives only word spans; a comma sits BETWEEN them as a
// non-word token, so "North" and "wind" are adjacent in the haystack.
assert(findMatches('north wind', spans(['The', 'North', 'wind', 'sun'])).length === 1, 'word-boundary crossing still matches with punctuation excluded');

// --- match text preserves original case ---
const m = findMatches('north wind', spans(['The', 'North', 'Wind', 'and', 'the', 'Sun']));
assert(m[0].text === 'North Wind', `match text keeps original case (got "${m[0].text}")`);

// --- empty / whitespace-only query returns nothing ---
assert(findMatches('', spans(['a', 'b'])).length === 0, 'empty query → no matches');
assert(findMatches('   ', spans(['a', 'b'])).length === 0, 'whitespace query → no matches');

// --- query longer than any text → nothing ---
assert(findMatches('a b c d e', spans(['a', 'b'])).length === 0, 'query longer than the text → no matches');

// --- repeated matches advance correctly ---
assert(range(findMatches('la', spans(['la', 'la', 'la']))).length === 3, 'repeated matches all found');

// --- RTL/unicode text ---
const fa = range(findMatches('سلام', spans(['سلام', 'دنیا', 'این', 'یک', 'متن', 'فارسی', 'است'])));
assert(fa.length === 1 && fa[0][0] === 0, 'unicode (Persian) word matches');

// --- phrase across many tokens ---
const long = range(findMatches('a b c', spans(['a', 'b', 'c', 'd'])));
assert(long.length === 1 && long[0][0] === 0 && long[0][1] === 2, 'three-token phrase match range');

// --- non-adjacent tokens don\'t match ---
assert(findMatches('a c', spans(['a', 'b', 'c'])).length === 0, 'query with missing word in between → no match');

// --- spansFromText: tokenizes plain text exactly like the wrapped DOM ---
// The chapter reader builds its cross-chapter index by tokenizing each
// chapter's plain text; the token stream must match what the mounted DOM's
// span[data-word] elements produce (one token per letter/mark run, in order).
const t1 = spansFromText('The North Wind and the Sun.');
assert(t1.length === 6, `plain text → one token per word (got ${t1.length})`);
assert(t1.map(s => s.text).join(' ') === 'The North Wind and the Sun', 'token texts keep original case, punctuation dropped');
assert(t1[0].index === 0 && t1[5].index === 5, 'indices are sequential');

// --- spansFromText: multi-word query spans the SAME range as findMatches ---
// Feeding the tokenizer's output straight into findMatches must behave like
// the DOM path: ranges align with the token stream.
const t2 = spansFromText('“Hello, world!” she said.');
const m2 = findMatches('hello world', t2);
assert(m2.length === 1 && m2[0].lo === 0 && m2[0].hi === 1, 'quoted text: punctuation excluded, range aligns');
assert(m2[0].text === 'Hello world', `match text joins the token texts (got "${m2[0].text}")`);

// --- spansFromText: matches inside one chapter stay within that chapter ---
const t3 = spansFromText('a b c');
assert(findMatches('a', t3).length === 1, 'single-token chapter search');

console.log('ALL SEARCH ASSERTIONS PASSED ✅');
