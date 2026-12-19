// BRK-01 reading-selection unit suite (RECONCILED D1/D2, Gates A-G01–A-G04):
// reducer/bounds/block clamp, expression normalization + caps + keys,
// single-entry save, and jsdom visible-text extraction hardening.
// Run: npm run test:reader-selection
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>');
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.DOMParser = dom.window.DOMParser;
globalThis.Node = dom.window.Node;
globalThis.NodeFilter = dom.window.NodeFilter;
globalThis.Element = dom.window.Element;

const {
  selectionReducer, selectionBounds, selectionBlockBounds, clampOrdinalToBlock,
  buildRunGroups, spanRangeForRuns,
  expressionFromPassage, normalizeExpressionForSave, capUsageContext, capAiPassage,
  isValidExpression, isForbiddenExpression, expressionSaveKey, expressionMatchKey,
  extractExpressionText, EXPRESSION_MAX_CHARS, USAGE_CONTEXT_MAX_CHARS, AI_PASSAGE_MAX_CHARS,
} = await import('../src/lib/readerSelection.ts');
const { visibleTextBetweenWords, visibleTextFromRange } = await import('../src/lib/selectionText.ts');
const { wrapWordsInHtml } = await import('../src/lib/chapterHtml.ts');
const { sanitizeHtml } = await import('../src/lib/sanitize.ts');
const { applySaveWord } = await import('../src/lib/vocab.ts');
const { foldForLookup } = await import('../src/lib/fold.ts');

import { assert } from './test-helpers.mjs';

// --- Reducer / bounds ---------------------------------------------------------

{
  let s = selectionReducer(null, { type: 'start', ordinal: 2 });
  assert(s.anchorOrdinal === 2 && s.focusOrdinal === 2, 'start seeds a one-run selection');
  s = selectionReducer(s, { type: 'extend', ordinal: 4 });
  let b = selectionBounds(s);
  assert(b.lo === 2 && b.hi === 4, 'extend moves focus from the fixed anchor');
  s = selectionReducer(s, { type: 'tap', ordinal: 0 });
  b = selectionBounds(s);
  assert(b.lo === 0 && b.hi === 4, 'tap before lo pulls the start down');
  const same = selectionReducer(s, { type: 'tap', ordinal: 2 });
  assert(selectionBounds(same).lo === 0 && selectionBounds(same).hi === 4, 'tap inside the range is a no-op');
  s = selectionReducer(s, { type: 'tap', ordinal: 7 });
  b = selectionBounds(s);
  assert(b.lo === 0 && b.hi === 7, 'tap after hi pushes the end up');
  assert(selectionReducer(s, { type: 'clear' }) === null, 'clear empties the selection');
  assert(selectionReducer(null, { type: 'extend', ordinal: 1 }) === null, 'extend without selection stays empty');
}
{
  // Handle drags cannot cross: dragging start past the end collapses to hi.
  const s = { anchorOrdinal: 1, focusOrdinal: 3 };
  const collapsed = selectionReducer(s, { type: 'dragHandle', end: 'start', ordinal: 9 });
  const b = selectionBounds(collapsed);
  assert(b.lo === 3 && b.hi === 3, `start handle past end collapses to one run, got ${b.lo}..${b.hi}`);
  const grown = selectionReducer(s, { type: 'dragHandle', end: 'end', ordinal: 0 });
  const b2 = selectionBounds(grown);
  assert(b2.lo === 1 && b2.hi === 1, 'end handle before start collapses to lo run');
}

// --- Block clamping -----------------------------------------------------------

{
  const keys = ['a', 'a', 'b', 'b', 'b'];
  assert(JSON.stringify(selectionBlockBounds(keys, 0)) === JSON.stringify({ lo: 0, hi: 1 }), 'block bounds at edge');
  assert(JSON.stringify(selectionBlockBounds(keys, 3)) === JSON.stringify({ lo: 2, hi: 4 }), 'block bounds mid-document');
  assert(clampOrdinalToBlock(keys, 0, 4) === 1, 'extension clamps to the anchor block end');
  assert(clampOrdinalToBlock(keys, 4, 0) === 2, 'extension clamps to the anchor block start');
}

// --- Run grouping (saved phrases are one unit) --------------------------------

{
  const mk = (phrase) => {
    const el = document.createElement('span');
    if (phrase) el.dataset.phrase = phrase;
    return el;
  };
  const spans = [mk(), mk('vor allem'), mk('vor allem'), mk(), mk('vor allem')];
  const groups = buildRunGroups(spans);
  assert(groups.length === 4, `consecutive same-phrase spans group as one run, got ${groups.length}`);
  assert(groups[1].length === 2, 'the saved-phrase pair is a single run');
  const range = spanRangeForRuns(groups, 1, 2);
  assert(range.startSpan === 1 && range.endSpan === 3, `span range for runs 1..2, got ${range.startSpan}..${range.endSpan}`);
}

