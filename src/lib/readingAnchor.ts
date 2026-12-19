/**
 * Stable reading anchors.
 *
 * Raw scroll pixels are fragile: changing the font size, the line height or the
 * viewport width reflows the text and the old pixel offset lands somewhere
 * else entirely. Instead we remember the CHARACTER OFFSET of the first visible
 * word within the rendered text — an offset that only depends on the content
 * itself, so it survives any reflow.
 *
 * DOM-only (like chapterHtml.ts) — the readers own the containers; this module
 * just maps between "what the user is looking at" and "where that is in the
 * text".
 */

/** The word element (matching `selector`) the user is currently at the top of. */
export const firstVisibleWordElement = (
  scroller: HTMLElement,
  container: HTMLElement,
  selector: string,
): HTMLElement | null => {
  const top = scroller.getBoundingClientRect().top;
  const spans = container.querySelectorAll<HTMLElement>(selector);
  for (const span of spans) {
    if (span.getBoundingClientRect().bottom > top) return span;
  }
  return spans.length > 0 ? spans[spans.length - 1] : null;
};

/**
 * The last word element (matching `selector`) at least partly inside the
 * scroller's viewport — the far end of what the user has actually seen.
 * Readers use its end offset as the monotonic furthest-reached position
 * (see lib/readingProgress), so scrolling to the bottom of a long text
 * records real progress even though the top-of-viewport anchor is far
 * behind it. Falls back to the final word when scrolled past the end.
 */
export const lastVisibleWordElement = (
  scroller: HTMLElement,
  container: HTMLElement,
  selector: string,
): HTMLElement | null => {
  const rect = scroller.getBoundingClientRect();
  const spans = container.querySelectorAll<HTMLElement>(selector);
  for (let i = spans.length - 1; i >= 0; i--) {
    if (spans[i].getBoundingClientRect().top < rect.bottom) return spans[i];
  }
  return spans.length > 0 ? spans[0] : null;
};

/**
 * Text inside an injected chapter-title heading (`data-injected-heading`,
 * see lib/chapterHtml) is display-only: it is not part of the document's
 * text, so anchor offsets skip it entirely — a resume position saved with
 * or without the injected title maps to the same document offset.
 */
const isInjectedText = (text: Text): boolean =>
  !!text.parentElement?.closest('[data-injected-heading]');

/** Character offset of `target` within the rendered text of `root`. */
export const textOffsetOf = (root: HTMLElement, target: Element): number => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let offset = 0;
  let node = walker.nextNode();
  while (node) {
    const text = node as Text;
    if (!isInjectedText(text)) {
      if (target.contains(text)) return offset;
      offset += text.data.length;
    }
    node = walker.nextNode();
  }
  return offset;
};

/** The word element (matching `selector`) that contains a character offset. */
export const elementAtTextOffset = (
  root: HTMLElement,
  offset: number,
  selector: string,
): HTMLElement | null => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let acc = 0;
  let node = walker.nextNode();
  while (node) {
    const text = node as Text;
    if (isInjectedText(text)) {
      node = walker.nextNode();
      continue;
    }
    const next = acc + text.data.length;
    if (offset < next) {
      const el = text.parentElement?.closest(selector) as HTMLElement | null;
      if (el) return el;
    }
    acc = next;
    node = walker.nextNode();
  }
  return null;
};

/** Bring `el` to the top of `scroller` without touching the window scroll. */
export const scrollElementToTop = (scroller: HTMLElement, el: HTMLElement): void => {
  scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
};
