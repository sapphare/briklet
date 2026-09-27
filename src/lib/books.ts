import { BlobReader, BlobWriter, TextWriter, ZipReader, type Entry } from '@zip.js/zip.js/lib/zip-native.js';
import type { BookChapter } from '../types';

export type BookFormat = 'epub' | 'fb2';

export interface ParsedBook {
  title?: string;
  author?: string;
  language?: string; // 2-letter code when detectable
  content: string;
  format: BookFormat;
  chapters?: BookChapter[]; // per-chapter HTML for the chapter reader
  cover?: Blob; // raw cover image bytes (browser downscales to a data URL)
  fontCss?: string;    // @font-face rules with data: URLs (EPUB embedded fonts)
  fontFamily?: string; // primary family name from the first extracted @font-face
}

/**
 * Parse options. `toDataUrl` is browser-side (canvas downscale) and is what
 * turns extracted image blobs into inline `data:image/...` srcs. When absent
 * (Node test env), images are left in place and the render-time sanitizer
 * falls back to alt text — same graceful path as pre-image books.
 */
export interface ParseBookOptions {
  toDataUrl?: (blob: Blob) => Promise<string>;
}

/** Elements after which a line break is inserted during text extraction. */
const BLOCK_TAGS = new Set([
  'P', 'DIV', 'SECTION', 'ARTICLE', 'ASIDE', 'HEADER', 'FOOTER', 'MAIN', 'NAV',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'DL', 'DT', 'DD',
  'TABLE', 'TR', 'TD', 'TH', 'BLOCKQUOTE', 'FIGCAPTION', 'FIGURE', 'PRE',
  'TITLE', 'SUBTITLE', 'POEM', 'STANZA', 'V', 'EPIGRAPH', 'BODY',
]);

/** Elements whose content is dropped entirely (metadata, scripts, binaries). */
const SKIP_TAGS = new Set([
  'SCRIPT', 'STYLE', 'HEAD', 'META', 'LINK', 'NOSCRIPT', 'TEMPLATE',
  'BINARY', 'OBJECT', 'IFRAME', 'SVG', 'AUDIO', 'VIDEO', 'CANVAS',
]);

const parseXml = (text: string): Document =>
  new DOMParser().parseFromString(text, 'application/xml');

/**
 * Parse XML, but fall back to HTML parsing when the content isn't well-formed
 * XML (common in real-world EPUB chapters). DOMParser yields a <parsererror>
 * document for malformed XML; HTML parsing recovers instead of dropping content.
 */
const parseXmlWithHtmlFallback = (text: string): Document => {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) {
    return new DOMParser().parseFromString(text, 'text/html');
  }
  return doc;
};

/** Escape raw text for embedding in an HTML string. */
const escapeHtml = (text: string): string =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * Serialize an element's children to an HTML string. Prefers the native
 * `innerHTML` getter (works for HTML-parsed docs in browsers); falls back to
 * a tiny manual serializer so XML documents work everywhere (browsers + Node
 * test env, which has no XMLSerializer global).
 */
const serializeNode = (node: Node): string => {
  if (node.nodeType === Node.TEXT_NODE) return escapeHtml(node.textContent || '');
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const el = node as Element;
  const attrs = Array.from(el.attributes)
    .map(a => ` ${a.name}="${escapeHtml(a.value)}"`)
    .join('');
  const inner = serializeInner(el);
  return `<${el.tagName.toLowerCase()}${attrs}>${inner}</${el.tagName.toLowerCase()}>`;
};

const serializeInner = (el: ParentNode): string => {
  const anyEl = el as unknown as { innerHTML?: string };
  if (typeof anyEl.innerHTML === 'string') return anyEl.innerHTML;
  return Array.from(el.childNodes).map(serializeNode).join('');
};

