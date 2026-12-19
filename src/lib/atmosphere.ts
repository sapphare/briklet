import type { AppSettings, AtmosphereSettings, ReadingProgress, TextContent } from '../types.ts';

/**
 * Reading Atmosphere: homepage-only decorative backgrounds.
 *
 * Shared contract for the Home layer (see resolveAtmosphere): the renderer
 * receives a bundled photo path (or a validated custom raster data URL), an
 * intensity (0-100, image visibility) and a darkness (0-100, overlay).
 * Modes:
 *  - 'match'   bundled art for the reading language (recent, then home,
 *              then neutral)
 *  - 'custom'  the user's raster upload (already reencoded + bounded)
 *  - 'neutral' the shared neutral bundled art
 *  - 'minimal' no image at all (src === null, standard surface only)
 *
 * Bundled photos live in public/atmospheres/<code>.webp and are served
 * under import.meta.env.BASE_URL, so the feature works fully offline.
 * (The earlier curated SVGs remain in the same folder, preserved but no
 * longer selected.) Languages without an approved photo — currently ru
 * and ar — resolve explicitly to neutral.webp; no lookalike duplicates.
 */

export type { AtmosphereSettings } from '../types.ts';
export type AtmosphereMode = AtmosphereSettings['mode'];

/** Recognized reading languages (one bundled atmosphere each, plus neutral). */
export const ATMOSPHERE_LANGUAGES = ['en', 'es', 'fr', 'de', 'ru', 'fa', 'ar', 'it', 'tr', 'tg'] as const;
export type AtmosphereLanguage = (typeof ATMOSPHERE_LANGUAGES)[number];

/** Languages with an approved bundled photo (public/atmospheres/<code>.webp).
    ru/ar are recognized but have no approved photo yet, so they resolve to
    neutral.webp rather than borrowing another language's scenery. */
export const ATMOSPHERE_PHOTO_LANGUAGES = ['en', 'es', 'fr', 'de', 'fa', 'it', 'tr', 'tg'] as const;
export type AtmospherePhotoLanguage = (typeof ATMOSPHERE_PHOTO_LANGUAGES)[number];

export const hasAtmospherePhoto = (code: string | null | undefined): code is AtmospherePhotoLanguage =>
  !!code && (ATMOSPHERE_PHOTO_LANGUAGES as readonly string[]).includes(code);

export const ATMOSPHERE_MODES: readonly AtmosphereMode[] = ['match', 'custom', 'neutral', 'minimal'];

/** Rendering defaults, shared with the Home layer (agreed with Khoshbin). */
export const DEFAULT_ATMOSPHERE_SETTINGS: AtmosphereSettings = {
  mode: 'match',
  customImage: null,
  intensity: 60,
  darkness: 35,
};

/** Bounds for a user-uploaded raster, applied before it is stored. */
export const MAX_CUSTOM_IMAGE_FILE_BYTES = 8 * 1024 * 1024; // picked file
export const MAX_CUSTOM_IMAGE_DIMENSION = 8000; // px, either axis of the source
export const MAX_CUSTOM_IMAGE_PIXELS = 24_000_000; // source pixel count
export const ATMOSPHERE_OUTPUT_MAX_WIDTH = 1920; // stored canvas, either axis
export const ATMOSPHERE_OUTPUT_MAX_HEIGHT = 1080;
export const MAX_CUSTOM_IMAGE_DATA_URL_LENGTH = 700_000; // stored data URL chars
export const ACCEPTED_CUSTOM_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

const NAME_TO_CODE: Record<string, string> = {
  english: 'en',
  spanish: 'es',
  espanol: 'es',
  french: 'fr',
  german: 'de',
  deutsch: 'de',
  russian: 'ru',
  persian: 'fa',
  farsi: 'fa',
  arabic: 'ar',
  italian: 'it',
  italiano: 'it',
  turkish: 'tr',
  tajik: 'tg',
};

/** Clamp a persisted/user slider value to a 0-100 percent, with a safe default. */
export const clampAtmospherePercent = (value: unknown, fallback: number): number => {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(100, Math.max(0, Math.round(n)));
};

/**
 * Normalize any language id/tag to a bundled atmosphere code.
 * Regional tags collapse to their primary subtag (fa-IR -> fa, ar_EG -> ar),
 * name slugs map to codes (persian -> fa), and anything without bundled art
 * returns null so the caller can fall back to neutral.
 */
export const normalizeAtmosphereLanguage = (language?: string | null): AtmosphereLanguage | null => {
  if (!language) return null;
  const cleaned = language.trim().toLowerCase().replace(/_/g, '-').replace(/[^a-z-]/g, '');
  if (!cleaned) return null;
  const primary = NAME_TO_CODE[cleaned] ?? cleaned.split('-')[0];
  return (ATMOSPHERE_LANGUAGES as readonly string[]).includes(primary)
    ? (primary as AtmosphereLanguage)
    : null;
};

