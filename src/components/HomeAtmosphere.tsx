import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { AtmosphereMode, ResolvedAtmosphere } from '../lib/atmosphere';
import { atmosphereSrcForLanguage } from '../lib/atmosphere';
import { cn } from '../lib/utils';

/**
 * Home-only reading atmosphere. The resolver (`lib/atmosphere.ts`) owns which
 * image, intensity and darkness apply; this component only paints it.
 *
 * - One bundled photo per language (or the custom raster) is loaded, never all.
 * - The image sits in its own clipping layer behind `[data-slot="home-content"]`,
 *   pointer-events-none, so it can never intercept a tap.
 * - Legibility: a theme-colored scrim at `darkness`, plus a fixed top fade
 *   behind the hero. Cards stay opaque, so even a busy custom image at full
 *   intensity cannot put body text on raw pixels. Custom images get a stronger
 *   top fade than the curated bundled art.
 * - If the selected image fails, it swaps once to the bundled neutral art.
 *   If even that fails, the layer is removed and the standard surface remains.
 *   Both a React handler and a native listener / complete-check cover an error
 *   that fires before React's synthetic event is attached.
 * - No transition or animation: there is no motion to reduce.
 */
export default function HomeAtmosphere({
  src,
  intensity,
  darkness,
  mode,
  settingsMode = 'match',
  children,
}: {
  src: string | null;
  intensity: number;
  darkness: number;
  mode: ResolvedAtmosphere['mode'];
  settingsMode?: AtmosphereMode;
  children: ReactNode;
}) {
  const neutralSrc = atmosphereSrcForLanguage('neutral');
  const [failed, setFailed] = useState(false);
  const [neutralFailed, setNeutralFailed] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);

  // A new resolution is a new image: retry it rather than keeping the old
  // failure flag (e.g. replacing a broken custom upload with a valid one).
  useEffect(() => {
    setFailed(false);
    setNeutralFailed(false);
  }, [src]);

  const active = Boolean(src) && !neutralFailed;
  const effectiveSrc = failed ? neutralSrc : src;
  const language = mode === 'language'
    ? src?.match(/atmospheres\/([a-z]+)\.(?:svg|webp)/)?.[1] ?? 'neutral'
    : mode;

  const handleImageError = useCallback(() => {
    if (effectiveSrc === neutralSrc) setNeutralFailed(true);
    else setFailed(true);
  }, [effectiveSrc, neutralSrc]);

  // Catch an image error that happened before React attached its handler, and
  // listen natively for later swaps. Idempotent with the JSX onError.
  useEffect(() => {
    const img = imgRef.current;
    if (!img) return;
    const check = () => {
      if (img.complete && img.naturalWidth === 0) handleImageError();
    };
    const timer = window.setTimeout(check, 0);
    img.addEventListener('error', handleImageError);
    return () => {
      window.clearTimeout(timer);
      img.removeEventListener('error', handleImageError);
    };
  }, [effectiveSrc, handleImageError]);

  const style = {
    '--atmosphere-intensity': `${intensity}%`,
    '--atmosphere-darkness': `${darkness}%`,
  } as CSSProperties;

  return (
    <div
      data-slot="home-atmosphere"
      data-mode={settingsMode}
      data-atmosphere-mode={mode}
      data-language={language}
      data-atmosphere-active={active ? 'true' : 'false'}
      data-atmosphere-src={active ? effectiveSrc : undefined}
      data-atmosphere-intensity={intensity}
      data-atmosphere-darkness={darkness}
      data-atmosphere-fallback={failed ? 'true' : undefined}
      className="relative isolate min-h-full"
      style={style}
    >
      {active && (
        <div
          data-slot="home-atmosphere-layer"
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[250px] overflow-hidden sm:h-[360px]"
        >
          <img
            ref={imgRef}
            data-slot="home-atmosphere-image"
            src={effectiveSrc ?? undefined}
            alt=""
            aria-hidden="true"
            draggable={false}
            decoding="async"
            fetchPriority="low"
            onError={handleImageError}
            className="absolute inset-0 size-full object-cover object-[center_55%]"
            style={{ opacity: intensity / 100 }}
          />
          {/* Darkness slider: a true black tint over the image in BOTH
              themes (a theme-background wash lightened the photo in light
              mode, the opposite of the control's meaning). Legibility
              behind copy is carried by the fixed theme scrims below,
              which sit above this layer. */}
          <div
            data-slot="home-atmosphere-scrim"
            className="absolute inset-0 bg-black"
            style={{ opacity: darkness / 100 }}
          />
          {/* Fixed hero protection, independent of the darkness slider,
              localized to where the copy sits: desktop gets a full-height
              left-to-right fade across the left 62% of the layer behind
              the text column so it meets the bottom edge cleanly without
              a horizontal seam while keeping the right 38% vivid under the
              darkness slider; phones get a stronger top fade over the first
              ~120px ending by 200px. All modes share this. */}
          <div
            data-slot="home-atmosphere-top-scrim"
            className="absolute left-0 top-0 h-52 w-full bg-gradient-to-b from-background via-background/80 to-transparent sm:h-full sm:w-[62%] sm:[mask-image:linear-gradient(to_right,black_72%,transparent)] sm:[-webkit-mask-image:linear-gradient(to_right,black_72%,transparent)]"
            style={{ opacity: mode === 'custom' ? 0.97 : 0.35 }}
          />
          <div
            data-slot="home-atmosphere-text-scrim"
            aria-hidden="true"
            className="absolute inset-y-0 left-0 hidden w-[62%] bg-gradient-to-r from-background via-background/60 to-transparent sm:block"
            style={{ opacity: mode === 'custom' ? 0.97 : 0.85 }}
          />
          <div
            data-slot="home-atmosphere-text-scrim-phone"
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[200px] bg-gradient-to-b from-background via-background/80 to-transparent sm:hidden"
            style={{ opacity: mode === 'custom' ? 0.97 : 0.9 }}
          />
          <div
            data-slot="home-atmosphere-bottom-scrim"
            className="absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-background via-background/45 to-transparent sm:h-28"
          />
        </div>
      )}
      <div data-slot="home-content" className={cn('relative', active && 'z-10')}>
        {children}
      </div>
    </div>
  );
}
