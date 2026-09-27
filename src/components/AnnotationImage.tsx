import { useState } from 'react';
import { cn } from '../lib/utils';
import { isRenderableImageUrl } from '../lib/images';

interface AnnotationImageProps {
  url: string;
  className?: string;
}

/**
 * Render an annotation's `imageUrl` (see `isRenderableImageUrl` for the URL
 * policy). Renders nothing when the URL is missing/unvalidated, and hides
 * itself if the image fails to load — a broken-image icon in a small tooltip
 * is worse than no image. `failedUrl` is compared at render time (not in an
 * effect), so editing the URL in the annotation dialog retries immediately.
 */
export default function AnnotationImage({ url, className }: AnnotationImageProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const src = url.trim();
  if (!src || src === failedUrl || !isRenderableImageUrl(src)) return null;
  return (
    <img
      src={src}
      alt=""
      draggable={false}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailedUrl(src)}
      className={cn('select-none', className)}
    />
  );
}
