// Explicit .ts extension: the Node smoke tests load this lib directly
// (scripts/test-chapter.mjs), where extensionless ESM imports do not resolve.
import { wordTokenPattern } from './search.ts';

/** Escape text for embedding in an HTML string (attribute values too).
    All five breakout characters are escaped (Gate A-G01) so a crafted token
    can never close its attribute, span, or tag. */
const esc = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/**
 * True when the chapter's first real text sits inside a non-empty heading
 * (h1–h6) — i.e. the chapter already opens with its title in the flow.
 * Leading empty markup and whitespace are skipped; a heading later in the
 * chapter does not count.
 */
export const hasLeadingHeading = (html: string): boolean => {
  if (!html) return false;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const firstText = (node: Node): Text | null => {
    if (node.nodeType === Node.TEXT_NODE) {
      return /\S/.test(node.textContent ?? '') ? (node as Text) : null;
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      const tag = (node as Element).tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE') return null;
    }
    for (const child of Array.from(node.childNodes)) {
      const found = firstText(child);
      if (found) return found;
    }
    return null;
  };
  const text = doc.body ? firstText(doc.body) : null;
  if (!text?.parentElement) return false;
  const heading = text.parentElement.closest('h1, h2, h3, h4, h5, h6');
  return !!heading && !!heading.textContent?.trim();
};

/**
 * Prepend the chapter title as a flow heading when the chapter HTML has no
 * leading heading. The injected heading is marked `data-injected-heading` so
 * the word wrapper leaves it unwrapped (no `data-word` spans inside it) and
 * the reading-anchor offsets skip its text — the title shows once at the
 * chapter start without shifting search indices or resume anchors.
 */
export const injectChapterTitle = (html: string, title: string): string => {
  const trimmed = title.trim();
  if (!trimmed || hasLeadingHeading(html)) return html;
  return `<h2 data-injected-heading="true">${esc(trimmed)}</h2>${html}`;
};

/**
 * Plain text of ONE chapter, used as AI context (word translation, chat
 * attachments). Block boundaries become spaces first, so sentences from
 * neighbouring paragraphs do not run together into a fake sentence. Returns
 * '' for empty markup; callers fall back to the whole text when needed.
 */
export const chapterPlainText = (html: string): string => {
  if (!html) return '';
  const spaced = html.replace(
    /<\/(?:p|div|h[1-6]|li|section|article|blockquote|tr|td|th)>|<br\s*\/?>/gi,
    ' ',
  );
  if (typeof DOMParser === 'undefined') return spaced.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const doc = new DOMParser().parseFromString(spaced, 'text/html');
  return (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim();
};

/**
 * Wrap every word in chapter HTML with <span data-word data-display>,
 * preserving inline formatting so status colors + click handling work
 * exactly like the plain-text reader. Word spans get the `reader-word`
 * class (styling lives in index.css).
 *
 * Performance: the word markup is built as STRINGS and parsed once per text
 * node (innerHTML), never per word (createElement + replaceChild × word
 * count) — a ~28k-char chapter with ~5k words drops from tens of thousands
 * of DOM calls to a handful of innerHTML parses. This was a visible load
 * freeze on big books.
 */
export const wrapWordsInHtml = (
  html: string,
  options?: { joinZwnj?: boolean },
): string => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const wrapText = (text: string): string => {
    if (!text) return '';
    let out = '';
    const regex = new RegExp(
      `(${wordTokenPattern(options?.joinZwnj ?? false)})|([^\\p{L}\\p{M}]+)`,
      'gu',
    );
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text))) {
      if (m[1]) {
        // Words are letters/marks only, but escape anyway (Gate A-G01): the
        // attribute values and text can never break out of the span.
        out += `<span class="reader-word" data-word="${esc(m[1].toLowerCase())}" data-display="${esc(m[1])}">${esc(m[1])}</span>`;
      } else {
        out += esc(m[2]);
      }
    }
    return out;
  };
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent || '';
      if (!text) return;
      const wrapper = document.createElement('div');
      wrapper.innerHTML = wrapText(text);
      const frag = document.createDocumentFragment();
      while (wrapper.firstChild) frag.appendChild(wrapper.firstChild);
      node.parentNode?.replaceChild(frag, node);
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const tag = (node as Element).tagName.toUpperCase();
      if (tag === 'SCRIPT' || tag === 'STYLE') return;
      // Injected chapter-title heading: stays plain text (see injectChapterTitle).
      if ((node as Element).getAttribute('data-injected-heading')) return;
      for (const child of Array.from(node.childNodes)) walk(child);
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
};
