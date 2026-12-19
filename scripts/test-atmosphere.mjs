// Unit tests for Reading Atmosphere (src/lib/atmosphere.ts): resolution,
// normalization (incl. imported/legacy settings), upload bounds, bundled art.
import { assert } from './test-helpers.mjs';
import { existsSync, readFileSync } from 'node:fs';
import {
  ATMOSPHERE_LANGUAGES,
  ATMOSPHERE_PHOTO_LANGUAGES,
  hasAtmospherePhoto,
  DEFAULT_ATMOSPHERE_SETTINGS,
  MAX_CUSTOM_IMAGE_DATA_URL_LENGTH,
  MAX_CUSTOM_IMAGE_FILE_BYTES,
  atmosphereSrcForLanguage,
  isSafeCustomAtmosphereImage,
  mostRecentOpenedLanguage,
  normalizeAtmosphereLanguage,
  normalizeAtmosphereSettings,
  resolveAtmosphere,
  validateCustomImageDimensions,
  validateCustomImageFile,
} from '../src/lib/atmosphere.ts';
import { migrateState, CURRENT_SCHEMA_VERSION } from '../src/lib/migrations.ts';

const settings = (atmosphere, homeLanguage) => ({ atmosphere, homeLanguage });
const RASTER = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';

// --- defaults + normalization ----------------------------------------------

assert(DEFAULT_ATMOSPHERE_SETTINGS.mode === 'match', 'default mode is match');
assert(DEFAULT_ATMOSPHERE_SETTINGS.customImage === null, 'default custom image is null');
assert(DEFAULT_ATMOSPHERE_SETTINGS.intensity === 60, 'default intensity 60');
assert(DEFAULT_ATMOSPHERE_SETTINGS.darkness === 35, 'default darkness 35');

assert(normalizeAtmosphereSettings(undefined).mode === 'match', 'missing atmosphere → match');
assert(normalizeAtmosphereSettings(null).customImage === null, 'null atmosphere → null image');
assert(normalizeAtmosphereSettings({ mode: 'bogus' }).mode === 'match', 'invalid mode → match');
assert(normalizeAtmosphereSettings({ mode: 'minimal' }).mode === 'minimal', 'minimal mode preserved');
assert(normalizeAtmosphereSettings({ intensity: -5 }).intensity === 0, 'intensity clamps at 0');
assert(normalizeAtmosphereSettings({ intensity: 250 }).intensity === 100, 'intensity clamps at 100');
assert(normalizeAtmosphereSettings({ darkness: Number.NaN }).darkness === 35, 'NaN darkness → default');
assert(normalizeAtmosphereSettings({ darkness: 'x' }).darkness === 35, 'non-number darkness → default');

// --- custom image safety (imported/foreign settings) ------------------------

assert(isSafeCustomAtmosphereImage(RASTER), 'raster data URL accepted');
assert(isSafeCustomAtmosphereImage('data:image/webp;base64,UklGRg=='), 'webp data URL accepted');
assert(!isSafeCustomAtmosphereImage('https://example.com/bg.jpg'), 'remote URL rejected');
assert(!isSafeCustomAtmosphereImage('data:image/svg+xml;base64,PHN2Zz4='), 'SVG data URL rejected');
assert(!isSafeCustomAtmosphereImage('//example.com/bg.jpg'), 'protocol-relative URL rejected');
assert(!isSafeCustomAtmosphereImage('data:image/png;base64,' + 'A'.repeat(MAX_CUSTOM_IMAGE_DATA_URL_LENGTH)), 'oversized data URL rejected');
assert(!isSafeCustomAtmosphereImage(undefined), 'undefined image rejected');
assert(normalizeAtmosphereSettings({ mode: 'custom', customImage: 'https://x/y.jpg' }).customImage === null,
  'imported remote custom image dropped to null');
assert(normalizeAtmosphereSettings({ mode: 'custom', customImage: RASTER }).customImage === RASTER,
  'valid stored raster preserved by normalization');

// --- language normalization ---------------------------------------------------

assert(normalizeAtmosphereLanguage('fa-IR') === 'fa', 'fa-IR → fa');
assert(normalizeAtmosphereLanguage('ar_EG') === 'ar', 'ar_EG → ar');
assert(normalizeAtmosphereLanguage('EN-us') === 'en', 'EN-us → en');
assert(normalizeAtmosphereLanguage('tg') === 'tg', 'tg → tg');
assert(normalizeAtmosphereLanguage('tr-TR') === 'tr', 'tr-TR → tr');
assert(normalizeAtmosphereLanguage('Persian') === 'fa', 'name slug persian → fa');
assert(normalizeAtmosphereLanguage('italiano') === 'it', 'italiano → it');
assert(normalizeAtmosphereLanguage('zh') === null, 'unsupported language → null');
assert(normalizeAtmosphereLanguage(undefined) === null, 'undefined → null');
assert(normalizeAtmosphereLanguage('') === null, 'empty → null');

