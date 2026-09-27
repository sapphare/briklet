// Smoke test for the book import parser (EPUB + FB2). Run: npm run test:books
// Self-contained: builds its own fixtures inline (no files on disk needed).
import { DOMParser, Node } from 'linkedom';
globalThis.DOMParser = DOMParser;
globalThis.Node = Node;

import { BlobWriter, TextReader, Uint8ArrayReader, ZipWriter } from '@zip.js/zip.js/lib/zip-native.js';

// 1x1 transparent PNG — cover fixture
const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const pngBytes = Uint8Array.from(atob(PNG_B64), c => c.charCodeAt(0));
const { parseBookFile, chunkChapters, chunkPlainText, MAX_CHAPTER_CHARS } = await import('../src/lib/books.ts');

// --- Fixtures ---------------------------------------------------------------

const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;

const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">test-1</dc:identifier>
    <dc:title>La Danse de la Joie</dc:title>
    <dc:creator>Un Auteur</dc:creator>
    <dc:language>fr</dc:language>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    <item id="c1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="chapter2.xhtml" media-type="application/xhtml+xml"/>
    <item id="cover-img" href="cover.png" media-type="image/png"/>
  </manifest>
  <spine><itemref idref="c1"/><itemref idref="c2"/></spine>
</package>`;

const ch1 = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Ch 1</title></head><body>
<h1>Chapitre Un</h1><p>Le réveil est facile. Le caca est parfait.</p></body></html>`;

// Deliberately NOT well-formed XML -> exercises the HTML-parsing fallback
const ch2 = `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapitre Deux</h1>
<p>Mon style est clinquant. <b>La vie est biscuit.`;

const fb2 = `<?xml version="1.0" encoding="UTF-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0">
  <description><title-info>
    <author><first-name>Alexandre</first-name><last-name>Dumas</last-name></author>
    <book-title>Les Trois Mousquetaires</book-title><lang>fr</lang>
  </title-info><coverpage><image xlink:href="#mycover"/></coverpage></description>
  <body><section><title><p>Chapitre Premier</p></title>
    <p>On ne voyait pas encore. Le réveil est facile.</p></section></body>
  <binary id="mycover" content-type="image/png">${PNG_B64}</binary>
</FictionBook>`;

// --- Font fixture: EPUB with embedded @font-face CSS + font binaries ---------

const fontsCss = `/* book stylesheet */
@font-face {
  font-family: "Book Serif";
  src: url("../fonts/bookserif.otf") format("opentype");
  font-weight: 400;
  font-style: normal;
}
@font-face {
  font-family: "Book Serif";
  src: url("../fonts/bookserif-italic.otf") format("opentype");
  font-weight: 400;
  font-style: italic;
}
@font-face {
  font-family: "Missing Font";
  src: url("../fonts/nope.woff2") format("woff2");
}
@font-face {
  font-family: "Multi Face";
  src: url("../fonts/bookserif-2.woff2") format("woff2"), url("../fonts/bookserif-2.otf") format("opentype");
  font-weight: 700;
}
@font-face {
  font-family: "Tricky";
  src: url("../fonts/bookserif.otf") format(opentype@2x);
}
body { font-family: "Book Serif", serif; }`;

const fontOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">font-test</dc:identifier>
    <dc:title>Font Test Book</dc:title>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="c1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="css1" href="styles/fonts.css" media-type="text/css"/>
    <item id="font1" href="fonts/bookserif.otf" media-type="application/vnd.ms-opentype"/>
    <item id="font2" href="fonts/bookserif-italic.otf" media-type="application/octet-stream"/>
    <item id="font3" href="fonts/bookserif-2.woff2" media-type="font/woff2"/>
    <item id="font4" href="fonts/bookserif-2.otf" media-type="font/otf"/>
  </manifest>
  <spine><itemref idref="c1"/></spine>