// --- Normalization: the five acceptance expressions + mixed direction ---------

{
  assert(expressionFromPassage('de acuerdo') === 'de acuerdo', 'es acceptance');
  assert(expressionFromPassage('¿de acuerdo?') === 'de acuerdo', 'outer Spanish punctuation stripped');
  assert(expressionFromPassage('de acuerdo.') === 'de acuerdo', 'trailing period stripped');
  assert(expressionFromPassage('auf jeden Fall') === 'auf jeden Fall', 'de acceptance keeps display case');
  assert(expressionFromPassage('take into account') === 'take into account', 'en acceptance');
  const fa = expressionFromPassage('به نظر می‌رسد');
  assert(fa === 'به نظر می‌رسد' && fa.includes('\u200C'), 'fa acceptance preserves ZWNJ byte-exact');
  assert(expressionFromPassage('fark etmek') === 'fark etmek', 'tr acceptance');
  const mixed = expressionFromPassage('Python و JavaScript');
  assert(mixed === 'Python و JavaScript', `mixed-direction order preserved, got ${mixed}`);
  assert(expressionFromPassage('  take    into\n\naccount  ') === 'take into account', 'whitespace collapsed + trimmed');
  assert(expressionFromPassage('“take into account.”') === 'take into account', 'outer quotes stripped');
  assert(expressionFromPassage("c'est-à-dire") === "c'est-à-dire", 'internal apostrophe/hyphen kept');
  assert(normalizeExpressionForSave('…von allem!') === 'von allem', 'normalizeForSave shares the pipeline');
  assert(expressionFromPassage('de\u00A0acuerdo') === 'de acuerdo', 'NBSP becomes a plain space');
  // F-7 (BRK01-03): C0/C1 control characters are stripped before saving.
  const esc = expressionFromPassage('hello\u001B[31mworld\u0007');
  assert(esc === 'hello[31mworld', `C0 controls stripped, got ${JSON.stringify(esc)}`);
  assert(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/.test(esc), 'no C0/C1 controls survive expressionFromPassage');
  const c1 = normalizeExpressionForSave('\u0085de\u009B acuerdo\u009F');
  assert(c1 === 'de acuerdo', `C1 controls stripped, got ${JSON.stringify(c1)}`);
  assert(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/.test(c1), 'no C0/C1 controls survive normalizeExpressionForSave');
  assert(expressionFromPassage('take\tinto\naccount\r!') === 'take into account', 'tab/newline/CR stay whitespace separators');
}

// --- Caps, validity, forbidden keys, keys, folding -----------------------------

{
  const long = 'word '.repeat(4000); // 20k chars
  const expr = expressionFromPassage(long);
  assert(expr.length <= EXPRESSION_MAX_CHARS && expr.length > 0, `expression capped at ${EXPRESSION_MAX_CHARS}, got ${expr.length}`);
  assert(!expr.endsWith(' '), 'cap trims at a word boundary');
  assert(capUsageContext('x'.repeat(2000)).length <= USAGE_CONTEXT_MAX_CHARS, 'usage context capped at 300');
  assert(capAiPassage('y '.repeat(2000)).length <= AI_PASSAGE_MAX_CHARS, 'AI passage capped at 700');

  assert(isValidExpression('de acuerdo'), 'letters are a valid expression');
  assert(!isValidExpression('   '), 'whitespace-only rejected');
  assert(!isValidExpression('?!…'), 'punctuation-only rejected');
  assert(!isValidExpression(''), 'empty rejected');

  for (const bad of ['__proto__', 'constructor', 'prototype', ' Constructor ']) {
    assert(isForbiddenExpression(bad, 'en'), `'${bad}' is a forbidden expression key`);
  }
  assert(isForbiddenExpression('de acuerdo', '__proto__'), 'forbidden language rejected');
  assert(!isForbiddenExpression('de acuerdo', 'es'), 'ordinary multi-word expression allowed');
  assert(Object.prototype.polluted === undefined, 'Object.prototype untouched by forbidden checks');

  assert(expressionSaveKey('Auf jeden Fall', 'de') === 'auf jeden fall_de', 'legacy save key lowercases');
  assert(expressionSaveKey('به نظر می‌رسد', 'fa') === 'به نظر می‌رسد_fa', 'save key keeps ZWNJ');
  assert(expressionMatchKey('FARK ETMEK', 'tr') === expressionMatchKey('fark etmek', 'tr'), 'Turkish case folds equal');
  assert(expressionMatchKey('I', 'tr') === 'ı', 'Turkish dotless ı preserved by match key');
  assert(expressionMatchKey('İSTANBUL', 'tr') === 'istanbul', 'Turkish İ folds to i (combining dot stripped)');
  assert(expressionMatchKey('ESTACIÓN', 'es') === expressionMatchKey('estacio\u0301n', 'es'), 'Spanish NFC/NFD fold equal');
  assert(foldForLookup('De Acuerdo', 'es') === 'de acuerdo', 'foldForLookup smoke');
}

