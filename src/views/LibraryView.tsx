import { isNativeAndroid } from '../lib/platform';
import { useState, useRef, useMemo, useEffect, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../context/AppContext';
import { useToast } from '../App';
import { TextContent, WordAnnotation, BookChapter, type BookCompletion, type LibraryCompletionFilter } from '../types';
import LibraryCard from '../components/LibraryCard';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import SearchField from '../components/SearchField';
import { Textarea } from '../components/ui/textarea';
import { 
  Dialog, 
  DialogContent, 
  DialogDescription, 
  DialogFooter, 
  DialogHeader, 
  DialogTitle 
} from '../components/ui/dialog';
import { 
  Select, 
  SelectContent, 
  SelectItem, 
  SelectTrigger, 
  SelectValue 
} from '../components/ui/select';
import { Label } from '../components/ui/label';
import { Checkbox } from '../components/ui/checkbox';
import { BookOpen, Trash2, Plus, Upload, Loader2, FileText, ImagePlus, SlidersHorizontal, Sparkles, X, LayoutGrid, List, ChevronDown, ClipboardPaste } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu';
import { motion } from 'motion/react';
import { cn } from '../lib/utils';
import AiStoryDialog from '../components/AiStoryDialog';
import { parseBookFile, BookFormat, chunkPlainText, MAX_CHAPTER_CHARS } from '../lib/books';
import { downscaleImageToDataUrl } from '../lib/images';
import { isRtlLanguage } from '../lib/rtl';
import { TITLE_MARK, withIsolatedTitle } from '../lib/isolateTitle';
import { textWordCoverage } from '../lib/progress';
import { completionFromCoverage } from '../lib/bookStatus';
import { normalizeLibraryLayout, safeLanguageFilter } from '../lib/preferences';
import PageLayout from '../components/PageLayout';
import PageHeader from '../components/PageHeader';

/** Live word count for the text editor, segmented for the text's own language
 *  (Intl.Segmenter handles CJK/script boundaries); regex fallback elsewhere. */
function countWordsInText(content: string, language: string): number {
  if (!content.trim()) return 0;
  try {
    const SegmenterCtor = (Intl as unknown as {
      Segmenter?: new (locale: string, options: { granularity: 'word' }) => {
        segment: (input: string) => Iterable<{ isWordLike?: boolean }>;
      };
    }).Segmenter;
    if (SegmenterCtor) {
      let count = 0;
      for (const part of new SegmenterCtor(language, { granularity: 'word' }).segment(content)) {
        if (part.isWordLike) count += 1;
      }
      return count;
    }
  } catch {
    // Unknown language tag or no Segmenter support — regex fallback below.
  }
  return (content.match(/[\p{L}\p{M}\p{N}]+/gu) || []).length;
}

interface LibraryViewProps {
  onOpenText: (id: string) => void;
  /** Opens AI settings from the story dialog's setup notice. */
  onConfigureAi?: () => void;
  /** One-shot actions handed off from the Home empty state: arrive with the
   *  Add New Text dialog open (autoOpenAdd) or the import file picker
   *  triggered (autoPickImport). The App expires them on navigation away, so
   *  they fire at most once per visit. */
  autoOpenAdd?: boolean;
  autoPickImport?: boolean;
}

export default function LibraryView({ onOpenText, autoOpenAdd, autoPickImport, onConfigureAi }: LibraryViewProps) {
  const {
    texts, languages, addText, updateText, deleteText, vocabulary, readingProgress,
    markTextAsRead, resetReadingProgress,
    preferences, updatePreferences, settings, updateSettings,
  } = useApp();
  const { addToast } = useToast();
  const { t } = useTranslation();

  // Reading-status actions from the card overflow menu. Mark as read is the
  // manual completion path for short texts that never scroll; reset clears the
  // entry so the book returns to Not started and leaves Continue Reading.
  const handleMarkAsRead = (text: TextContent) => {
    markTextAsRead(text.id);
    addToast(t('toasts.markedAsRead'));
  };
  const handleResetProgress = (text: TextContent) => {
    resetReadingProgress(text.id);
    addToast(t('toasts.readingProgressReset'));
  };
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [isStoryOpen, setIsStoryOpen] = useState(false);
  // Mobile: the filter controls collapse behind a toggle so the first card and
  // its CTA stay on the first screen; desktop always shows them.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [editingText, setEditingText] = useState<TextContent | null>(null);
  const [textToDelete, setTextToDelete] = useState<TextContent | null>(null);
  const [deleteAnnotations, setDeleteAnnotations] = useState(false);
  // Transient: not persisted (see lib/preferences.ts for why).
  const [searchQuery, setSearchQuery] = useState('');
  // Persisted, screen-specific list filters — Library's language and completion
  // choice survive navigation and restart, independently of Vocabulary's.
  const langFilter = safeLanguageFilter(preferences.libraryLanguage, languages);
  const completionFilter = preferences.libraryCompletion;
  const setLangFilter = (value: string) => updatePreferences({ libraryLanguage: value });
  const setCompletionFilter = (value: LibraryCompletionFilter) =>
    updatePreferences({ libraryCompletion: value });
  // Persisted layout memory (settings.libraryLayout, default grid) — older
  // saves without the field render as grid via the shared normalize rule.
  const libraryLayout = normalizeLibraryLayout(settings.libraryLayout);
  // Badge for the mobile Filters toggle: only non-default selections count.
  const activeFilterCount = (langFilter !== 'all' ? 1 : 0) + (completionFilter !== 'all' ? 1 : 0);
  const [isImporting, setIsImporting] = useState(false);
  // Quick cover swap from the card "..." menu (no dialog hop).
  const cardCoverInputRef = useRef<HTMLInputElement>(null);
  const cardCoverTargetRef = useRef<string | null>(null);
  // Cover upload state: the data URL of a newly chosen cover, plus whether the
  // user removed the existing one (editing a text that already has a cover).
  const [coverFile, setCoverFile] = useState<string | undefined>(undefined);
  const [coverRemoved, setCoverRemoved] = useState(false);
  const [isUploadingCover, setIsUploadingCover] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  // Text editor (create/edit/import share one dialog): Additional details is
  // collapsed for a fresh text and auto-opened when values already exist;
  // the baseline snapshot drives the unsaved-changes discard confirm.
  const [additionalOpen, setAdditionalOpen] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [formBaseline, setFormBaseline] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const epubInputRef = useRef<HTMLInputElement>(null);
  const fb2InputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  
  // Form state
  const [newText, setNewText] = useState<{
    title: string;
    content: string;
    language: string;
    sourceUrl: string;
    format?: BookFormat;
    fileName?: string;
    author?: string;
    coverUrl?: string;
    chapters?: BookChapter[];
    fontCss?: string;
    fontFamily?: string;
  }>({
    title: '',
    content: '',
    language: languages[0]?.id || 'en',
    sourceUrl: ''
  });

  type TextForm = {
    title: string; content: string; language: string; sourceUrl: string;
    author?: string; coverUrl?: string;
  };
  const snapshotForm = (v: TextForm) => JSON.stringify({
    title: v.title, content: v.content, language: v.language,
    sourceUrl: v.sourceUrl || '', author: v.author || '', coverUrl: v.coverUrl || '',
  });

  const openAddDialog = () => {
    setEditingText(null);
    const fresh: TextForm = { title: '', content: '', language: languages[0]?.id || 'en', sourceUrl: '' };
    setNewText(fresh);
    setFormBaseline(snapshotForm(fresh));
    setAdditionalOpen(false);
    setConfirmDiscard(false);
    setCoverFile(undefined);
    setCoverRemoved(false);
    setIsAddDialogOpen(true);
  };

  // Home empty-state hand-offs — fire once on arrival.
  useEffect(() => {
    if (autoOpenAdd) openAddDialog();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (autoPickImport) fileInputRef.current?.click();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openEditDialog = (text: TextContent) => {
    setEditingText(text);
    setFormBaseline(snapshotForm({
      title: text.title, content: text.content, language: text.language,
      sourceUrl: text.sourceUrl || '', author: text.author, coverUrl: text.coverUrl,
    }));
    setAdditionalOpen(Boolean(text.author || text.sourceUrl || text.coverUrl));
    setConfirmDiscard(false);
    setNewText({
      title: text.title,
      content: text.content,
      language: text.language,
      sourceUrl: text.sourceUrl || '',
      // Only book imports carry a BookFormat; plain pasted texts are undefined.
      format: text.format === 'text' ? undefined : text.format,
      fileName: text.fileName,
      author: text.author,
      coverUrl: text.coverUrl,
      chapters: text.chapters,
      fontCss: text.fontCss,
      fontFamily: text.fontFamily,
    });
    setCoverFile(undefined);
    setCoverRemoved(false);
    setIsAddDialogOpen(true);
  };

  // Card "..." menu → Change cover: remember which text, then open the picker.
  const openCardCoverPicker = (textId: string) => {
    cardCoverTargetRef.current = textId;
    cardCoverInputRef.current?.click();
  };

  const handleCardCoverUpload = async (file: File | undefined) => {
    const textId = cardCoverTargetRef.current;
    if (!file || !textId) return;
    try {
      const coverUrl = await downscaleImageToDataUrl(file, 600);
      updateText(textId, { coverUrl });
      addToast(t('toasts.coverUpdated'));
    } catch {
      addToast(t('toasts.invalidImage'), 'error');
    } finally {
      cardCoverTargetRef.current = null;
    }
  };

  const handleCoverUpload = async (file: File | undefined) => {
    if (!file) return;
    setIsUploadingCover(true);
    try {
      setCoverFile(await downscaleImageToDataUrl(file, 600));
      setCoverRemoved(false); // a fresh upload overrides any removal choice
    } catch {
      addToast(t('toasts.invalidImage'), 'error');
    } finally {
      setIsUploadingCover(false);
    }
  };

  const handleImportFile = async (file: File) => {
    if (!file) return;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (ext !== 'epub' && ext !== 'fb2') {
      addToast(t('toasts.unsupportedFile'), 'error');
      return;
    }
    setIsImporting(true);
    try {
      const book = await parseBookFile(file, {
        // Downscale embedded chapter images to data URLs (browser-only canvas
        // path). 1200px keeps reading quality without multi-MB originals in
        // the state blob. Covers are downscaled separately at 600px below.
        toDataUrl: (blob) => downscaleImageToDataUrl(blob, 1200),
      });
      const langMatch = book.language && languages.some(l => l.id === book.language);
      if (book.language && !langMatch) {
        addToast(t('toasts.languageNotConfigured', { language: book.language }), 'info');
      }
      let coverUrl: string | undefined;
      if (book.cover) {
        try {
          coverUrl = await downscaleImageToDataUrl(book.cover, 600);
        } catch {
          coverUrl = undefined; // unreadable cover — proceed without one
        }
      }
      setEditingText(null);
      setFormBaseline(snapshotForm({
        title: book.title || file.name.replace(/\.[^.]+$/, ''),
        content: book.content,
        language: book.language || languages[0]?.id || 'en',
        sourceUrl: '',
        author: book.author,
        coverUrl,
      }));
      setAdditionalOpen(Boolean(book.author || coverUrl));
      setConfirmDiscard(false);
      setNewText({
        title: book.title || file.name.replace(/\.[^.]+$/, ''),
        content: book.content,
        language: book.language || languages[0]?.id || 'en',
        sourceUrl: '',
        format: book.format,
        fileName: file.name,
        author: book.author,
        coverUrl,
        chapters: book.chapters,
        fontCss: book.fontCss,
        fontFamily: book.fontFamily,
      });
      setIsAddDialogOpen(true);
      addToast(t('toasts.imported', { title: book.title || file.name, format: book.format.toUpperCase() }));
    } catch (err) {
      addToast(
        t('toasts.parseFailed', {
          fileName: file.name,
          error: err instanceof Error ? err.message : t('common.unknownError'),
        }),
        'error',
      );
    } finally {
      setIsImporting(false);
    }
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDragOver(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDragOver(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleImportFile(file);
  };

  // Oversized pasted/plain texts are auto-chunked into chapters so the reader
  // uses the bounded chapter surface (pagination + word annotation) instead of
  // rendering the whole novel as one giant token stream (100k+ spans → slow
  // load + janky hover). Imported books already have their own chapters.
  const chunkedChapters = (content: string, title: string): BookChapter[] | undefined =>
    content.length > MAX_CHAPTER_CHARS ? chunkPlainText(content, title) : undefined;

  // Unsaved-changes guard: Cancel / X / Escape / backdrop all route through
  // requestCloseAddDialog, which asks first when the form differs from the
  // baseline snapshot taken when the dialog opened (create, edit or import).
  const isFormDirty = (formBaseline !== '' && snapshotForm(newText) !== formBaseline)
    || coverFile !== undefined || coverRemoved;
  const canSaveText = Boolean(newText.title.trim() && newText.content.trim());

  const closeAddDialog = () => {
    setConfirmDiscard(false);
    setFormBaseline('');
    setIsAddDialogOpen(false);
    setEditingText(null);
  };

  const requestCloseAddDialog = () => {
    if (isFormDirty) setConfirmDiscard(true);
    else closeAddDialog();
  };

  // User-triggered paste only (never auto-read the clipboard on open): try
  // the async clipboard API, insert at the caret, and fall back to focusing
  // the editor so the native paste gesture (Ctrl+V / long-press) applies.
  const handlePasteFromClipboard = async () => {
    const editor = document.getElementById('content') as HTMLTextAreaElement | null;
    try {
      if (!navigator.clipboard?.readText) throw new Error('clipboard unavailable');
      const clip = await navigator.clipboard.readText();
      if (!clip) {
        editor?.focus();
        return;
      }
      const start = editor?.selectionStart ?? newText.content.length;
      const end = editor?.selectionEnd ?? start;
      setNewText(prev => ({
        ...prev,
        content: prev.content.slice(0, start) + clip + prev.content.slice(end),
      }));
      requestAnimationFrame(() => {
        if (editor) {
          editor.focus();
          const caret = start + clip.length;
          editor.setSelectionRange(caret, caret);
        }
      });
    } catch {
      editor?.focus();
      addToast(t('library.pasteHint'), 'info');
    }
  };

  // Live word count, debounced so re-segmenting a novel-sized text on every
  // keystroke cannot jank typing; the character count is instant.
  const [countedText, setCountedText] = useState({ content: '', language: 'en' });
  useEffect(() => {
    const id = setTimeout(
      () => setCountedText({ content: newText.content, language: newText.language }),
      200,
    );
    return () => clearTimeout(id);
  }, [newText.content, newText.language]);
  const wordCount = useMemo(
    () => countWordsInText(countedText.content, countedText.language),
    [countedText],
  );

  const handleSaveText = () => {
    if (!newText.title || !newText.content) return;
    // Cover resolution: a newly uploaded cover wins; an explicit removal
    // clears it; otherwise keep whatever the text already had (including
    // covers extracted from EPUB/FB2 imports).
    const coverUrl = coverFile
      ? coverFile
      : coverRemoved
        ? undefined
        : newText.coverUrl;
    if (editingText) {
      // If the content was edited: book chapters AND fonts are stale (drop
      // them rather than showing outdated data), while oversized plain content
      // gets re-chunked into chapters on the way out.
      const sameContent = newText.content === editingText.content;
      const chapters = sameContent
        ? newText.chapters
        : newText.format
          ? undefined // edited book content — its chapters are stale
          : chunkedChapters(newText.content, newText.title);
      updateText(editingText.id, {
        ...newText,
        coverUrl,
        chapters,
        fontCss: sameContent ? newText.fontCss : undefined,
        fontFamily: sameContent ? newText.fontFamily : undefined,
      });
      addToast(t('toasts.textUpdated'));
    } else {
      // New plain text: auto-chunk when it's a big novel-sized paste. Book
      // imports pass their parsed chapters through untouched.
      addText({
        ...newText,
        coverUrl,
        chapters: newText.format
          ? newText.chapters
          : chunkedChapters(newText.content, newText.title),
      });
      addToast(t('toasts.textAdded'));
    }
    setCoverFile(undefined);
    setCoverRemoved(false);
    closeAddDialog();
  };

  const annotationCount = textToDelete
    ? Object.values<WordAnnotation>(vocabulary).filter(v => v.sourceTextId === textToDelete.id).length
    : 0;

  const confirmDelete = () => {
    if (!textToDelete) return;
    deleteText(textToDelete.id, { cascadeVocab: deleteAnnotations });
    addToast(
      deleteAnnotations && annotationCount > 0 ? t('toasts.textAndAnnotationsDeleted') : t('toasts.textDeleted'),
      'info',
    );
    setTextToDelete(null);
    setDeleteAnnotations(false);
  };

  // Memoized so typing in the search box (or any re-render) doesn't re-tokenize
  // every book's full content + recompute progress for every card.
  //
  // Cost control: language + search are plain string checks, so they run first
  // and only the surviving texts get their content tokenized. Each survivor is
  // tokenized ONCE — the same coverage pair feeds the progress bar and the
  // word-processing status, so they can never disagree and no book is scanned
  // twice.
  const libraryData = useMemo(() => {
    const q = searchQuery.toLowerCase();
    const narrowed = texts.filter(t => {
      const matchesSearch =
        t.title.toLowerCase().includes(q) ||
        t.content.toLowerCase().includes(q);
      const matchesLang = langFilter === 'all' || t.language === langFilter;
      return matchesSearch && matchesLang;
    });
    const progress: Record<string, number> = {};
    const completion: Record<string, BookCompletion> = {};
    const filtered: TextContent[] = [];
    for (const t of narrowed) {
      const coverage = textWordCoverage(t.content, t.language, vocabulary);
      progress[t.id] = coverage.total === 0
        ? 0
        : Math.round((coverage.annotated / coverage.total) * 100);
      const status = completionFromCoverage(coverage.total, coverage.annotated);
      completion[t.id] = status;
      if (completionFilter === 'all' || status === completionFilter) filtered.push(t);
    }
    return { filtered, progress, completion };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [texts, searchQuery, langFilter, completionFilter, vocabulary]);

  /** Completion-filter options, in the order the statuses progress. */
  const completionOptions: { value: LibraryCompletionFilter; label: string }[] = [
    { value: 'all', label: t('library.vocabularyStatus') },
    { value: 'not-started', label: t('common.completion.notStarted') },
    { value: 'in-progress', label: t('common.completion.inProgress') },
    { value: 'finished', label: t('common.completion.finished') },
  ];

  // Chips shown when the mobile filter panel is collapsed: only real filters
  // (the search text lives in its own field), at most two plus an overflow
  // count, with an explicit clear-all.
  // One consolidated Add menu (P2-2): only actions the app actually
  // supports — paste/add text, EPUB import, FB2 import, AI story. The
  // EPUB/FB2 items open format-filtered pickers; the combined picker above
  // stays for Home's autoPickImport hand-off and drag-and-drop.
  const renderAddMenu = (triggerClassName: string) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button className={triggerClassName}>
          <Plus className="h-4 w-4" />
          {t('library.addNewText')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem className="min-h-11" onClick={openAddDialog}>
          <FileText className="h-4 w-4" />
          {t('library.addNewText')}
        </DropdownMenuItem>
        <DropdownMenuItem className="min-h-11" disabled={isImporting} onClick={() => epubInputRef.current?.click()}>
          {isImporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
          {t('library.importEpub', 'Import EPUB')}
        </DropdownMenuItem>
        <DropdownMenuItem className="min-h-11" disabled={isImporting} onClick={() => fb2InputRef.current?.click()}>
          {isImporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
          {t('library.importFb2', 'Import FB2')}
        </DropdownMenuItem>
        <DropdownMenuItem className="min-h-11" onClick={() => setIsStoryOpen(true)}>
          <Sparkles className="h-4 w-4" />
          {t('library.generateWithAi')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const activeFilterChips = [
    ...(langFilter !== 'all' ? [{ key: 'language', label: languages.find(language => language.id === langFilter)?.name ?? langFilter, clear: () => setLangFilter('all') }] : []),
    ...(completionFilter !== 'all' ? [{ key: 'status', label: completionOptions.find(option => option.value === completionFilter)?.label ?? completionFilter, clear: () => setCompletionFilter('all') }] : []),
  ];

  return (
    <PageLayout
      className={cn(
        "transition-colors",
        isDragOver && "outline-2 outline-dashed outline-primary/50 outline-offset-[-8px] rounded-3xl",
      )}
      onDragEnter={handleDragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <PageHeader
        icon={BookOpen}
        title={t('library.title')}
        subtitle={t('library.subtitle')}
        actions={renderAddMenu('max-sm:w-full min-h-11 gap-2')}
      />

      {/* Sticky page search — shared SearchField directly above the filter
          panel (same wrapper/treatment as Vocabulary; no nested frame, no
          Android-only height override). */}
      <SearchField
        placeholder={t('library.searchPlaceholder')}
        value={searchQuery}
        onValueChange={setSearchQuery}
      />

      {/* Filter panel below the search: layout toggle + Filters trigger,
          then the language + status pair. One Add action only: the
          PageHeader menu. */}
      <div className="flex flex-col gap-4 rounded-xl border border-border/70 bg-card p-4">
        <div className="flex flex-wrap items-center gap-2">
          {/* Layout memory toggle (P2-2): bookshelf grid vs compact list,
              persisted in settings.libraryLayout. */}
          <div data-slot="library-layout-toggle" role="group" aria-label={t('library.layout', 'Library layout')} className="flex shrink-0 items-center rounded-xl border border-hairline bg-muted/40 p-0.5">
            <button
              type="button"
              aria-pressed={libraryLayout === 'grid'}
              aria-label={t('library.layoutGrid', 'Bookshelf layout')}
              title={t('library.layoutGrid', 'Bookshelf layout')}
              onClick={() => updateSettings({ libraryLayout: 'grid' })}
              className={cn('flex min-h-11 min-w-11 items-center justify-center rounded-lg text-muted-foreground transition-colors', libraryLayout === 'grid' && 'bg-background text-primary shadow-sm')}
            >
              <LayoutGrid className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-pressed={libraryLayout === 'list'}
              aria-label={t('library.layoutList', 'List layout')}
              title={t('library.layoutList', 'List layout')}
              onClick={() => updateSettings({ libraryLayout: 'list' })}
              className={cn('flex min-h-11 min-w-11 items-center justify-center rounded-lg text-muted-foreground transition-colors', libraryLayout === 'list' && 'bg-background text-primary shadow-sm')}
            >
              <List className="h-4 w-4" />
            </button>
          </div>
          <Button
            type="button"
            variant="outline"
            className={isNativeAndroid ? 'ml-auto min-h-12 shrink-0 gap-2 md:hidden' : 'ml-auto min-h-11 shrink-0 gap-2 md:hidden'}
            aria-expanded={filtersOpen}
            aria-controls="library-filters"
            onClick={() => setFiltersOpen(open => !open)}
          >
            <SlidersHorizontal className="h-4 w-4" />
            {t('library.filters')}
            {activeFilterCount > 0 && (
              <span className="inline-flex size-5 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">
                {activeFilterCount}
              </span>
            )}
          </Button>
        </div>

        <div id="library-filters" className={cn('grid gap-3 sm:grid-cols-2 md:max-w-lg', !filtersOpen && 'hidden md:grid')}>
          {/* Language filter */}
          <Select value={langFilter} onValueChange={(val) => setLangFilter(val ?? 'all')}>
            <SelectTrigger aria-label={t('library.languageFilterAria')} className="w-full">
              <SelectValue placeholder={t('common.allLanguages')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('common.allLanguages')}</SelectItem>
              {languages.map(lang => (
                <SelectItem key={lang.id} value={lang.id}>{lang.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Word-processing status (NOT reading progress) — how much of the
              text's vocabulary has been classified. */}
          <Select
            value={completionFilter}
            onValueChange={(val) => setCompletionFilter((val ?? 'all') as LibraryCompletionFilter)}
          >
            <SelectTrigger aria-label={t('library.statusFilterAria')} className="w-full">
              <SelectValue placeholder={t('common.allStatuses')} />
            </SelectTrigger>
            <SelectContent>
              {completionOptions.map(option => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* File pickers stay mounted in every state (the PageHeader Add menu,
            card cover menu and empty state click these refs from anywhere). */}
        <div className="hidden">
          <input
            ref={fileInputRef}
            type="file"
            accept=".epub,.fb2"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleImportFile(file);
              e.target.value = '';
            }}
          />
          <input
            ref={epubInputRef}
            type="file"
            accept=".epub"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleImportFile(file);
              e.target.value = '';
            }}
          />
          <input
            ref={fb2InputRef}
            type="file"
            accept=".fb2"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleImportFile(file);
              e.target.value = '';
            }}
          />
          <input
            ref={cardCoverInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              handleCardCoverUpload(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>

        {!filtersOpen && activeFilterChips.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 md:hidden">
            {activeFilterChips.slice(0, 2).map(chip => (
              <button
                key={chip.key}
                type="button"
                data-slot="active-filter-chip"
                onClick={chip.clear}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-pill border border-hairline bg-muted px-3 text-xs font-medium text-foreground"
              >
                {chip.label}
                <X className="size-3.5" aria-hidden="true" />
                <span className="sr-only">{t('common.remove')}</span>
              </button>
            ))}
            {activeFilterChips.length > 2 && (
              <span className="text-xs text-muted-foreground">+{activeFilterChips.length - 2}</span>
            )}
            <button
              type="button"
              data-slot="clear-filters"
              onClick={() => { setLangFilter('all'); setCompletionFilter('all'); }}
              className="ml-auto text-xs font-semibold text-primary underline-offset-2 hover:underline"
            >
              {t('library.clearFilters')}
            </button>
          </div>
        )}

        <AiStoryDialog open={isStoryOpen} onOpenChange={setIsStoryOpen} onConfigureAi={onConfigureAi} onOpenText={onOpenText} />

        <Dialog
          open={isAddDialogOpen}
          onOpenChange={(open) => {
            if (open) setIsAddDialogOpen(true);
            else requestCloseAddDialog();
          }}
        >
          <DialogContent
            data-slot="library-text-editor"
            className="flex h-dvh max-h-dvh w-full max-w-none flex-col gap-0 overflow-hidden rounded-none border-0 p-0 max-sm:-translate-x-0 max-sm:-translate-y-0 max-sm:top-0 max-sm:left-0 sm:h-[min(88dvh,780px)] sm:max-h-[88dvh] sm:max-w-[600px] sm:rounded-[20px] sm:border sm:border-border"
          >
            <DialogHeader className="shrink-0 gap-1 px-4 pt-4 pb-2 sm:px-6 sm:pt-5">
              <DialogTitle className="pr-12 text-lg font-semibold tracking-tight-apple">
                {editingText ? t('library.editTitle') : t('library.newText')}
              </DialogTitle>
              {editingText ? (
                <DialogDescription className="sr-only">{t('library.editDesc')}</DialogDescription>
              ) : newText.format ? (
                <DialogDescription className="text-start text-sm text-muted-foreground">
                  {t('library.importedFrom', {
                    fileName: newText.fileName,
                    format: newText.format.toUpperCase(),
                  })}
                  {newText.author ? <> · <bdi dir="auto">{newText.author}</bdi></> : ''}
                </DialogDescription>
              ) : (
                <DialogDescription className="sr-only">{t('library.pasteDesc')}</DialogDescription>
              )}
            </DialogHeader>

            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 sm:px-6">
              {/* Compact title + language header row. pt-2 keeps the fields'
                  focus ring inside the overflow-y-auto scroller instead of
                  clipping its top edge at the scroll container's top. */}
              <div className="flex shrink-0 items-center gap-2 pt-2">
                <div className="min-w-0 flex-1">
                  <Label htmlFor="title" className="sr-only">{t('library.titleLabel')}</Label>
                  <Input
                    id="title"
                    placeholder={t('library.titlePlaceholder')}
                    value={newText.title}
                    dir="auto"
                    onChange={(e) => setNewText({...newText, title: e.target.value})}
                    className="h-12 rounded-control border-transparent bg-transparent px-2 font-medium shadow-none focus-visible:border-transparent focus-visible:ring-offset-0 sm:h-10"
                  />
                </div>
                <div className="w-36 shrink-0 sm:w-44">
                  <Label htmlFor="language" className="sr-only">{t('library.languageLabel')}</Label>
                  <Select
                    value={newText.language}
                    onValueChange={(val) => setNewText({...newText, language: val ?? newText.language})}
                  >
                    <SelectTrigger id="language" aria-label={t('library.languageLabel')} className="h-12 w-full rounded-control sm:h-10">
                      <SelectValue placeholder={t('library.selectLanguage')} />
                    </SelectTrigger>
                    <SelectContent>
                      {languages.map(lang => (
                        <SelectItem key={lang.id} value={lang.id}>{lang.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Editor toolbar: user-triggered paste + live multilingual count */}
              <div className="flex shrink-0 items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="min-h-11 gap-1.5 px-2 text-muted-foreground"
                  onClick={handlePasteFromClipboard}
                >
                  <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
                  {t('library.pasteButton')}
                </Button>
                <p className="text-xs tabular-nums text-muted-foreground">
                  {t('library.wordCount', { count: wordCount })} · {t('library.charCount', { count: newText.content.length })}
                </p>
              </div>

              {/* Dominant content editor: fluid height that follows the dialog
                  on resize and the scroller while details stay collapsed;
                  at short heights the body around it scrolls instead (the
                  fixed footer never paints over the cover controls). */}
              <Label htmlFor="content" className="sr-only">{t('library.contentLabel')}</Label>
              <Textarea
                id="content"
                data-slot="text-editor"
                placeholder={t('library.contentPlaceholder')}
                value={newText.content}
                dir={isRtlLanguage(newText.language, true) ? 'rtl' : undefined}
                onChange={(e) => setNewText({...newText, content: e.target.value})}
                className="field-sizing-fixed min-h-[160px] flex-1 max-h-none resize-none overflow-y-auto rounded-xl border-transparent bg-transparent px-3 py-3 font-editorial text-base leading-relaxed shadow-none focus-visible:border-transparent focus-visible:ring-offset-0 sm:text-base"
              />

              {/* Author / source URL / cover stay one tap away, collapsed by
                  default for a fresh text (auto-opened for edit/import). */}
              <details
                open={additionalOpen}
                onToggle={(e) => setAdditionalOpen(e.currentTarget.open)}
                className="shrink-0"
              >
                <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-muted-foreground [&::-webkit-details-marker]:hidden">
                  <ChevronDown
                    className={cn('h-4 w-4 transition-transform', additionalOpen && 'rotate-180')}
                    aria-hidden="true"
                  />
                  {t('library.additionalDetails')}
                </summary>
                <div className="grid gap-3 pb-3">
                  <div className="grid gap-1.5">
                    <Label htmlFor="author" className="text-sm font-medium">{t('library.authorLabel')}</Label>
                    <Input
                      id="author"
                      placeholder={t('library.authorPlaceholder')}
                      value={newText.author || ''}
                      dir="auto"
                      onChange={(e) => setNewText({...newText, author: e.target.value})}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="source" className="text-sm font-medium">{t('library.sourceLabel')}</Label>
                    <Input
                      id="source"
                      placeholder="https://..."
                      value={newText.sourceUrl}
                      onChange={(e) => setNewText({...newText, sourceUrl: e.target.value})}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label className="text-sm font-medium">{t('library.coverLabel')}</Label>
                    <div className="flex items-center gap-3">
                      <input
                        ref={coverInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          handleCoverUpload(e.target.files?.[0]);
                          e.target.value = '';
                        }}
                      />
                      {(coverFile || (!coverRemoved && newText.coverUrl)) ? (
                        <div className="relative h-20 w-14 shrink-0 overflow-hidden rounded-md border border-hairline bg-muted">
                          <img
                            src={coverFile || newText.coverUrl}
                            alt={t('library.coverPreviewAlt')}
                            className="h-full w-full object-cover"
                          />
                        </div>
                      ) : (
                        <div className="flex h-20 w-14 shrink-0 items-center justify-center rounded-md border border-dashed border-hairline bg-muted/50 text-muted-foreground">
                          <ImagePlus className="h-5 w-5" />
                        </div>
                      )}
                      <div className="flex flex-col gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-11 gap-2"
                          disabled={isUploadingCover}
                          onClick={() => coverInputRef.current?.click()}
                        >
                          {isUploadingCover ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Upload className="h-4 w-4" />
                          )}
                          {coverFile || newText.coverUrl ? t('library.replaceCover') : t('library.uploadCover')}
                        </Button>
                        {(coverFile || newText.coverUrl) && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="min-h-11 gap-1.5 text-muted-foreground hover:text-destructive"
                            onClick={() => { setCoverFile(undefined); setCoverRemoved(true); }}
                          >
                            <X className="h-3.5 w-3.5" />
                            {t('common.remove')}
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </details>
            </div>

            <DialogFooter className="mx-0 mb-0 flex-col gap-2 rounded-none border-t border-border px-4 py-3 sm:flex-row sm:justify-end sm:rounded-b-[20px] sm:px-6">
              <Button
                type="button"
                variant="outline"
                className="min-h-11 w-full sm:w-auto"
                onClick={requestCloseAddDialog}
              >
                {t('common.cancel')}
              </Button>
              <Button
                type="button"
                className="min-h-11 w-full sm:w-auto"
                disabled={!canSaveText}
                onClick={handleSaveText}
              >
                {editingText ? t('library.saveChanges') : t('library.addTextButton')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Unsaved-changes confirm, asked by every close path while dirty */}
        <Dialog open={confirmDiscard} onOpenChange={(open) => { if (!open) setConfirmDiscard(false); }}>
          <DialogContent className="sm:max-w-[400px]">
            <DialogHeader>
              <DialogTitle className="text-xl font-semibold tracking-tight-apple">{t('library.discardTitle')}</DialogTitle>
              <DialogDescription>{t('library.discardBody')}</DialogDescription>
            </DialogHeader>
            <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                className="min-h-11 w-full sm:w-auto"
                onClick={() => setConfirmDiscard(false)}
              >
                {t('library.keepEditing')}
              </Button>
              <Button
                type="button"
                variant="destructive"
                className="min-h-11 w-full sm:w-auto"
                onClick={() => { setConfirmDiscard(false); closeAddDialog(); }}
              >
                {t('library.discardButton')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      {libraryData.filtered.length === 0 ? (
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex flex-col items-center justify-center py-32 text-center space-y-6"
        >
          <div className="w-20 h-20 bg-muted rounded-full flex items-center justify-center">
            <BookOpen className="h-10 w-10 text-muted-foreground" />
          </div>
          <div className="space-y-2">
            <h3 className="text-xl font-semibold tracking-tight-apple">
              {texts.length === 0 ? t('library.noTexts') : t('library.noMatch')}
            </h3>
            <p className="text-muted-foreground text-base">
              {texts.length === 0
                ? t('library.addFirst')
                : isNativeAndroid && searchQuery.trim()
                  ? t('library.tryDifferentQuery')
                  : t('library.tryDifferent')}
            </p>
          </div>
          {texts.length === 0 ? (
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Button onClick={openAddDialog} size="lg">
                {t('library.addTextButton')}
              </Button>
              <Button
                variant="outline"
                size="lg"
                className="gap-2"
                disabled={isImporting}
                onClick={() => fileInputRef.current?.click()}
              >
                {isImporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                {isImporting ? t('library.parsing') : t('library.importFile')}
              </Button>
              <Button variant="outline" size="lg" className="gap-2" onClick={() => setIsStoryOpen(true)}>
                <Sparkles className="h-4 w-4" />
                {t('library.generateWithAi')}
              </Button>
            </div>
          ) : (
            <Button
              variant="outline"
              size="lg"
              onClick={() => {
                setSearchQuery('');
                updatePreferences({ libraryLanguage: 'all', libraryCompletion: 'all' });
              }}
            >
              {t('library.clearFilters')}
            </Button>
          )}
        </motion.div>
      ) : libraryLayout === 'list' ? (
        <div className="flex flex-col gap-2">
          {libraryData.filtered.map((text, index) => {
            const progress = libraryData.progress[text.id] ?? 0;
            const langName = languages.find(l => l.id === text.language)?.name || text.language;

            return (
              <motion.div
                key={text.id}
                className="min-w-0"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: index * 0.05 }}
              >
                <LibraryCard
                  text={text}
                  progress={progress}
                  langName={langName}
                  layout="list"
                  reading={readingProgress[text.id]}
                  onOpen={() => onOpenText(text.id)}
                  onEdit={() => openEditDialog(text)}
                  onChangeCover={() => openCardCoverPicker(text.id)}
                  onDelete={() => setTextToDelete(text)}
                  onMarkAsRead={() => handleMarkAsRead(text)}
                  onResetProgress={() => handleResetProgress(text)}
                />
              </motion.div>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 lg:gap-4 xl:grid-cols-5">
          {libraryData.filtered.map((text, index) => {
            const progress = libraryData.progress[text.id] ?? 0;
            const langName = languages.find(l => l.id === text.language)?.name || text.language;

            return (
              <motion.div
                key={text.id}
                className="min-w-0"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: index * 0.05 }}
              >
                <LibraryCard
                  text={text}
                  progress={progress}
                  langName={langName}
                  layout="grid"
                  reading={readingProgress[text.id]}
                  onOpen={() => onOpenText(text.id)}
                  onEdit={() => openEditDialog(text)}
                  onChangeCover={() => openCardCoverPicker(text.id)}
                  onDelete={() => setTextToDelete(text)}
                  onMarkAsRead={() => handleMarkAsRead(text)}
                  onResetProgress={() => handleResetProgress(text)}
                />
              </motion.div>
            );
          })}
        </div>
      )}

      {/* Delete confirmation dialog */}
      <Dialog
        open={textToDelete !== null}
        onOpenChange={(open) => {
          if (!open) {
            setTextToDelete(null);
            setDeleteAnnotations(false);
          }
        }}
      >
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle className="text-2xl font-semibold tracking-tight-apple">{t('library.deleteTitle')}</DialogTitle>
            <DialogDescription className="text-start text-base">
              {withIsolatedTitle(t('library.deleteBody', { title: TITLE_MARK }), textToDelete?.title ?? '')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className={annotationCount > 0 ? 'sm:justify-between' : undefined}>
            {annotationCount > 0 && (
              <label className="flex items-center gap-2.5 text-sm text-muted-foreground cursor-pointer select-none">
                <Checkbox
                  checked={deleteAnnotations}
                  onCheckedChange={(val) => setDeleteAnnotations(!!val)}
                />
                <span>
                  {t('library.alsoDelete', { count: annotationCount })}
                </span>
              </label>
            )}
            <div className="flex gap-2">
              <Button variant="outline" autoFocus onClick={() => { setTextToDelete(null); setDeleteAnnotations(false); }}>
                {t('common.cancel')}
              </Button>
              <Button variant="destructive" className="gap-2" onClick={confirmDelete}>
                <Trash2 className="h-4 w-4" />
                {t('common.delete')}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </PageLayout>
  );
}
