import {
  Card,
  CardTitle,
  CardDescription,
  CardFooter,
} from './ui/card';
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
import { BookOpen, FileText, Globe, ImagePlus, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { cn } from '../lib/utils';
import type { TextContent } from '../types';

interface LibraryCardProps {
  text: TextContent;
  /** Reading progress 0–100 (derived from annotated vocabulary). */
  progress: number;
  /** Display name of the text's language. */
  langName: string;
  /** Whether the user has started reading (drives Continue vs Start). */
  hasProgress: boolean;
  onOpen: () => void;
  onEdit: () => void;
  onChangeCover: () => void;
  onDelete: () => void;
}

/** Human-readable format label — plain pasted texts are simply "Text". */
export const formatLabel = (format: TextContent['format']): string =>
  format === 'epub' ? 'EPUB' : format === 'fb2' ? 'FB2' : 'Text';

/**
 * Designed placeholder for texts without a cover: a subtle dark gradient with
 * faint wave texture and a minimal document icon. Deliberately understated so
 * it never competes with real book covers. The className prop sizes it (the
 * Home page reuses this exact placeholder for its continue-reading card).
 */
export function Placeholder({ label, className = 'h-44 w-full' }: { label: string; className?: string }) {
  return (
    <div className={cn("relative flex items-center justify-center overflow-hidden bg-gradient-to-br from-muted/60 via-card to-muted/40", className)}>
      {/* Faint wave texture */}
      <svg
        aria-hidden
        className="pointer-events-none absolute inset-0 h-full w-full text-muted-foreground/20"
        viewBox="0 0 400 176"
        preserveAspectRatio="none"
      >
        <path d="M0 46 Q 50 30, 100 46 T 200 46 T 300 46 T 400 46" fill="none" stroke="currentColor" strokeWidth="1" />
        <path d="M0 88 Q 50 104, 100 88 T 200 88 T 300 88 T 400 88" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.6" />
        <path d="M0 130 Q 50 114, 100 130 T 200 130 T 300 130 T 400 130" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.35" />
      </svg>
      {/* Soft top highlight */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,255,255,0.05),transparent_60%)]" />
      <FileText className="relative h-10 w-10 text-primary/40" />
      <Badge
        variant="outline"
        className="absolute right-3 top-3 border-hairline text-[10px] uppercase tracking-wide text-muted-foreground"
      >
        {label}
      </Badge>
    </div>
  );
}

/**
 * One standardized library card. Every card shares the same geometry: a fixed
 * media area on top (cover image or placeholder), then a content column whose
 * optional data (author) still reserves its slot, a clamped description, and
 * progress + action pinned to the bottom — so cards in a row always align.
 */
export default function LibraryCard({
  text,
  progress,
  langName,
  hasProgress,
  onOpen,
  onEdit,
  onChangeCover,
  onDelete,
}: LibraryCardProps) {
  const label = formatLabel(text.format);

  return (
    <Card className="group flex h-full flex-col gap-0 rounded-xl border-hairline bg-card p-0 ring-1 ring-foreground/10 transition-all duration-200 hover:border-primary/30">
      {/* Fixed media area */}
      {text.coverUrl ? (
        <img
          src={text.coverUrl}
          alt={`${text.title} cover`}
          loading="lazy"
          className="h-44 w-full object-cover"
        />
      ) : (
        <Placeholder label={label} />
      )}

      {/* Metadata row: language + format chips, overflow menu */}
      <div className="flex items-start justify-between gap-2 px-4 pt-4">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Badge variant="outline" className="gap-1 rounded-full border-hairline">
            <Globe className="h-3 w-3" />
            {langName}
          </Badge>
          <Badge variant="outline" className="rounded-full border-hairline text-[10px] uppercase text-muted-foreground">
            {label}
          </Badge>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Options for ${text.title}`}
              className="-mr-1 -mt-1 h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-36">
            <DropdownMenuItem onClick={onEdit}>
              <Pencil className="h-4 w-4" />
              Edit
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onChangeCover}>
              <ImagePlus className="h-4 w-4" />
              Change cover
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              <Trash2 className="h-4 w-4" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Title — the most prominent piece of text */}
      <CardTitle className="mt-3 line-clamp-2 px-4 text-lg font-semibold tracking-tight-apple">
        {text.title}
      </CardTitle>

      {/* Author / reserved author space — the fixed-height slot keeps the
          description baseline aligned across cards with and without an author. */}
      <p className={cn('mt-1 h-4 px-4 text-xs text-muted-foreground')}>
        {text.author ?? ''}
      </p>

      {/* Description — clamped to 3 lines with a fixed block height so the
          progress row starts at the same y on every card. */}
      <CardDescription className="mt-2 line-clamp-3 min-h-[3.75rem] px-4 text-sm leading-5">
        {text.content.length > 150 ? `${text.content.substring(0, 150)}...` : text.content}
      </CardDescription>

      {/* Flexible spacer — pins progress + action to the bottom of the card */}
      <div className="flex-1" />

      {/* Progress — thin bar, percentage right-aligned */}
      <div className="mt-4 space-y-1.5 px-4">
        <div className="flex justify-between text-xs font-medium text-muted-foreground">
          <span>Progress</span>
          <span className="tabular-nums">{progress}%</span>
        </div>
        <Progress value={progress} className="[&_[data-slot=progress-track]]:h-1.5" />
      </div>

      <CardFooter className="mt-3 px-4 py-3">
        <Button
          variant="outline"
          className="h-11 w-full justify-center gap-2 border-primary/30 text-primary hover:border-primary/50 hover:bg-primary/10 hover:text-primary dark:border-primary/40 dark:bg-transparent dark:hover:bg-primary/15"
          onClick={onOpen}
        >
          <BookOpen className="h-4 w-4" />
          {hasProgress ? 'Continue' : 'Start Reading'}
        </Button>
      </CardFooter>
    </Card>
  );
}
