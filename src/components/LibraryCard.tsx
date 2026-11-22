import { Card } from './ui/card';
import { Badge } from './ui/badge';
import { Progress } from './ui/progress';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { BookOpen, CircleDashed, Globe, ImagePlus, Loader, MoreHorizontal, Pencil, Trash2, CheckCircle2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/utils';
import type { BookCompletion, TextContent } from '../types';

/** BookCompletion (state value) → locale key under common.completion. */
const COMPLETION_KEY: Record<BookCompletion, string> = {
  'not-started': 'notStarted',
  'in-progress': 'inProgress',
  'finished': 'finished',
};

interface LibraryCardProps {
  text: TextContent;
  /** Reading progress 0–100 (derived from annotated vocabulary). */
  progress: number;
  /** Word-processing status — how much of the text's vocabulary is classified.
      Independent of reading position (see lib/bookStatus.ts). */
  completion: BookCompletion;
  /** Display name of the text's language. */
  langName: string;
  /** Whether the user has started reading (drives Continue vs Start). */
  hasProgress: boolean;
  onOpen: () => void;
  onEdit: () => void;
  onChangeCover: () => void;
  onDelete: () => void;
}

/** Human-readable format label — EPUB/FB2 are universal abbreviations; plain
    pasted texts fall back to the caller's translated label ("Text" / "Текст"). */
export const formatLabel = (format: TextContent['format'], textLabel = 'Text'): string =>
  format === 'epub' ? 'EPUB' : format === 'fb2' ? 'FB2' : textLabel;

/**
 * Designed placeholder for texts without a cover: a whisper-quiet wave texture
 * with a centred book mark, plus the format badge in the top-right corner. The
 * className prop sizes it (the Home page reuses this exact placeholder).
 */
export function Placeholder({ label, className = 'h-32 w-full' }: { label: string; className?: string }) {
  return (
    <div className={cn("relative flex items-center justify-center overflow-hidden bg-gradient-to-br from-muted/60 via-card to-muted/40", className)}>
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
      <BookOpen className="relative size-10 text-primary/70" strokeWidth={1.75} />
      <Badge
        variant="outline"
        className="absolute right-3 top-3 h-6 px-2.5 font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground max-sm:hidden"
      >
        {label}
      </Badge>
    </div>
  );
}

/** Long titles drop a display step so they stay balanced across two lines. */
const titleSizeFor = (title: string): string =>
  title.length > 28 ? 'text-lg' : title.length > 16 ? 'text-xl' : 'text-2xl';

/**
 * The Briklet reading card: a compact visual header (~1/3 of the card height)
 * over an editorial content column — orange language identity, neutral format
 * pill, bold display title, clamped excerpt, mono progress and an outlined CTA
 * that fills with brick orange on hover.
 */
/** Icon + tone for the three word-processing statuses (Not started / In
    progress / Finished) — no colour is load-bearing, so the label always
    carries the meaning. */
const completionStyles: Record<BookCompletion, { icon: typeof CircleDashed; className: string }> = {
  'not-started': { icon: CircleDashed, className: 'text-muted-foreground' },
  'in-progress': { icon: Loader, className: 'text-primary' },
  'finished': { icon: CheckCircle2, className: 'text-primary' },
};

export default function LibraryCard({
  text,
  progress,
  completion,
  langName,
  hasProgress,
  onOpen,
  onEdit,
  onChangeCover,
  onDelete,
}: LibraryCardProps) {
  const { t } = useTranslation();
  const label = formatLabel(text.format, t('common.format.text'));
  const excerpt = text.content.length > 150 ? `${text.content.substring(0, 150)}...` : text.content;
  const status = completionStyles[completion];
  const StatusIcon = status.icon;

  return (
    <Card className="group flex h-full flex-col gap-0 rounded-xl border border-hairline bg-card p-0 ring-0 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 min-[380px]:flex-row sm:flex-col">
      {/* Visual header — ≈1/3 of the card, no hard rule under it. */}
      {text.coverUrl ? (
        <img
          src={text.coverUrl}
          alt={t('library.coverAlt', { title: text.title })}
          loading="lazy"
          className="h-14 w-full shrink-0 object-cover min-[380px]:h-[88px] min-[380px]:w-16 min-[380px]:self-start sm:h-32 sm:w-full sm:self-auto"
        />
      ) : (
        <Placeholder label={label} className="h-14 w-full min-[380px]:h-[88px] min-[380px]:w-16 min-[380px]:self-start sm:h-32 sm:w-full sm:self-auto" />
      )}

      {/* Content column — a whisper of tonal separation, not a divider rule. */}
      <div className="flex min-w-0 flex-1 flex-col border-t border-border/70 px-3 pb-3 pt-3 min-[380px]:border-l min-[380px]:border-t-0 sm:border-l-0 sm:border-t sm:px-4 sm:pb-4">
        {/* Metadata: orange language identity, neutral format, menu at the end. */}
        <div className="flex items-center gap-2">
          <Badge
            variant="outline"
            className="h-6 gap-1.5 border-primary/40 bg-primary/10 px-2.5 font-mono text-[10px] font-bold uppercase tracking-wider text-primary"
          >
            <Globe className="size-3" />
            {langName}
          </Badge>
          <Badge
            variant="outline"
            className="h-6 px-2.5 font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground"
          >
            {label}
          </Badge>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('library.optionsForAria', { title: text.title })}
                className="-mr-2 ml-auto h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-36">
              <DropdownMenuItem onClick={onEdit}>
                <Pencil className="size-4" />
                {t('common.edit')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onChangeCover}>
                <ImagePlus className="size-4" />
                {t('library.changeCover')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={onDelete}>
                <Trash2 className="size-4" />
                {t('common.delete')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Title — bold Briklet display type, compact, two lines maximum. */}
        <h3
          className={cn(
            'mt-2 line-clamp-2 font-heading font-bold leading-[1.1] tracking-tight text-foreground max-sm:mt-1.5 max-sm:text-base max-sm:leading-[22px]',
            titleSizeFor(text.title),
          )}
        >
          {text.title}
        </h3>

        {/* Excerpt — readable sans in muted warm gray, clamped to a fixed
            three-line block so cards in a row keep the same rhythm. */}
        <p className="mt-1.5 line-clamp-3 h-[3.75rem] overflow-hidden text-sm leading-5 text-muted-foreground max-sm:mt-1 max-sm:h-9 max-sm:leading-[18px] max-sm:line-clamp-2">
          {excerpt}
        </p>

        <div className="flex-1" />

        {/* Word-processing status — driven by classified vocabulary only. */}
        <div
          className={cn('flex shrink-0 items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.15em] max-sm:mt-1.5', status.className)}
          data-slot="word-status"
          data-status={completion}
        >
          <StatusIcon className="size-3 shrink-0" />
          <span className="truncate">{t(`common.completion.${COMPLETION_KEY[completion]}`)}</span>
        </div>

        {/* Progress — mono labels, brick-orange figure, thin bar. */}
        <div className="mt-2 space-y-1.5">
          <div className="flex items-baseline justify-between font-mono text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground">
            <span>{t('library.progressLabel')}</span>
            <span className="tabular-nums text-primary">{progress}%</span>
          </div>
          <Progress value={progress} className="[&_[data-slot=progress-track]]:h-1.5" />
        </div>

        {/* CTA — outlined brick orange; the strongest hover feedback on the card. */}
        <Button
          variant="outline"
          onClick={onOpen}
          className="mt-2.5 h-10 w-full justify-center gap-2 border-primary/40 max-sm:mt-2 max-sm:h-11 bg-transparent font-mono text-xs font-bold uppercase tracking-wider text-primary transition-colors duration-150 hover:border-primary hover:bg-primary hover:text-primary-foreground dark:bg-transparent dark:hover:bg-primary"
        >
          <BookOpen className="size-4" />
          {hasProgress ? t('library.continue') : t('library.startReading')}
        </Button>
      </div>
    </Card>
  );
}