</package>`;

const fontCh1 = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Ch 1</title>
<link rel="stylesheet" href="styles/fonts.css"/></head><body>
<h1>Font Chapter</h1><p>Some text with the embedded font.</p></body></html>`;

const fontBytes = Uint8Array.from({ length: 128 }, (_, i) => (i * 7) % 251); // arbitrary binary

// Build the EPUB zip in memory
const epubZip = new ZipWriter(new BlobWriter());
await epubZip.add('mimetype', new TextReader('application/epub+zip'), { level: 0 });
await epubZip.add('META-INF/container.xml', new TextReader(containerXml));
await epubZip.add('OEBPS/content.opf', new TextReader(opf));
await epubZip.add('OEBPS/chapter1.xhtml', new TextReader(ch1));
await epubZip.add('OEBPS/chapter2.xhtml', new TextReader(ch2));
await epubZip.add('OEBPS/cover.png', new Uint8ArrayReader(pngBytes));
const epubBlob = await epubZip.close();

// Build the font EPUB zip in memory
const fontZip = new ZipWriter(new BlobWriter());
await fontZip.add('mimetype', new TextReader('application/epub+zip'), { level: 0 });
await fontZip.add('META-INF/container.xml', new TextReader(containerXml));
await fontZip.add('OEBPS/content.opf', new TextReader(fontOpf));
await fontZip.add('OEBPS/chapter1.xhtml', new TextReader(fontCh1));
await fontZip.add('OEBPS/styles/fonts.css', new TextReader(fontsCss));
await fontZip.add('OEBPS/fonts/bookserif.otf', new Uint8ArrayReader(fontBytes));
await fontZip.add('OEBPS/fonts/bookserif-italic.otf', new Uint8ArrayReader(fontBytes));
await fontZip.add('OEBPS/fonts/bookserif-2.woff2', new Uint8ArrayReader(fontBytes));
await fontZip.add('OEBPS/fonts/bookserif-2.otf', new Uint8ArrayReader(fontBytes));
const fontBlob = await fontZip.close();

const epubFile = new File([epubBlob], 'briklet-test.epub');
const fontEpubFile = new File([fontBlob], 'briklet-fonts.epub');
const fb2File = new File([fb2], 'briklet-test.fb2');

// --- Parse + assert ----------------------------------------------------------

import { assert } from './test-helpers.mjs';

const epub = await parseBookFile(epubFile);
assert(epub.title === 'La Danse de la Joie', `epub title, got "${epub.title}"`);
assert(epub.author === 'Un Auteur', `epub author, got "${epub.author}"`);
assert(epub.language === 'fr', `epub language, got "${epub.language}"`);
assert(epub.format === 'epub', `epub format, got "${epub.format}"`);
assert(epub.cover instanceof Blob && epub.cover.size > 0, 'epub cover extracted from manifest meta');
assert(epub.content.includes('Chapitre Un'), 'epub chapter 1 heading missing');
assert(epub.content.includes('Le caca est parfait'), 'epub chapter 1 text missing');
assert(epub.content.includes('La vie est biscuit'), 'epub malformed chapter 2 (HTML fallback) text missing');

// Chapter reader data (per-chapter HTML + titles)
assert(Array.isArray(epub.chapters) && epub.chapters.length === 2, `epub chapters count, got ${epub.chapters?.length}`);
assert(epub.chapters[0].title === 'Chapitre Un', `epub ch1 title, got "${epub.chapters[0].title}"`);
assert(epub.chapters[1].title === 'Chapitre Deux', `epub ch2 title (HTML fallback), got "${epub.chapters[1].title}"`);
assert(epub.chapters[0].html.includes('<p>'), 'epub ch1 html should contain paragraphs');
assert(epub.chapters[0].html.includes('Le réveil est facile'), 'epub ch1 html should contain chapter text');
assert(!epub.chapters[0].html.includes('<h1'), 'epub ch1 heading should be stripped from html (reader shows it as header)');
assert(epub.chapters[1].html.includes('<b>La vie est biscuit.</b>'), 'malformed chapter html should preserve inline <b> via HTML fallback');

