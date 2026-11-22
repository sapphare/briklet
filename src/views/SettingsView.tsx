import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { useToast } from '../App';
import { AppState, LanguageConfig, WordAnnotation } from '../types';
import { downloadBackup } from '../lib/backup';
import { checkBackupFileSize, parseBackupFile } from '../lib/restore';
import { changeDataFolder, chooseDataFolder, getStorageInfo, getSyncStatus, revealInFinder, StorageInfo, SyncStatus } from '../lib/storage';
import { deriveLanguageId } from '../lib/languages';
import PageHeader from '../components/PageHeader';
import PageLayout from '../components/PageLayout';
import { useTheme } from '../components/ThemeProvider';
import { Label } from '../components/ui/label';
import { Switch } from '../components/ui/switch';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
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
  DropdownMenuItem, 
  DropdownMenuSeparator, 
  DropdownMenuTrigger 
} from '../components/ui/dropdown-menu';
import { 
  Moon, 
  Sun, 
  Monitor, 
  Languages, 
  Download, 
  Upload, 
  Trash2, 
  Plus,
  Pencil,
  Settings2,
  FileJson,
  AlertTriangle,
  HardDrive,
  FolderOpen,
  Folder,
  Globe,
  MoreHorizontal,
  Database,
  Cloud,
  ChevronDown,
  CheckCircle2,
  MousePointer2,
} from 'lucide-react';
import { 
  Dialog, 
  DialogClose, 
  DialogContent, 
  DialogDescription, 
  DialogFooter, 
  DialogHeader, 
  DialogTitle, 
  DialogTrigger 
} from '../components/ui/dialog';
import { cn } from '../lib/utils';