// --- Single-entry save: zero component words ----------------------------------

{
  const expr = expressionFromPassage('de acuerdo');
  const next = applySaveWord({}, expr, 'es', { translation: 'to agree', status: 'new' });
  const keys = Object.keys(next);
  assert(keys.length === 1, `exactly one entry created, got ${keys.join(',')}`);
  assert(keys[0] === expressionSaveKey(expr, 'es'), 'saved under the legacy expression key');
  assert(!Object.prototype.hasOwnProperty.call(next, 'de_es'), 'component word de not created');
  assert(!Object.prototype.hasOwnProperty.call(next, 'acuerdo_es'), 'component word acuerdo not created');
}

// --- Visible extraction hardening (Gate A-G02) ---------------------------------

const proseHtml =
  '<p><span data-word>vor</span> <span style="display:none">GEHEIM</span>' +
  '<span aria-hidden="true">HIDDEN</span><script>var leak="SCRIPTLEAK";</script>' +
  '<style>.x{color:red}</style><span data-word>allem</span></p>';

{
  const container = document.createElement('div');
  container.innerHTML = proseHtml;
  document.body.appendChild(container);
  const spans = container.querySelectorAll('span[data-word]');
  const text = visibleTextBetweenWords(spans[0], spans[1]);
  assert(text === 'vor allem', `hidden/aria/script/style excluded, got "${text}"`);
  assert(!text.includes('GEHEIM') && !text.includes('SCRIPTLEAK'), 'no leaked hidden or script text');
  assert(extractExpressionText(spans[0], spans[1]) === text, 'extractExpressionText wraps the same walker');
  document.body.removeChild(container);
}

{
  const container = document.createElement('div');
  container.innerHTML = proseHtml;
  document.body.appendChild(container);
  const spans = container.querySelectorAll('span[data-word]');

  // In-prose range: same filtered text as the word-range path.
  const range = document.createRange();
  range.setStart(spans[0].firstChild, 0);
  range.setEnd(spans[1].firstChild, spans[1].firstChild.textContent.length);
  const fromRange = visibleTextFromRange(range, container);
  assert(fromRange === 'vor allem', `native range extraction filtered, got "${fromRange}"`);

  // Endpoint outside the prose container → rejected.
  const outside = document.createElement('div');
  outside.innerHTML = '<span>outside</span>';
  document.body.appendChild(outside);
  const bad = document.createRange();
  bad.setStart(outside.querySelector('span').firstChild, 0);
  bad.setEnd(spans[1].firstChild, spans[1].firstChild.textContent.length);
  assert(visibleTextFromRange(bad, container) === '', 'endpoint outside prose yields empty');

  // Collapsed range → rejected.
  const collapsed = document.createRange();
  collapsed.setStart(spans[0].firstChild, 1);
  collapsed.collapse(true);
  assert(visibleTextFromRange(collapsed, container) === '', 'collapsed range yields empty');

  // Hidden-only range → no visible text.
  const hiddenSpan = container.querySelector('span[style]');
  const hiddenRange = document.createRange();
  hiddenRange.selectNodeContents(hiddenSpan);
  assert(visibleTextFromRange(hiddenRange, container) === '', 'hidden-only range yields empty');
  document.body.removeChild(container);
  document.body.removeChild(outside);
}

// --- F-1 (A-G02): text-node shortcut hidden-ancestor bypass -------------------

{
  const fixtures = [
    ['aria-hidden', '<span aria-hidden="true">SECRET-ARIA</span>', 'span'],
    ['hidden attr', '<span hidden="">SECRET-HIDDEN</span>', 'span'],
    ['display:none', '<span style="display:none">SECRET-DISPLAY</span>', 'span'],
    ['visibility:hidden', '<span style="visibility:hidden">SECRET-VIS</span>', 'span'],
    ['script', '<script>var SECRET_SCRIPT="x";</script>', 'script'],
    ['style', '<style>.SECRET_STYLE{color:red}</style>', 'style'],
  ];
  for (const [label, html, selector] of fixtures) {
    const host = document.createElement('div');
    host.innerHTML = `<p>start ${html} end</p>`;
    const prose = host.querySelector('p');
    document.body.appendChild(host);
    const hiddenEl = prose.querySelector(selector);
    const textNode = hiddenEl?.firstChild;
    assert(!!textNode && textNode.nodeType === Node.TEXT_NODE, `${label}: fixture has a text node`);
    const full = document.createRange();
    full.setStart(textNode, 0);
    full.setEnd(textNode, textNode.textContent.length);
    assert(visibleTextFromRange(full, prose) === '', `text-node range inside ${label} yields empty`);
    const sliced = document.createRange();
    sliced.setStart(textNode, 1);
    sliced.setEnd(textNode, textNode.textContent.length - 1);
    assert(visibleTextFromRange(sliced, prose) === '', `sliced text-node range inside ${label} yields empty`);
    document.body.removeChild(host);
  }
}

