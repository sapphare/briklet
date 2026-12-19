/**
 * Visible prose extraction for reader selections (BRK-01, Gate A-G02).
 *
 * Two entry points share ONE Range walker so every selection path (flat word
 * range, chapter word range, native Copy Mode selection) returns the same
 * plain text and can never leak hidden or non-prose content:
 *  - `visibleTextBetweenWords(first, last)` — word-span selections.
 *  - `visibleTextFromRange(range, proseContainer)` — native (Copy Mode)
 *    selections; both endpoints must live inside the prose container, the
 *    range must not be collapsed, and a zero-rect range with no extractable
 *    visible text yields ''.
 *
 * The walker concatenates text nodes only (never markup), skips `hidden`,
 * `aria-hidden="true"` and computed `display:none` / `visibility:hidden|
 * collapse` subtrees, and skips non-prose elements (`script`, `style`,
 * `noscript`, `template`, `select`, `textarea`) outright. Block boxes become
 * paragraph breaks; nothing outside the range is included.
 */

const NON_PROSE_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SELECT', 'TEXTAREA']);

const isHiddenElement = (el: Element): boolean => {
  if (el.hasAttribute('hidden')) return true;
  if (el.getAttribute('aria-hidden') === 'true') return true;
  if (NON_PROSE_TAGS.has(el.tagName)) return true;
  const style = window.getComputedStyle(el);
  return style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse';
};

/** Block-level boxes become paragraph breaks; inline boxes stay in the flow. */
const isBlockElement = (el: Element): boolean => {
  const { display } = window.getComputedStyle(el);
  return (
    display === 'block' ||
    display === 'flow-root' ||
    display === 'list-item' ||
    display === 'table' ||
    display === 'table-row' ||
    display === 'table-caption' ||
    display === 'table-row-group' ||
    display === 'table-header-group' ||
    display === 'table-footer-group' ||
    display === 'flex' ||
    display === 'grid'
  );
};

/**
 * True when `node` (or one of its ancestors up to `boundary`, inclusive)
 * is hidden, aria-hidden or non-prose. With no boundary the walk stops
 * before `<body>`/`<html>` so whole-document checks stay cheap and never
 * depend on body styling; callers with a prose container pass it as the
 * boundary so a hidden container itself is caught too (Gate A-G02).
 */
const hasHiddenAncestor = (node: Node, boundary?: Node | null): boolean => {
  let current: Element | null = node.nodeType === Node.ELEMENT_NODE
    ? (node as Element)
    : node.parentElement;
  while (current) {
    if (isHiddenElement(current)) return true;
    if (boundary) {
      if (current === boundary) break;
    } else {
      const doc = current.ownerDocument;
      if (current === doc?.body || current === doc?.documentElement) break;
    }
    current = current.parentElement;
  }
  return false;
};

/** white-space values that render authored line breaks (flat pre-wrap runs). */
const PRESERVING_WHITE_SPACE = new Set(['pre', 'pre-wrap', 'pre-line', 'break-spaces']);

/**
 * True when `node` renders inside a line-break-preserving box. Resolves
 * text nodes via `parentElement`, then walks up to the nearest ancestor
 * with a specified `white-space` (real CSSOM inherits the computed value,
 * so the first element normally decides; layout-free DOMs report '' for
 * unset boxes, hence the upward walk). `normal`/`nowrap` decide false.
 */
const preservesLineBreaks = (node: Node): boolean => {
  let el: Element | null = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  while (el) {
    let whiteSpace = '';
    try {
      whiteSpace = window.getComputedStyle(el).whiteSpace || '';
    } catch {
      return false;
    }
    if (PRESERVING_WHITE_SPACE.has(whiteSpace)) return true;
    if (whiteSpace) return false;
    el = el.parentElement;
  }
  return false;
};

/**
 * Collapse only horizontal whitespace, preserving authored line breaks:
 * CRLF/CR -> LF, horizontal-whitespace runs -> one space, spaces
 * around a break removed, 3+ breaks -> one paragraph break. Used ONLY for
 * `white-space: pre*` runs (flat reader text); normal HTML keeps the
 * classic `\s+` -> ' ' collapse so indented source adds no stray breaks.
 */
const collapsePreservingLineBreaks = (raw: string): string =>
  raw
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n');

