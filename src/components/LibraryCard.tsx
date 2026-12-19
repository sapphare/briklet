import { Card } from './ui/card';
import { Progress } from './ui/progress';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { BookCheck, BookOpen, ImagePlus, MoreHorizontal, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/utils';
import { isNativeAndroid } from '../lib/platform';
import { deriveReadingState, formatReadingLabel } from '../lib/readingProgress';
import type { LibraryLayout, ReadingProgress, TextContent } from '../types';

interface LibraryCardProps {
  text: TextContent;
  /** Vocabulary coverage 0–100 (share of unique words classified). */
  progress: number;
  /** Display name of the text's language. */
  langName: string;
  /** Bookshelf grid card (default) or compact list row (P2-2). */
  layout?: LibraryLayout;
  /** Saved reading position, when the book has been opened before. Shown as
      its own line, separate from vocabulary coverage. */
  reading?: ReadingProgress;
  onOpen: () => void;
  onEdit: () => void;
  onChangeCover: () => void;
  onDelete: () => void;
  /** Manual completion — also the way to finish a short text that fits one screen. */
  onMarkAsRead?: () => void;
  /** Clear the reading entry so the book returns to Not started / 0%. */
  onResetProgress?: () => void;
}

/** Human-readable format label — EPUB/FB2 are universal abbreviations; plain
    pasted texts fall back to the caller's translated label ("Text" / "Текст"). */
export const formatLabel = (format: TextContent['format'], textLabel = 'Text'): string =>
  format === 'epub' ? 'EPUB' : format === 'fb2' ? 'FB2' : textLabel;

/**
 * Designed placeholder for texts without a cover: a whisper-quiet wave texture
 * with a centred book mark. The format is never drawn on the cover; it stays in
 * the metadata line. The className prop sizes it (Home reuses this placeholder).
 */
export function Placeholder({ className = 'h-32 w-full', compact = false, monogram }: { className?: string; compact?: boolean; monogram?: string }) {
  // Compact/monogram is an Android-only treatment: the gate lives here, not
  // just at the call site, so Home and every non-Android surface keep the
  // prior full-size book mark even if a caller passes compact/monogram.
  const showCompact = isNativeAndroid && compact;
  return (
    <div data-slot="cover-placeholder" className={cn("pointer-events-none relative flex items-center justify-center overflow-hidden bg-gradient-to-br from-muted/60 via-card to-muted/40", showCompact && "ring-1 ring-hairline", className)}>
      {/* Faint wave texture — deliberately understated. */}
      <svg
        aria-hidden
        className="pointer-events-none absolute inset-0 h-full w-full text-muted-foreground/12"
        viewBox="0 0 400 176"
        preserveAspectRatio="none"
      >
        <path d="M0 46 Q 50 30, 100 46 T 200 46 T 300 46 T 400 46" fill="none" stroke="currentColor" strokeWidth="1" />
        <path d="M0 88 Q 50 104, 100 88 T 200 88 T 300 88 T 400 88" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.45" />
        <path d="M0 130 Q 50 114, 100 130 T 200 130 T 300 130 T 400 130" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.22" />
      </svg>
      {/* Soft top highlight */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,255,255,0.05),transparent_60%)]" />
      {showCompact && monogram ? (
        <span className="relative px-1 text-center font-heading text-xs font-bold uppercase tracking-[0.18em] text-primary-text">
          {monogram}
        </span>
      ) : (
        <BookOpen className={showCompact ? 'relative size-7 text-primary/70' : 'relative size-10 text-primary/70'} strokeWidth={1.75} />
      )}
    </div>
  );
}

/**
 * One bookshelf card shape for every platform (P2-2, unified by ruling):
 * cover, title, language/format meta, a reading-position line and a
 * vocabulary-coverage line with its bar. The whole card is the tap target;
 * secondary actions live in the overflow menu. Coverage is labelled "Words"
 * on every platform (existing `library.progressLabelAndroid` key — the key
 * name is historical; the value is the unified wording) and is never called
 * reading progress; the reading line comes from the shared readingProgress
 * helper (Not started, percent / chapter indicator, Completed) and the menu
 * offers Mark as read / Reset reading progress when the caller wires them.
 */