assert(atmosphereSrcForLanguage('de') === '/atmospheres/de.webp', 'bundled src for de');
assert(atmosphereSrcForLanguage('fa-IR') === '/atmospheres/fa.webp', 'bundled src normalizes region');
assert(atmosphereSrcForLanguage('zh') === '/atmospheres/neutral.webp', 'unknown language → neutral src');
assert(atmosphereSrcForLanguage(undefined) === '/atmospheres/neutral.webp', 'missing language → neutral, never en');
assert(atmosphereSrcForLanguage('ru') === '/atmospheres/neutral.webp', 'ru (no approved photo) → neutral.webp explicitly');
assert(atmosphereSrcForLanguage('ar-EG') === '/atmospheres/neutral.webp', 'ar (no approved photo) → neutral.webp explicitly');
assert(hasAtmospherePhoto('en') && hasAtmospherePhoto('tg'), 'photo languages recognized');
assert(!hasAtmospherePhoto('ru') && !hasAtmospherePhoto('ar') && !hasAtmospherePhoto('neutral') && !hasAtmospherePhoto(null), 'ru/ar/neutral have no own photo');

// --- resolution ---------------------------------------------------------------

const match = { mode: 'match', customImage: null, intensity: 60, darkness: 35 };
assert(resolveAtmosphere(settings(match), 'fa-IR', 'de').src === '/atmospheres/fa.webp', 'match prefers recent');
assert(resolveAtmosphere(settings(match), 'fa-IR', 'de').mode === 'language', 'match reports language mode');
assert(resolveAtmosphere(settings(match), 'zz', 'de').src === '/atmospheres/de.webp', 'unknown recent falls through to home');
assert(resolveAtmosphere(settings(match), undefined, 'tg').src === '/atmospheres/tg.webp', 'home used when no recent');
assert(resolveAtmosphere(settings(match, 'tr')).src === '/atmospheres/tr.webp', 'stored homeLanguage used when no args');
assert(resolveAtmosphere(settings(match)).src === '/atmospheres/neutral.webp', 'no languages → neutral (no implicit en)');
assert(resolveAtmosphere(settings(match)).mode === 'neutral', 'fallback reports neutral mode');
const ruMatch = resolveAtmosphere(settings(match), 'ru-RU', 'de');
assert(ruMatch.src === '/atmospheres/neutral.webp' && ruMatch.mode === 'neutral', 'recent ru resolves explicitly to neutral photo (no fall-through borrowing)');
const arMatch = resolveAtmosphere(settings(match), undefined, 'ar');
assert(arMatch.src === '/atmospheres/neutral.webp' && arMatch.mode === 'neutral', 'home ar resolves explicitly to neutral photo');

const minimal = resolveAtmosphere(settings({ mode: 'minimal', customImage: null, intensity: 70, darkness: 10 }), 'fa', 'de');
assert(minimal.src === null && minimal.mode === 'minimal', 'minimal → null src');
assert(minimal.intensity === 70 && minimal.darkness === 10, 'minimal keeps clamped values');

assert(resolveAtmosphere(settings({ mode: 'neutral', customImage: null, intensity: 60, darkness: 35 }), 'fa').src
  === '/atmospheres/neutral.webp', 'neutral mode always neutral');

const customOk = resolveAtmosphere(settings({ mode: 'custom', customImage: RASTER, intensity: 60, darkness: 35 }), 'fa');
assert(customOk.src === RASTER && customOk.mode === 'custom', 'custom uses stored raster');
const customMissing = resolveAtmosphere(settings({ mode: 'custom', customImage: null, intensity: 60, darkness: 35 }), 'fa');
assert(customMissing.src === '/atmospheres/neutral.webp' && customMissing.mode === 'neutral',
  'custom without image falls back to neutral');
const customRemote = resolveAtmosphere(settings({ mode: 'custom', customImage: 'https://x/y.jpg', intensity: 60, darkness: 35 }));
assert(customRemote.src === '/atmospheres/neutral.webp', 'custom with remote URL never renders it');

const clamped = resolveAtmosphere(settings({ mode: 'neutral', customImage: null, intensity: 999, darkness: -3 }));
assert(clamped.intensity === 100 && clamped.darkness === 0, 'resolved percentages clamped 0-100');
const noAtmosphere = resolveAtmosphere({ atmosphere: undefined, homeLanguage: undefined });
assert(noAtmosphere.src === '/atmospheres/neutral.webp' && noAtmosphere.intensity === 60,
  'missing atmosphere resolves to safe defaults');

// --- most recently opened language (Home parity, completed included) -----------

const prog = updatedAt => ({ chapterIndex: -1, scrollTop: 0, updatedAt });
const library = [
  { id: 'en-book', language: 'en' },
  { id: 'fa-book', language: 'fa' },
  { id: 'de-book', language: 'de' },
];
assert(mostRecentOpenedLanguage(library, { 'en-book': prog(100), 'fa-book': prog(300), 'de-book': prog(200) }) === 'fa',
  'newest opened text wins (completed texts included, no coverage check)');
