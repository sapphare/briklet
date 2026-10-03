import { useState, useRef, useMemo, useEffect, type DragEvent } from 'react';
import { useApp } from '../context/AppContext';
import { useToast } from '../App';
import { TextContent, WordAnnotation, BookChapter, type BookCompletion, type LibraryCompletionFilter } from '../types';
import LibraryCard from '../components/LibraryCard';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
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
import { BookOpen, Trash2, Search, Plus, Upload, Loader2, FileText, ImagePlus, X } from 'lucide-react';
import { motion } from 'motion/react';
import { cn } from '../lib/utils';
import { parseBookFile, BookFormat, chunkPlainText, MAX_CHAPTER_CHARS } from '../lib/books';
import { downscaleImageToDataUrl } from '../lib/images';
import { isRtlLanguage } from '../lib/rtl';
import { textWordCoverage } from '../lib/progress';
import { completionFromCoverage, completionLabels } from '../lib/bookStatus';
import { safeLanguageFilter } from '../lib/preferences';
import PageLayout from '../components/PageLayout';
import PageHeader from '../components/PageHeader';

interface LibraryViewProps {
  onOpenText: (id: string) => void;
  /** One-shot actions handed off from the Home empty state: arrive with the
   *  Add New Text dialog open (autoOpenAdd) or the import file picker
   *  triggered (autoPickImport). The App expires them on navigation away, so
   *  they fire at most once per visit. */
  autoOpenAdd?: boolean;
  autoPickImport?: boolean;
}

