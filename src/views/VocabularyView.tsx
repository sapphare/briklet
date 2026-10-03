import { Fragment, useEffect, useMemo, useState } from 'react';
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
import {  Search,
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
import { statusColors, statusLabels, statusDotColors } from '../lib/status';
import { isPhrase } from '../lib/phrases';
import { resolveTranslation, parentWordKeys } from '../lib/vocab';
import { isRtlLanguage } from '../lib/rtl';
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
  const lang = languages.find(l => l.id === item.language);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="h-9 w-9 md:h-8 md:w-8">
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Actions</DropdownMenuLabel>
          <DropdownMenuItem onClick={() => onEdit(item)}>
            <Pencil className="h-4 w-4 mr-2" />
            Edit
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => {
            if (lang?.dictionaryUrlTemplate) {
              window.open(lang.dictionaryUrlTemplate.replace('{word}', encodeURIComponent(item.word.toLowerCase())), '_blank');
            }
          }}>
            <ExternalLink className="h-4 w-4 mr-2" />
            Dictionary
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="text-destructive" onClick={() => {
            deleteWord(item.word, item.language);
            addToast('Word deleted', 'info');
          }}>
            <Trash2 className="h-4 w-4 mr-2" />
            Delete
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
  if (status === 'new') {
    return <span className={cn("h-2 w-2 rounded-full", statusDotColors['new'])} />;
  }
  return (
    <Badge variant="secondary" className={cn("font-normal rounded-full", statusColors[status])}>
      {statusLabels[status]}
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
    <Button variant="ghost" className="p-0 hover:bg-transparent font-medium gap-1.5 text-foreground" onClick={() => onSort(sortKey)}>
      {label}
      {active ? (
        sortConfig.direction === 'asc'
          ? <ArrowUp className="h-3.5 w-3.5 text-primary" />
          : <ArrowDown className="h-3.5 w-3.5 text-primary" />
      ) : (
        <ArrowUpDown className="h-3.5 w-3.5 text-muted-foreground" />
      )}
    </Button>
  );
}