export default function SettingsView() {
  const { 
    settings, 
    updateSettings, 
    languages, 
    addLanguage, 
    updateLanguage,
    deleteLanguage,
    texts,
    vocabulary,
    // UI-only screen filters: a backup carries no view state, so importing
    // keeps whatever the user has on screen (an unknown language is coerced
    // back to 'all' by the views).
    preferences,
    readingProgress,
    notebooks,
    notes,
    studySets,
    importState,
    resetData,
    flushNow,
    persistenceError,
    recoveryNotice,
    lastSavedAt,
  } = useApp();
  const { theme, setTheme } = useTheme();
  const { addToast } = useToast();

  const [newLang, setNewLang] = useState({ name: '', code: '', url: '' });
  const [isAddLangOpen, setIsAddLangOpen] = useState(false);
  const [langToEdit, setLangToEdit] = useState<LanguageConfig | null>(null);
  const [editForm, setEditForm] = useState({ name: '', code: '', url: '' });
  const [langToDelete, setLangToDelete] = useState<LanguageConfig | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  // Data & Storage — where the app keeps everything, and (desktop only) the
  // user-visible data folder that can be relocated from Settings. Cloud-sync
  // roots (Dropbox / iCloud Drive / …) drive the "easy syncing" quick-picks.
  const [storageInfo, setStorageInfo] = useState<StorageInfo | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [isChangingFolder, setIsChangingFolder] = useState(false);
  const [switchingToRoot, setSwitchingToRoot] = useState<string | null>(null);
  const [cloudConfirm, setCloudConfirm] = useState<{ name: string; path: string } | null>(null);
  const [showSyncHelp, setShowSyncHelp] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getStorageInfo()
      .then(info => { if (!cancelled) setStorageInfo(info); })
      .catch(() => { /* informational only */ });
    getSyncStatus()
      .then(s => { if (!cancelled) setSyncStatus(s); })
      .catch(() => { /* informational only */ });
    return () => { cancelled = true; };
  }, []);

  /** Point the data folder at a concrete path (flush → switch → reboot). */
  const applyDataFolder = async (path: string) => {
    // Make sure the latest in-memory state is on disk before Python copies it
    // (regular persistence is debounced up to 500 ms).
    await flushNow();
    const res = await changeDataFolder(path);
    if (res.cancelled) return;
    if (res.error) {
      addToast(`Couldn't use that folder: ${res.error}`, 'error');
      return;
    }
    addToast(
      res.adopted
        ? 'Switched to the data already in that folder'
        : 'Your data was moved to the new folder',
    );
    // Reboot so every module reads from the new location (boot reads the file).
    window.location.reload();
  };

  const handleChangeFolder = async () => {
    setIsChangingFolder(true);
    try {
      await flushNow();
      const res = await chooseDataFolder();
      if (res.cancelled) return;
      if (res.error) {
        addToast(`Couldn't use that folder: ${res.error}`, 'error');
        return;
      }
      addToast(
        res.adopted
          ? 'Switched to the data already in that folder'
          : 'Your data was moved to the new folder',
      );
      // Reboot so every module reads from the new location (boot reads the file).
      window.location.reload();
    } catch {
      addToast('Could not change the data folder', 'error');
    } finally {
      setIsChangingFolder(false);
    }
  };

  /** One-click cloud setup: confirm, then target the root's dedicated Briklet subfolder. */
  const confirmCloudSync = async () => {
    if (!cloudConfirm) return;
    setSwitchingToRoot(cloudConfirm.name);
    setCloudConfirm(null);
    try {
      await applyDataFolder(`${cloudConfirm.path}/Briklet`);
    } catch {
      addToast('Could not change the data folder', 'error');
    } finally {
      setSwitchingToRoot(null);
    }
  };

  // Roots the user isn't already syncing through — shown as quick-pick buttons.
  const availableCloudRoots = syncStatus?.roots.filter(r => r.name !== syncStatus.root) ?? [];

  // Returns the existing language whose id the (name, code) combo would
  // collide with — the duplicate-code guard shared by add + edit dialogs.
  const duplicateLanguage = (name: string, code: string, excludeId?: string) => {
    if (!name.trim()) return null;
    const id = deriveLanguageId(name, code);
    return languages.find(l => l.id === id && l.id !== excludeId) ?? null;
  };

  const handleAddLanguage = () => {
    if (!newLang.name) return;
    addLanguage(newLang.name, newLang.url, newLang.code || undefined);
    setNewLang({ name: '', code: '', url: '' });
    setIsAddLangOpen(false);
  };

  const handleEditLanguage = () => {
    if (!langToEdit) return;
    const { id, name } = langToEdit;
    const newId = deriveLanguageId(editForm.name, editForm.code);
    const wordsMoved =
      newId !== id ? Object.values<WordAnnotation>(vocabulary).filter(v => v.language === id).length : 0;
    updateLanguage(id, {
      name: editForm.name,
      code: editForm.code,
      dictionaryUrlTemplate: editForm.url,
    });
    if (newId !== id) {
      addToast(
        wordsMoved > 0
          ? `Renamed ${name} → ${newId} — ${wordsMoved} word${wordsMoved === 1 ? '' : 's'} retagged`
          : `Renamed ${name} → ${newId}`,
      );
    } else {
      addToast('Language updated');
    }
    setLangToEdit(null);
  };

  const currentBackupSource = () => ({
    texts, vocabulary, languages, settings,
    readingProgress, notebooks, notes, studySets,
  });

  const exportData = async () => {
    const result = await downloadBackup(currentBackupSource());
    if (result.status === 'written') addToast('Backup saved', 'success');
    else if (result.status === 'cancelled') addToast(result.message ?? 'Backup cancelled', 'info');
    else addToast(result.message ?? 'Could not create the backup', 'error');
  };

  const importData = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset so re-selecting the same file triggers onChange again (e.g. retry)
    e.target.value = '';
    if (!file) return;

    const size = checkBackupFileSize(file.size);
    if (!size.ok) {
      addToast(`That backup is ${formatBytes(size.size)} — larger than the ${formatBytes(size.max)} limit.`, 'error');
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => addToast('Could not read that file. Nothing was changed.', 'error');
    reader.onload = (event) => {
      const parsed = parseBackupFile(
        String(event.target?.result ?? ''),
        preferences,
        { notebooks, notes, studySets },
      );
      if (!parsed.ok) {
        const message = parsed.reason === 'malformed'
          ? 'That file is not valid JSON. Nothing was changed.'
          : parsed.reason === 'future'
            ? `This backup was made by a newer Briklet (schema v${parsed.version}). Update Briklet to open it — nothing was changed.`
            : 'That file is not a valid Briklet backup. Nothing was changed.';
        addToast(message, 'error');
        return;
      }

      const c = parsed.counts;
      const kept = parsed.preservedCollections.length > 0
        ? `\n\nThis older backup has no ${parsed.preservedCollections.join(' / ')} section, so this device's existing data there is kept.`
        : '';
      const droppedTotal = parsed.dropped.notes + parsed.dropped.studySetLinks;
      const dropped = droppedTotal > 0
        ? `\n\n${droppedTotal} broken relationship${droppedTotal === 1 ? '' : 's'} (notes/study-set links pointing at missing items) will be dropped.`
        : '';
      const confirmed = window.confirm(
        'Replace this library?\n\n' +
        `This device now: ${texts.length} texts, ${Object.keys(vocabulary).length} words, ${Object.keys(notebooks).length} notebooks.\n` +
        `Backup: ${c.texts} texts, ${c.words} words, ${c.languages} languages, ${c.notebooks} notebooks, ${c.notes} notes, ${c.studySets} study sets, ${c.readingPositions} reading positions.` +
        kept + dropped +
        '\n\nA safety snapshot of your current data will be downloaded first.',
      );
      if (!confirmed) return;

      void (async () => {
        const snapshot = await downloadBackup(currentBackupSource());
        if (snapshot.status !== 'written') {
          addToast('Restore cancelled — could not save a safety snapshot of your current data.', 'error');
          return;
        }
        importState(parsed.state);
        addToast('Backup restored.', 'success');
      })();
    };
    reader.readAsText(file);
  };

  const handleClearAllData = () => {
    resetData();
    addToast('All data cleared', 'info');
  };

  const formatBytes = (n: number): string => {
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  };

  const addDuplicate = duplicateLanguage(newLang.name, newLang.code);
  const editDuplicate = langToEdit
    ? duplicateLanguage(editForm.name, editForm.code, langToEdit.id)
    : null;

  const langTextCount = langToDelete
    ? texts.filter(t => t.language === langToDelete.id).length
    : 0;
  const langWordCount = langToDelete
    ? Object.values<WordAnnotation>(vocabulary).filter(v => v.language === langToDelete.id).length
    : 0;

  const confirmDeleteLanguage = () => {
    if (!langToDelete) return;
    deleteLanguage(langToDelete.id);
    const removed: string[] = [];
    if (langTextCount > 0) removed.push(`${langTextCount} text${langTextCount === 1 ? '' : 's'}`);
    if (langWordCount > 0) removed.push(`${langWordCount} word${langWordCount === 1 ? '' : 's'}`);
    addToast(
      removed.length > 0
        ? `Deleted ${langToDelete.name} and its ${removed.join(', ')}`
        : `Deleted ${langToDelete.name}`,
      'info',
    );
    setLangToDelete(null);
  };

  const openEditDialog = (lang: LanguageConfig) => {
    setLangToEdit(lang);
    setEditForm({ name: lang.name, code: lang.id, url: lang.dictionaryUrlTemplate ?? '' });
  };

  const ankiFields = [
    { key: 'definition' as const, label: 'Include Definition' },
    { key: 'imageUrl' as const, label: 'Include Image URL' },
    { key: 'tags' as const, label: 'Include Tags' },
    { key: 'sourceText' as const, label: 'Include Source Text Title' },
  ];

  return (
    <PageLayout className="space-y-0">
      <PageHeader icon={Settings2} title="Settings" subtitle="Manage your preferences, languages and data." />

      <div className="mt-7 space-y-7 sm:mt-8 sm:space-y-8">
        {/* Appearance */}
        <section>
          <h3 className="flex items-center gap-2 text-lg font-semibold tracking-tight-apple">
            <Sun className="h-4 w-4 text-primary" />
            Appearance
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">Customize how Briklet looks.</p>
          <div className="mt-4 rounded-2xl border border-hairline bg-card px-4 py-4 sm:px-5 flex flex-col items-stretch gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-0.5">
              <Label className="text-sm font-medium">Theme</Label>
              <p className="text-xs text-muted-foreground">Choose your preferred color theme.</p>
            </div>
            <Select
              value={theme}
              onValueChange={(val) => setTheme((val ?? 'system') as 'light' | 'dark' | 'system')}
              items={[
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
                { value: 'system', label: 'System' },
              ]}
            >
              <SelectTrigger className="w-full sm:w-36 data-[size=default]:h-11">
                <Sun className="h-4 w-4 mr-2" />
                <SelectValue placeholder="Theme" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="light">
                  <div className="flex items-center gap-2">
                    <Sun className="h-4 w-4" />
                    Light
                  </div>
                </SelectItem>
                <SelectItem value="dark">
                  <div className="flex items-center gap-2">
                    <Moon className="h-4 w-4" />
                    Dark
                  </div>
                </SelectItem>
                <SelectItem value="system">
                  <div className="flex items-center gap-2">
                    <Monitor className="h-4 w-4" />
                    System
                  </div>
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </section>

        {/* Reading gestures */}
        <section className="touch-only-setting">
          <h3 className="flex items-center gap-2 text-lg font-semibold tracking-tight-apple">
            <MousePointer2 className="h-4 w-4 text-primary" />
            Reading Gestures
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">Choose how word taps behave while reading.</p>
          <div className="mt-4 flex flex-col items-stretch gap-4 rounded-2xl border border-hairline bg-card px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div className="space-y-0.5">
              <Label className="text-sm font-medium">Double-tap a word</Label>
              <p className="text-xs text-muted-foreground">Single tap opens the editor. Press and hold opens quick status.</p>
            </div>
            <Select
              value={settings.doubleTapAction}
              onValueChange={(value) => {
                if (value) updateSettings({ doubleTapAction: value as AppState['settings']['doubleTapAction'] });
              }}
              items={[
                { value: 'ignore', label: 'Mark Ignored' },
                { value: 'learning-1', label: 'Mark Familiar' },
                { value: 'learning-2', label: 'Mark Learning' },
                { value: 'learning-3', label: 'Mark Solid' },
                { value: 'known', label: 'Mark Known' },
                { value: 'annotate', label: 'Open annotation editor' },
                { value: 'dictionary', label: 'Open dictionary' },
                { value: 'none', label: 'Do nothing' },
              ]}
            >
              <SelectTrigger className="w-full sm:w-64">
                <SelectValue placeholder="Choose an action" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ignore">Mark Ignored</SelectItem>
                <SelectItem value="learning-1">Mark Familiar</SelectItem>
                <SelectItem value="learning-2">Mark Learning</SelectItem>
                <SelectItem value="learning-3">Mark Solid</SelectItem>
                <SelectItem value="known">Mark Known</SelectItem>
                <SelectItem value="annotate">Open annotation editor</SelectItem>
                <SelectItem value="dictionary">Open dictionary</SelectItem>
                <SelectItem value="none">Do nothing</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </section>

        {/* Languages */}
        <section>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h3 className="flex items-center gap-2 text-lg font-semibold tracking-tight-apple">
                <Languages className="h-4 w-4 text-primary" />
                Languages
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">Manage languages you are learning.</p>
            </div>
            <Button variant="outline" className="gap-2 h-11 w-full sm:w-auto shrink-0" onClick={() => setIsAddLangOpen(true)}>
              <Plus className="h-4 w-4" />
              Add Language
            </Button>
          </div>
          <div className="mt-4 rounded-2xl border border-hairline bg-card overflow-hidden">
            {languages.map((lang, index) => (
              <div
                key={lang.id}
                className={cn(
                  "flex items-center gap-3 px-4 py-3.5 sm:gap-4 sm:px-5 sm:py-4",
                  index > 0 && "border-t border-hairline",
                )}
              >
                <div className="w-10 h-10 bg-primary/10 rounded-full flex items-center justify-center text-primary font-semibold text-sm uppercase shrink-0">
                  {lang.id.substring(0, 2)}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-sm truncate">{lang.name}</p>
                  {lang.dictionaryUrlTemplate && (
                    <p className="text-xs text-muted-foreground truncate mt-0.5">{lang.dictionaryUrlTemplate}</p>
                  )}
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0" aria-label={`Actions for ${lang.name}`}>
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => openEditDialog(lang)}>
                      <Pencil className="h-4 w-4 mr-2" />
                      Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => openEditDialog(lang)}>
                      <Globe className="h-4 w-4 mr-2" />
                      Change URL
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-destructive"
                      disabled={languages.length <= 1}
                      onClick={() => setLangToDelete(lang)}
                    >
                      <Trash2 className="h-4 w-4 mr-2" />
                      Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ))}
            {languages.length === 0 && (
              <p className="px-5 py-6 text-sm text-muted-foreground">
                No languages yet — add one to get started.
              </p>
            )}
          </div>
        </section>

        {/* Anki Export */}
        <section>
          <h3 className="flex items-center gap-2 text-lg font-semibold tracking-tight-apple">
            <Download className="h-4 w-4 text-primary" />
            Anki Export
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">Configure fields included in CSV export.</p>
          <div className="mt-4 rounded-2xl border border-hairline bg-card px-4 sm:px-5 divide-y divide-border/50">
            {ankiFields.map(field => (
              <div key={field.key} className="flex items-center justify-between py-4">
                <Label htmlFor={`exp-${field.key}`} className="text-sm font-medium">{field.label}</Label>
                <Switch
                  id={`exp-${field.key}`}
                  checked={settings.ankiExportFields[field.key]}
                  onCheckedChange={(val) =>
                    updateSettings({ ankiExportFields: { ...settings.ankiExportFields, [field.key]: val } })
                  }
                />
              </div>
            ))}
          </div>
        </section>

        {/* Data & Storage */}
        <section>
          <h3 className="flex items-center gap-2 text-lg font-semibold tracking-tight-apple">
            <HardDrive className="h-4 w-4 text-primary" />
            Data &amp; Storage
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">Where your texts, vocabulary, and settings live.</p>
          <div className="mt-4 rounded-2xl border border-hairline bg-card overflow-hidden">
            <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
                  <Database className="h-4 w-4 text-primary" />
                </div>
                <div className="min-w-0">
                  <p className="font-medium text-sm">
                    {storageInfo?.kind === 'desktop' ? 'Local folder' : 'Local browser storage'}
                  </p>
                  <p className="text-xs leading-relaxed text-muted-foreground mt-0.5">
                    {storageInfo?.kind === 'desktop'
                      ? 'Your texts, vocabulary, and settings live in a local folder.'
                      : 'Your data is stored locally on this device.'}
                  </p>
                  {storageInfo?.kind === 'desktop' && storageInfo.path && (
                    <p className="text-xs text-muted-foreground/70 font-mono truncate mt-1 max-w-[260px] sm:max-w-sm">
                      {storageInfo.path}
                    </p>
                  )}
                </div>
              </div>
              {storageInfo?.sizeBytes !== undefined && (
                <span className="ml-[52px] text-xs text-muted-foreground whitespace-nowrap sm:ml-0">
                  {formatBytes(storageInfo.sizeBytes)} used
                </span>
              )}
            </div>

            {/* Easy syncing — status + one-click cloud roots (desktop only) */}
            {storageInfo?.kind === 'desktop' && (
              <div className="border-t border-hairline px-4 py-4 space-y-3 sm:px-5">
                {syncStatus?.root ? (
                  <p className="flex items-center gap-2 text-sm text-foreground">
                    <CheckCircle2 className="h-4 w-4 text-green-500 shrink-0" />
                    <span>
                      <span className="font-medium">Syncing via {syncStatus.root}</span>
                      <span className="text-muted-foreground"> — your data follows you to other computers.</span>
                    </span>
                  </p>
                ) : (
                  <p className="flex items-start gap-2 text-sm text-muted-foreground">
                    <Cloud className="h-4 w-4 mt-0.5 shrink-0" />
                    <span>
                      Not syncing. Put this folder inside a cloud-synced location
                      (Dropbox, iCloud Drive, Google Drive…) to access your data on other devices.
                    </span>
                  </p>
                )}
                {availableCloudRoots.length > 0 && (
                  <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                    {availableCloudRoots.map(root => (
                      <Button
                        key={root.name}
                        variant="outline"
                        size="sm"
                        className="gap-1.5 h-11 w-full sm:h-9 sm:w-auto"
                        disabled={switchingToRoot !== null}
                        onClick={() => setCloudConfirm({ name: root.name, path: root.path })}
                      >
                        <Cloud className="h-4 w-4" />
                        {switchingToRoot === root.name ? 'Setting up…' : `Use ${root.name}`}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {storageInfo?.kind === 'desktop' && (
              <div className="border-t border-hairline px-4 py-4 sm:px-5">
                <p className="mb-3 text-xs font-medium text-muted-foreground">Storage location</p>
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                  <Button variant="outline" className="gap-2 h-11 w-full sm:w-auto" onClick={handleChangeFolder} disabled={isChangingFolder}>
                    <FolderOpen className="h-4 w-4" />
                    {isChangingFolder ? 'Choosing…' : 'Change Folder…'}
                  </Button>
                  <Button variant="outline" className="gap-2 h-11 w-full sm:w-auto" onClick={() => { void revealInFinder(); }}>
                    <Folder className="h-4 w-4" />
                    Show in Finder
                  </Button>
                </div>
              </div>
            )}

            <div className="border-t border-hairline px-4 py-4 sm:px-5 sm:flex sm:items-center sm:justify-between sm:gap-6">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
                  <FileJson className="h-4 w-4 text-primary" />
                </div>
                <div>
                  <p className="font-medium text-sm">Backup</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Move your data between devices.</p>
                </div>
              </div>
              <div className="mt-4 flex flex-col gap-2 sm:mt-0 sm:flex-row sm:shrink-0">
                <Button variant="outline" className="gap-2 h-11 w-full sm:w-auto" onClick={exportData}>
                  <Download className="h-4 w-4" />
                  Export Backup
                </Button>
                <input
                  ref={importInputRef}
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={importData}
                />
                <Button
                  variant="outline"
                  className="gap-2 h-11 w-full sm:w-auto"
                  onClick={() => importInputRef.current?.click()}
                >
                  <Upload className="h-4 w-4" />
                  Import Backup
                </Button>
              </div>
            </div>
          </div>

          {persistenceError && (
            <div className="mt-3 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-destructive" role="alert">
                Not saved — {persistenceError}
              </p>
              <Button
                size="sm"
                variant="outline"
                className="h-9 shrink-0"
                onClick={() => { void flushNow(); }}
              >
                Retry save
              </Button>
            </div>
          )}

          {recoveryNotice && (
            <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3">
              <p className="text-xs text-amber-700 dark:text-amber-300" role="status">{recoveryNotice}</p>
            </div>
          )}

          {!persistenceError && lastSavedAt !== null && (
            <p className="mt-3 text-xs text-muted-foreground">
              All changes saved locally · {new Date(lastSavedAt).toLocaleTimeString()}
            </p>
          )}

          {/* How syncing works — short explainer for the folder-based model */}
          {storageInfo?.kind === 'desktop' && (
            <div className="mt-3">
              <Button
                variant="ghost"
                size="sm"
                className="gap-1.5 text-muted-foreground"
                onClick={() => setShowSyncHelp(v => !v)}
              >
                How syncing works
                <ChevronDown className={cn('h-3.5 w-3.5 transition-transform duration-200', showSyncHelp && 'rotate-180')} />
              </Button>
              {showSyncHelp && (
                <p className="mt-2 text-sm text-muted-foreground max-w-md leading-relaxed">
                  Briklet keeps everything in one folder — texts, vocabulary, progress. Choose a
                  cloud-synced folder and your data is automatically mirrored by your cloud app
                  (Dropbox, iCloud, Google Drive…). On another computer, install Briklet and pick
                  the same folder — it will use the data that's already there.
                </p>
              )}
            </div>
          )}
        </section>

      </div>

      {/* Danger Zone — destructive actions, clearly separated */}
      <div className="mt-8 rounded-2xl border border-destructive/20 bg-destructive/5 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-full bg-destructive/10 flex items-center justify-center shrink-0">
            <AlertTriangle className="h-4 w-4 text-destructive" />
          </div>
          <div className="min-w-0">
            <p className="font-medium text-sm text-destructive">Clear All Data</p>
            <p className="text-xs text-muted-foreground mt-0.5">This action cannot be undone.</p>
          </div>
        </div>
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="destructive" className="gap-2 h-11 w-full sm:w-auto shrink-0">
              <Trash2 className="h-4 w-4" />
              Clear All Data
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-xl font-semibold tracking-tight-apple text-destructive">
                <AlertTriangle className="h-5 w-5" />
                Danger Zone
              </DialogTitle>
              <DialogDescription className="text-base">
                This action cannot be undone. This will permanently delete all your texts, 
                vocabulary annotations, and custom settings.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2 sm:gap-0">
              <DialogClose asChild>
                <Button variant="outline">Cancel</Button>
              </DialogClose>
              <Button variant="destructive" onClick={handleClearAllData}>Delete Everything</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      {/* Cloud sync confirm — one-click setup targets <root>/Briklet */}
      <Dialog open={cloudConfirm !== null} onOpenChange={(open) => { if (!open) setCloudConfirm(null); }}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-xl font-semibold tracking-tight-apple">
              <Cloud className="h-5 w-5 text-primary" />
              Sync with {cloudConfirm?.name}?
            </DialogTitle>
            <DialogDescription className="text-base">
              Your Briklet data will live in{' '}
              <span className="font-mono text-xs text-foreground">{cloudConfirm?.name}/Briklet</span>.
              {' '}If a Briklet folder already exists there (from another computer), this device
              will use that data instead.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setCloudConfirm(null)}>Cancel</Button>
            <Button className="gap-2" onClick={confirmCloudSync} disabled={switchingToRoot !== null}>
              <Cloud className="h-4 w-4" />
              {switchingToRoot === cloudConfirm?.name ? 'Setting up…' : 'Use this folder'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add language */}
      <Dialog open={isAddLangOpen} onOpenChange={setIsAddLangOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-xl font-semibold tracking-tight-apple">Add New Language</DialogTitle>
            <DialogDescription className="text-base">Add a language to your learning list.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="langName" className="text-base font-medium">Language Name</Label>
              <Input 
                id="langName" 
                placeholder="e.g., Italian" 
                value={newLang.name}
                onChange={(e) => setNewLang({...newLang, name: e.target.value})}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="langCode" className="text-base font-medium">Language Code (Optional)</Label>
              <Input 
                id="langCode" 
                placeholder="e.g., it, fa, ua" 
                value={newLang.code}
                onChange={(e) => setNewLang({...newLang, code: e.target.value})}
              />
              <p className="text-xs text-muted-foreground">Short form used to tag words (e.g. {'{word}_it'}). Leave empty to derive from the name.</p>
              {addDuplicate && (
                <p className="text-xs text-destructive">
                  Already in use by “{addDuplicate.name}” — pick a different code.
                </p>
              )}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="langUrl" className="text-base font-medium">Dictionary URL Template (Optional)</Label>
              <Input 
                id="langUrl" 
                placeholder="https://example.com/search?q={word}" 
                value={newLang.url}
                onChange={(e) => setNewLang({...newLang, url: e.target.value})}
              />
              <p className="text-xs text-muted-foreground">Use {'{word}'} as a placeholder for the word.</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsAddLangOpen(false)}>Cancel</Button>
            <Button onClick={handleAddLanguage} disabled={!newLang.name.trim() || !!addDuplicate}>Add</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit language — name, short code, dictionary link */}
      <Dialog
        open={langToEdit !== null}
        onOpenChange={(open) => {
          if (!open) setLangToEdit(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-xl font-semibold tracking-tight-apple">Edit Language</DialogTitle>
            <DialogDescription className="text-base">
              Change its name, short code, or dictionary link. Changing the code retags every word in this language.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="editLangName" className="text-base font-medium">Language Name</Label>
              <Input
                id="editLangName"
                placeholder="e.g., Italian"
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="editLangCode" className="text-base font-medium">Language Code</Label>
              <Input
                id="editLangCode"
                placeholder="e.g., it, fa, ua"
                value={editForm.code}
                onChange={(e) => setEditForm({ ...editForm, code: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">Short form used to tag words (e.g. {'{word}_it'}). Leave empty to derive from the name.</p>
              {editDuplicate && (
                <p className="text-xs text-destructive">
                  Already in use by “{editDuplicate.name}” — pick a different code.
                </p>
              )}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="editLangUrl" className="text-base font-medium">Dictionary URL Template (Optional)</Label>
              <Input
                id="editLangUrl"
                placeholder="https://example.com/search?q={word}"
                value={editForm.url}
                onChange={(e) => setEditForm({ ...editForm, url: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">Use {'{word}'} as a placeholder for the word.</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLangToEdit(null)}>Cancel</Button>
            <Button onClick={handleEditLanguage} disabled={!editForm.name.trim() || !!editDuplicate}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Language delete confirmation — cascades to texts + word annotations */}
      <Dialog
        open={langToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setLangToDelete(null);
        }}
      >
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle className="text-2xl font-semibold tracking-tight-apple text-destructive">
              Delete {langToDelete?.name}?
            </DialogTitle>
            <DialogDescription className="text-base">
              {langTextCount > 0 || langWordCount > 0
                ? `This will permanently delete everything in ${langToDelete?.name}:`
                : `The ${langToDelete?.name} language will be removed from your list.`}
            </DialogDescription>
          </DialogHeader>
          {(langTextCount > 0 || langWordCount > 0) && (
            <ul className="text-sm text-muted-foreground space-y-1 pl-1">
              {langTextCount > 0 && (
                <li>• {langTextCount} text{langTextCount === 1 ? '' : 's'}</li>
              )}
              {langWordCount > 0 && (
                <li>• {langWordCount} word annotation{langWordCount === 1 ? '' : 's'}</li>
              )}
            </ul>
          )}
          <DialogFooter>
            <Button variant="outline" autoFocus onClick={() => setLangToDelete(null)}>
              Cancel
            </Button>
            <Button variant="destructive" className="gap-2" onClick={confirmDeleteLanguage}>
              <Trash2 className="h-4 w-4" />
              Delete Language
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageLayout>
  );
}