const fontEpub = await parseBookFile(fontEpubFile);
assert(fontEpub.fontCss && fontEpub.fontCss.includes('@font-face'), 'embedded @font-face rules extracted');
assert(fontEpub.fontCss.includes('Book Serif'), `font-family preserved, got: ${fontEpub.fontCss.slice(0, 80)}`);
assert(
  fontEpub.fontCss.includes('data:application/vnd.ms-opentype;base64,'),
  'font binary inlined via manifest media type',
);
assert(fontEpub.fontCss.includes('data:font/otf;base64,'), 'octet-stream font detected via .otf extension');
assert(fontEpub.fontCss.includes('font-weight: 400'), 'font-weight descriptor preserved');
assert(fontEpub.fontCss.includes('font-style: italic'), 'font-style descriptor preserved');
assert(fontEpub.fontCss.includes('format("opentype")'), 'format hint preserved from CSS');
assert(!fontEpub.fontCss.includes('Missing Font'), 'font-face with unresolvable file skipped');
assert(fontEpub.fontFamily === 'Book Serif', `primary fontFamily, got "${fontEpub.fontFamily}"`);
assert(!fontEpub.fontCss.includes('font-family: "Book Serif", serif'), 'no body selectors emitted — @font-face rules only');
assert(fontEpub.fontCss.includes('data:font/woff2;base64,'), 'multi-candidate face prefers the woff2 source');
assert(!fontEpub.fontCss.includes('opentype@2x'), 'hostile format hint rejected (falls back to extension-derived hint)');
assert(fontEpub.fontCss.includes('font-family: "Tricky"') && fontEpub.fontCss.includes('format("opentype")'),
  'face with rejected format hint still emitted with the safe extension hint');
assert(fontEpub.fontCss.split('@font-face').length === 5, 'exactly 4 faces emitted (2 Book Serif + Multi Face + Tricky)');

const fb2Book = await parseBookFile(fb2File);
assert(fb2Book.title === 'Les Trois Mousquetaires', `fb2 title, got "${fb2Book.title}"`);
assert(fb2Book.author === 'Alexandre Dumas', `fb2 author, got "${fb2Book.author}"`);
assert(fb2Book.language === 'fr', `fb2 language, got "${fb2Book.language}"`);
assert(fb2Book.format === 'fb2', `fb2 format, got "${fb2Book.format}"`);
assert(fb2Book.cover instanceof Blob && fb2Book.cover.size > 0, 'fb2 cover extracted from binary element');
assert(fb2Book.content.includes('Chapitre Premier'), 'fb2 section title missing');
assert(fb2Book.content.includes('Le réveil est facile'), 'fb2 text missing');

assert(Array.isArray(fb2Book.chapters) && fb2Book.chapters.length === 1, `fb2 chapters count, got ${fb2Book.chapters?.length}`);
assert(fb2Book.chapters[0].title === 'Chapitre Premier', `fb2 chapter title, got "${fb2Book.chapters[0].title}"`);
assert(fb2Book.chapters[0].html.includes('<p>'), 'fb2 chapter html should contain paragraphs');
assert(!/\<title\b/.test(fb2Book.chapters[0].html), 'fb2 section <title> should be stripped from chapter html');
assert(fb2Book.chapters[0].html.includes('On ne voyait pas encore'), 'fb2 chapter html should contain section text');

// --- Chapter chunking (perf: bound the rendered DOM per chapter) ------------

const bigHtml = Array.from({ length: 400 }, (_, i) =>
  `<p>Параграф номер ${i}: Он не отвечал ни слова, но взгляд его говорил всё — длинный русский текст для проверки разбиения глав на части.</p>`,
).join('\n');
const bigChapter = { id: 'ch-1', title: 'Большая глава', html: bigHtml };
const smallChapter = { id: 'ch-2', title: 'Маленькая', html: '<p>Маленькая глава.</p>' };

