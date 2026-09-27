/**
 * Downscale an image blob to a compact data URL (browser-only — canvas).
 * Used for book covers so they stay light in localStorage instead of
 * storing multi-MB originals. Falls back from WebP to JPEG when unsupported.
 */
/**
 * Whether an annotation `imageUrl` is safe to render in an <img>.
 *
 * Policy (decided Aug 14, 2026): unlike BOOK HTML (untrusted file input —
 * sanitize.ts keeps that base64-raster-only), the annotation image URL is
 * typed by the user for their own word, so http(s) links are allowed — they
 * load in an inert <img> (no script execution) with no-referrer, and the
 * user chose the URL themselves. data: raster URLs (the same form the book
 * allowlist accepts) also render. Anything else (relative paths, blob:
 * chrome:, javascript:, garbage) is rejected — nothing renders.
 */
export const isRenderableImageUrl = (url: string): boolean => {
  const src = url.trim();
  if (!src) return false;
  if (/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(src)) return true;
  // Require actual content after the scheme (bare "https://" is not a URL).
  return /^https?:\/\/\S+/i.test(src);
};

export const downscaleImageToDataUrl = (
  blob: Blob,
  maxWidth = 600,
  quality = 0.82,
): Promise<string> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxWidth / img.naturalWidth);
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D unsupported');
        ctx.drawImage(img, 0, 0, w, h);
        const webp = canvas.toDataURL('image/webp', quality);
        resolve(webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', quality));
      } catch (e) {
        reject(e);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode image'));
    };
    img.src = url;
  });