/** Pick a display title for a chapter from its headings, or fall back. */
const chapterTitleFrom = (body: ParentNode, fallback: string): string => {
  const heading = body.querySelector('h1, h2, h3, h4, h5, h6');
  const title = heading?.textContent?.trim();
  return title || fallback;
};

/** Max chars per rendered chapter — keeps the reader DOM bounded for big books. */
export const MAX_CHAPTER_CHARS = 28_000;

/** Hard-split a string at word boundaries (fallback for one giant block). */
const hardSplit = (s: string, max: number): string[] => {
  const out: string[] = [];
  let rest = s;
  while (rest.length > max) {
    let cut = rest.lastIndexOf(' ', max);
    if (cut < max / 2) cut = max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out;
};

/**
 * Temporarily replace inline data-URL attribute values (`src="data:..."`)
 * with short placeholder tokens so length-based splitting can never cut
 * through a huge src (which would leave a broken <img> tag). Tokens contain
 * no spaces, so word-boundary splits are guaranteed to avoid them; the
 * fallback hard-cut (no space within the window) can only land mid-token if
 * a token spans the cut point, which can't happen — tokens are ~10 chars and
 * always follow a space. Map restores the originals afterwards.
 */
const maskDataUrls = (html: string): { masked: string; map: Map<string, string> } => {
  const map = new Map<string, string>();
  let i = 0;
  // Double- or single-quoted srcs (serialized chapter HTML is double-quoted,
  // but cheap insurance). Only base64 raster data URLs reach stored chapters
  // (the sanitizer guarantees it), and base64 never contains a quote.
  const masked = html.replace(/src=("data:[^"]*"|'data:[^']*')/gi, (m) => {
    const token = `\u0000IMG${i++}\u0000`;
    map.set(token, m);
    return token;
  });
  return { masked, map };
};

const unmaskDataUrls = (html: string, map: Map<string, string>): string => {
  let out = html;
  for (const [token, value] of map) out = out.split(token).join(value);
  return out;
};

/**
 * Split any chapter whose HTML is too big into smaller sub-chapters so the
 * reader never renders a whole book's worth of DOM at once (a single-section
 * FB2 or a monolithic EPUB file would otherwise freeze hover/interaction).
 * Splits on block-element boundaries, falling back to word boundaries.
 * Small chapters pass through untouched (idempotent for migrations).
 */
export const chunkChapters = (
  chapters: BookChapter[],
  maxChars = MAX_CHAPTER_CHARS,
): BookChapter[] => {
  const out: BookChapter[] = [];
  for (const ch of chapters) {
    const len = ch.html?.length ?? 0;
    if (len <= maxChars) {
      out.push(ch);
      continue;
    }
    // Split before OPENING block tags so chunks stay structurally valid. Note:
    // container wrappers (<div>/<section>) can still end a chunk unclosed with
    // the closing tag starting the next chunk — harmless for <p>-only books;
    // the hardSplit fallback handles the (rare) single-giant-block case.
    const blocks = ch.html.split(/(?=<(?:p|div|h[1-6]|section|article|blockquote|li|tr)\b)/gi);
    const parts: string[] = [];
    let current = '';
    for (const block of blocks) {
      if (current && current.length + block.length > maxChars) {
        parts.push(current);
        current = '';
      }
      current += block;
    }
    if (current.trim()) parts.push(current);
    // Fallback: any single block still over the cap gets hard-split. Data-URL
    // srcs are masked first so a cut can never land inside an attribute.
    const final: string[] = [];
    for (const part of parts) {
      if (part.length <= maxChars) {
        final.push(part);
        continue;
      }
      const { masked, map } = maskDataUrls(part);
      if (masked.length <= maxChars) {
        final.push(part); // only the images pushed it over — keep intact
        continue;
      }
      final.push(...hardSplit(masked, maxChars).map(p => unmaskDataUrls(p, map)));
    }
    const total = final.length;
    final.forEach((html, i) => {
      out.push({
        id: total === 1 ? ch.id : `${ch.id}-${i + 1}`,
        title: total === 1 ? ch.title : `${ch.title} · ${i + 1}/${total}`,
        html,
      });
    });
  }
  return out;
};