const chunked = chunkChapters([bigChapter, smallChapter]);
assert(chunked.length >= 3, `big chapter should split into several parts, got ${chunked.length}`);
assert(chunked.every(c => c.html.length <= MAX_CHAPTER_CHARS), 'every chunk must be under the char cap');
assert(chunked[0].title.includes('· 1/'), `chunk titles should carry a part suffix, got "${chunked[0].title}"`);
assert(chunked.every(c => c.html.trim().startsWith('<p>')), 'chunks must start on a block boundary');
assert(chunked.some(c => c.id === 'ch-2'), 'small chapters must pass through untouched');
assert(chunked.filter(c => c.id === 'ch-2').length === 1, 'small chapter not duplicated');
// Text is preserved across the split (concatenate stripped chunk text).
const joined = chunked
  .filter(c => c.id.startsWith('ch-1'))
  .map(c => c.html.replace(/<[^>]+>/g, ''))
  .join(' ');
assert(joined.includes('Параграф номер 0') && joined.includes('Параграф номер 399'), 'all paragraphs preserved across chunks');

// --- Chunking with inline image data URLs (must never split mid-<img src>) ---

// Realistic base64: includes + and / chars (not just 'A's)
const b64Chars = 'A+/=';
const giantDataUrl = `data:image/png;base64,${Array.from({ length: MAX_CHAPTER_CHARS }, (_, i) => b64Chars[i % 4]).join('')}`;

// Case 1: the images alone push the chapter over the cap. Block-boundary
// splitting may separate a trailing <p> from the image block (both remain
// valid HTML fragments) — the hard rule is that a cut can NEVER land inside
// the <img src> attribute.
const imgOnly = chunkChapters([{
  id: 'ch-img',
  title: 'Image',
  html: `<p>Начало.</p><img src="${giantDataUrl}" alt="big picture"/><p>Конец.</p>`,
}]);
for (const c of imgOnly) {
  assert(
    !c.html.includes('src="data:') || c.html.includes(`src="${giantDataUrl}"`),
    'no image-heavy chunk may contain a truncated data-URL src',
  );
}
assert(imgOnly.some(c => c.html.includes(`src="${giantDataUrl}"`)), 'data URL preserved intact when chapter is image-heavy');

// Case 1b: an <img> as the FIRST element (masked token at position 0) must
// also survive intact.
const imgFirst = chunkChapters([{
  id: 'ch-imgfirst',
  title: 'Img first',
  html: `<img src="${giantDataUrl}" alt="lead image"/>`,
}]);
assert(imgFirst.length === 1, `img-first chapter should stay whole, got ${imgFirst.length}`);
assert(imgFirst[0].html.includes(`src="${giantDataUrl}"`), 'img-first chapter keeps its full data URL');

// Case 2: text AND images both over the cap → hard-split happens, but every
// chunk must contain either no image or a fully intact src attribute.
const mixedHtml =
  Array.from({ length: 500 }, (_, i) => `<p>Слово ${i} и ещё немного текста для объёма.</p>`).join('') +
  `<p>Финал.</p><img src="${giantDataUrl}" alt="pic"/>`;
const mixed = chunkChapters([{ id: 'ch-mix', title: 'Mixed', html: mixedHtml }]);
assert(mixed.length > 1, `mixed chapter should split, got ${mixed.length}`);
// A chunk holding the image legitimately exceeds the cap by the size of the
// <img> tag itself (src value is exactly MAX_CHAPTER_CHARS long) — that's
// expected and preferable to slicing the attribute.
assert(mixed.every(c => c.html.length <= MAX_CHAPTER_CHARS + 120), 'every mixed chunk under the cap (+img tag slack)');
for (const c of mixed) {
  assert(
    !c.html.includes('src="data:') || c.html.includes(`src="${giantDataUrl}"`),
    'no chunk may contain a truncated data-URL src',
  );
}
assert(mixed.some(c => c.html.includes(`src="${giantDataUrl}"`)), 'image survives somewhere intact');

