import { Fragment, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../context/AppContext';
import { useToast } from '../App';
import { 
  Table, 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from '../components/ui/table';
import { Input } from '../components/ui/input';
import SearchField from '../components/SearchField';
import { Button } from '../components/ui/button';
import { 
  Select, 
  SelectContent, 
  SelectItem, 
  SelectTrigger, 
  SelectValue 
} from '../components/ui/select';
import { 
  DropdownMenu, 
  DropdownMenuContent, 
  DropdownMenuGroup, 
  DropdownMenuItem, 
  DropdownMenuLabel, 
  DropdownMenuSeparator, 
  DropdownMenuTrigger 
} from '../components/ui/dropdown-menu';
import {
  ChevronDown,
  Download,
  Filter,
  MoreHorizontal,
  Trash2,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  EyeOff,
  Table as TableIcon,
  ExternalLink,
  Globe,
  Plus,
  Sparkles,
  CornerDownRight,
  Tag,
  Pencil
} from 'lucide-react';
import { Badge } from '../components/ui/badge';
import { Switch } from '../components/ui/switch';
import { Label } from '../components/ui/label';
import { cn } from '../lib/utils';
import { WordAnnotation, LearningStatus } from '../types';
import { format } from 'date-fns';
import { dateFnsLocale } from '../lib/intlFormat';
import { statusColors, statusLabelKey, statusDotColors } from '../lib/status';
import { isPhrase } from '../lib/phrases';
import { resolveTranslation, countVocabulary } from '../lib/vocab';
import { foldForLookup } from '../lib/fold';
import { selectReviewQueue } from '../lib/reviewQueue';
import { isRtlLanguage } from '../lib/rtl';
import AiCardsDialog from '../components/AiCardsDialog';
import PageHeader from '../components/PageHeader';
import PageLayout from '../components/PageLayout';
import { useIsDesktop } from '../components/useIsDesktop';
import { safeLanguageFilter } from '../lib/preferences';
import WordAnnotationDialog from '../components/WordAnnotationDialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';

const formatSavedForms = (forms?: WordAnnotation['forms']) => {
  if (!forms || forms.length === 0) return null;
  const preview = forms.slice(0, 3).map(f => f.form).join(', ');
  return forms.length > 3 ? `${preview} +${forms.length - 3}` : preview;
};

type SortConfig = { key: keyof WordAnnotation; direction: 'asc' | 'desc' } | null;

/** Ladder order for status sorting — New first, Ignore last (alphabetical would be wrong). */
const STATUS_RANK: Record<LearningStatus, number> = {
  new: 0,
  'learning-1': 1,
  'learning-2': 2,
  'learning-3': 3,
  known: 4,
  ignore: 5,
};

/** Rows rendered per batch — a large vocabulary list mounts in chunks instead
 *  of building every row up front (the page felt sluggish on phones, where
 *  building the whole list at once blocks the first paint). */
const PAGE_SIZE = 50;

/** Row overflow menu — shared by the desktop table and the mobile list. */
function RowActions({ item, onEdit }: { item: WordAnnotation; onEdit: (item: WordAnnotation) => void }) {
  const { languages, deleteWord } = useApp();
  const { addToast } = useToast();
  const { t } = useTranslation();
  const lang = languages.find(l => l.id === item.language);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0" aria-label={t('vocab.actionsFor', { word: item.word })}>
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t('vocab.actions')}</DropdownMenuLabel>
          <DropdownMenuItem className="min-h-11" onClick={() => onEdit(item)}>
            <Pencil className="h-4 w-4 mr-2" />
            {t('common.edit')}
          </DropdownMenuItem>
          <DropdownMenuItem className="min-h-11" onClick={() => {
            if (lang?.dictionaryUrlTemplate) {
              window.open(lang.dictionaryUrlTemplate.replace('{word}', encodeURIComponent(item.word.toLowerCase())), '_blank');
            }
          }}>
            <ExternalLink className="h-4 w-4 mr-2" />
            {t('common.dictionary')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="min-h-11 text-destructive" onClick={() => {
            deleteWord(item.word, item.language);
            addToast(t('toasts.wordDeleted'), 'info');
          }}>
            <Trash2 className="h-4 w-4 mr-2" />
            {t('common.delete')}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Status indicator. 'new' is the not-yet-seen default state: the word keeps its
 * default gray color but is not a labeled category, so it renders as a plain
 * neutral dot instead of a "New" badge.
 */
function StatusBadge({ status }: { status: LearningStatus }) {
  const { t } = useTranslation();
  if (status === 'new') {
    return <span className={cn("h-2 w-2 rounded-full", statusDotColors['new'])} />;
  }
  return (
    <Badge variant="secondary" className={cn("font-normal rounded-full", statusColors[status])}>
      {t(`common.status.${statusLabelKey[status]}`)}
    </Badge>
  );
}

/** Sortable column header — compact sort icon, active direction highlighted. */
function SortButton({ label, sortKey, sortConfig, onSort }: {
  label: string;
  sortKey: keyof WordAnnotation;
  sortConfig: SortConfig;
  onSort: (k: keyof WordAnnotation) => void;
}) {
  const active = sortConfig?.key === sortKey;
  return (
    <Button variant="ghost" className="min-h-11 px-1 hover:bg-transparent font-medium gap-1.5 text-foreground" onClick={() => onSort(sortKey)}>
      {label}
      {active ? (
        sortConfig.direction === 'asc'
          ? <ArrowUp className="h-4 w-4 text-primary" />
          : <ArrowDown className="h-4 w-4 text-primary" />
      ) : (
        <ArrowUpDown className="h-4 w-4 text-muted-foreground" />
      )}
    </Button>
  );
}

interface VocabularyViewProps {
  /** Opens AI settings from the card-drafting dialog's setup notice. */
  onConfigureAi?: () => void;
}

export default function VocabularyView({ onConfigureAi }: VocabularyViewProps = {}) {
  const { vocabulary, languages, texts, saveWord, settings, preferences, updatePreferences } = useApp();
  const { addToast } = useToast();
  const { t, i18n } = useTranslation();
  // Transient: search text is deliberately NOT persisted.
  const [searchQuery, setSearchQuery] = useState('');
  const [isCardsOpen, setIsCardsOpen] = useState(false);
  // Persisted, screen-specific filters (Vocabulary keeps its own language and
  // status even while Library remembers a different language).
  const langFilter = safeLanguageFilter(preferences.vocabularyLanguage, languages);
  const statusFilter = preferences.vocabularyStatus;
  const setLangFilter = (value: string) => updatePreferences({ vocabularyLanguage: value });
  const setStatusFilter = (value: string) => updatePreferences({ vocabularyStatus: value });
  const [showIgnored, setShowIgnored] = useState(false);
  const [sortConfig, setSortConfig] = useState<SortConfig>(null);
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [newEntry, setNewEntry] = useState<{ word: string; language: string; translation: string }>({
    word: '',
    language: languages[0]?.id || 'en',
    translation: '',
  });
  // Row being edited via the overflow menu — opens the shared annotation dialog.
  const [editingEntry, setEditingEntry] = useState<{ word: string; language: string } | null>(null);
  // Batched rendering — only the rows the user has actually asked for are built.
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const isDesktop = useIsDesktop();

  const vocabList = useMemo(() => Object.values(vocabulary), [vocabulary]);
  const langNames = useMemo(
    () => new Map(languages.map(l => [l.id, l.name])),
    [languages],
  );

  // Summary strip counts — shared definition (data13 #1, countVocabulary):
  // the total EXCLUDES ignored records (they keep their dedicated count and
  // the Show-ignored filter below still governs the rows). 'new' words are
  // the not-yet-seen default state, not a category — counted in the total,
  // no labeled bucket. Every stored entry stays listed (review policy only
  // affects review eligibility, never dictionary visibility), and the strip
  // follows the Language filter so the numbers describe the words in view.
  const summary = useMemo(() => {
    const visible = vocabList.filter(v =>
      (langFilter === 'all' || v.language === langFilter),
    );
    const counts = countVocabulary(visible);
    return { total: counts.total, learning: counts.learning, known: counts.known, ignored: counts.ignored };
  }, [vocabList, vocabulary, langFilter]);

  // "Due for review" under the persisted review filters + policies (BRK-02):
  // the shared selector, clearly separate from the vocabulary totals above.
  const reviewDueCount = useMemo(
    () => selectReviewQueue({ vocabulary, settings, preferences, languages }).counts.due,
    [vocabulary, settings, preferences, languages],
  );

  const filteredVocab = useMemo(() => {
    return vocabList.filter(item => {
      const qLower = searchQuery.toLowerCase();
      const qFolded = searchQuery.trim() ? foldForLookup(searchQuery, item.language) : '';
      const matchesForms = Array.isArray(item.forms) && item.forms.some(f => {
        if (!f?.form) return false;
        return f.form.toLowerCase().includes(qLower)
          || (qFolded.length > 0 && foldForLookup(f.form, item.language).includes(qFolded));
      });
      const matchesSearch = item.word.toLowerCase().includes(qLower) ||
                           resolveTranslation(vocabulary, item).toLowerCase().includes(qLower) ||
                           (item.parentWord && item.parentWord.toLowerCase().includes(qLower)) ||
                           matchesForms;
      const matchesLang = langFilter === 'all' || item.language === langFilter;
      const matchesStatus = statusFilter === 'all' || item.status === statusFilter;
      const matchesIgnored = showIgnored || item.status !== 'ignore';
      return matchesSearch && matchesLang && matchesStatus && matchesIgnored;
    }).sort((a, b) => {
      if (!sortConfig) return b.updatedAt - a.updatedAt;

      const { key, direction } = sortConfig;
      // Special sort keys — the raw field isn't comparable as-is:
      // - status: alphabetical would be wrong; sort by the learning ladder.
      // - language: stored as an id; sort by the display name.
      // - tags: an array; sort by the joined string.
      if (key === 'status') {
        const ra = STATUS_RANK[a.status] ?? 99;
        const rb = STATUS_RANK[b.status] ?? 99;
        return direction === 'asc' ? ra - rb : rb - ra;
      }
      if (key === 'language') {
        const na = (languages.find(l => l.id === a.language)?.name ?? a.language).toLowerCase();
        const nb = (languages.find(l => l.id === b.language)?.name ?? b.language).toLowerCase();
        return direction === 'asc' ? (na < nb ? -1 : na > nb ? 1 : 0) : (na > nb ? -1 : na < nb ? 1 : 0);
      }
      if (key === 'tags') {
        const ta = (a.tags ?? []).join(', ').toLowerCase();
        const tb = (b.tags ?? []).join(', ').toLowerCase();
        return direction === 'asc' ? (ta < tb ? -1 : ta > tb ? 1 : 0) : (ta > tb ? -1 : ta < tb ? 1 : 0);
      }

      const valA = a[key];
      const valB = b[key];
      // Numeric keys (updatedAt) must compare numerically, not lexicographically
      // ("10" < "9" would be wrong for epoch ms).
      if (typeof valA === 'number' && typeof valB === 'number') {
        return direction === 'asc' ? valA - valB : valB - valA;
      }
      const strA = (valA ?? '').toString();
      const strB = (valB ?? '').toString();
      if (strA < strB) return direction === 'asc' ? -1 : 1;
      if (strA > strB) return direction === 'asc' ? 1 : -1;
      return 0;
    });
  }, [vocabList, vocabulary, languages, searchQuery, langFilter, statusFilter, showIgnored, sortConfig]);

  // A new filter/search/sort starts the batch over from the top.
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [searchQuery, langFilter, statusFilter, showIgnored, sortConfig]);

  const visibleVocab = useMemo(
    () => filteredVocab.slice(0, visibleCount),
    [filteredVocab, visibleCount],
  );
  const hiddenCount = filteredVocab.length - visibleVocab.length;

  const handleSort = (key: keyof WordAnnotation) => {
    setSortConfig(prev => {
      if (prev?.key === key) {
        return { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' };
      }
      return { key, direction: 'asc' };
    });
  };

  const handleAddEntry = () => {
    const word = newEntry.word.trim();
    const translation = newEntry.translation.trim();
    if (!word || !translation) return;
    saveWord(word, newEntry.language, { translation, status: 'new' });
    addToast(t('toasts.wordAdded', { word }));
    setNewEntry({ word: '', language: languages[0]?.id || 'en', translation: '' });
    setIsAddDialogOpen(false);
  };

  const exportToAnki = () => {
    const headers = ['Word', 'Translation'];
    if (settings.ankiExportFields.definition) headers.push('Definition');
    if (settings.ankiExportFields.imageUrl) headers.push('Image URL');
    if (settings.ankiExportFields.tags) headers.push('Tags');
    if (settings.ankiExportFields.sourceText) headers.push('Source Text');

    const csvContent = [
      headers.join(','),
      ...filteredVocab.map(item => {
        const row = [
          `"${item.word.replace(/"/g, '""')}"`,
          `"${resolveTranslation(vocabulary, item).replace(/"/g, '""')}"`
        ];
        if (settings.ankiExportFields.definition) row.push(`"${(item.definition || '').replace(/"/g, '""')}"`);
        if (settings.ankiExportFields.imageUrl) row.push(`"${(item.imageUrl || '').replace(/"/g, '""')}"`);
        if (settings.ankiExportFields.tags) row.push(`"${item.tags.join(', ')}"`);
        if (settings.ankiExportFields.sourceText) {
          const textTitle = texts.find(t => t.id === item.sourceTextId)?.title || '';
          row.push(`"${textTitle.replace(/"/g, '""')}"`);
        }
        return row.join(',');
      })
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `briklet_anki_export_${format(new Date(), 'yyyy-MM-dd')}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    // Deferred cleanup as one unit (same contract as backup downloads):
    // synchronous removal + never-revoked object URLs can cancel/leak the
    // just-started download in async-start engines.
    setTimeout(() => {
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    }, 5000);
    addToast(t('toasts.exportedCsv', { count: filteredVocab.length }));
  };

  return (
    <PageLayout>
      <PageHeader
        icon={TableIcon}
        title={t('vocab.title')}
        subtitle={t('vocab.subtitle')}
        actions={(
          <>
            <Button className="max-sm:flex-1 min-h-11 gap-2" onClick={() => setIsAddDialogOpen(true)}>
              <Plus className="h-4 w-4" />
              {t('vocab.addWord')}
            </Button>
            <Button variant="outline" className="hidden min-h-11 gap-2 sm:inline-flex" onClick={() => setIsCardsOpen(true)}>
              <Sparkles className="h-4 w-4" />
              {t('vocab.generateCardsWithAi')}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" className="min-h-11 min-w-11 shrink-0" aria-label={t('vocab.moreActions')}>
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem className="min-h-11" onClick={() => setIsCardsOpen(true)}>
                  <Sparkles className="h-4 w-4 mr-2" />
                  {t('vocab.generateCardsWithAi')}
                </DropdownMenuItem>
                <DropdownMenuItem className="min-h-11" onClick={exportToAnki}>
                  <Download className="h-4 w-4 mr-2" />
                  {t('vocab.exportAnkiCsv')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      />

      {/* Sticky page search — shared SearchField, a direct PageLayout child
          so it stays stuck through the whole list. */}
      <SearchField
        placeholder={t('vocab.searchPlaceholder')}
        value={searchQuery}
        onValueChange={setSearchQuery}
      />

      {/* 2. Filters */}
      <div className="flex flex-col gap-4 rounded-xl border border-border/70 bg-card p-4">
        {/* md:flex-wrap: at narrow desktop widths the action buttons wrap to
            their own row below the filters instead of colliding with the
            selects (the buttons can't shrink, the selects are content-sized). */}
        <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
          {/* Content-sized (no flex-1 — justify-between already seats the
              actions right) and md:shrink-0: flex-1's flex:1 1 0% shorthand
              overrode shrink-0 in CSS order, collapsing this group while its
              children overflowed into the action buttons. Content-sized +
              non-shrinking lets the OUTER flex-wrap drop the actions to their
              own row at narrow desktop widths; this group wraps internally. */}
          <div className="flex flex-1 flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
            {/* Stack on narrow phones so long labels never squeeze or clip. */}
            <div className="flex w-full flex-col gap-3 sm:flex-row md:w-auto">
              <div className="flex-1 md:flex-none min-w-0">
                <Select value={langFilter} onValueChange={(val) => setLangFilter(val ?? 'all')}>
                  {/* Content-sized on desktop (min-width keeps a floor) so a
                      long label like "All Languages" never overflows the
                      trigger; on mobile it fills its flex half. */}
                  <SelectTrigger aria-label={t('vocab.languageFilterAria')} className="w-full md:min-w-[168px]">
                    <Globe className="h-4 w-4" />
                    <SelectValue placeholder={t('common.language')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t('common.allLanguages')}</SelectItem>
                    {languages.map(l => (
                      <SelectItem key={l.id} value={l.id}>{l.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex-1 md:flex-none min-w-0">
                <Select value={statusFilter} onValueChange={(val) => setStatusFilter(val ?? 'all')}>
                  <SelectTrigger aria-label={t('vocab.statusFilterAria')} className="w-full md:min-w-[168px]">
                    <Filter className="h-4 w-4" />
                    <SelectValue placeholder={t('vocab.columnStatus')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t('common.allStatuses')}</SelectItem>
                    <SelectItem value="learning-1">{t('common.status.learning1')}</SelectItem>
                    <SelectItem value="learning-2">{t('common.status.learning2')}</SelectItem>
                    <SelectItem value="learning-3">{t('common.status.learning3')}</SelectItem>
                    <SelectItem value="known">{t('common.status.known')}</SelectItem>
                    <SelectItem value="ignore">{t('common.status.ignore')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-border/60 pt-2">
          <div className="flex min-h-11 items-center gap-2">
            <Label htmlFor="show-ignored" className="cursor-pointer text-sm font-medium">{t('vocab.showIgnored')}</Label>
            <Switch id="show-ignored" checked={showIgnored} onCheckedChange={setShowIgnored} />
          </div>
        </div>
      </div>

      {/* 3. Vocabulary summary counts — inline at every width, no extra card */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-1 text-sm">
        <div className="flex items-baseline gap-2">
          <span className="text-sm text-muted-foreground">{t('vocab.totalWords')}</span>
          <span className="text-sm font-semibold">{summary.total}</span>
        </div>
        <span className="h-4 w-px bg-border/60" aria-hidden />
        <div className="flex items-center gap-2">
          <span className={cn("h-2 w-2 rounded-full", statusDotColors['learning-1'])} />
          <span className="text-sm text-muted-foreground">{t('vocab.learning')}</span>
          <span className="text-sm font-semibold">{summary.learning}</span>
        </div>
        <span className="h-4 w-px bg-border/60" aria-hidden />
        <div className="flex items-center gap-2">
          <span className={cn("h-2 w-2 rounded-full", statusDotColors['known'])} />
          <span className="text-sm text-muted-foreground">{t('vocab.known')}</span>
          <span className="text-sm font-semibold">{summary.known}</span>
        </div>
        <span className="h-4 w-px bg-border/60" aria-hidden />
        <div className="flex items-center gap-2">
          <EyeOff className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="text-sm text-muted-foreground">{t('vocab.ignored')}</span>
          <span className="text-sm font-semibold">{summary.ignored}</span>
        </div>
        <span className="h-4 w-px bg-border/60" aria-hidden />
        <div className="flex items-baseline gap-2" data-slot="vocab-due-count">
          <span className="text-sm text-muted-foreground">{t('review.metricDue')}:</span>
          <span className="text-sm font-semibold">{reviewDueCount}</span>
        </div>
      </div>

      {/* Add a word or a multi-word phrase manually */}
      <Dialog open={isAddDialogOpen} onOpenChange={setIsAddDialogOpen}>
        <DialogContent className="sm:max-w-[460px]">
          <DialogHeader>
            <DialogTitle className="text-2xl font-semibold tracking-tight-apple">{t('vocab.addEntryTitle')}</DialogTitle>
            <DialogDescription className="text-base">
              {t('vocab.addEntryDesc')}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="new-word" className="text-sm font-medium">{t('vocab.wordPhraseLabel')}</Label>
              <Input
                id="new-word"
                placeholder={t('vocab.wordPhrasePlaceholder')}
                value={newEntry.word}
                dir={isRtlLanguage(newEntry.language) ? 'rtl' : undefined}
                onChange={(e) => setNewEntry({ ...newEntry, word: e.target.value })}
                autoFocus
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="new-lang" className="text-sm font-medium">{t('library.languageLabel')}</Label>
              <Select
                value={newEntry.language}
                onValueChange={(val) => setNewEntry({ ...newEntry, language: val ?? (languages[0]?.id || 'en') })}
              >
                <SelectTrigger>
                  <SelectValue placeholder={t('library.selectLanguage')} />
                </SelectTrigger>
                <SelectContent>
                  {languages.map(lang => (
                    <SelectItem key={lang.id} value={lang.id}>{lang.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="new-translation" className="text-sm font-medium">{t('vocab.translationLabel')}</Label>
              <Input
                id="new-translation"
                placeholder={t('vocab.translationPlaceholder')}
                value={newEntry.translation}
                onChange={(e) => setNewEntry({ ...newEntry, translation: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Enter') handleAddEntry(); }}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsAddDialogOpen(false)}>{t('common.cancel')}</Button>
            <Button onClick={handleAddEntry} disabled={!newEntry.word.trim() || !newEntry.translation.trim()}>
              {t('common.add')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Desktop table — the mobile list below replaces it below md (exactly
          one of the two is mounted; see useIsDesktop). */}
      {isDesktop && (
      <div className="min-w-0 overflow-hidden rounded-xl border border-border/70 bg-card">
        <Table className="[&_td]:py-1.5">
          <TableHeader>
            <TableRow className="border-b border-hairline bg-muted/20">
              <TableHead className="w-[220px]">
                <SortButton label={t('vocab.columnWord')} sortKey="word" sortConfig={sortConfig} onSort={handleSort} />
              </TableHead>
              <TableHead className="w-[220px]">
                <SortButton label={t('vocab.columnTranslation')} sortKey="translation" sortConfig={sortConfig} onSort={handleSort} />
              </TableHead>
              <TableHead className="w-[110px]">
                <SortButton label={t('vocab.columnStatus')} sortKey="status" sortConfig={sortConfig} onSort={handleSort} />
              </TableHead>
              <TableHead className="w-[110px]">
                <SortButton label={t('vocab.columnLanguage')} sortKey="language" sortConfig={sortConfig} onSort={handleSort} />
              </TableHead>
              <TableHead className="w-[140px]">
                <SortButton label={t('vocab.columnLastUpdated')} sortKey="updatedAt" sortConfig={sortConfig} onSort={handleSort} />
              </TableHead>
              <TableHead className="w-[50px]"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredVocab.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="h-32 text-center text-muted-foreground">
                  {t('vocab.noMatch')}
                </TableCell>
              </TableRow>
            ) : (
              visibleVocab.map((item) => (
                <tr
                  key={item.id}
                  data-slot="vocab-row"
                  className="h-12 border-b border-hairline transition-colors hover:bg-muted/30"
                >
                  <TableCell className="font-medium text-base">
                    <span className="inline-flex items-center gap-1.5">
                      {item.word}
                      {isPhrase(item.word) && (
                        <Badge variant="outline" className="rounded-full border-hairline text-[9px] px-1.5 py-0 h-4 font-normal uppercase tracking-wide text-muted-foreground">
                          {t('vocab.phraseBadge')}
                        </Badge>
                      )}
                    </span>
                    {item.forms && item.forms.length > 0 && (
                      <span data-slot="vocab-forms" className="mt-0.5 block text-xs font-normal text-muted-foreground">
                        {formatSavedForms(item.forms)}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-base">
                    {resolveTranslation(vocabulary, item)}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={item.status} />
                  </TableCell>
                  <TableCell>
                    <span className="text-sm">{langNames.get(item.language) || item.language}</span>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {format(item.updatedAt, 'MMM d, yyyy', { locale: dateFnsLocale(i18n.resolvedLanguage) })}
                  </TableCell>
                  <TableCell>
                    <RowActions item={item} onEdit={setEditingEntry} />
                  </TableCell>
                </tr>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      )}

      {/* Mobile vocabulary list — a deliberate phone layout; same data, filters, sorting and actions */}
      {!isDesktop && (
      <div className="min-w-0 overflow-hidden rounded-xl border border-border/70 bg-card">
        {filteredVocab.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            {t('vocab.noMatch')}
          </div>
        ) : (
          visibleVocab.map(item => {
            const langName = langNames.get(item.language) || item.language;
            const meta = [];
            if (item.parentWord) {
              meta.push(
                <span key="parent" className="inline-flex items-center gap-1">
                  <CornerDownRight className="h-3 w-3" />
                  <span className="italic">{item.parentWord}</span>
                </span>
              );
            } else if (isPhrase(item.word)) {
              meta.push(
                <span key="phrase" className="inline-flex items-center gap-1">
                  <Tag className="h-3 w-3" />
                  {t('vocab.phraseBadge')}
                </span>
              );
            }
            meta.push(
              <span key="lang" className="inline-flex items-center gap-1">
                <Globe className="h-3 w-3" />
                {langName}
              </span>
            );
            if (item.tags.length > 0) {
              meta.push(<span key="tags">{item.tags.join(', ')}</span>);
            }
            const formsSummary = formatSavedForms(item.forms);
            if (formsSummary) {
              meta.push(
                <span key="forms" data-slot="vocab-forms" className="italic">
                  {formsSummary}
                </span>
              );
            }
            return (
              <div key={item.id} data-slot="vocab-row" className="flex min-h-16 min-w-0 items-center gap-1 border-b border-hairline px-3 py-2 last:border-b-0">
                <button
                  type="button"
                  className="flex min-h-11 min-w-0 flex-1 items-start py-1 text-left"
                  aria-label={`${item.word}, ${t('common.edit')}`}
                  onClick={() => setEditingEntry(item)}
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="min-w-0 text-[17px] font-medium leading-6 [overflow-wrap:anywhere]">{item.word}</span>
                      {isPhrase(item.word) && item.parentWord && (
                        <Badge variant="outline" className="rounded-full border-hairline text-[9px] px-1.5 py-0 h-4 font-normal uppercase tracking-wide text-muted-foreground">
                          {t('vocab.phraseBadge')}
                        </Badge>
                      )}
                    </span>
                    <span className="mt-0.5 block min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{resolveTranslation(vocabulary, item)}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-muted-foreground">
                      {meta.map((m, i) => (
                        <Fragment key={i}>
                          {i > 0 && <span aria-hidden>·</span>}
                          {m}
                        </Fragment>
                      ))}
                    </span>
                  </span>
                </button>
                <div className="flex shrink-0 items-center gap-1">
                  <StatusBadge status={item.status} />
                  <RowActions item={item} onEdit={setEditingEntry} />
                </div>
              </div>
            );
          })
        )}
      </div>
      )}

      {/* Batched rendering — reveals the next slice of a long list. */}
      {hiddenCount > 0 && (
        <div className="flex justify-center">
          <Button
            variant="outline"
            data-slot="vocab-show-more"
            className="min-h-11 gap-2"
            onClick={() => setVisibleCount(c => c + PAGE_SIZE)}
          >
            <ChevronDown className="h-4 w-4" />
            {t('vocab.showMore', {
              count: Math.min(PAGE_SIZE, hiddenCount),
              shown: visibleVocab.length,
              total: filteredVocab.length,
            })}
          </Button>
        </div>
      )}

      {/* Edit annotation — the shared dialog, pre-filled for the row's entry.
          Saving goes through the same saveWord path as the readers, so edits
          here (translation/status/image/tags/parent) flow everywhere. */}
      <WordAnnotationDialog
        open={!!editingEntry}
        onOpenChange={(open) => { if (!open) setEditingEntry(null); }}
        word={editingEntry?.word ?? null}
        langConfig={languages.find(l => l.id === editingEntry?.language)}
        vocabulary={vocabulary}
        language={editingEntry?.language ?? languages[0]?.id ?? 'en'}
        onSave={(word, annotation) =>
          saveWord(word, editingEntry?.language ?? 'en', annotation)
        }
      />
      <AiCardsDialog open={isCardsOpen} onOpenChange={setIsCardsOpen} onConfigureAi={onConfigureAi} />
    </PageLayout>
  );
}
