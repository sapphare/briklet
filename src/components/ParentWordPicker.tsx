import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Dialog, DialogClose, DialogContent, DialogTitle } from './ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { cn } from '../lib/utils';
import { useIsDesktop } from './useIsDesktop';
import type { WordAnnotation } from '../types';

interface ParentWordPickerProps {
  /** The chosen parent word ('' = none). */
  value: string;
  onChange: (value: string) => void;
  vocabulary: Record<string, WordAnnotation>;
  language: string;
  /** The word being annotated — never offered as its own parent. */
  selfWord?: string | null;
}

/** Hard cap on rendered rows: the list is always filtered and bounded, never
    the whole vocabulary. */
const MAX_RESULTS = 50;

export default function ParentWordPicker({
  value,
  onChange,
  vocabulary,
  language,
  selfWord,
}: ParentWordPickerProps) {
  const { t } = useTranslation();
  const isDesktop = useIsDesktop();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const selfLower = selfWord?.toLowerCase();

  // Language-scoped, de-duplicated, filtered matches. Query-less builds nothing
  // (the panel shows a hint instead) so the full vocabulary is never rendered.
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const v of Object.values(vocabulary)) {
      if (v.language !== language) continue;
      const word = v.word?.trim();
      if (!word) continue;
      const lower = word.toLowerCase();
      if (selfLower && lower === selfLower) continue;
      if (!lower.includes(q)) continue;
      if (seen.has(lower)) continue;
      seen.add(lower);
      list.push(word);
    }
    list.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    return list;
  }, [vocabulary, language, selfLower, query]);

  const trimmedQuery = query.trim();
  // A typed word that isn't in the dictionary can still be used as a parent —
  // the save path auto-creates it (preserving the old free-text behavior).
  const customEntry =
    trimmedQuery.length > 0 && !matches.some((m) => m.toLowerCase() === trimmedQuery.toLowerCase())
      ? trimmedQuery
      : null;
  const shown = matches.slice(0, MAX_RESULTS);
  const hasQuery = trimmedQuery.length > 0;

  // Focus the search field each time the panel opens.
  useEffect(() => {
    if (!open) return;
    setQuery('');
    const id = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [open]);

  const pick = (word: string) => {
    onChange(word);
    setOpen(false);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      // Close only the picker — never the annotation dialog behind it.
      e.stopPropagation();
      setOpen(false);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const first = customEntry ?? shown[0];
      if (first) pick(first);
    }
  };

  const trigger = (
    <button
      type="button"
      data-slot="parent-word-picker"
      aria-label={t('dialogs.parentAria')}
      className={cn(
        'flex h-10 w-full min-w-0 items-center gap-2 rounded-control border border-input bg-transparent px-3 text-left text-base outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm dark:bg-input/30',
        !value && 'text-muted-foreground',
      )}
    >
      <span className="min-w-0 flex-1 truncate">{value || t('dialogs.baseForm')}</span>
      <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
    </button>
  );

  const searchBox = (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={inputRef}
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={handleSearchKeyDown}
        placeholder={t('dialogs.searchVocabularyPlaceholder')}
        aria-label={t('dialogs.searchVocabularyPlaceholder')}
        className="h-11 pl-9"
      />
    </div>
  );

  const results = (
    <>
      {customEntry && (
        <button
          type="button"
          data-slot="parent-word-custom"
          onClick={() => pick(customEntry)}
          className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted"
        >
          <span className="min-w-0 flex-1 truncate">
            {t('dialogs.useCustom', { word: customEntry })}
          </span>
        </button>
      )}
      {shown.map((word) => {
        const selected = word.toLowerCase() === value.trim().toLowerCase();
        return (
          <button
            key={word}
            type="button"
            data-slot="parent-word-option"
            data-selected={selected}
            onClick={() => pick(word)}
            className={cn(
              'flex min-h-[44px] w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted',
              selected && 'bg-primary/10 text-primary',
            )}
          >
            <span className="min-w-0 flex-1 truncate">{word}</span>
            {selected && <Check className="h-4 w-4 shrink-0" />}
          </button>
        );
      })}
      {hasQuery && shown.length === 0 && !customEntry && (
        <p className="px-3 py-3 text-sm text-muted-foreground">{t('dialogs.noMatchingWords')}</p>
      )}
      {!hasQuery && (
        <p className="px-3 py-3 text-sm text-muted-foreground">
          {t('dialogs.startTyping')}
        </p>
      )}
    </>
  );

  return isDesktop ? (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[min(22rem,calc(100vw-2rem))] gap-2 p-2.5"
      >
        {searchBox}
        <div className="max-h-64 overflow-y-auto">{results}</div>
        {value && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full justify-start text-muted-foreground"
            onClick={() => pick('')}
          >
            <X className="h-3.5 w-3.5" />
            {t('dialogs.clearParent')}
          </Button>
        )}
      </PopoverContent>
    </Popover>
  ) : (
    <Dialog open={open} onOpenChange={setOpen}>
      <button
        type="button"
        data-slot="parent-word-picker"
        aria-label={t('dialogs.parentAria')}
        onClick={() => setOpen(true)}
        className={cn(
          'flex h-10 w-full min-w-0 items-center gap-2 rounded-control border border-input bg-transparent px-3 text-left text-base outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30',
          !value && 'text-muted-foreground',
        )}
      >
        <span className="min-w-0 flex-1 truncate">{value || t('dialogs.baseForm')}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
      </button>
      <DialogContent
        showCloseButton={false}
        className="top-auto bottom-0 left-0 right-0 flex max-h-[85dvh] max-w-full translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-b-none rounded-t-2xl p-0 sm:max-w-full"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-hairline px-4 py-3">
          <DialogTitle className="text-base font-semibold tracking-tight-apple">{t('dialogs.parentPickerTitle')}</DialogTitle>
          <DialogClose asChild>
            <Button variant="ghost" size="icon-sm" aria-label={t('dialogs.closeParentPickerAria')}>
              <X className="h-4 w-4" />
            </Button>
          </DialogClose>
        </div>
        <div className="shrink-0 px-4 py-3">{searchBox}</div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">{results}</div>
        {value && (
          <div className="shrink-0 border-t border-hairline px-4 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="w-full justify-start text-muted-foreground"
              onClick={() => pick('')}
            >
              <X className="h-3.5 w-3.5" />
              {t('dialogs.clearParent')}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