{
  // Real import pipeline (sanitizeHtml -> wrapWordsInHtml): a single hidden
  // word span and a multi-word range inside a hidden parent both yield ''.
  const raw = '<p>start <span aria-hidden="true">Geheim</span> <span hidden="">Spoiler</span> '
    + '<span style="display:none">Versteckt</span> <span style="visibility:hidden">Unsichtbar</span> end</p>';
  const clean = sanitizeHtml(raw);
  const wrapped = wrapWordsInHtml(clean);
  const container = document.createElement('div');
  container.innerHTML = wrapped;
  document.body.appendChild(container);
  const hiddenSelectors = [
    'span[aria-hidden="true"] span[data-word]',
    'span[hidden] span[data-word]',
    'span[style*="display:none"] span[data-word]',
    'span[style*="visibility:hidden"] span[data-word]',
  ];
  hiddenSelectors.forEach((selector, i) => {
    const span = container.querySelector(selector);
    assert(!!span, `hidden word span ${i} survives sanitize+wrap for the fixture`);
    const single = visibleTextBetweenWords(span, span);
    assert(single === '', `visibleTextBetweenWords(hiddenSpan, hiddenSpan) yields empty for ${selector}, got "${single}"`);
  });
  document.body.removeChild(container);

  const hiddenParentHtml = wrapWordsInHtml(
    sanitizeHtml('<div aria-hidden="true"><h1>Geheim</h1><h2>Spoiler</h2></div><div style="display:none"><p>Versteckt</p><p>Unsichtbar</p></div>'),
  );
  const parentHost = document.createElement('div');
  parentHost.innerHTML = hiddenParentHtml;
  document.body.appendChild(parentHost);
  const headings = parentHost.querySelectorAll('div[aria-hidden="true"] span[data-word]');
  assert(headings.length >= 2, 'hidden parent has wrapped word spans');
  assert(
    visibleTextBetweenWords(headings[0], headings[headings.length - 1]) === '',
    'multi-word visibleTextBetweenWords(h1, h2) inside aria-hidden parent yields empty',
  );
  const displayNoneWords = parentHost.querySelectorAll('div[style*="display:none"] span[data-word]');
  assert(displayNoneWords.length >= 2, 'display:none parent has wrapped word spans');
  assert(
    visibleTextBetweenWords(displayNoneWords[0], displayNoneWords[displayNoneWords.length - 1]) === '',
    'multi-word selection inside display:none parent yields empty',
  );
  document.body.removeChild(parentHost);
}

{
  // Mixed visible + hidden range still returns only visible prose.
  const container = document.createElement('div');
  container.innerHTML = wrapWordsInHtml(
    sanitizeHtml('<p>start <span aria-hidden="true">Geheim</span> <span style="display:none">Versteckt</span> end</p>'),
  );
  document.body.appendChild(container);
  const spans = container.querySelectorAll('span[data-word]');
  const first = spans[0];
  const last = spans[spans.length - 1];
  const mixedWords = visibleTextBetweenWords(first, last);
  assert(mixedWords === 'start end', `mixed word range keeps only visible prose, got "${mixedWords}"`);
  const mixedRange = document.createRange();
  mixedRange.setStart(first.firstChild, 0);
  mixedRange.setEnd(last.firstChild, last.firstChild.textContent.length);
  const mixedNative = visibleTextFromRange(mixedRange, container);
  assert(mixedNative === 'start end', `mixed native range keeps only visible prose, got "${mixedNative}"`);
  assert(!mixedWords.includes('Geheim') && !mixedWords.includes('Versteckt'), 'mixed range leaks no hidden text');
  document.body.removeChild(container);
}

// --- Copy Mode fidelity: white-space: pre-wrap paragraph breaks preserved ---

