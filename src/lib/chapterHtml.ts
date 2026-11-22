/** Escape text for embedding in an HTML string (attribute values too). */
const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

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
export const wrapWordsInHtml = (html: string): string => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const wrapText = (text: string): string => {
    if (!text) return '';
    let out = '';
    const regex = /([\p{L}\p{M}]+)|([^\p{L}\p{M}]+)/gu;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text))) {
      if (m[1]) {
        // Words are letters/marks only — safe to embed unescaped.
        out += `<span class="reader-word" data-word="${m[1].toLowerCase()}" data-display="${m[1]}">${m[1]}</span>`;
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
      for (const child of Array.from(node.childNodes)) walk(child);
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
};