export default function LibraryView({ onOpenText, autoOpenAdd, autoPickImport }: LibraryViewProps) {
  const {
    texts, languages, addText, updateText, deleteText, vocabulary, readingProgress,
    preferences, updatePreferences,
  } = useApp();
  const { addToast } = useToast();
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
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
  const fileInputRef = useRef<HTMLInputElement>(null);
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

  const openAddDialog = () => {
    setEditingText(null);
    setNewText({ title: '', content: '', language: languages[0]?.id || 'en', sourceUrl: '' });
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
      addToast('Cover updated');
    } catch {
      addToast('Could not use that image — pick a different file', 'error');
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
      addToast('Could not use that image — pick a different file', 'error');
    } finally {
      setIsUploadingCover(false);
    }
  };

  const handleImportFile = async (file: File) => {
    if (!file) return;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (ext !== 'epub' && ext !== 'fb2') {
      addToast('Unsupported file type — use .epub or .fb2', 'error');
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
        addToast(`Language "${book.language}" isn't configured — pick one below`, 'info');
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
      addToast(`Imported "${book.title || file.name}" (${book.format.toUpperCase()})`);
    } catch (err) {
      addToast(
        `Failed to parse ${file.name}: ${err instanceof Error ? err.message : 'unknown error'}`,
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
      addToast('Text updated successfully!');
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
      addToast('Text added successfully!');
    }
    setEditingText(null);
    setCoverFile(undefined);
    setCoverRemoved(false);
    setIsAddDialogOpen(false);
  };

  const annotationCount = textToDelete
    ? Object.values<WordAnnotation>(vocabulary).filter(v => v.sourceTextId === textToDelete.id).length
    : 0;

  const confirmDelete = () => {
    if (!textToDelete) return;
    deleteText(textToDelete.id, { cascadeVocab: deleteAnnotations });
    addToast(
      deleteAnnotations && annotationCount > 0 ? 'Text and its word annotations deleted' : 'Text deleted',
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
    { value: 'all', label: 'All statuses' },
    { value: 'not-started', label: completionLabels['not-started'] },
    { value: 'in-progress', label: completionLabels['in-progress'] },
    { value: 'finished', label: completionLabels.finished },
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
        title="Library"
        subtitle="Manage the texts and books in your reading collection."
        actions={(
          <>
            <Button
              variant="outline"
              className="gap-2"
              onClick={() => fileInputRef.current?.click()}
              disabled={isImporting}
            >
              {isImporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              {isImporting ? 'Parsing…' : 'Import File'}
            </Button>
            <Button className="gap-2" onClick={openAddDialog}>
              <Plus className="h-4 w-4" />
              Add New Text
            </Button>
          </>
        )}
      />

      {/* Filter panel: Search on top, then the language + word-processing
          status pair, then the mobile action row (desktop keeps them in the
          header). Stacked on narrow screens, side by side when there's room. */}
      <div className="flex flex-col gap-4 rounded-xl border border-border/70 bg-card p-4">
        <div className="relative w-full">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input 
            placeholder="Search texts..." 
            className="pl-10"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2 md:max-w-lg">
          {/* Language filter */}
          <Select value={langFilter} onValueChange={(val) => setLangFilter(val ?? 'all')}>
            <SelectTrigger aria-label="Library language filter" className="w-full">
              <SelectValue placeholder="All languages" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All languages</SelectItem>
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
            <SelectTrigger aria-label="Library status filter" className="w-full">
              <SelectValue placeholder="All statuses" />
            </SelectTrigger>
            <SelectContent>
              {completionOptions.map(option => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-wrap items-center gap-2 md:hidden">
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
            ref={cardCoverInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              handleCardCoverUpload(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <Button
            variant="outline"
            className="gap-2"
            onClick={() => fileInputRef.current?.click()}
            disabled={isImporting}
          >
            {isImporting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Upload className="h-4 w-4" />
            )}
            {isImporting ? 'Parsing…' : 'Import File'}
          </Button>
          <Button className="gap-2" onClick={openAddDialog}>
            <Plus className="h-4 w-4" />
            Add New Text
          </Button>
        </div>

        <Dialog 
          open={isAddDialogOpen} 
          onOpenChange={(open) => {
            if (!open) setEditingText(null);
            setIsAddDialogOpen(open);
          }}
        >
          <DialogContent className="sm:max-w-[600px] flex flex-col overflow-hidden">
            <DialogHeader className="shrink-0">
              <DialogTitle className="text-2xl font-semibold tracking-tight-apple">
                {editingText ? 'Edit Text' : 'Add New Text'}
              </DialogTitle>
              <DialogDescription>
                {editingText
                  ? 'Update the text details. Changes apply immediately.'
                  : newText.format
                    ? `Imported from ${newText.fileName} (${newText.format.toUpperCase()})`
                    : 'Paste the text you want to read and learn from.'}
              </DialogDescription>
              {newText.format && newText.author && (
                <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                  <FileText className="h-3 w-3" />
                  {newText.author}
                </p>
              )}
            </DialogHeader>
            <div className="grid gap-4 py-4 overflow-y-auto min-h-0 flex-1 pr-1">
              <div className="grid gap-2">
                <Label htmlFor="title" className="text-sm font-medium">Title</Label>
                <Input 
                  id="title" 
                  placeholder="e.g., El Principito - Capítulo 1" 
                  value={newText.title}
                  dir={isRtlLanguage(newText.language) ? 'rtl' : undefined}
                  onChange={(e) => setNewText({...newText, title: e.target.value})}
                />
              </div>
              {/* Cover upload */}
              <div className="grid gap-2">
                <Label className="text-sm font-medium">Cover (Optional)</Label>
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
                        alt="Cover preview"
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
                      className="gap-2"
                      disabled={isUploadingCover}
                      onClick={() => coverInputRef.current?.click()}
                    >
                      {isUploadingCover ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Upload className="h-4 w-4" />
                      )}
                      {coverFile || newText.coverUrl ? 'Replace cover' : 'Upload cover'}
                    </Button>
                    {(coverFile || newText.coverUrl) && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 gap-1.5 text-muted-foreground hover:text-destructive"
                        onClick={() => { setCoverFile(undefined); setCoverRemoved(true); }}
                      >
                        <X className="h-3.5 w-3.5" />
                        Remove
                      </Button>
                    )}
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="language" className="text-sm font-medium">Language</Label>
                  <Select 
                    value={newText.language} 
                    onValueChange={(val) => setNewText({...newText, language: val ?? newText.language})}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select language" />
                    </SelectTrigger>
                    <SelectContent>
                      {languages.map(lang => (
                        <SelectItem key={lang.id} value={lang.id}>{lang.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="author" className="text-sm font-medium">Author (Optional)</Label>
                  <Input 
                    id="author" 
                    placeholder="e.g., Mary Shelley" 
                    value={newText.author || ''}
                    onChange={(e) => setNewText({...newText, author: e.target.value})}
                  />
                </div>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="source" className="text-sm font-medium">Source URL (Optional)</Label>
                <Input 
                  id="source" 
                  placeholder="https://..." 
                  value={newText.sourceUrl}
                  onChange={(e) => setNewText({...newText, sourceUrl: e.target.value})}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="content" className="text-sm font-medium">Content</Label>
                <Textarea 
                  id="content" 
                  placeholder="Paste your text here..." 
                  className="min-h-[200px]"
                  dir={isRtlLanguage(newText.language) ? 'rtl' : undefined}
                  value={newText.content}
                  onChange={(e) => setNewText({...newText, content: e.target.value})}
                />
              </div>
            </div>
            <DialogFooter className="shrink-0">
              <Button variant="outline" onClick={() => setIsAddDialogOpen(false)}>Cancel</Button>
              <Button onClick={handleSaveText}>{editingText ? 'Save Changes' : 'Add Text'}</Button>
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
              {texts.length === 0 ? 'No texts found' : 'No texts match these filters'}
            </h3>
            <p className="text-muted-foreground text-base">
              {texts.length === 0
                ? 'Add your first text to start learning.'
                : 'Try a different language or status.'}
            </p>
          </div>
          {texts.length === 0 ? (
            <Button onClick={openAddDialog} size="lg">
              Add Text
            </Button>
          ) : (
            <Button
              variant="outline"
              size="lg"
              onClick={() => {
                setSearchQuery('');
                updatePreferences({ libraryLanguage: 'all', libraryCompletion: 'all' });
              }}
            >
              Clear filters
            </Button>
          )}
        </motion.div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 lg:gap-6">
          {libraryData.filtered.map((text, index) => {
            const progress = libraryData.progress[text.id] ?? 0;
            const completion = libraryData.completion[text.id] ?? 'not-started';
            const langName = languages.find(l => l.id === text.language)?.name || text.language;
            
            return (
              <motion.div
                key={text.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: index * 0.05 }}
              >
                <LibraryCard
                  text={text}
                  progress={progress}
                  completion={completion}
                  langName={langName}
                  hasProgress={!!readingProgress[text.id]}
                  onOpen={() => onOpenText(text.id)}
                  onEdit={() => openEditDialog(text)}
                  onChangeCover={() => openCardCoverPicker(text.id)}
                  onDelete={() => setTextToDelete(text)}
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
            <DialogTitle className="text-2xl font-semibold tracking-tight-apple">Delete this text?</DialogTitle>
            <DialogDescription className="text-base">
              Are you sure you want to delete{' '}
              <span className="font-medium text-foreground">"{textToDelete?.title}"</span>{' '}
              from the library? This action can't be undone.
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
                  Also delete its{' '}
                  <span className="font-medium text-foreground">{annotationCount}</span>{' '}
                  word annotation{annotationCount === 1 ? '' : 's'}
                </span>
              </label>
            )}
            <div className="flex gap-2">
              <Button variant="outline" autoFocus onClick={() => { setTextToDelete(null); setDeleteAnnotations(false); }}>
                Cancel
              </Button>
              <Button variant="destructive" className="gap-2" onClick={confirmDelete}>
                <Trash2 className="h-4 w-4" />
                Delete
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </PageLayout>
  );
}
