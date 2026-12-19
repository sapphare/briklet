import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Dialog, DialogClose, DialogContent, DialogTitle } from './ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { cn } from '../lib/utils';
import { useIsDesktop } from './useIsDesktop';
import { buildFamilyIndex, resolveTranslation } from '../lib/vocab';
import { foldForLookup } from '../lib/fold';
import type { WordAnnotation } from '../types';

interface ParentWordPickerProps {
  /** The chosen parent word ('' = none). */
  value: string;
  /** Legacy text callback (kept for compatibility). */
  onChange: (value: string) => void;
  /** Chosen parent entry id, or null/undefined for none/custom. */
  parentId?: string | null;
  /**
   * Id-based selection callback: an existing entry, a custom typed word,
   * or (null, undefined) for clear. The dialog prefers this so the parent
   * link is by entry id, never by spelling alone.
   */
  onSelectParent?: (entry: WordAnnotation | null, customWord?: string) => void;
  vocabulary: Record<string, WordAnnotation>;
  language: string;
  /** The word being annotated — never offered as its own parent. */
  selfWord?: string | null;
  /** Id of the entry being edited, when it already exists. */
  selfEntryId?: string | null;
}

/** Hard cap on rendered rows: the list is always filtered and bounded, never
    the whole vocabulary. */
const MAX_RESULTS = 50;