/** Plain visible text inside an already-bounded Range (shared walker). */
const textFromRange = (range: Range, boundary?: Node | null): string => {
  const root = range.commonAncestorContainer;
  // Check the common ancestor (and its ancestors up to the prose container)
  // BEFORE the single-text-node shortcut: a range fully inside one text node
  // of a hidden/aria-hidden/non-prose element must yield '' (F-1, A-G02).
  if (hasHiddenAncestor(root, boundary)) return '';
  if (root.nodeType === Node.TEXT_NODE) {
    const raw = range.toString() || '';
    return (preservesLineBreaks(root) ? collapsePreservingLineBreaks(raw) : raw.replace(/\s+/g, ' ')).trim();
  }

  let out = '';
  let pendingBreak = 0;

  const requestBreak = (kind: 1 | 2) => {
    if (out.trim()) pendingBreak = Math.max(pendingBreak, kind);
  };

  const pushText = (raw: string, source?: Node) => {
    const preserving = source ? preservesLineBreaks(source) : false;
    const collapsed = preserving ? collapsePreservingLineBreaks(raw) : raw.replace(/\s+/g, ' ');
    if (!collapsed) return;
    if (pendingBreak > 0) {
      out = out.replace(/[ \t]+$/g, '').replace(/\n+$/g, '');
      out += pendingBreak === 2 ? '\n\n' : '\n';
      pendingBreak = 0;
      // A block/BR break already separates this chunk, so only ITS leading
      // breaks merge into it; breaks authored inside the text itself (no
      // pending break) are preserved verbatim below.
      out += preserving ? collapsed.replace(/^[ \t\n]+/, '') : collapsed.replace(/^ +/, '');
      return;
    }
    // Collapse whitespace that spans text-node boundaries (book HTML is
    // often indented between inline tags) without inventing new spacing.
    // Space-only dedupe: a leading newline in a preserved run is a real
    // authored break (possibly half of a paragraph break split across nodes),
    // never merge it away; the final pass tidies spaces around breaks.
    if (out.endsWith(' ') && collapsed.startsWith(' ')) out = out.slice(0, -1);
    out += collapsed;
  };

  const walk = (node: Node) => {
    if (!range.intersectsNode(node)) return;
    if (node.nodeType === Node.TEXT_NODE) {
      let text = node.textContent ?? '';
      if (node === range.startContainer) text = text.slice(range.startOffset);
      if (node === range.endContainer) text = text.slice(0, range.endOffset);
      pushText(text, node);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    if (isHiddenElement(el)) return;
    if (el.tagName === 'BR') {
      requestBreak(1);
      return;
    }
    const block = isBlockElement(el);
    if (block) requestBreak(2);
    for (const child of Array.from(el.childNodes)) walk(child);
    if (block) requestBreak(2);
  };

  walk(root as Element);
  return out
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

export const visibleTextBetweenWords = (first: HTMLElement, last: HTMLElement): string => {
  if (!first.isConnected || !last.isConnected) return '';
  const range = first.ownerDocument.createRange();
  const startNode = first.firstChild ?? first;
  range.setStart(startNode, 0);
  const endNode = last.lastChild ?? last;
  range.setEnd(
    endNode,
    endNode.nodeType === Node.TEXT_NODE
      ? (endNode.textContent?.length ?? 0)
      : endNode.childNodes.length,
  );
  return textFromRange(range);
};

/**
 * Visible prose for a native (Copy Mode) selection Range. Rejects collapsed
 * ranges, ranges with an endpoint outside `proseContainer`, and zero-rect
 * ranges that carry no visible text (hidden-only selections); otherwise
 * returns exactly the visible prose a word-range selection would return for
 * the same span (Gate A-G02). Never returns markup.
 */
export const visibleTextFromRange = (range: Range | null | undefined, proseContainer: Node | null | undefined): string => {
  if (!range || !proseContainer || range.collapsed) return '';
  if (!proseContainer.contains(range.startContainer) || !proseContainer.contains(range.endContainer)) {
    return '';
  }
  const text = textFromRange(range, proseContainer);
  if (!text) return '';
  try {
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0 && !text.trim()) return '';
  } catch {
    // Layout-free DOMs (tests) report zero rects even for visible text; the
    // extracted visible text above is the authority there.
  }
  return text;
};