export default function LibraryCard({
  text,
  progress,
  langName,
  layout = 'grid',
  reading,
  onOpen,
  onEdit,
  onChangeCover,
  onDelete,
  onMarkAsRead,
  onResetProgress,
}: LibraryCardProps) {
  const { t } = useTranslation();
  const label = formatLabel(text.format, t('common.format.text'));

  // Reading state is explicit and derived only from the saved readingProgress
  // entry via the shared reading-progress helper: "Not started", the real
  // progress, or "Completed". Vocabulary coverage is a separate line below;
  // the two are never blended.
  const readingState = deriveReadingState(reading, text);
  const readingLabel = formatReadingLabel(reading, text, t, { variant: 'library' }) ?? t('common.completion.notStarted');
  const showMarkAsRead = readingState.status !== 'completed' && Boolean(onMarkAsRead);
  const showResetProgress = reading != null && Boolean(onResetProgress);
  const coverageAria = t('library.vocabularyCoverage', { percent: progress });

  // Secondary actions live in one overflow menu on every variant (P2-2):
  // a 44px touch target kept inside the card bounds at 320px (the old
  // negative right margin pushed the trigger past the card edge). Menu
  // clicks must never fall through to the whole-card open button beneath.
  const optionsMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('library.optionsForAria', { title: text.title })}
          className="pointer-events-auto relative z-20 h-11 w-11 shrink-0 text-muted-foreground hover:text-foreground"
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-56 max-w-[calc(100vw-24px)]" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuItem className="min-h-11" onClick={onEdit}>
          <Pencil className="size-4" />
          {t('common.edit')}
        </DropdownMenuItem>
        <DropdownMenuItem className="min-h-11" onClick={onChangeCover}>
          <ImagePlus className="size-4" />
          {t('library.changeCover')}
        </DropdownMenuItem>
        {(showMarkAsRead || showResetProgress) && <DropdownMenuSeparator />}
        {showMarkAsRead && (
          <DropdownMenuItem className="min-h-11" onClick={onMarkAsRead}>
            <BookCheck className="size-4" />
            {t('library.markAsRead')}
          </DropdownMenuItem>
        )}
        {showResetProgress && (
          <DropdownMenuItem className="min-h-11" onClick={onResetProgress}>
            <RotateCcw className="size-4" />
            {t('library.resetReadingProgress')}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem className="min-h-11" variant="destructive" onClick={onDelete}>
          <Trash2 className="size-4" />
          {t('common.delete')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  // Whole-card tap opens the book (P2-2): a stretched button under the
  // content (content is pointer-events-none except the overflow trigger),
  // so taps anywhere on the card navigate and keyboard focus lands on one
  // real button with a visible ring.
  const openButton = (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open book: ${text.title}`}
      className="absolute inset-0 z-0 cursor-pointer rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/60"
    />
  );

  const coverageRow = (className?: string) => (
    <div className={cn('space-y-1.5', className)} data-slot="card-progress" title={coverageAria}>
      <div className="flex items-center gap-2">
        <span
          className="min-w-0 truncate font-mono text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground"
          data-slot="vocabulary-coverage-label"
        >
          {t('library.vocabulary')}
        </span>
        <span className="ml-auto shrink-0 font-mono text-[10px] font-bold uppercase tracking-[0.15em] tabular-nums text-primary-text">
          {progress}%
        </span>
      </div>
      <Progress value={progress} aria-label={coverageAria} className="[&_[data-slot=progress-track]]:h-1.5" />
    </div>
  );

  if (layout === 'list') return (
    <Card className="group relative flex flex-row min-w-0 items-center gap-3 overflow-hidden rounded-xl border border-hairline bg-card p-3 ring-0 transition-colors hover:border-primary/40" data-slot="library-card-list">
      {openButton}
      {text.coverUrl ? (
        <img
          src={text.coverUrl}
          alt={t('library.coverAlt', { title: text.title })}
          loading="lazy"
          data-slot="cover-image"
          className="pointer-events-none h-20 w-14 shrink-0 rounded-lg object-cover"
        />
      ) : (
        <Placeholder className="h-20 w-14 shrink-0 rounded-lg" />
      )}
      <div className="pointer-events-none relative z-10 flex min-w-0 flex-1 flex-col gap-1 text-start">
        {/* The card's structural direction follows the app UI (LTR): the
            heading is a text-start block and only the title run itself is
            isolated with <bdi dir="auto">, so Persian/Arabic titles keep
            correct punctuation and mixed runs while staying anchored to the
            cover and metadata instead of being pushed to the far edge. */}
        <h3 data-slot="card-title" className="line-clamp-2 break-words text-start font-heading text-base font-bold leading-tight tracking-tight text-foreground">
          <bdi dir="auto">{text.title}</bdi>
        </h3>
        <p className="truncate text-start text-xs text-muted-foreground" data-slot="card-metadata">
          {langName} · {label}{text.author ? <> · <bdi dir="auto">{text.author}</bdi></> : null}
        </p>
        <p className="truncate text-start text-xs text-muted-foreground" data-slot="reading-position">
          <span className="font-medium text-foreground/80">{t('library.reading')}:</span> {readingLabel}
        </p>
        {coverageRow()}
      </div>
      <div className="pointer-events-none relative z-10 shrink-0">
        {optionsMenu}
      </div>
    </Card>
  );

  return (
    <Card className="group relative flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-hairline bg-card p-0 ring-0 transition-colors hover:border-primary/40" data-slot="library-card-grid">
      {openButton}
      <div className="absolute right-1 top-1 z-20">
        {optionsMenu}
      </div>
      {text.coverUrl ? (
        <img
          src={text.coverUrl}
          alt={t('library.coverAlt', { title: text.title })}
          loading="lazy"
          data-slot="cover-image"
          className="pointer-events-none aspect-[3/4] w-full shrink-0 object-cover"
        />
      ) : (
        <Placeholder className="aspect-[3/4] w-full shrink-0 rounded-none" />
      )}
      <div className="pointer-events-none relative z-10 flex min-w-0 flex-1 flex-col gap-1 px-3 pb-3 pt-2 text-start">
        {/* Same rule as the list row: UI-direction block, isolated title run.
            The overflow trigger sits over the cover; min-w-0 + break-words
            keeps a long title/metadata inside the text column below it. */}
        <h3 data-slot="card-title" className="line-clamp-2 break-words text-start font-heading text-[15px] font-semibold leading-snug tracking-tight text-foreground">
          <bdi dir="auto">{text.title}</bdi>
        </h3>
        <p className="truncate text-start text-xs text-muted-foreground" data-slot="card-metadata">
          {langName} · {label}
        </p>
        <p className="truncate text-start text-xs text-muted-foreground" data-slot="reading-position">
          <span className="font-medium text-foreground/80">{t('library.reading')}:</span> {readingLabel}
        </p>
        <div className="flex-1" />
        {coverageRow()}
      </div>
    </Card>
  );
}