export default function VocabularyView() {
  const { vocabulary, languages, texts, saveWord, settings, updateSettings, preferences, updatePreferences } = useApp();
  const { addToast } = useToast();
  // Transient: search text is deliberately NOT persisted.
  const [searchQuery, setSearchQuery] = useState('');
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

  // Summary strip counts. 'new' words are the not-yet-seen default state, not a
  // category — they count toward the total but have no labeled bucket of their
  // own. Parent/lemma entries are excluded when "hide parent words" is on (same
  // as the list), and the whole strip follows the Language filter so the
  // numbers always describe the words currently in view.
  const summary = useMemo(() => {
    const parents = settings.hideParentWords ? parentWordKeys(vocabulary) : null;
    const visible = vocabList.filter(v =>
      (langFilter === 'all' || v.language === langFilter) &&
      (!parents || !parents.has(`${v.word.toLowerCase()}_${v.language}`)),
    );
    const learning = visible.filter(v => v.status.startsWith('learning')).length;
    const known = visible.filter(v => v.status === 'known').length;
    const ignored = visible.filter(v => v.status === 'ignore').length;
    return { total: visible.length, learning, known, ignored };
  }, [vocabList, settings.hideParentWords, vocabulary, langFilter]);

  const filteredVocab = useMemo(() => {
    const parents = settings.hideParentWords ? parentWordKeys(vocabulary) : null;
    return vocabList.filter(item => {
      const matchesSearch = item.word.toLowerCase().includes(searchQuery.toLowerCase()) ||
                           resolveTranslation(vocabulary, item).toLowerCase().includes(searchQuery.toLowerCase()) ||
                           (item.parentWord && item.parentWord.toLowerCase().includes(searchQuery.toLowerCase()));
      const matchesLang = langFilter === 'all' || item.language === langFilter;
      const matchesStatus = statusFilter === 'all' || item.status === statusFilter;
      const matchesIgnored = showIgnored || item.status !== 'ignore';
      const matchesParents = !parents || !parents.has(`${item.word.toLowerCase()}_${item.language}`);
      return matchesSearch && matchesLang && matchesStatus && matchesIgnored && matchesParents;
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
  }, [vocabList, vocabulary, languages, searchQuery, langFilter, statusFilter, showIgnored, sortConfig, settings.hideParentWords]);

  // A new filter/search/sort starts the batch over from the top.
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [searchQuery, langFilter, statusFilter, showIgnored, sortConfig, settings.hideParentWords]);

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
    addToast(`Added "${word}"`);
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
    document.body.removeChild(link);
    addToast(`Exported ${filteredVocab.length} words to CSV`);
  };

  return (
    <PageLayout>
      <PageHeader
        icon={TableIcon}
        title="Vocabulary"
        subtitle="Search, organize, and export your saved words and phrases."
        actions={(
          <>
            <Button variant="outline" className="gap-2" onClick={() => setIsAddDialogOpen(true)}>
              <Plus className="h-4 w-4" />
              Add Word / Phrase
            </Button>
            <Button className="gap-2" onClick={exportToAnki}>
              <Download className="h-4 w-4" />
              Export to Anki
            </Button>
          </>
        )}
      />

      {/* 2. Filters + actions */}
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
            {/* Shared-radius search input — full width on mobile */}
            <div className="relative w-full md:w-72">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input 
                placeholder="Search vocabulary..." 
                className="pl-10"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            {/* Stack on narrow phones so long labels never squeeze or clip. */}
            <div className="flex w-full flex-col gap-3 sm:flex-row md:w-auto">
              <div className="flex-1 md:flex-none min-w-0">
                <Select value={langFilter} onValueChange={(val) => setLangFilter(val ?? 'all')}>
                  {/* Content-sized on desktop (min-width keeps a floor) so a
                      long label like "All Languages" never overflows the
                      trigger; on mobile it fills its flex half. */}
                  <SelectTrigger aria-label="Vocabulary language filter" className="w-full md:min-w-[168px]">
                    <Globe className="h-4 w-4" />
                    <SelectValue placeholder="Language" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Languages</SelectItem>
                    {languages.map(l => (
                      <SelectItem key={l.id} value={l.id}>{l.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex-1 md:flex-none min-w-0">
                <Select value={statusFilter} onValueChange={(val) => setStatusFilter(val ?? 'all')}>
                  <SelectTrigger aria-label="Vocabulary status filter" className="w-full md:min-w-[168px]">
                    <Filter className="h-4 w-4" />
                    <SelectValue placeholder="Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Statuses</SelectItem>
                    <SelectItem value="learning-1">Familiar</SelectItem>
                    <SelectItem value="learning-2">Learning</SelectItem>
                    <SelectItem value="learning-3">Solid</SelectItem>
                    <SelectItem value="known">Known</SelectItem>
                    <SelectItem value="ignore">Ignore</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          {/* Mobile actions — Add + overflow menu (Export lives inside, it's a rare action) */}
          <div className="flex md:hidden items-center gap-2">
            <Button variant="outline" className="flex-1 gap-2" onClick={() => setIsAddDialogOpen(true)}>
              <Plus className="h-4 w-4" />
              Add Word / Phrase
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" className="h-11 w-11 rounded-full">
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={exportToAnki}>
                  <Download className="h-4 w-4 mr-2" />
                  Export to Anki (CSV)
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

        </div>

        {/* One full-width row per toggle (label left, switch right), matching
            the Review session-settings switch group — the two switches were
            crammed together on the left and left the rest of the bar empty. */}
        <div className="flex flex-col divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 bg-muted/20">
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <div className="min-w-0 space-y-0.5">
              <Label htmlFor="show-ignored" className="cursor-pointer text-sm font-medium">Show Ignored</Label>
              <p className="text-xs text-muted-foreground">
                Include ignored words in the list and in exports.
              </p>
            </div>
            <Switch id="show-ignored" checked={showIgnored} onCheckedChange={setShowIgnored} />
          </div>
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <div className="min-w-0 space-y-0.5">
              <Label htmlFor="hide-parent-words" className="cursor-pointer text-sm font-medium">Hide Parent Words</Label>
              <p className="text-xs text-muted-foreground">
                List only the inflected forms — the lemma is not shown separately.
              </p>
            </div>
            <Switch
              id="hide-parent-words"
              checked={settings.hideParentWords}
              onCheckedChange={(val) => updateSettings({ hideParentWords: val })}
            />
          </div>
        </div>
      </div>

      {/* 3. Vocabulary summary — desktop strip (card) / mobile compact wrapped row (no card) */}
      <div className="hidden flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border/70 bg-card px-5 py-3 md:flex">
        <div className="flex items-baseline gap-2">
          <span className="text-sm text-muted-foreground">Total Words</span>
          <span className="text-sm font-semibold">{summary.total}</span>
        </div>
        <span className="h-4 w-px bg-border/60" aria-hidden />
        <div className="flex items-center gap-2">
          <span className={cn("h-2 w-2 rounded-full", statusDotColors['learning-1'])} />
          <span className="text-sm text-muted-foreground">Learning</span>
          <span className="text-sm font-semibold">{summary.learning}</span>
        </div>
        <span className="h-4 w-px bg-border/60" aria-hidden />
        <div className="flex items-center gap-2">
          <span className={cn("h-2 w-2 rounded-full", statusDotColors['known'])} />
          <span className="text-sm text-muted-foreground">Known</span>
          <span className="text-sm font-semibold">{summary.known}</span>
        </div>
        <span className="h-4 w-px bg-border/60" aria-hidden />
        <div className="flex items-center gap-2">
          <EyeOff className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="text-sm text-muted-foreground">Ignored</span>
          <span className="text-sm font-semibold">{summary.ignored}</span>
        </div>
      </div>

      {/* Mobile summary — compact wrapped row, no surrounding card */}
      <div className="md:hidden flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm">
        <span className="text-foreground">
          <span className="font-semibold">{summary.total}</span>{' '}
          <span className="text-muted-foreground">words</span>
        </span>
        <span className="flex items-center gap-1.5">
          <span className={cn("h-2 w-2 rounded-full", statusDotColors['learning-1'])} />
          <span className="font-semibold">{summary.learning}</span>
          <span className="text-muted-foreground">learning</span>
        </span>
        <span className="flex items-center gap-1.5">
          <span className={cn("h-2 w-2 rounded-full", statusDotColors['known'])} />
          <span className="font-semibold">{summary.known}</span>
          <span className="text-muted-foreground">known</span>
        </span>
      </div>

      {/* Add a word or a multi-word phrase manually */}
      <Dialog open={isAddDialogOpen} onOpenChange={setIsAddDialogOpen}>
        <DialogContent className="sm:max-w-[460px]">
          <DialogHeader>
            <DialogTitle className="text-2xl font-semibold tracking-tight-apple">Add Word / Phrase</DialogTitle>
            <DialogDescription className="text-base">
              Enter a single word or a multi-word phrase (e.g. "vor allem", "look up") — it's
              saved as one vocabulary entry with its own status, review schedule, and Anki row.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="new-word" className="text-sm font-medium">Word / Phrase</Label>
              <Input
                id="new-word"
                placeholder="e.g. vor allem"
                value={newEntry.word}
                dir={isRtlLanguage(newEntry.language) ? 'rtl' : undefined}
                onChange={(e) => setNewEntry({ ...newEntry, word: e.target.value })}
                autoFocus
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="new-lang" className="text-sm font-medium">Language</Label>
              <Select
                value={newEntry.language}
                onValueChange={(val) => setNewEntry({ ...newEntry, language: val ?? (languages[0]?.id || 'en') })}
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
              <Label htmlFor="new-translation" className="text-sm font-medium">Translation</Label>
              <Input
                id="new-translation"
                placeholder="Enter translation..."
                value={newEntry.translation}
                onChange={(e) => setNewEntry({ ...newEntry, translation: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Enter') handleAddEntry(); }}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsAddDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleAddEntry} disabled={!newEntry.word.trim() || !newEntry.translation.trim()}>
              Add
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Desktop table — the mobile list below replaces it below md (exactly
          one of the two is mounted; see useIsDesktop). */}
      {isDesktop && (
      <div className="overflow-hidden rounded-xl border border-border/70 bg-card">
        <Table className="[&_td]:py-2.5">
          <TableHeader>
            <TableRow className="border-b border-hairline bg-muted/20">
              <TableHead className="w-[220px]">
                <SortButton label="Word" sortKey="word" sortConfig={sortConfig} onSort={handleSort} />
              </TableHead>
              <TableHead className="w-[220px]">
                <SortButton label="Translation" sortKey="translation" sortConfig={sortConfig} onSort={handleSort} />
              </TableHead>
              <TableHead className="w-[140px]">
                <SortButton label="Parent" sortKey="parentWord" sortConfig={sortConfig} onSort={handleSort} />
              </TableHead>
              <TableHead className="w-[110px]">
                <SortButton label="Status" sortKey="status" sortConfig={sortConfig} onSort={handleSort} />
              </TableHead>
              <TableHead className="w-[110px]">
                <SortButton label="Language" sortKey="language" sortConfig={sortConfig} onSort={handleSort} />
              </TableHead>
              <TableHead className="hidden md:table-cell w-[140px]">
                <SortButton label="Tags" sortKey="tags" sortConfig={sortConfig} onSort={handleSort} />
              </TableHead>
              <TableHead className="hidden lg:table-cell w-[140px]">
                <SortButton label="Last Updated" sortKey="updatedAt" sortConfig={sortConfig} onSort={handleSort} />
              </TableHead>
              <TableHead className="w-[50px]"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredVocab.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="h-32 text-center text-muted-foreground">
                  No vocabulary found matching your filters.
                </TableCell>
              </TableRow>
            ) : (
              visibleVocab.map((item) => (
                <tr
                  key={item.id}
                  data-slot="vocab-row"
                  className="border-b border-hairline transition-colors hover:bg-muted/30"
                >
                  <TableCell className="font-medium text-base">
                    <span className="inline-flex items-center gap-1.5">
                      {item.word}
                      {isPhrase(item.word) && (
                        <Badge variant="outline" className="rounded-full border-hairline text-[9px] px-1.5 py-0 h-4 font-normal uppercase tracking-wide text-muted-foreground">
                          PHRASE
                        </Badge>
                      )}
                    </span>
                  </TableCell>
                  <TableCell className="text-base">
                    {resolveTranslation(vocabulary, item)}
                  </TableCell>
                  <TableCell className="text-muted-foreground italic">
                    {item.parentWord || '–'}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={item.status} />
                  </TableCell>
                  <TableCell>
                    <span className="text-sm">{langNames.get(item.language) || item.language}</span>
                  </TableCell>
                  <TableCell className="hidden md:table-cell text-muted-foreground">
                    {item.tags.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {item.tags.map(tag => (
                          <Badge key={tag} variant="outline" className="text-[10px] px-1.5 py-0 rounded-full border-hairline">
                            {tag}
                          </Badge>
                        ))}
                      </div>
                    ) : '–'}
                  </TableCell>
                  <TableCell className="hidden lg:table-cell text-xs text-muted-foreground">
                    {format(item.updatedAt, 'MMM d, yyyy')}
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
      <div className="flex flex-col gap-2">
        {filteredVocab.length === 0 ? (
          <div className="rounded-2xl border border-hairline bg-card p-8 text-center text-sm text-muted-foreground">
            No vocabulary found matching your filters.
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
                  PHRASE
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
            return (
              <div key={item.id} data-slot="vocab-row" className="rounded-2xl border border-hairline bg-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-base break-words">{item.word}</span>
                      {isPhrase(item.word) && item.parentWord && (
                        <Badge variant="outline" className="rounded-full border-hairline text-[9px] px-1.5 py-0 h-4 font-normal uppercase tracking-wide text-muted-foreground">
                          PHRASE
                        </Badge>
                      )}
                    </div>
                    <p className="text-sm text-muted-foreground mt-0.5">{resolveTranslation(vocabulary, item)}</p>
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground mt-1">
                      {meta.map((m, i) => (
                        <Fragment key={i}>
                          {i > 0 && <span aria-hidden>·</span>}
                          {m}
                        </Fragment>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <StatusBadge status={item.status} />
                    <RowActions item={item} onEdit={setEditingEntry} />
                  </div>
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
            className="gap-2"
            onClick={() => setVisibleCount(c => c + PAGE_SIZE)}
          >
            <ChevronDown className="h-4 w-4" />
            Show {Math.min(PAGE_SIZE, hiddenCount)} more ({visibleVocab.length} of {filteredVocab.length})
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
    </PageLayout>
  );
}