/** Normalize a locale string ("en-US", "FR_fr") to a 2-letter lowercase code. */
const normalizeLanguage = (code: string | null | undefined): string | undefined => {
  const match = code?.trim().match(/^([a-z]{2})/i);
  return match ? match[1].toLowerCase() : undefined;
};
/**
 * Chunk an oversized PASTED/plain text into bounded chapters so the reader
 * uses the chapter surface (paged/scrolled, bounded DOM) instead of rendering
 * the whole novel as one giant token stream (100k+ word spans → slow load +
 * janky hover). Splits on paragraph boundaries (double newlines), hard-splits
 * any single giant paragraph, and wraps each chunk in <p> tags. Single
 * newlines inside a paragraph become <br/> so poem/verse layout survives.
 * Small texts pass through as a single chapter (the reader handles both).
 */
export const chunkPlainText = (
  content: string,
  title: string,
  maxChars = MAX_CHAPTER_CHARS,
): BookChapter[] => {
  const paragraphs = content.split(/\n{2,}/);
  const out: BookChapter[] = [];
  let current: string[] = [];
  let currentLen = 0;

  const flush = () => {
    if (current.length === 0) return;
    out.push({
      id: `part-${out.length + 1}`,
      title: `Part ${out.length + 1}`,
      html: `<p>${current.join('</p><p>')}</p>`,
    });
    current = [];
    currentLen = 0;
  };

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    const escaped = escapeHtml(trimmed).replace(/\n/g, '<br/>');
    if (escaped.length > maxChars) {
      // One giant block (no paragraph breaks) — hard-split it.
      flush();
      for (const piece of hardSplit(escaped, maxChars)) {
        out.push({
          id: `part-${out.length + 1}`,
          title: `Part ${out.length + 1}`,
          html: `<p>${piece}</p>`,
        });
      }
      continue;
    }
    if (currentLen + escaped.length > maxChars) flush();
    current.push(escaped);
    currentLen += escaped.length;
  }
  flush();

  // Preserve the caller's title on single-chapter results.
  if (out.length === 1) out[0].title = title;
  return out;
};
const extractTextFromDom = (root: ParentNode): string => {
  const parts: string[] = [];

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent || '';
      if (text) parts.push(text);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (SKIP_TAGS.has(tag)) return;

    if (tag === 'BR') {
      parts.push('\n');
      return;
    }
    if (tag === 'IMG') {
      const alt = el.getAttribute('alt');
      if (alt) parts.push(` ${alt.trim()} `);
      return;
    }

    for (const child of el.childNodes) walk(child);
    if (BLOCK_TAGS.has(tag)) parts.push('\n');
  };

  walk(root);

  return parts
    .join('')
    .replace(/[ \t]+/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

const joinChapters = (chapters: string[]): string =>
  chapters.map(c => c.trim()).filter(Boolean).join('\n\n');

/** Resolve a path relative to a base directory, handling "../" segments. */
const resolveHref = (baseDir: string, href: string): string => {
  const parts = baseDir ? baseDir.split('/').filter(Boolean) : [];
  for (const seg of href.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
};

const isHtmlMediaType = (mediaType: string, href: string): boolean =>
  /(?:^|\/)(?:xhtml\+)?html$/i.test(mediaType) || /\.x?html?$/i.test(href);

// --- Embedded fonts (EPUB) --------------------------------------------------

/** Convert a Blob to a base64 data URL. Chunked so big fonts don't blow the call stack. */
const blobToBase64DataUrl = async (blob: Blob, mime: string): Promise<string> => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return `data:${mime};base64,${btoa(binary)}`;
};

const FONT_MIME_BY_EXT: Record<string, string> = {
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
};

const FONT_EXT_PREFERENCE = ['woff2', 'woff', 'ttf', 'otf'];

const isFontMediaType = (mediaType: string): boolean =>
  /^font\//i.test(mediaType) ||
  /^application\/(?:x-font|vnd\.ms-opentype|font-woff|font-woff2|vnd\.ms-fontobject)/i.test(mediaType);

const fontExt = (path: string): string | undefined => {
  const m = path.match(/\.([a-z0-9]+)$/i);
  return m ? m[1].toLowerCase() : undefined;
};

interface FontFaceDecl {
  fontFamily?: string;
  src?: string;
  fontWeight?: string;
  fontStyle?: string;
  fontDisplay?: string;
}

/** Match the closing brace of the block opened at `open`, skipping strings. */
const findClosingBrace = (css: string, open: number): number => {
  let depth = 1;
  let quote: string | null = null;
  for (let i = open + 1; i < css.length; i++) {
    const c = css[i];
    if (quote) {
      if (c === quote && css[i - 1] !== '\\') quote = null;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
};

const parseFontFaces = (css: string): FontFaceDecl[] => {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, ''); // strip comments
  const faces: FontFaceDecl[] = [];
  // At-rule names are case-insensitive in CSS — match @FONT-FACE too.
  const re = /@font-face/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const open = text.indexOf('{', m.index);
    if (open === -1) break;
    const close = findClosingBrace(text, open);
    if (close === -1) break;
    const block = text.slice(open + 1, close);
    const read = (prop: string): string | undefined => {
      const r = new RegExp(`${prop.replace(/-/g, '\\-')}\\s*:\\s*([^;}]+)`, 'i').exec(block);
      return r ? r[1].trim() : undefined;
    };
    const face: FontFaceDecl = {
      fontFamily: read('font-family'),
      src: read('src'),
      fontWeight: read('font-weight'),
      fontStyle: read('font-style'),
      fontDisplay: read('font-display'),
    };
    if (face.fontFamily && face.src) faces.push(face);
    re.lastIndex = close + 1; // resume after the block (not inside it)
  }
  return faces;
};

/** Extract `url(...)` + optional `format(...)` pairs from a CSS `src` descriptor. */
const parseSrcUrls = (src: string): { url: string; format?: string }[] => {
  const out: { url: string; format?: string }[] = [];
  const re = /url\(\s*['"]?([^'")]+)['"]?\s*\)(?:\s*format\(\s*['"]?([^'")]+)['"]?\s*\))?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    out.push({ url: m[1].trim(), format: m[2]?.trim() });
  }
  return out;
};