const atmosphereBase = (): string => {
  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  return base.endsWith('/') ? base : `${base}/`;
};

/** Bundled atmosphere URL for a language code. Photo languages get their
    own WebP; recognized languages without an approved photo (ru, ar) and
    unknown codes get neutral.webp explicitly. */
export const atmosphereSrcForLanguage = (language?: string | null): string => {
  const code = normalizeAtmosphereLanguage(language);
  const file = hasAtmospherePhoto(code) ? code : 'neutral';
  return `${atmosphereBase()}atmospheres/${file}.webp`;
};

/**
 * A stored custom image is only ever a bounded raster data URL produced by
 * processCustomAtmosphereImage. Remote URLs, SVG and anything else (much of
 * what an imported/backup settings blob could carry) are rejected here.
 */
export const isSafeCustomAtmosphereImage = (value: unknown): value is string =>
  typeof value === 'string'
  && value.length > 0
  && value.length <= MAX_CUSTOM_IMAGE_DATA_URL_LENGTH
  && /^data:image\/(?:png|jpe?g|webp);base64,[a-z0-9+/=\s]+$/i.test(value);

/**
 * Merge a possibly partial / older / imported atmosphere setting with the
 * defaults. Invalid modes fall back to 'match', percentages clamp to 0-100,
 * and an unsafe custom image (remote, SVG, oversized) is dropped to null so
 * a hand-edited or foreign backup can never put an external image on Home.
 */
export const normalizeAtmosphereSettings = (
  raw: Partial<AtmosphereSettings> | undefined | null,
): AtmosphereSettings => {
  const mode = raw?.mode && ATMOSPHERE_MODES.includes(raw.mode) ? raw.mode : 'match';
  return {
    mode,
    customImage: isSafeCustomAtmosphereImage(raw?.customImage) ? raw.customImage : null,
    intensity: clampAtmospherePercent(raw?.intensity, DEFAULT_ATMOSPHERE_SETTINGS.intensity),
    darkness: clampAtmospherePercent(raw?.darkness, DEFAULT_ATMOSPHERE_SETTINGS.darkness),
  };
};

/** A resolved background for the Home layer. `mode` is the resolved kind
    ('language' for a match-mode bundled language, 'custom' only when a valid
    stored raster is actually used) so the Home layer can expose it as a
    data-atmosphere-mode/data-mode QA hook without re-deriving it. */
export interface ResolvedAtmosphere {
  src: string | null;
  intensity: number;
  darkness: number;
  mode: 'language' | 'custom' | 'neutral' | 'minimal';
}

/**
 * Resolve the homepage atmosphere for the current settings.
 *
 * - minimal: src is null (standard surface only)
 * - custom: the stored raster, or the neutral bundled art when none is valid
 * - neutral: the neutral bundled art
 * - match: recentLanguage first, then homeLanguage (the configured home
 *   language), then settings.homeLanguage, then neutral; regional tags are
 *   normalized and unknown languages fall through to the next candidate.
 *
 * The caller owns "most recently opened text": pass its language as
 * recentLanguage. Intensity/darkness always come back clamped 0-100.
 */
export const resolveAtmosphere = (
  settings: Pick<AppSettings, 'atmosphere' | 'homeLanguage'>,
  recentLanguage?: string,
  homeLanguage?: string,
): ResolvedAtmosphere => {
  const atmosphere = normalizeAtmosphereSettings(settings.atmosphere);
  const { intensity, darkness } = atmosphere;
  switch (atmosphere.mode) {
    case 'minimal':
      return { src: null, intensity, darkness, mode: 'minimal' };
    case 'custom':
      return atmosphere.customImage
        ? { src: atmosphere.customImage, intensity, darkness, mode: 'custom' }
        : { src: atmosphereSrcForLanguage('neutral'), intensity, darkness, mode: 'neutral' };
    case 'neutral':
      return { src: atmosphereSrcForLanguage('neutral'), intensity, darkness, mode: 'neutral' };
    case 'match':
    default: {
      const matched = normalizeAtmosphereLanguage(recentLanguage)
        ?? normalizeAtmosphereLanguage(homeLanguage)
        ?? normalizeAtmosphereLanguage(settings.homeLanguage);
      // A recognized reading language without an approved photo (ru/ar)
      // resolves explicitly to neutral — reported as neutral, never as a
      // language match with borrowed scenery.
      return matched && hasAtmospherePhoto(matched)
        ? { src: atmosphereSrcForLanguage(matched), intensity, darkness, mode: 'language' }
        : { src: atmosphereSrcForLanguage('neutral'), intensity, darkness, mode: 'neutral' };
    }
  }
};