export default function ParentWordPicker({
  value,
  onChange,
  parentId,
  onSelectParent,
  vocabulary,
  language,
  selfWord,
  selfEntryId,
}: ParentWordPickerProps) {
  const { t } = useTranslation();
  const isDesktop = useIsDesktop();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const family = useMemo(() => buildFamilyIndex(vocabulary), [vocabulary]);

  // Entries that can never be chosen: the word itself and every descendant
  // of the edited entry (choosing one would close a parent cycle).
  const excludedKeys = useMemo(() => {
    const excluded = new Set<string>();
    const selfFolded = selfWord ? foldForLookup(selfWord, language) : '';
    const selfKey = selfWord ? `${selfWord.toLowerCase()}_${language}` : undefined;
    for (const [key, entry] of Object.entries(vocabulary)) {
      if (!entry || entry.language !== language) continue;
      if (selfEntryId && entry.id === selfEntryId) excluded.add(key);
      else if (selfKey && key === selfKey) excluded.add(key);
      else if (selfFolded && foldForLookup(entry.word ?? '', language) === selfFolded) excluded.add(key);
    }
    // Descendants: BFS down childrenOf from every excluded self entry.
    const queue = [...excluded];
    while (queue.length > 0) {
      const current = queue.pop()!;
      for (const childKey of family.childrenOf.get(current) ?? []) {
        if (!excluded.has(childKey)) {
          excluded.add(childKey);
          queue.push(childKey);
        }
      }
    }
    return excluded;
  }, [vocabulary, language, selfWord, selfEntryId, family]);

  const isExcludedEntry = (entry: WordAnnotation): boolean => {
    if (selfEntryId && entry.id === selfEntryId) return true;
    const key = `${(entry.word ?? '').toLowerCase()}_${entry.language}`;
    return excludedKeys.has(key);
  };

  // Language-scoped, de-duplicated, filtered matches (entry objects, so the
  // selection carries the parent id). Query-less builds nothing.
  const matches = useMemo(() => {
    const q = query.trim();
    if (!q) return [];
    const foldedQuery = foldForLookup(q, language);
    const seen = new Set<string>();
    const list: WordAnnotation[] = [];
    for (const entry of Object.values(vocabulary)) {
      if (!entry || entry.language !== language) continue;
      const word = entry.word?.trim();
      if (!word || isExcludedEntry(entry)) continue;
      const folded = foldForLookup(word, language);
      if (!folded.includes(foldedQuery)) continue;
      if (seen.has(folded)) continue;
      seen.add(folded);
      list.push(entry);
    }
    list.sort((a, b) => a.word.localeCompare(b.word, undefined, { sensitivity: 'base' }));
    return list;
    // isExcludedEntry is derived from the memoized excludedKeys set.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vocabulary, language, query, excludedKeys, selfEntryId]);

  const trimmedQuery = query.trim();
  const foldedQuery = trimmedQuery ? foldForLookup(trimmedQuery, language) : '';
  const queryIsSelf = !!foldedQuery && !!selfWord && foldedQuery === foldForLookup(selfWord, language);
  // A typed word that is a descendant of the edited entry: cycle error, no custom entry.
  const queryIsDescendant = useMemo(() => {
    if (!foldedQuery) return false;
    // Excluded entries ARE descendants/self; a query naming one is invalid.
    for (const key of excludedKeys) {
      const entry = vocabulary[key];
      if (entry && entry.language === language && foldForLookup(entry.word ?? '', language) === foldedQuery) {
        return !(selfWord && foldForLookup(entry.word ?? '', language) === foldForLookup(selfWord, language));
      }
    }
    return false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vocabulary, language, excludedKeys, foldedQuery, selfWord]);
  const customEntry =
    trimmedQuery.length > 0 && !queryIsSelf && !queryIsDescendant
      && !matches.some((m) => foldForLookup(m.word, language) === foldedQuery)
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

  const pickEntry = (entry: WordAnnotation) => {
    onChange(entry.word);
    onSelectParent?.(entry);
    setOpen(false);
  };

  const pickCustom = (word: string) => {
    onChange(word);
    onSelectParent?.(null, word);
    setOpen(false);
  };

  const clearParent = () => {
    onChange('');
    onSelectParent?.(null);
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
      e.stopPropagation();
      if (customEntry) pickCustom(customEntry);
      else if (shown[0]) pickEntry(shown[0]);
    }
  };

  const parentWordOf = (entry: WordAnnotation): string | undefined => {
    if (entry.parentId) {
      const parent = Object.values(vocabulary).find(v => v?.id === entry.parentId && v.language === entry.language);
      if (parent) return parent.word;
    }
    return entry.parentWord?.trim() || undefined;
  };

  const triggerButton = (mobile = false) => (
    <button
      type="button"
      data-slot="parent-word-picker"
      aria-label={t('dialogs.parentVocabularyItemShort')}
      onClick={mobile ? () => setOpen(true) : undefined}
      className={cn(
        'flex h-12 w-full min-w-0 flex-1 items-center gap-2 rounded-control border border-input bg-transparent px-3 text-left text-base outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:h-10 sm:text-sm dark:bg-input/30',
        !value && 'text-muted-foreground',
      )}
    >
      <span className="min-w-0 flex-1 truncate" dir="auto">
        {value ? <bdi dir="auto">{value}</bdi> : t('dialogs.parentPickerPlaceholder')}
      </span>
      <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
    </button>
  );

  const triggerRow = (mobile = false) => (
    <div className="flex items-center gap-1">
      {mobile ? triggerButton(true) : triggerButton()}
      {value && (
        <button
          type="button"
          aria-label={t('dialogs.parentClearAria')}
          onClick={clearParent}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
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
        dir="auto"
        className="h-11 pl-9"
      />
    </div>
  );

  const results = (
    <>
      <p className="px-1 pb-1 text-xs text-muted-foreground">{t('dialogs.parentPickerHelp')}</p>
      {queryIsSelf && (
        <p role="alert" className="px-3 py-2 text-sm text-primary-text">{t('dialogs.parentSelfError')}</p>
      )}
      {queryIsDescendant && (
        <p role="alert" className="px-3 py-2 text-sm text-primary-text">{t('dialogs.parentCycleError')}</p>
      )}
      {customEntry && (
        <button
          type="button"
          data-slot="parent-word-custom"
          onClick={() => pickCustom(customEntry)}
          className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted"
        >
          <span className="min-w-0 flex-1 truncate">
            {t('dialogs.useCustom', { word: customEntry })}
          </span>
        </button>
      )}
      {shown.map((entry) => {
        const selected = parentId ? entry.id === parentId : foldForLookup(entry.word, language) === foldForLookup(value.trim(), language);
        const entryKey = `${entry.word.toLowerCase()}_${entry.language}`;
        const childCount = family.childrenOf.get(entryKey)?.length ?? 0;
        const parentWord = parentWordOf(entry);
        const translation = resolveTranslation(vocabulary, entry);
        return (
          <button
            key={entry.id || entryKey}
            type="button"
            data-slot="parent-word-option"
            data-selected={selected}
            onClick={() => pickEntry(entry)}
            className={cn(
              'flex min-h-[44px] w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted',
              selected && 'bg-primary/10 text-primary-text',
            )}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-start">
                <bdi dir="auto">{entry.word}</bdi>
              </span>
              {(translation || childCount > 0 || parentWord) && (
                <span className="block truncate text-xs text-muted-foreground">
                  {translation && <span>{translation}</span>}
                  {childCount > 0 && (
                    <span>{translation ? ' · ' : ''}{t('dialogs.parentOfCount', { count: childCount })}</span>
                  )}
                  {parentWord && (
                    <span>{translation || childCount > 0 ? ' · ' : ''}{t('dialogs.childOfParent', { parent: parentWord })}</span>
                  )}
                </span>
              )}
            </span>
            {selected && <Check className="h-4 w-4 shrink-0" />}
          </button>
        );
      })}
      {hasQuery && shown.length === 0 && !customEntry && !queryIsSelf && !queryIsDescendant && (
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
      <div className="flex items-center gap-1">
        <PopoverTrigger asChild>{triggerButton()}</PopoverTrigger>
        {value && (
          <button
            type="button"
            aria-label={t('dialogs.parentClearAria')}
            onClick={clearParent}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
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
            onClick={clearParent}
          >
            <X className="h-3.5 w-3.5" />
            {t('dialogs.clearParent')}
          </Button>
        )}
      </PopoverContent>
    </Popover>
  ) : (
    <Dialog open={open} onOpenChange={setOpen}>
      {triggerRow(true)}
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
              onClick={clearParent}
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