const isSafeFontWeight = (v?: string): v is string =>
  !!v && /^[0-9]{1,4}$|^(?:normal|bold|bolder|lighter)$/i.test(v.trim());
const isSafeFontStyle = (v?: string): v is string =>
  !!v && /^(?:normal|italic|oblique(?:\s+[0-9]+deg)?)$/i.test(v.trim());
const isSafeFontDisplay = (v?: string): v is string =>
  !!v && /^(?:auto|block|swap|fallback|optional)$/i.test(v.trim());

const FONT_FORMAT_HINT: Record<string, string> = {
  woff2: 'woff2',
  woff: 'woff',
  ttf: 'truetype',
  otf: 'opentype',
};

interface EpubExtractContext {
  opfDir: string;
  manifest: Map<string, { href: string; mediaType: string }>;
  entries: Map<string, Entry>;
  readText: (name: string) => Promise<string>;
  readBlob: (name: string) => Promise<Blob | null>;
}

/**
 * Extract embedded fonts: scan the OPF manifest + chapter stylesheet links for
 * CSS, pull @font-face rules out, resolve their font files against the zip,
 * and re-emit them as @font-face rules with data: URLs. Only whitelisted
 * descriptors survive (font-family/src/weight/style/display) and srcs are
 * ALWAYS data: URLs we build ourselves — book CSS never touches the DOM
 * directly, so no arbitrary styles or remote fetches can sneak in.
 *
 * Known limitation: `@import` chains inside book CSS are not followed (an
 * @font-face defined in an imported stylesheet would be missed). EPUBs almost
 * always list every stylesheet in the manifest, so this is best-effort.
 */