{
  // Flat-reader shape (ReadingView whitespace-pre-wrap runs): authored
  // \n\n paragraph + single \n line breaks live inside text runs with NO
  // block elements, so they must survive extraction verbatim (only
  // horizontal whitespace collapses). Multi-span native range.
  const container = document.createElement('div');
  container.innerHTML =
    '<span>story0   one\ttwo</span>' +
    '<span style="white-space: pre-wrap">\n\n</span>' +
    '<span>story1 one</span>' +
    '<span style="white-space: pre-wrap">\n</span>' +
    '<span>story2 end</span>';
  document.body.appendChild(container);
  const spans = container.querySelectorAll('span');
  const range = document.createRange();
  range.setStart(spans[0].firstChild, 0);
  range.setEnd(spans[4].firstChild, spans[4].firstChild.textContent.length);
  const text = visibleTextFromRange(range, container);
  assert(
    text === 'story0 one two\n\nstory1 one\nstory2 end',
    `pre-wrap multi-span range preserves \\n\\n and \\n breaks, got ${JSON.stringify(text)}`,
  );
  document.body.removeChild(container);
}

{
  // Single-text-node range inside a pre-wrap box: the shortcut path must
  // preserve \n\n exactly like the walker path.
  const container = document.createElement('div');
  container.style.whiteSpace = 'pre-wrap';
  container.innerHTML = '<span>first para\n\nsecond para\nthird line</span>';
  document.body.appendChild(container);
  const textNode = container.querySelector('span').firstChild;
  const range = document.createRange();
  range.setStart(textNode, 0);
  range.setEnd(textNode, textNode.textContent.length);
  const text = visibleTextFromRange(range, container);
  assert(text === 'first para\n\nsecond para\nthird line', `pre-wrap single-text-node range preserves breaks, got ${JSON.stringify(text)}`);
  // Sliced range (mid-text-node endpoints) keeps the internal break too.
  const sliced = document.createRange();
  sliced.setStart(textNode, 6);
  sliced.setEnd(textNode, textNode.textContent.length);
  const slicedText = visibleTextFromRange(sliced, container);
  assert(slicedText === 'para\n\nsecond para\nthird line', `pre-wrap sliced range preserves breaks, got ${JSON.stringify(slicedText)}`);
  document.body.removeChild(container);
}

{
  // white-space: normal HTML: indented source newlines still collapse to
  // single spaces (no stray breaks injected into chapter prose).
  const container = document.createElement('div');
  container.innerHTML = '<p>\n    <span>vor</span>\n    <span>allem</span>\n  </p>';
  document.body.appendChild(container);
  const spans = container.querySelectorAll('span');
  const range = document.createRange();
  range.setStart(spans[0].firstChild, 0);
  range.setEnd(spans[1].firstChild, spans[1].firstChild.textContent.length);
  const text = visibleTextFromRange(range, container);
  assert(text === 'vor allem', `normal white-space indentation collapses to one space, got ${JSON.stringify(text)}`);
  // Single text node under normal white-space: \n\n collapses to a space.
  const para = document.createElement('p');
  para.textContent = 'alpha\n\nbeta';
  container.appendChild(para);
  const single = document.createRange();
  single.setStart(para.firstChild, 0);
  single.setEnd(para.firstChild, para.firstChild.textContent.length);
  assert(visibleTextFromRange(single, container) === 'alpha beta', 'normal single-text-node breaks collapse to a space');
  document.body.removeChild(container);
}

{
  // Gate A-G02 inside a pre-wrap container: hidden / aria-hidden /
  // display:none / script subtrees stay excluded, visible breaks survive.
  const container = document.createElement('div');
  container.style.whiteSpace = 'pre-wrap';
  container.innerHTML =
    '<span>visible start</span>' +
    '<span aria-hidden="true">SECRET-ARIA</span>' +
    '<span style="display:none">SECRET-DISPLAY</span>' +
    '<span hidden="">SECRET-HIDDENATTR</span>' +
    '<script>var SECRET_SCRIPT="x";</script>' +
    '<span style="white-space: pre-wrap">\n\n</span>' +
    '<span>visible end</span>';
  document.body.appendChild(container);
  const spans = container.querySelectorAll('span');
  const firstSpan = spans[0];
  const lastSpan = spans[spans.length - 1];
  const range = document.createRange();
  range.setStart(firstSpan.firstChild, 0);
  range.setEnd(lastSpan.firstChild, lastSpan.firstChild.textContent.length);
  const text = visibleTextFromRange(range, container);
  assert(text === 'visible start\n\nvisible end', `pre-wrap range keeps visible breaks only, got ${JSON.stringify(text)}`);
  assert(!text.includes('SECRET'), 'no hidden/script text leaks from a pre-wrap range');
  // Single-text-node range inside the aria-hidden descendant stays '' even
  // though its box preserves line breaks.
  const hiddenText = container.querySelector('span[aria-hidden="true"]').firstChild;
  const hiddenRange = document.createRange();
  hiddenRange.setStart(hiddenText, 0);
  hiddenRange.setEnd(hiddenText, hiddenText.textContent.length);
  assert(visibleTextFromRange(hiddenRange, container) === '', 'text-node range inside aria-hidden pre-wrap descendant yields empty');
  document.body.removeChild(container);
}

