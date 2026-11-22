import { Search, X, ChevronUp, ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from './ui/button';
import { cn } from '../lib/utils';

interface ReaderSearchProps {
  query: string;
  onQueryChange: (q: string) => void;
  /** Total match count for the current query (0 when none / empty). */
  matchCount: number;
  /** 1-based index of the active match, or 0 when there are none. */
  activeIndex: number;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
}

/**
 * Compact in-reader search bar using the shared control radius, plus
 * "n / total", previous/next, and close actions.
 * Shared by the token reader and the chapter reader. The input keeps focus
 * while navigating so Enter / arrow keys keep working after each jump.
 */
export default function ReaderSearch({
  query,
  onQueryChange,
  matchCount,
  activeIndex,
  onPrev,
  onNext,
  onClose,
}: ReaderSearchProps) {
  const { t } = useTranslation();
  const hasQuery = query.trim().length > 0;

  return (
    <div className="reader-search flex items-center gap-1.5 rounded-control border border-hairline bg-background px-3 py-1.5 brick-shadow-sm">
      <Search className="h-4 w-4 text-muted-foreground shrink-0" />
      <input
        autoFocus
        value={query}
        onChange={e => onQueryChange(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') {
            e.preventDefault();
            (e.shiftKey ? onPrev : onNext)();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          }
        }}
        placeholder={t('reading.searchPlaceholder')}
        className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground sm:w-44 sm:flex-none"
      />
      {hasQuery && (
        <span className="text-xs text-muted-foreground whitespace-nowrap tabular-nums shrink-0">
          {matchCount > 0 ? `${activeIndex} / ${matchCount}` : '0 / 0'}
        </span>
      )}
      {hasQuery && (
        <>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0 sm:h-7 sm:w-7"
            onClick={onPrev}
            disabled={matchCount === 0}
            aria-label={t('reading.previousMatchAria')}
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0 sm:h-7 sm:w-7"
            onClick={onNext}
            disabled={matchCount === 0}
            aria-label={t('reading.nextMatchAria')}
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </Button>
        </>
      )}
      <Button
        variant="ghost"
        size="icon"
        className={cn('h-8 w-8 shrink-0 sm:h-7 sm:w-7', !hasQuery && 'ml-1')}
        onClick={onClose}
        aria-label={t('reading.closeSearchAria')}
      >
        <X className="h-4 w-4" />
      </Button>
    </div>
  );
}