const extractEpubFonts = async (
  ctx: EpubExtractContext,
  stylesheetPaths: Set<string>,
): Promise<{ fontCss?: string; fontFamily?: string }> => {
  const { opfDir, manifest, entries, readText, readBlob } = ctx;

  // Font files: manifest items with a font media type, or a font extension
  // (some EPUBs mark fonts as application/octet-stream).
  const fontEntries = new Map<string, string>(); // resolved path → mime
  for (const { href, mediaType } of manifest.values()) {
    const resolved = resolveHref(opfDir, href);
    if (!entries.has(resolved)) continue;
    const ext = fontExt(resolved);
    const mime = isFontMediaType(mediaType)
      ? mediaType
      : ext && FONT_MIME_BY_EXT[ext];
    if (mime) fontEntries.set(resolved, mime);
  }

  // Stylesheets: manifest text/css items + <link rel="stylesheet"> hrefs.
  const cssPaths = new Set<string>();
  for (const { href, mediaType } of manifest.values()) {
    const resolved = resolveHref(opfDir, href);
    if (/^text\/css$/i.test(mediaType) || /\.css$/i.test(resolved)) cssPaths.add(resolved);
  }
  for (const p of stylesheetPaths) cssPaths.add(p);

  const out: string[] = [];
  const seen = new Set<string>(); // family|weight|style — dedupe across CSS files
  let primaryFamily: string | undefined;

  for (const cssPath of cssPaths) {
    const cssDir = cssPath.includes('/') ? cssPath.slice(0, cssPath.lastIndexOf('/') + 1) : '';
    const css = await readText(cssPath).catch(() => '');
    for (const face of parseFontFaces(css)) {
      const family = (face.fontFamily || '').replace(/^['"]|['"]$/g, '').trim();
      if (!family) continue;
      const candidates = parseSrcUrls(face.src || '')
        .filter(u => u.url && !/^(?:data:|https?:|\/\/)/i.test(u.url))
        .map(u => ({ ...u, resolved: resolveHref(cssDir, u.url.split(/[?#]/)[0]) }))
        .filter(c => fontEntries.has(c.resolved));
      if (candidates.length === 0) continue;
      // Prefer the smallest web format (woff2 < woff < ttf/otf).
      candidates.sort((a, b) => {
        const pa = FONT_EXT_PREFERENCE.indexOf(fontExt(a.resolved) || '');
        const pb = FONT_EXT_PREFERENCE.indexOf(fontExt(b.resolved) || '');
        return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb);
      });
      const chosen = candidates[0];
      const blob = await readBlob(chosen.resolved);
      if (!blob || blob.size === 0) continue;

      const key = `${family}|${face.fontWeight || ''}|${face.fontStyle || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const mime = fontEntries.get(chosen.resolved) as string;
      const dataUrl = await blobToBase64DataUrl(blob, mime);
      // The CSS-provided format hint is the ONLY unvalidated value that reaches
      // the injected CSS — restrict it to a safe token or fall back to the
      // extension-derived hint (a hostile value could corrupt string parsing).
      const rawFormat =
        chosen.format || FONT_FORMAT_HINT[fontExt(chosen.resolved) || ''] || 'opentype';
      const formatHint = /^[a-z0-9-]+$/i.test(rawFormat)
        ? rawFormat
        : FONT_FORMAT_HINT[fontExt(chosen.resolved) || ''] || 'opentype';
      // Quotes AND backslashes are stripped so the face name can never break
      // out of (or be misparsed in) the emitted CSS string.
      const safeFamily = family.replace(/["\\]/g, '');
      const parts = [
        `font-family: "${safeFamily}"`,
        `src: url(${dataUrl}) format("${formatHint}")`,
      ];
      if (isSafeFontWeight(face.fontWeight)) parts.push(`font-weight: ${face.fontWeight.trim()}`);
      if (isSafeFontStyle(face.fontStyle)) parts.push(`font-style: ${face.fontStyle.trim()}`);
      if (isSafeFontDisplay(face.fontDisplay)) parts.push(`font-display: ${face.fontDisplay.trim()}`);
      out.push(`@font-face { ${parts.join('; ')}; }`);
      if (!primaryFamily) primaryFamily = safeFamily;
    }
  }

  if (out.length === 0) return {};
  return { fontCss: out.join('\n'), fontFamily: primaryFamily };
};

const parseEpub = async (file: File, options: ParseBookOptions = {}): Promise<ParsedBook> => {
  const zipReader = new ZipReader(new BlobReader(file));
  try {
    let entries: Entry[];
    try {
      entries = await zipReader.getEntries();
    } catch (err) {
      throw new Error(`Not a valid EPUB (zip) file: ${err instanceof Error ? err.message : 'unknown error'}`);
    }

    const entryByName = new Map<string, Entry>(entries.map(e => [e.filename, e]));
    const readText = async (name: string): Promise<string> => {
      const entry = entryByName.get(name);
      if (!entry || !('getData' in entry)) throw new Error(`Missing file in EPUB: ${name}`);
      return entry.getData(new TextWriter());
    };
    const readBlob = async (name: string): Promise<Blob | null> => {
      const entry = entryByName.get(name);
      if (!entry || !('getData' in entry)) return null;
      return entry.getData(new BlobWriter());
    };

    // 1. container.xml → root OPF path
    const containerDoc = parseXml(await readText('META-INF/container.xml'));
    const rootfilePath = containerDoc.querySelector('rootfile')?.getAttribute('full-path');
    if (!rootfilePath) throw new Error('EPUB container.xml has no rootfile');

    const opfDir = rootfilePath.includes('/')
      ? rootfilePath.slice(0, rootfilePath.lastIndexOf('/') + 1)
      : '';
    const opfDoc = parseXmlWithHtmlFallback(await readText(rootfilePath));

    // 2. metadata (dc:title / dc:creator / dc:language)
    const dc = (tag: string): string | undefined => {
      const nodes = opfDoc.getElementsByTagName(`dc:${tag}`);
      return nodes.length > 0 ? (nodes[0].textContent || '').trim() || undefined : undefined;
    };
    const title = dc('title') || file.name.replace(/\.epub$/i, '');
    const author = dc('creator');
    const language = normalizeLanguage(dc('language'));

    // 3. manifest (id → href/mediaType) + spine (ordered idrefs)
    const manifest = new Map<string, { href: string; mediaType: string }>();
    for (const item of Array.from(opfDoc.querySelectorAll('manifest > item'))) {
      const id = item.getAttribute('id');
      const href = item.getAttribute('href');
      if (id && href) manifest.set(id, { href, mediaType: item.getAttribute('media-type') || '' });
    }

    const chapterHrefs: string[] = [];
    const seen = new Set<string>();
    for (const itemref of Array.from(opfDoc.querySelectorAll('spine > itemref'))) {
      const id = itemref.getAttribute('idref');
      const item = id ? manifest.get(id) : undefined;
      if (!item || !isHtmlMediaType(item.mediaType, item.href)) continue;
      const path = resolveHref(opfDir, item.href);
      if (seen.has(path)) continue;
      seen.add(path);
      chapterHrefs.push(path);
    }

    // 3b. cover image: <meta name="cover" content="id"> → manifest item
    let cover: Blob | undefined;
    const coverMeta = Array.from(opfDoc.querySelectorAll('meta[name="cover"]'))[0];
    const coverItem = coverMeta ? manifest.get(coverMeta.getAttribute('content') || '') : undefined;
    if (coverItem && /^image\//i.test(coverItem.mediaType)) {
      const coverBlob = await readBlob(resolveHref(opfDir, coverItem.href));
      if (coverBlob && coverBlob.size > 0) cover = coverBlob;
    }

    if (chapterHrefs.length === 0) throw new Error('No readable chapters found in EPUB');

    // 4. extract text + HTML per chapter (HTML fallback handles non-well-formed XHTML)
    const chapters: string[] = [];
    const bookChapters: BookChapter[] = [];
    const stylesheetPaths = new Set<string>(); // <link rel="stylesheet"> hrefs → font CSS
    for (const path of chapterHrefs) {
      const chapterDoc = parseXmlWithHtmlFallback(await readText(path));
      const body = chapterDoc.querySelector('body') ?? chapterDoc;
      const chapterDir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';

      // Stylesheets referenced by this chapter (embedded fonts live in CSS).
      for (const link of Array.from(chapterDoc.querySelectorAll('link[rel="stylesheet"]'))) {
        const href = link.getAttribute('href');
        if (href) stylesheetPaths.add(resolveHref(chapterDir, href));
      }

      // Inline images: resolve each <img src> against the chapter's directory,
      // read the blob from the zip, and downscale it to a data URL in the
      // browser. Unresolvable images keep their src — the sanitizer swaps
      // them for alt text at render time.
      if (options.toDataUrl) {
        const pending: Promise<void>[] = [];
        for (const img of Array.from(body.querySelectorAll('img'))) {
          const src = img.getAttribute('src');
          if (!src || /^(?:data:|https?:|#)/i.test(src)) continue;
          const resolved = resolveHref(chapterDir, src);
          pending.push((async () => {
            try {
              const blob = await readBlob(resolved);
              if (blob) img.setAttribute('src', await options.toDataUrl!(blob));
            } catch {
              // leave the original src — sanitizer alt-fallback handles it
            }
          })());
        }
        await Promise.all(pending);
      }

      const text = extractTextFromDom(body);
      if (!text) continue; // skip empty/cover-only files
      chapters.push(text);
      // Strip the first heading so it isn't duplicated by the reader header
      // (only when other content remains).
      const firstHeading = body.querySelector('h1, h2, h3, h4, h5, h6');
      const fallbackTitle = `Chapter ${bookChapters.length + 1}`;
      const title = chapterTitleFrom(body, fallbackTitle);
      let html = serializeInner(body);
      if (firstHeading) {
        firstHeading.remove();
        const stripped = serializeInner(body).trim();
        if (stripped.length > 0) html = stripped;
      }
      bookChapters.push({ id: `ch-${bookChapters.length + 1}`, title, html });
    }

    const content = joinChapters(chapters);
    if (!content) throw new Error('EPUB contains no extractable text');

    // 5. embedded fonts: @font-face CSS → data: URLs
    const { fontCss, fontFamily } = await extractEpubFonts(
      { opfDir, manifest, entries: entryByName, readText, readBlob },
      stylesheetPaths,
    );

    return {
      title,
      author,
      language,
      content,
      format: 'epub',
      chapters: chunkChapters(bookChapters),
      cover,
      fontCss,
      fontFamily,
    };
  } finally {
    await zipReader.close();
  }
};

const parseFb2 = async (file: File, options: ParseBookOptions = {}): Promise<ParsedBook> => {
  const doc = parseXml(await file.text());

  const q = (selector: string): string | undefined =>
    doc.querySelector(selector)?.textContent?.trim() || undefined;

  const title = q('description > title-info > book-title') || q('book-title');
  const firstName = q('description > title-info > author > first-name');
  const lastName = q('description > title-info > author > last-name');
  const author = [firstName, lastName].filter(Boolean).join(' ') || undefined;
  const language = normalizeLanguage(q('description > title-info > lang'));

  // All embedded binaries (images) → id → Blob map, used for both the cover
  // and inline <image xlink:href="#id"> elements.
  const binaries = new Map<string, { blob: Blob; contentType?: string }>();
  for (const binaryEl of Array.from(doc.querySelectorAll('binary'))) {
    const id = binaryEl.getAttribute('id');
    if (!id || !binaryEl.textContent) continue;
    try {
      const b64 = binaryEl.textContent.replace(/\s+/g, '');
      const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      if (bytes.length > 0) {
        binaries.set(id, {
          blob: new Blob([bytes], { type: binaryEl.getAttribute('content-type') || 'image/jpeg' }),
          contentType: binaryEl.getAttribute('content-type') || undefined,
        });
      }
    } catch {
      // malformed base64 — skip rather than failing the import
    }
  }

  // Cover image: <description><coverpage><image xlink:href="#id"/>
  let cover: Blob | undefined;
  const coverImg = doc.querySelector('description > coverpage > image');
  const coverId = (coverImg?.getAttribute('xlink:href') || coverImg?.getAttribute('href'))?.replace(/^#/, '');
  if (coverId) cover = binaries.get(coverId)?.blob;

  // First <body> is the main text; skip binary attachments
  const body = doc.querySelector('FictionBook > body');
  if (!body) throw new Error('FB2 file has no body');
  const clone = body.cloneNode(true) as Element;
  clone.querySelectorAll('binary').forEach(b => b.remove());

  // Inline images: <image xlink:href="#id"/> → <img src="data:..."> (browser).
  if (options.toDataUrl) {
    const pending: Promise<void>[] = [];
    for (const imgEl of Array.from(clone.querySelectorAll('image'))) {
      const href = imgEl.getAttribute('xlink:href') || imgEl.getAttribute('href') || '';
      const bin = binaries.get(href.replace(/^#/, ''));
      if (!bin) {
        imgEl.remove();
        continue;
      }
      pending.push((async () => {
        try {
          const newImg = doc.createElement('img');
          newImg.setAttribute('src', await options.toDataUrl!(bin.blob));
          // FB2 <image> can carry alt/title — keep them for a11y + fallback.
          const alt = imgEl.getAttribute('alt') || imgEl.getAttribute('title');
          if (alt) newImg.setAttribute('alt', alt);
          imgEl.parentNode?.replaceChild(newImg, imgEl);
        } catch {
          imgEl.remove();
        }
      })());
    }
    await Promise.all(pending);
  }

  // Plain text first (keeps section titles — extracted before they're stripped below)
  const content = extractTextFromDom(clone);
  if (!content) throw new Error('FB2 file contains no extractable text');

  // Chapters = top-level <section>s; each keeps its title, HTML sans the <title>
  const chapters: BookChapter[] = [];
  const sections = Array.from(clone.children).filter(
    el => el.tagName.toLowerCase() === 'section',
  );
  if (sections.length === 0) {
    chapters.push({
      id: 'ch-1',
      title: title || 'Chapter 1',
      html: serializeInner(clone),
    });
  } else {
    sections.forEach((section, i) => {
      const titleEl = section.querySelector('title');
      const chapterTitle = titleEl ? extractTextFromDom(titleEl) : `Chapter ${i + 1}`;
      titleEl?.remove();
      chapters.push({
        id: `ch-${i + 1}`,
        title: chapterTitle || `Chapter ${i + 1}`,
        html: serializeInner(section),
      });
    });
  }

  return { title, author, language, content, format: 'fb2', chapters: chunkChapters(chapters), cover };
};

/** Parse an uploaded .epub or .fb2 file into plain text + metadata. */
export const parseBookFile = async (file: File, options: ParseBookOptions = {}): Promise<ParsedBook> => {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (ext === 'epub') return parseEpub(file, options);
  if (ext === 'fb2') return parseFb2(file, options);
  throw new Error('Unsupported file type — use .epub or .fb2');
};