/**
 * Language of the most recently opened text, for 'match' resolution.
 * Mirrors Home's recent ordering (deriveHomeData's `opened`: texts with
 * reading progress, newest updatedAt first) WITHOUT any vocabulary coverage
 * calculation — completed texts count, exactly as Home's recent list does.
 * Settings preview and the Home layer should both use this (or Home's
 * recent[0]) so they can never disagree. Deleted texts drop out because we
 * iterate the live texts. Returns undefined when nothing was ever opened.
 */
export const mostRecentOpenedLanguage = (
  texts: Pick<TextContent, 'id' | 'language'>[],
  readingProgress: Record<string, ReadingProgress | undefined>,
): string | undefined => {
  let newest: Pick<TextContent, 'id' | 'language'> | undefined;
  let newestAt = -Infinity;
  for (const text of texts) {
    const updatedAt = readingProgress[text.id]?.updatedAt;
    if (updatedAt !== undefined && Number.isFinite(updatedAt) && updatedAt > newestAt) {
      newest = text;
      newestAt = updatedAt;
    }
  }
  return newest?.language;
};

// --- custom upload processing (browser canvas) ------------------------------

export type AtmosphereImageErrorCode = 'type' | 'size' | 'dimensions' | 'decode' | 'canvas' | 'too-large';

/** Thrown by processCustomAtmosphereImage; SettingsView maps code -> message. */
export class AtmosphereImageError extends Error {
  readonly code: AtmosphereImageErrorCode;
  constructor(code: AtmosphereImageErrorCode, message: string) {
    super(message);
    this.name = 'AtmosphereImageError';
    this.code = code;
  }
}

/** Cheap picked-file gate: raster type whitelist + byte bound, before decode. */
export const validateCustomImageFile = (
  file: { type: string; size: number },
): { ok: true } | { ok: false; reason: 'type' | 'size' } => {
  if (!(ACCEPTED_CUSTOM_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return { ok: false, reason: 'type' };
  }
  if (!Number.isFinite(file.size) || file.size <= 0 || file.size > MAX_CUSTOM_IMAGE_FILE_BYTES) {
    return { ok: false, reason: 'size' };
  }
  return { ok: true };
};

/** Source-dimension gate: both axes and total pixels bounded before drawing. */
export const validateCustomImageDimensions = (
  width: number,
  height: number,
): { ok: true } | { ok: false; reason: 'dimensions' } => {
  const ok = Number.isFinite(width) && Number.isFinite(height)
    && width > 0 && height > 0
    && width <= MAX_CUSTOM_IMAGE_DIMENSION
    && height <= MAX_CUSTOM_IMAGE_DIMENSION
    && width * height <= MAX_CUSTOM_IMAGE_PIXELS;
  return ok ? { ok: true } : { ok: false, reason: 'dimensions' };
};

/**
 * Decode a picked raster, bound its dimensions, and reencode it compressed
 * to fit the output box (both axes) at descending quality until the data URL
 * is within the stored-size bound. Rejects (preserving the previous image,
 * which the caller keeps) on wrong type, oversized file/pixels, undecodable
 * data, missing canvas, or an output that stays too large.
 */
export const processCustomAtmosphereImage = (file: Blob): Promise<string> => {
  const check = validateCustomImageFile({ type: file.type, size: file.size });
  if (!check.ok) {
    return Promise.reject(new AtmosphereImageError(
      check.reason,
      check.reason === 'type' ? 'Unsupported image type' : 'Image file too large',
    ));
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const dims = validateCustomImageDimensions(img.naturalWidth, img.naturalHeight);
        if (!dims.ok) throw new AtmosphereImageError('dimensions', 'Image dimensions too large');
        const scale = Math.min(
          1,
          ATMOSPHERE_OUTPUT_MAX_WIDTH / img.naturalWidth,
          ATMOSPHERE_OUTPUT_MAX_HEIGHT / img.naturalHeight,
        );
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new AtmosphereImageError('canvas', 'Canvas 2D unsupported');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        let dataUrl = '';
        for (const quality of [0.82, 0.7, 0.58, 0.46]) {
          const webp = canvas.toDataURL('image/webp', quality);
          dataUrl = webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', quality);
          if (dataUrl.length <= MAX_CUSTOM_IMAGE_DATA_URL_LENGTH) break;
        }
        if (!dataUrl || dataUrl.length > MAX_CUSTOM_IMAGE_DATA_URL_LENGTH) {
          throw new AtmosphereImageError('too-large', 'Processed image still too large');
        }
        resolve(dataUrl);
      } catch (e) {
        reject(e instanceof AtmosphereImageError ? e : new AtmosphereImageError('decode', 'Could not decode image'));
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new AtmosphereImageError('decode', 'Could not decode image'));
    };
    img.src = url;
  });
};