assert(mostRecentOpenedLanguage(library, {}) === undefined, 'nothing opened → undefined');
assert(mostRecentOpenedLanguage(library, { 'gone': prog(999) }) === undefined,
  'progress for deleted texts ignored');
assert(mostRecentOpenedLanguage(library, { 'de-book': prog(5) }) === 'de', 'single opened text');
assert(resolveAtmosphere(settings(match), mostRecentOpenedLanguage(library, { 'en-book': prog(100), 'fa-book': prog(300) }), 'en').src
  === '/atmospheres/fa.webp', 'preview-style resolution shows recent Persian, not home English');

// --- upload bounds --------------------------------------------------------------

assert(validateCustomImageFile({ type: 'image/png', size: 1000 }).ok, 'png file ok');
assert(validateCustomImageFile({ type: 'image/jpeg', size: MAX_CUSTOM_IMAGE_FILE_BYTES }).ok, '8MB jpeg ok');
assert(!validateCustomImageFile({ type: 'image/svg+xml', size: 1000 }).ok, 'svg file rejected');
assert(!validateCustomImageFile({ type: 'image/gif', size: 1000 }).ok, 'gif file rejected');
assert(!validateCustomImageFile({ type: 'image/png', size: MAX_CUSTOM_IMAGE_FILE_BYTES + 1 }).ok, 'over 8MB rejected');
assert(!validateCustomImageFile({ type: 'image/png', size: 0 }).ok, 'empty file rejected');

assert(validateCustomImageDimensions(1920, 1080).ok, '1080p dimensions ok');
assert(validateCustomImageDimensions(8000, 3000).ok, '8000px axis at bound ok');
assert(!validateCustomImageDimensions(8001, 100).ok, 'over 8000px axis rejected');
assert(!validateCustomImageDimensions(6000, 6000).ok, 'over 24MP rejected');
assert(!validateCustomImageDimensions(0, 100).ok, 'zero dimension rejected');

// --- bundled art exists for every code -----------------------------------------

for (const code of [...ATMOSPHERE_LANGUAGES, 'neutral']) {
  const path = new URL(`../public/atmospheres/${code}.svg`, import.meta.url);
  assert(existsSync(path), `preserved bundled SVG exists: ${code}.svg`);
  const text = readFileSync(path, 'utf8');
  assert(text.startsWith('<svg'), `${code}.svg is an SVG document`);
  assert(!/<script|href="http|url\(http/.test(text), `${code}.svg has no script/external refs`);
}

// Approved photo pack: every photo language + neutral ships a real WebP;
// ru/ar must NOT have lookalike files (they resolve to neutral.webp).
for (const code of [...ATMOSPHERE_PHOTO_LANGUAGES, 'neutral']) {
  const path = new URL(`../public/atmospheres/${code}.webp`, import.meta.url);
  assert(existsSync(path), `bundled photo exists: ${code}.webp`);
  const buf = readFileSync(path);
  assert(buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP',
    `${code}.webp is a WebP document`);
  assert(buf.length > 1000, `${code}.webp has real image bytes`);
}
for (const code of ['ru', 'ar']) {
  assert(!existsSync(new URL(`../public/atmospheres/${code}.webp`, import.meta.url)),
    `no misleading ${code}.webp duplicate shipped`);
}

// --- migration: older states gain safe defaults --------------------------------

const baseSettings = { fontSize: 18, lineHeight: 1.6, useBookFont: true, readerMode: 'paged', doubleTapAction: 'ignore', ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true }, sidebarCollapsed: false, hideParentWords: false };
const legacy = migrateState({
  texts: [], vocabulary: {}, languages: [{ id: 'en', name: 'English' }],
  settings: { ...baseSettings }, schemaVersion: 9,
});
assert(legacy !== null && legacy.schemaVersion === CURRENT_SCHEMA_VERSION, 'v9 state migrates to current');
assert(legacy.settings.atmosphere.mode === 'match' && legacy.settings.atmosphere.darkness === 35,
  'v9 state gains default atmosphere');

const foreign = migrateState({
  texts: [], vocabulary: {}, languages: [{ id: 'en', name: 'English' }],
  settings: { ...baseSettings, atmosphere: { mode: 'custom', customImage: 'https://evil.example/bg.svg', intensity: 500, darkness: -1 } },
  schemaVersion: CURRENT_SCHEMA_VERSION,
});
assert(foreign.settings.atmosphere.customImage === null, 'current-version foreign remote image dropped on load');
assert(foreign.settings.atmosphere.intensity === 100 && foreign.settings.atmosphere.darkness === 0,
  'current-version percentages clamped on load');

console.log('ALL ATMOSPHERE ASSERTIONS PASSED ✅');