// --- F-3 (A-G05): autoTranslateOnOpen wiring audit ----------------------------

{
  const readers = [
    ['ReadingView', '../src/views/ReadingView.tsx'],
    ['ChapterReader', '../src/components/ChapterReader.tsx'],
  ];
  for (const [label, rel] of readers) {
    const src = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert(
      (src.match(/setAutoTranslateOnOpen\(true\)/g) ?? []).length === 1,
      `${label}: setAutoTranslateOnOpen(true) appears only in the explicit double-tap AI branch`,
    );
    assert(
      /onActivate=\{\(\) => \{[\s\S]*?setAutoTranslateOnOpen\(false\);[\s\S]*?setIsAnnotationOpen\(true\);/.test(src),
      `${label}: WordInfoPopup onActivate clears stale autoTranslateOnOpen before opening the editor`,
    );
    assert(
      /onOpenChange=\{\(open\) => \{\s*setIsAnnotationOpen\(open\);\s*if \(!open\) setAutoTranslateOnOpen\(false\);\s*\}\}/.test(src),
      `${label}: closing WordAnnotationDialog resets autoTranslateOnOpen`,
    );
    assert(
      (src.match(/setAutoTranslateOnOpen\(false\)/g) ?? []).length >= 4,
      `${label}: every non-AI dialog-open path explicitly clears autoTranslateOnOpen`,
    );
  }
}

// --- R1-R3 (2026-12-15): review swipe capture/cleanup, tap-once, deck -------

{
  const src = fs.readFileSync(new URL('../src/views/ReviewView.tsx', import.meta.url), 'utf8');
  // R1: pointer capture + every exit path cleans up; secondary pointers ignored.
  assert(src.includes('setPointerCapture(e.pointerId)'), 'R1: drag arms pointer capture on pointerdown');
  assert(src.includes('onLostPointerCapture={handleCardLostPointerCapture}'), 'R1: lostpointercapture drops the gesture');
  assert(src.includes('onPointerCancel={handleCardPointerCancel}'), 'R1: pointercancel has its own silent handler');
  assert(!src.includes('onPointerCancel={handleCardPointerUp}'), 'R1: cancel never grades/flips via the pointerup path');
  assert((src.match(/pointerId !== e\.pointerId/g) ?? []).length >= 3, 'R1/R3: move/up/cancel ignore secondary pointers by pointerId');
  assert(src.includes("window.addEventListener('blur', cancelDrag)"), 'R1: window blur cancels an in-flight drag');
  assert(src.includes('visibilitychange'), 'R1: tab hide cancels an in-flight drag');
  assert(src.includes('Math.max(-DRAG_CLAMP_X, Math.min(DRAG_CLAMP_X, dx))'), 'R1: horizontal drag is visually clamped');
  // R3: no persistent click-swallow flag; tap resolves on pointerup,
  // the synthesized click is suppressed by a short deadline only.
  assert(!src.includes('const swipedRef') && !src.includes('swipedRef.current'), 'R3: persistent swipedRef click-swallow removed');
  assert(src.includes('suppressClickUntilRef'), 'R3: click suppression is deadline-based');
  assert(src.includes('Date.now() < suppressClickUntilRef.current'), 'R3: click handler ignores only clicks inside the suppression window');
  assert(/handleCardPointerUp[\s\S]*?setIsFlipped\(f => !f\)/.test(src), 'R3: a tap flips directly on pointerup');
  // R2: switching slides (no rotateY entry); flip stays scoped to the face;
  // outgoing snapshot + decorative deck backs exist with the 2/1/0 rule.
  assert(src.includes('data-slot="review-card-outgoing"'), 'R2: graded card leaves via an outgoing snapshot');
  assert(src.includes('outgoing.direction > 0 ? outgoing.fromX + 520 : outgoing.fromX - 520'), 'R2: outgoing flies in the answer direction from the release point');
  assert(src.includes('data-slot="review-deck-back-1"') && src.includes('data-slot="review-deck-back-2"'), 'R2: deck back slots present');
  assert(src.includes('Math.min(2, Math.max(0, remainingIndices.length - 1))'), 'R2: back count is 2/1/0 by remaining cards');
  assert(src.includes('key={currentWord.id}'), 'R2: active card wrapper is keyed by word (switch entry has no rotateY)');
  assert(src.includes('gradingRef.current'), 'R2/R1: grading is single-shot while the outgoing card flies');
  // Flipped-opaque (73337.png): the flipped face must be a solid card
  // surface — the old translucent bg-primary/5 let deck backs show through.
  const faceStart = src.indexOf('const renderCardFace');
  const face = src.slice(faceStart, faceStart + 1100);
  assert(face.includes('flipped ? "bg-card'), 'Flipped face surface is opaque bg-card');
  assert(!face.includes('bg-primary/5'), 'Flipped face no longer uses translucent bg-primary/5');
  assert(face.includes('border-primary'), 'Flipped accent kept via opaque border');
  // Visual tuning D1-D6 (Khoshbin rendered review of r1):
  assert(src.includes("translateY(2px) rotate(-3.2deg) scale(0.988)"), 'D1: back-1 fan peek transform');
  assert(src.includes("translateY(4px) rotate(3.2deg) scale(0.976)"), 'D1: back-2 fan peek transform');
  assert(src.indexOf('data-slot="review-card-swipe"') > src.indexOf('data-slot="review-deck-back-1"'), 'D2: deck backs render BEFORE (outside) the swipe surface');
  assert(src.includes('absolute inset-0 z-[1]'), 'D2: back-1 stacked above back-2 below the swipe layer');
  assert(src.includes('absolute inset-0 z-30 flex items-end justify-start'), 'D3: correct tint paints above the active card');
  assert(src.includes('absolute inset-0 z-30 flex items-end justify-end'), 'D3: incorrect tint paints above the active card');
  assert(src.includes('[transform-style:preserve-3d]'), 'D4: flip container preserves 3D');
  assert(src.includes('[backface-visibility:hidden]'), 'D4: faces hide their backface during the flip');
  assert(src.includes('rotateY: isFlipped ? 180 : 0'), 'D4: continuous in-place 0<->180 flip on the word-keyed card');
  assert(src.includes('opacity: [1, 1, 0]'), 'D5: outgoing stays solid until it clears the centre');
  assert(src.includes('times: [0, 0.62, 1]'), 'D5: outgoing fade keyframed to the last 38% of flight');
  assert(src.includes('shadow-[0_18px_40px_-24px'), 'D6: active card carries the layered light shadow');
  assert(src.includes('dark:shadow-[0_24px_48px_-24px'), 'D6: active card carries the layered dark shadow');
  assert(src.includes('bg-[#F0EDE5]') && src.includes('dark:bg-[#1C1D19]'), 'D6: back-1 layered fill both themes');
  // Undo (2026-12-15): exact snapshot stack + narrow context restore.
  assert(src.includes('undoStack'), 'Undo: session stack present');
  assert(src.includes('vocabBefore: live ? structuredClone(live) : undefined'), 'Undo: exact pre-grade vocabulary entry cloned (absent stays absent)');
  assert(src.includes('gamificationBefore: structuredClone(gamification)'), 'Undo: pre-grade gamification snapshot captured');
  assert(src.includes('remainingBefore: [...remainingIndices]'), 'Undo: exact queue order captured');
  assert(src.includes('restoreWordSnapshot(entry.wordKey'), 'Undo: restore goes through the exact-restore helper, not a merge');
  assert(src.includes('data-slot="review-back"'), 'Undo: top-bar Back button hook');
  assert(src.includes("t('review.backToPrevious')"), 'Undo: Back-to-previous naming used (aria-label + completion button)');
  assert(src.includes('disabled={undoStack.length === 0}'), 'Undo: Back disabled until a grade exists');
  const ctx = fs.readFileSync(new URL('../src/context/AppContext.tsx', import.meta.url), 'utf8');
  assert(ctx.includes('const restoreWordSnapshot'), 'Undo: context exact-restore helper implemented');
  assert(ctx.includes('delete nextVocabulary[key]'), 'Undo: absent pre-grade entry deletes the key (no lingering SRS fields)');
  // Grade queue (Badbin repro): next-card grades during the outgoing
  // flight queue and apply on lock release; same-card duplicates drop.
  assert(src.includes('pendingGradeRef'), 'Queue: pending grade slot present');
  assert(src.includes('releaseGradingLock'), 'Queue: lock release applies the queued grade');
  assert(src.includes('handleAnswerRef.current(pending.correct'), 'Queue: queued grade runs through the latest handleAnswer');
  assert(src.includes('currentWord === outgoing.word && remainingIndices.length > 1'), 'Queue: same-card duplicate still dropped, single-card requeue queues');
}

// --- Search unification (2026-12-15): one shared page SearchField ----------

{
  const field = fs.readFileSync(new URL('../src/components/SearchField.tsx', import.meta.url), 'utf8');
  assert(field.includes('data-slot="page-search"'), 'SearchField: sticky wrapper carries data-slot=page-search');
  assert(field.includes('sticky top-2 z-30 bg-background/95 py-1 backdrop-blur-sm'), 'SearchField: identical sticky wrapper treatment');
  assert(field.includes('data-slot="search-field"'), 'SearchField: field container carries data-slot=search-field');
  assert(field.includes('left-3') && field.includes('pl-10'), 'SearchField: left-3 icon with pl-10 input padding');
  assert(!field.includes('isNativeAndroid'), 'SearchField: no Android-only height override');

  const library = fs.readFileSync(new URL('../src/views/LibraryView.tsx', import.meta.url), 'utf8');
  assert(library.includes('<SearchField'), 'Library uses the shared SearchField');
  assert(!library.includes("isNativeAndroid ? 'h-12 pl-10"), 'Library Android search-height override removed');
  assert(
    library.indexOf('<SearchField') < library.indexOf('id="library-filters"'),
    'Library search sits above (outside) the filter panel',
  );
  assert(library.includes('aria-controls="library-filters"'), 'Library mobile Filters trigger preserved');
  assert(library.includes('data-slot="library-layout-toggle"'), 'Library layout toggle preserved');

  const vocab = fs.readFileSync(new URL('../src/views/VocabularyView.tsx', import.meta.url), 'utf8');
  assert(vocab.includes('<SearchField'), 'Vocabulary uses the shared SearchField');
  assert(!vocab.includes('sticky top-2 z-30'), 'Vocabulary no longer hand-rolls its sticky wrapper');
}

// --- wrapWordsInHtml escaping (Gate A-G01) -------------------------------------

{
  const out = wrapWordsInHtml('<p>a &quot;quoted&quot; &lt;b&gt; c&#39;d&#39; &amp; e</p>');
  const el = document.createElement('div');
  el.innerHTML = out;
  assert(el.querySelectorAll('script').length === 0, 'no script nodes created from text');
  assert(el.querySelectorAll('span[data-word]').length === 6, `six word spans, got ${el.querySelectorAll('span[data-word]').length}`);
  assert(el.textContent.replace(/\s+/g, ' ').trim() === 'a "quoted" <b> c\'d\' & e', 'text round-trips exactly');
  for (const span of el.querySelectorAll('span[data-word]')) {
    assert(!span.getAttribute('data-word').includes('"'), 'data-word attribute cannot break out');
  }
}
{
  const out = wrapWordsInHtml('<p>" onmouseover="alert(1) vor allem</p>');
  const el = document.createElement('div');
  el.innerHTML = out;
  assert(el.querySelector('[onmouseover]') === null, 'no event-handler attribute breakout');
  assert(el.querySelectorAll('script').length === 0, 'no script execution nodes');
  assert(el.querySelector('span[data-word="vor"]') && el.querySelector('span[data-word="allem"]'), 'real words still wrapped');
  assert(!/<span[^>]*\sonmouseover\s*=/.test(out), 'no span tag carries an onmouseover attribute');
  assert(out.includes('&#39;') === false, 'no spurious apostrophe escaping needed here');
}
{
  // esc() maps ' → &#39; in the built HTML string (code-level guarantee for
  // attribute contexts); after innerHTML parsing the text node round-trips
  // and no attribute value can contain a breakout quote.
  const out = wrapWordsInHtml("<p>l'homme vor allem</p>");
  const el = document.createElement('div');
  el.innerHTML = out;
  assert(el.textContent.includes("l'homme"), 'apostrophe text round-trips');
  for (const span of el.querySelectorAll('span[data-word]')) {
    const v = span.getAttribute('data-word') ?? '';
    assert(!v.includes("'") && !v.includes('"'), 'data-word values hold no quotes');
  }
}

console.log('ALL READER-SELECTION ASSERTIONS PASSED ✅');
console.log(JSON.stringify({
  reducer: 'start/extend/tap/dragHandle/clear, bounds, block clamp, phrase-run grouping',
  normalization: '5 acceptance expressions + mixed Python/و/JavaScript, outer punctuation, NBSP, ZWNJ preserved',
  bounds: `expression ≤${EXPRESSION_MAX_CHARS}, context ≤${USAGE_CONTEXT_MAX_CHARS}, AI passage ≤${AI_PASSAGE_MAX_CHARS}; whitespace/punct-only + forbidden keys rejected`,
  extraction: 'visibleTextBetweenWords + visibleTextFromRange exclude hidden/aria/display:none/script/style/outside-prose (A-G02)',
  chapterHtml: 'wrapWordsInHtml escapes " \' < > & — no attribute breakout or script nodes (A-G01)',
}, null, 2));
