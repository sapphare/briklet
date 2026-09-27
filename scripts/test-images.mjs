// Unit tests for the annotation image URL policy (src/lib/images.ts).
// Run: node scripts/test-images.mjs
import { assert } from './test-helpers.mjs';
import { isRenderableImageUrl } from '../src/lib/images.ts';

// --- https/http links (user-typed, own annotations) ---
assert(isRenderableImageUrl('https://upload.wikimedia.org/wikipedia/commons/a.jpg'), 'https URL allowed');
assert(isRenderableImageUrl('http://example.com/pic.png'), 'http URL allowed');
assert(isRenderableImageUrl('  https://example.com/pic.png  '), 'surrounding whitespace trimmed');

// --- data: raster URLs (same form the book HTML allowlist accepts) ---
assert(isRenderableImageUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png allowed');
assert(isRenderableImageUrl('data:image/jpeg;base64,/9j/4AAQ'), 'data:image/jpeg allowed');
assert(isRenderableImageUrl('data:image/webp;base64,UklGRg=='), 'data:image/webp allowed');
assert(isRenderableImageUrl('data:image/gif;base64,R0lGODlh'), 'data:image/gif allowed');
assert(isRenderableImageUrl('data:image/JPEG;base64,/9j/'), 'mime case-insensitive');

// --- rejected ---
assert(!isRenderableImageUrl(''), 'empty → rejected');
assert(!isRenderableImageUrl('   '), 'whitespace-only → rejected');
assert(!isRenderableImageUrl('example.com/pic.png'), 'scheme-less relative path → rejected');
assert(!isRenderableImageUrl('/images/pic.png'), 'root-relative path → rejected');
assert(!isRenderableImageUrl('file:///etc/passwd'), 'file: scheme → rejected');
assert(!isRenderableImageUrl('blob:https://example.com/uuid'), 'blob: → rejected');
assert(!isRenderableImageUrl('chrome://settings'), 'chrome: → rejected');
assert(!isRenderableImageUrl('javascript:alert(1)'), 'javascript: → rejected');
assert(!isRenderableImageUrl('data:text/html;base64,PGI+'), 'data: non-image → rejected');
assert(!isRenderableImageUrl('data:image/svg+xml;base64,PHN2Zz4='), 'data: svg → rejected (base64-raster only)');
assert(!isRenderableImageUrl('data:image/png;utf8,iVBOR'), 'data: non-base64 encoding → rejected');
assert(!isRenderableImageUrl('https://'), 'bare scheme → rejected');

console.log('ALL IMAGE ASSERTIONS PASSED ✅');