// --- Plain-text chunking (perf: oversized pasted texts become chapters) ----

const novelText = Array.from({ length: 400 }, (_, i) =>
  `Глава ${i}: Он не отвечал ни слова, но взгляд его говорил всё.`.repeat(4),
).join('\n\n');
const parts = chunkPlainText(novelText, 'Три мушкетёра');
assert(parts.length >= 3, `big plain text should chunk into parts, got ${parts.length}`);
// Parts are bounded by the cap plus the </p><p> separator overhead (~7
// chars × paragraph count in the chunk) — same characteristic as
// chunkChapters. The point is they're tiny vs. the whole novel.
assert(parts.every(p => p.html.length <= MAX_CHAPTER_CHARS + 1500), 'every part under the char cap (+separator overhead)');
assert(parts.every(p => p.html.trim().startsWith('<p>') && p.html.trim().endsWith('</p>')), 'parts are wrapped in <p>');
assert(parts.every(p => p.id.startsWith('part-')), 'parts carry part-N ids');
assert(parts.some(p => p.title.startsWith('Part ')), 'multi-part results get Part N titles');
const joinedText = parts.map(p => p.html.replace(/<[^>]+>/g, '')).join(' ');
assert(joinedText.includes('Глава 0') && joinedText.includes('Глава 399'), 'all text preserved across parts');
assert(joinedText.split(' ').filter(Boolean).length > 1000, 'chunking preserves word count');

// Single small text -> one chapter titled with the caller's title.
const single = chunkPlainText('Маленький текст для чтения.', 'Короткий рассказ');
assert(single.length === 1, `small text stays one chapter, got ${single.length}`);
assert(single[0].title === 'Короткий рассказ', `single chapter keeps caller title, got "${single[0].title}"`);
assert(single[0].html === '<p>Маленький текст для чтения.</p>', 'small text wrapped in one <p>');

// Single newlines become <br/> (poems/verses survive), special chars escaped.
const verse = chunkPlainText('Строка один\nСтрока два', 'Стих');
assert(verse[0].html.includes('<br/>'), 'single newline becomes <br/>');
const escaped = chunkPlainText('Кусок <b>текста</b> & "кавычки"', 'X');
assert(escaped[0].html.includes('&lt;b&gt;текста&lt;/b&gt;'), 'HTML-ish characters escaped in plain-text chunks');
assert(escaped[0].html.includes('&amp;'), '& escaped');

// One giant unbroken paragraph still gets hard-split.
const blob = 'слово '.repeat(MAX_CHAPTER_CHARS + 500);
const blobParts = chunkPlainText(blob, 'Блок');
assert(blobParts.length >= 2, `giant single block hard-splits, got ${blobParts.length}`);
assert(blobParts.every(p => p.html.length <= MAX_CHAPTER_CHARS + 20), 'hard-split parts under the cap');

console.log('ALL ASSERTIONS PASSED ✅');
console.log(JSON.stringify({
  epub: {
    title: epub.title,
    author: epub.author,
    language: epub.language,
    contentLength: epub.content.length,
    chapters: epub.chapters.map(c => ({ title: c.title, htmlLength: c.html.length })),
  },
  fb2: {
    title: fb2Book.title,
    author: fb2Book.author,
    language: fb2Book.language,
    contentLength: fb2Book.content.length,
    chapters: fb2Book.chapters.map(c => ({ title: c.title, htmlLength: c.html.length })),
  },
  chunking: { inputChapters: 2, outputChapters: chunked.length, maxChunkChars: Math.max(...chunked.map(c => c.html.length)) },
}, null, 2));
