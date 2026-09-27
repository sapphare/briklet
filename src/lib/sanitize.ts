import DOMPurify from 'dompurify';

/**
 * In browsers the default export is a ready-to-use instance. Under Node (the
 * test harness, where there's no real DOM) it's a factory that must be bound
 * to a window first — bind it to the one jsdom provides via globalThis.
 */
const purify: typeof DOMPurify =
  typeof DOMPurify.sanitize === 'function'
    ? DOMPurify
    : (DOMPurify as unknown as (win: Window) => typeof DOMPurify)(
        globalThis as unknown as Window,
      );

// Text-formatting tags a book chapter is allowed to use. Deliberately explicit
// (instead of USE_PROFILES). <img> IS allowed, but only inline data: URLs
// survive (see the element hook below) — remote images would leak the
// reader's IP and can be swapped after import, so they degrade to alt text.
const ALLOWED_TAGS = [
  'p', 'div', 'span', 'br', 'hr',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'sub', 'sup', 'small',
  'a', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'blockquote', 'pre', 'code', 'figure', 'figcaption',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption',
  'section', 'article', 'aside', 'header', 'footer', 'main', 'nav',
  'img',
];

const config = {
  ALLOWED_TAGS,
  // These are force-removed WITH their whole subtree (scripts/styles must
  // never leave anything behind).
  FORBID_TAGS: [
    'script', 'style', 'iframe', 'object', 'embed', 'form', 'input',
    'button', 'textarea', 'select', 'option', 'video', 'audio', 'canvas',
    'svg', 'math', 'link', 'meta', 'base',
  ],
  ALLOW_DATA_ATTR: false,
};

purify.addHook('uponSanitizeElement', (node) => {
  if (node.nodeName !== 'IMG') return;
  const el = node as Element;
  const src = el.getAttribute('src') || '';

  // Only base64 RASTER data: URLs render — the exact form canvas toDataURL
  // produces at import. Restricting to base64 raster is deliberate: (1) it
  // hardens against data:image/svg+xml oddities; (2) base64 has no `<`, so a
  // data URL can never be cut by chapter chunking. Anything else (remote
  // http(s), relative, empty) is untrusted at render time — swap it for its
  // alt text rather than hotlinking or shipping a broken <img>.
  if (!/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(src)) {
    const alt = el.getAttribute('alt')?.trim();
    const span = el.ownerDocument.createElement('span');
    span.textContent = alt ? `[${alt}]` : '';
    el.parentNode?.replaceChild(span, el);
    return;
  }

  // Keep only the layout-relevant attributes on inline images; strip
  // everything else (class, style, srcset, loading policies, …). width/height
  // are clamped so a book can't blow up the layout with width="999999".
  const KEEP = new Set(['src', 'alt', 'width', 'height', 'title']);
  for (const attr of Array.from(el.attributes)) {
    if (!KEEP.has(attr.name)) {
      el.removeAttribute(attr.name);
      continue;
    }
    if (attr.name === 'width' || attr.name === 'height') {
      const n = Math.round(Number(attr.value));
      if (!Number.isFinite(n) || n < 1) el.removeAttribute(attr.name);
      else el.setAttribute(attr.name, String(Math.min(n, 2000)));
    }
  }
});

export const sanitizeHtml = (html: string): string =>
  purify.sanitize(html, config) as string;
