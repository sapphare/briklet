import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../context/AppContext';
import { useToast } from '../App';
import { AppState, LanguageConfig, WordAnnotation, UiLocale } from '../types';
import { SUPPORTED_UI_LOCALES, isSupportedLocale } from '../i18n';
import { applyImportAiConsent, exportBackup, isValidBackupState, sanitizeImportedGamification, sanitizeImportedReadingProgress, sanitizeImportedTexts, sanitizeImportedVocabulary } from '../lib/backup';
import { createDefaultGamification, getLocalDateString, getWeekStart, GOAL_TYPES, STREAK_ACTIONS } from '../lib/gamification';
import { changeDataFolder, chooseDataFolder, getStorageInfo, getSyncStatus, revealInFinder, StorageInfo, SyncStatus } from '../lib/storage';
import { deriveLanguageId } from '../lib/languages';
import AiModelPicker from '../components/AiModelPicker';
import PageHeader from '../components/PageHeader';
import PageLayout from '../components/PageLayout';
import { useTheme } from '../components/ThemeProvider';
import { Label } from '../components/ui/label';
import { Slider } from '../components/ui/slider';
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
  Flame,
  Target,
  Zap,
  Bell,
  RotateCcw,
  Sparkles,
  ImagePlus,
} from 'lucide-react';
import {
  Dialog,
  DialogContent, 
  DialogDescription, 
  DialogFooter, 
  DialogHeader, 
  DialogTitle, 
  DialogTrigger 
} from '../components/ui/dialog';
import { cn } from '../lib/utils';
import { aiKeyFormatError, aiKeyVersion, deleteAiKey, getAiKey, getAiKeyPresence, setAiKey } from '../lib/ai/secureKey';
import { resolveTranslationTarget } from '../lib/ai/translation';
import { checkOpenRouterModel, verifyKey } from '../lib/ai/aiClient';
import { cachedProbe, recordAiKeyCheck, subscribeAiReadiness } from '../lib/ai/readiness';
import {
  AtmosphereImageError,
  ACCEPTED_CUSTOM_IMAGE_TYPES,
  mostRecentOpenedLanguage,
  normalizeAtmosphereSettings,
  processCustomAtmosphereImage,
  resolveAtmosphere,
} from '../lib/atmosphere';
import { chatText } from '../locales/chat';
import UserGuide from '../components/UserGuide';

/** Endonyms for the shipped UI locales — each option is shown in its own
    language, so a user who doesn't read the current UI can still find theirs. */
const LOCALE_LABELS: Record<UiLocale, string> = {
  en: 'English',
  ru: 'Русский',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  fa: 'فارسی',
  ar: 'العربية',
  it: 'Italiano',
};

/** Gamification controls — enable/disable, which actions keep the streak
    alive, daily/weekly goal type + target, milestone toasts, and a reset. */
function GamificationSettingsPanel() {
  const { gamification, updateGamification } = useApp();
  const { t } = useTranslation();
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const { settings, goals } = gamification;

  const goalTypeOptions = GOAL_TYPES.map(value => ({
    value,
    label: t(`gamification.goals.${{ review_cards: 'reviewCards', reading_minutes: 'readingMinutes', words_learned: 'wordsLearned', xp_earned: 'xpEarned' }[value]}`),
  }));

  const streakActionLabels: Record<(typeof STREAK_ACTIONS)[number], string> = {
    review_session: t('settings.gamification.streakActions.reviewSession'),
    review_card: t('settings.gamification.streakActions.reviewCard'),
    reading: t('settings.gamification.streakActions.reading'),
    annotate: t('settings.gamification.streakActions.annotate'),
    add_word: t('settings.gamification.streakActions.addWord'),
  };

  const toggleStreakAction = (action: (typeof STREAK_ACTIONS)[number], checked: boolean) => {
    updateGamification(g => {
      const next = checked
        ? [...new Set([...g.settings.streakActions, action])]
        : g.settings.streakActions.filter(a => a !== action);
      // Never let the last action be removed — an all-empty selection would
      // silently disable streaks forever.
      if (next.length === 0) return g;
      return { ...g, settings: { ...g.settings, streakActions: next } };
    });
  };

  const setDailyGoal = (patch: Partial<{ type: (typeof GOAL_TYPES)[number]; target: number }>) => {
    updateGamification(g => {
      const nextSettings = { ...g.settings, dailyGoal: { ...g.settings.dailyGoal, ...patch } };
      // Changing the type restarts today's count; a target tweak keeps progress.
      const daily = patch.type !== undefined && patch.type !== g.goals.daily.type
        ? { type: nextSettings.dailyGoal.type, target: nextSettings.dailyGoal.target, current: 0, date: getLocalDateString(), completed: false }
        : { ...g.goals.daily, type: nextSettings.dailyGoal.type, target: nextSettings.dailyGoal.target };
      return { ...g, settings: nextSettings, goals: { ...g.goals, daily } };
    });
  };

  const setWeeklyGoal = (patch: Partial<{ type: (typeof GOAL_TYPES)[number]; target: number }>) => {
    updateGamification(g => {
      const nextSettings = { ...g.settings, weeklyGoal: { ...g.settings.weeklyGoal, ...patch } };
      const weekly = patch.type !== undefined && patch.type !== g.goals.weekly.type
        ? { type: nextSettings.weeklyGoal.type, target: nextSettings.weeklyGoal.target, current: 0, weekStart: getWeekStart(), completed: false }
        : { ...g.goals.weekly, type: nextSettings.weeklyGoal.type, target: nextSettings.weeklyGoal.target };
      return { ...g, settings: nextSettings, goals: { ...g.goals, weekly } };
    });
  };

  return (
    <div className="divide-y divide-border/50">
      {/* Enable/disable */}
      <div className="flex items-center justify-between gap-4 px-4 py-4 sm:px-5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10">
            <Zap className="h-4 w-4 text-primary" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-medium">{t('settings.gamification.enabled')}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{t('settings.gamification.enabledDesc')}</p>
          </div>
        </div>
        <Switch
          checked={settings.enabled}
          onCheckedChange={(val) => updateGamification(g => ({ ...g, settings: { ...g.settings, enabled: val } }))}
        />
      </div>

      {/* Streak actions */}
      <div className="space-y-3 px-4 py-4 sm:px-5">
        <div className="flex items-center gap-2">
          <Flame className="h-4 w-4 text-[#E36F1C]" />
          <p className="text-sm font-medium">{t('settings.gamification.streakActions.title')}</p>
        </div>
        <p className="text-xs text-muted-foreground">{t('settings.gamification.streakActions.desc')}</p>
        <div className="flex flex-wrap gap-2">
          {STREAK_ACTIONS.map(action => {
            const active = settings.streakActions.includes(action);
            return (
              <label
                key={action}
                className={cn(
                  'inline-flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-medium transition-all',
                  active ? 'border-primary/30 bg-primary/10 text-primary' : 'border-hairline bg-muted/30 text-muted-foreground hover:border-primary/30',
                )}
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={active}
                  onChange={(e) => toggleStreakAction(action, e.target.checked)}
                />
                {streakActionLabels[action]}
              </label>
            );
          })}
        </div>
      </div>

      {/* Optional streak freeze */}
      <div className="flex items-center justify-between gap-4 border-t border-hairline px-4 py-4 sm:px-5">
        <div className="min-w-0">
          <p className="text-sm font-medium">{t('settings.gamification.streakFreeze')}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            {t('settings.gamification.streakFreezeDesc')}
          </p>
        </div>
        <Switch
          checked={settings.streakFreeze}
          onCheckedChange={(val) => updateGamification(g => ({
            ...g,
            settings: { ...g.settings, streakFreeze: val },
            streak: { ...g.streak, freezeAvailable: val && g.streak.freezeAvailable },
          }))}
        />
      </div>

      {/* Daily goal */}
      <div className="space-y-3 px-4 py-4 sm:px-5">
        <div className="flex items-center gap-2">
          <Target className="h-4 w-4 text-primary" />
          <p className="text-sm font-medium">{t('settings.gamification.dailyGoal.title')}</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <Label className="text-sm font-medium">{t('settings.gamification.dailyGoal.type')}</Label>
            <Select value={settings.dailyGoal.type} onValueChange={(val) => val && setDailyGoal({ type: val as (typeof GOAL_TYPES)[number] })}>
              <SelectTrigger className="w-full"><SelectValue placeholder={t('settings.gamification.dailyGoal.typePlaceholder')} /></SelectTrigger>
              <SelectContent>
                {goalTypeOptions.map(opt => <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label className="text-sm font-medium">{t('settings.gamification.dailyGoal.target')}</Label>
            <Input
              type="number"
              min="1"
              max="10000"
              value={settings.dailyGoal.target}
              onChange={(e) => setDailyGoal({ target: Math.max(1, parseInt(e.target.value, 10) || 1) })}
              className="w-full"
            />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          {t('settings.gamification.dailyGoal.current', { current: goals.daily.current, target: settings.dailyGoal.target })}
        </p>
      </div>

      {/* Weekly goal */}
      <div className="space-y-3 px-4 py-4 sm:px-5">
        <div className="flex items-center gap-2">
          <Target className="h-4 w-4 text-primary" />
          <p className="text-sm font-medium">{t('settings.gamification.weeklyGoal.title')}</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <Label className="text-sm font-medium">{t('settings.gamification.weeklyGoal.type')}</Label>
            <Select value={settings.weeklyGoal.type} onValueChange={(val) => val && setWeeklyGoal({ type: val as (typeof GOAL_TYPES)[number] })}>
              <SelectTrigger className="w-full"><SelectValue placeholder={t('settings.gamification.weeklyGoal.typePlaceholder')} /></SelectTrigger>
              <SelectContent>
                {goalTypeOptions.map(opt => <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label className="text-sm font-medium">{t('settings.gamification.weeklyGoal.target')}</Label>
            <Input
              type="number"
              min="1"
              max="100000"
              value={settings.weeklyGoal.target}
              onChange={(e) => setWeeklyGoal({ target: Math.max(1, parseInt(e.target.value, 10) || 1) })}
              className="w-full"
            />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          {t('settings.gamification.weeklyGoal.current', { current: goals.weekly.current, target: settings.weeklyGoal.target })}
        </p>
      </div>

      {/* Notifications */}
      <div className="flex items-center justify-between gap-4 px-4 py-4 sm:px-5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10">
            <Bell className="h-4 w-4 text-primary" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-medium">{t('settings.gamification.notifications')}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{t('settings.gamification.notificationsDesc')}</p>
          </div>
        </div>
        <Switch
          checked={settings.notifications}
          onCheckedChange={(val) => updateGamification(g => ({ ...g, settings: { ...g.settings, notifications: val } }))}
        />
      </div>

      {/* Reset */}
      <div className="px-4 py-4 sm:px-5">
        <Dialog open={showResetConfirm} onOpenChange={setShowResetConfirm}>
          <DialogTrigger asChild>
            <Button variant="outline" className="min-h-11 w-full gap-2 border-destructive/30 text-destructive hover:bg-destructive/10 sm:w-auto">
              <RotateCcw className="h-4 w-4" />
              {t('settings.gamification.resetData')}
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-xl font-semibold tracking-tight-apple text-destructive">
                <AlertTriangle className="h-5 w-5" />
                {t('settings.gamification.resetConfirmTitle')}
              </DialogTitle>
              <DialogDescription className="text-base">{t('settings.gamification.resetConfirmDesc')}</DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setShowResetConfirm(false)}>{t('common.cancel')}</Button>
              <Button
                variant="destructive"
                onClick={() => {
                  updateGamification(() => createDefaultGamification());
                  setShowResetConfirm(false);
                }}
              >
                {t('settings.gamification.resetConfirmButton')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}

/** Reading Atmosphere controls: homepage background mode, preview, custom
    upload (bounded + reencoded locally), and intensity/darkness sliders.
    Invalid or oversized uploads never touch the stored image — the previous
    background stays exactly as it was and an error toast explains why. */
function AtmosphereSettingsPanel() {
  const { settings, updateSettings, languages, homeLanguage, texts, readingProgress, flushNow } = useApp();
  const { addToast } = useToast();
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadBusy, setUploadBusy] = useState(false);

  const atmosphere = normalizeAtmosphereSettings(settings.atmosphere);
  const setAtmosphere = (patch: Partial<typeof atmosphere>) =>
    updateSettings({ atmosphere: { ...atmosphere, ...patch } });

  const effectiveHome = homeLanguage && languages.some(l => l.id === homeLanguage)
    ? homeLanguage
    : languages[0]?.id;
  // Preview resolves exactly like Home: most recently opened text (completed
  // included, no coverage math), then home language, then neutral.
  const recentLanguage = mostRecentOpenedLanguage(texts, readingProgress);
  const resolved = resolveAtmosphere(settings, recentLanguage, effectiveHome);
  const modeOptions = [
    { value: 'match' as const, label: t('settings.atmosphereMatch') },
    { value: 'custom' as const, label: t('settings.atmosphereCustom') },
    { value: 'neutral' as const, label: t('settings.atmosphereNeutral') },
    { value: 'minimal' as const, label: t('settings.atmosphereMinimal') },
  ];

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || uploadBusy) return;
    setUploadBusy(true);
    try {
      const dataUrl = await processCustomAtmosphereImage(file);
      // Storage headroom check before replacing anything: the bounded output
      // is small, so this only fires when the origin is nearly full.
      try {
        const estimate = await navigator.storage?.estimate?.();
        if (estimate?.quota && estimate.usage !== undefined
          && estimate.quota - estimate.usage < dataUrl.length * 2) {
          addToast(t('settings.atmosphereErrorStorage'), 'error');
          return;
        }
      } catch { /* estimate unavailable — the bounded size proceeds */ }
      setAtmosphere({ mode: 'custom', customImage: dataUrl });
      await flushNow();
      addToast(t('toasts.atmosphereUpdated'));
    } catch (err) {
      const code = err instanceof AtmosphereImageError ? err.code : 'decode';
      const key = code === 'type'
        ? 'settings.atmosphereErrorType'
        : code === 'size' || code === 'dimensions' || code === 'too-large'
          ? 'settings.atmosphereErrorSize'
          : 'settings.atmosphereErrorInvalid';
      addToast(t(key), 'error');
    } finally {
      setUploadBusy(false);
    }
  };

  const handleRemove = () => {
    setAtmosphere({ mode: 'match', customImage: null });
    addToast(t('toasts.atmosphereRemoved'));
  };

  return (
    <div className="mt-4 space-y-4 rounded-2xl border border-hairline bg-card px-4 py-4 sm:px-5">
      <div className="space-y-0.5">
        <Label className="text-sm font-medium">{t('settings.atmosphereTitle')}</Label>
        <p className="text-xs text-muted-foreground">{t('settings.atmosphereDesc')}</p>
      </div>

      <div
        role="radiogroup"
        aria-label={t('settings.atmosphereMode')}
        className="grid grid-cols-2 gap-2 sm:grid-cols-4"
      >
        {modeOptions.map(option => {
          const active = atmosphere.mode === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={active}
              data-testid={`atmosphere-mode-${option.value}`}
              onClick={() => setAtmosphere({ mode: option.value })}
              className={cn(
                'inline-flex min-h-11 items-center justify-center rounded-[10px] border px-2.5 py-2 text-center text-xs font-medium leading-snug transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm',
                active
                  ? 'border-primary/40 bg-primary/10 text-foreground'
                  : 'border-hairline bg-muted/30 text-muted-foreground hover:text-foreground',
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>

      <div className="relative h-36 overflow-hidden rounded-xl border border-hairline bg-muted/40 sm:h-44">
        {atmosphere.mode === 'custom' && !atmosphere.customImage ? (
          <div className="flex h-full items-center justify-center px-4 text-center text-sm text-muted-foreground">
            {t('settings.atmosphereNoCustom')}
          </div>
        ) : resolved.src ? (
          <>
            <img
              src={resolved.src}
              data-slot="atmosphere-preview-image"
              alt={t('settings.atmospherePreview')}
              className="absolute inset-0 h-full w-full object-cover"
              style={{ opacity: resolved.intensity / 100 }}
            />
            <div
              data-slot="atmosphere-preview-scrim"
              className="absolute inset-0 bg-black"
              style={{ opacity: resolved.darkness / 100 }}
              aria-hidden="true"
            />
          </>
        ) : (
          <div className="flex h-full items-center justify-center px-4 text-center text-sm text-muted-foreground">
            {t('settings.atmosphereMinimal')}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPTED_CUSTOM_IMAGE_TYPES.join(',')}
          className="sr-only"
          aria-label={t('settings.atmosphereUpload')}
          onChange={handleUpload}
        />
        <Button
          type="button"
          variant="outline"
          className="h-11 w-full gap-2 sm:w-auto"
          data-testid="atmosphere-upload"
          disabled={uploadBusy}
          onClick={() => fileInputRef.current?.click()}
        >
          <ImagePlus className="h-4 w-4" aria-hidden="true" />
          {atmosphere.customImage ? t('settings.atmosphereReplace') : t('settings.atmosphereUpload')}
        </Button>
        {atmosphere.customImage && (
          <Button
            type="button"
            variant="ghost"
            className="h-11 w-full gap-2 text-destructive hover:bg-destructive/10 sm:w-auto"
            data-testid="atmosphere-remove"
            onClick={handleRemove}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            {t('settings.atmosphereRemove')}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t('settings.atmosphereCustomHint')}</p>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2" data-testid="atmosphere-intensity">
          <div className="flex items-center justify-between">
            <Label className="text-sm font-medium">{t('settings.atmosphereIntensity')}</Label>
            <span className="text-sm text-muted-foreground">{atmosphere.intensity}%</span>
          </div>
          <Slider
            value={[atmosphere.intensity]}
            min={0}
            max={100}
            step={1}
            aria-label={t('settings.atmosphereIntensity')}
            onValueChange={(val) => {
              // Base UI reports pointer drags as a bare number and
              // keyboard/input changes as an array; accept both.
              const v = Array.isArray(val) ? val[0] : val;
              if (typeof v === 'number') setAtmosphere({ intensity: v });
            }}
          />
        </div>
        <div className="space-y-2" data-testid="atmosphere-darkness">
          <div className="flex items-center justify-between">
            <Label className="text-sm font-medium">{t('settings.atmosphereDarkness')}</Label>
            <span className="text-sm text-muted-foreground">{atmosphere.darkness}%</span>
          </div>
          <Slider
            value={[atmosphere.darkness]}
            min={0}
            max={100}
            step={1}
            aria-label={t('settings.atmosphereDarkness')}
            onValueChange={(val) => {
              const v = Array.isArray(val) ? val[0] : val;
              if (typeof v === 'number') setAtmosphere({ darkness: v });
            }}
          />
        </div>
      </div>
    </div>
  );
}

/** P2-1: derive the Settings key-status check from the shared readiness
    probe so a verdict reported by any other surface (e.g. a 401 from
    Brikky chat) is reflected here live. A recorded request failure for the
    credential/network outranks a cached key check; credits/model/rate
    failures say nothing about the key itself and fall through to it. */
function statusCheckFromProbe(probe: ReturnType<typeof cachedProbe>): string | null {
  if (probe.lastError === 'unauthorized' || probe.lastError === 'forbidden' || probe.lastError === 'offline' || probe.lastError === 'timeout') {
    return probe.lastError;
  }
  return probe.check ? (probe.check.ok ? 'ok' : (probe.check.code ?? 'unavailable')) : null;
}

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
    gamification,
    readingProgress,
    homeLanguage,
    // UI-only screen filters: a backup carries no view state, so importing
    // keeps whatever the user has on screen (an unknown language is coerced
    // back to 'all' by the views).
    preferences,
    importState,
    resetData,
    flushNow
  } = useApp();
  const { theme, setTheme } = useTheme();
  const { addToast } = useToast();
  const { t, i18n } = useTranslation();

  const [newLang, setNewLang] = useState({ name: '', code: '', url: '' });
  const [aiKeyInput, setAiKeyInput] = useState('');
  const [webKeyOptIn, setWebKeyOptIn] = useState(false);
  // 'stored' = a key exists locally; 'check' = last provider verdict
  // (null = saved but not yet tested this session).
  const [aiKeyStatus, setAiKeyStatus] = useState<{ provider: string; stored: boolean; check: string | null } | null>(null);
  const [aiKeyBusy, setAiKeyBusy] = useState(false);
  // Model-id check: a display name pasted instead of a slug is rejected by the
  // provider with an opaque 400, so validate against the public catalog.
  const [modelIssue, setModelIssue] = useState<{ suggestion?: { id: string; name: string } } | null>(null);
  // Picker by default for OpenRouter; manual id entry stays an explicit fallback.
  const [manualModel, setManualModel] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const exportingBackupRef = useRef(false);
  const importingBackupRef = useRef(false);
  const [clearDialogOpen, setClearDialogOpen] = useState(false);
  const [clearingData, setClearingData] = useState(false);
  const clearingDataRef = useRef(false);
  // A provider/model switch or a newer manual check invalidates older async
  // results so they cannot overwrite the current Settings state.
  const aiKeyCheckGenerationRef = useRef(0);
  const currentAiSettingsRef = useRef(settings.ai);
  currentAiSettingsRef.current = settings.ai;

  const runKeyCheck = async (provider: string, key: string, generation: number) => {
    const aiConfig = settings.ai;
    // Captured before the network: recordAiKeyCheck refuses the verdict if the
    // key is replaced or removed while this check is in flight (§F6).
    const keyGeneration = aiKeyVersion(aiConfig.provider);
    const isCurrent = () => generation === aiKeyCheckGenerationRef.current
      && provider === aiConfig.provider;
    if (!isCurrent()) return false;
    setAiKeyBusy(true);
    try {
      const result = await verifyKey(aiConfig, key);
      if (!isCurrent()) return false;
      // Refusing a stale verdict also means refusing its UI: no status flip,
      // no toast, no model issue for a key the user no longer has.
      if (!recordAiKeyCheck(aiConfig, result, Date.now(), keyGeneration)) return false;
      let modelOk = true;
      if (result.ok && aiConfig.provider === 'openrouter') {
        const model = await checkOpenRouterModel(aiConfig.openRouterModel);
        if (!isCurrent()) return false;
        if (model.status === 'missing') {
          modelOk = false;
          setModelIssue({ suggestion: model.suggestion });
        } else {
          setModelIssue(null);
        }
      }
      if (result.ok) {
        setAiKeyStatus({ provider, stored: true, check: 'ok' });
        // §7: credential verification is NOT an enable action. The user's AI
        // preference is only ever changed by the switch itself.
        if (modelOk) addToast(chatText(settings.uiLocale, 'keyVerified'));
        else addToast(chatText(settings.uiLocale, 'modelInvalid'), 'error');
        return modelOk;
      }
      setAiKeyStatus({ provider, stored: true, check: result.code ?? 'unavailable' });
      const toastKey = result.code === 'unauthorized'
        ? 'keyRejected'
        : result.code === 'forbidden'
          ? 'keyForbidden'
          : result.code === 'offline' || result.code === 'timeout'
            ? 'keyNetwork'
            : 'keyCheckFailed';
      addToast(chatText(settings.uiLocale, toastKey), 'error');
      return false;
    } finally {
      // Every path settles, including an early return after a provider switch:
      // a stuck "Checking…" disables Save/Test/Remove until reload.
      setAiKeyBusy(false);
    }
  };

  useEffect(() => {
    let active = true;
    const provider = settings.ai.provider;
    // A provider/model switch invalidates any in-flight verdict.
    ++aiKeyCheckGenerationRef.current;
    setAiKeyBusy(false);
    // §7/§12: opening Settings must not verify silently and must not touch the
    // AI preference. This only reads local storage; an explicit "Test key"
    // (or saving a new key) runs the provider check. Presence comes from
    // `getAiKeyPresence` (generation-cached) and the check verdict from the
    // shared readiness probe, so a status another surface already recorded
    // this session shows here instead of a fresh "not yet validated".
    void getAiKeyPresence(provider).then(stored => {
      if (!active) return;
      setAiKeyStatus({ provider, stored, check: statusCheckFromProbe(cachedProbe(currentAiSettingsRef.current)) });
    }).catch(() => { if (active) setAiKeyStatus({ provider, stored: false, check: null }); });
    return () => { active = false; aiKeyCheckGenerationRef.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.ai.provider, settings.ai.openRouterModel, settings.ai.anthropicModel]);

  // P2-1 live sync: while Settings is mounted behind another surface (e.g.
  // Brikky opened from the shell), a readiness change recorded elsewhere —
  // a chat 401, a success clearing the error, a key save/removal broadcast
  // — re-derives this panel's key status from the shared probe. Presence
  // MUST come from `getAiKeyPresence`, not `getAiKey`: presence is
  // generation-cached and maintained by markWritten/markDeleted, whereas a
  // raw key read can disagree after a removal (bridge mocks aside, the
  // cached answer is the one readiness itself derived from).
  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeAiReadiness(() => {
      if (!active) return;
      const provider = currentAiSettingsRef.current.provider;
      void getAiKeyPresence(provider).then(stored => {
        if (!active) return;
        const current = currentAiSettingsRef.current;
        if (current.provider !== provider) return;
        setAiKeyStatus({ provider, stored, check: statusCheckFromProbe(cachedProbe(current)) });
      }).catch(() => {
        if (active) setAiKeyStatus({ provider, stored: false, check: null });
      });
    });
    return () => { active = false; unsubscribe(); };
  }, []);
  const aiKeyStored = !!aiKeyStatus && aiKeyStatus.provider === settings.ai.provider && aiKeyStatus.stored;

  const aiKeyStatusText = (): string => {
    if (!aiKeyStored) return chatText(settings.uiLocale, 'keyMissing');
    switch (aiKeyStatus?.check) {
      case 'ok': return chatText(settings.uiLocale, settings.ai.enabled ? 'keyValid' : 'keyValidAiOff');
      case 'unauthorized': return chatText(settings.uiLocale, 'keyInvalid');
      case 'forbidden': return chatText(settings.uiLocale, 'keyForbiddenStatus');
      case 'offline':
      case 'timeout': return chatText(settings.uiLocale, 'keyUnverifiedNetwork');
      default: return chatText(settings.uiLocale, 'keyStored');
    }
  };

  const handleSaveAiKey = async () => {
    const provider = settings.ai.provider;
    const generation = ++aiKeyCheckGenerationRef.current;
    const key = aiKeyInput.trim();
    const formatError = aiKeyFormatError(key);
    if (formatError) {
      addToast(chatText(settings.uiLocale, formatError === 'short' ? 'keyTooShort' : formatError === 'whitespace' ? 'keyHasSpaces' : 'keyEmpty'), 'error');
      return;
    }
    setAiKeyBusy(true);
    try {
      await setAiKey(provider, key, webKeyOptIn);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      addToast(chatText(settings.uiLocale, message === 'web-opt-in-required' ? 'keyWebOptInRequired' : 'keyError'), 'error');
      setAiKeyBusy(false);
      return;
    }
    if (generation !== aiKeyCheckGenerationRef.current || provider !== settings.ai.provider) return;
    setAiKeyInput('');
    setAiKeyStatus({ provider, stored: true, check: null });
    addToast(chatText(settings.uiLocale, 'keySaved'));
    await runKeyCheck(provider, key, generation);
  };

  const handleTestAiKey = async () => {
    const provider = settings.ai.provider;
    const generation = ++aiKeyCheckGenerationRef.current;
    const key = await getAiKey(provider);
    if (generation !== aiKeyCheckGenerationRef.current || provider !== settings.ai.provider) return;
    if (!key) {
      setAiKeyStatus({ provider, stored: false, check: null });
      return;
    }
    setAiKeyStatus({ provider, stored: true, check: null });
    await runKeyCheck(provider, key, generation);
  };

  const handleRemoveAiKey = async () => {
    const provider = settings.ai.provider;
    // A check already running must not report on the key being removed.
    const generation = ++aiKeyCheckGenerationRef.current;
    setAiKeyBusy(true);
    try {
      await deleteAiKey(provider);
      if (generation !== aiKeyCheckGenerationRef.current) return;
      setAiKeyStatus({ provider, stored: false, check: null });
      setModelIssue(null);
      addToast(chatText(settings.uiLocale, 'keyRemoved'));
    } catch {
      if (generation === aiKeyCheckGenerationRef.current) {
        // The removal failed, so the key is still stored. Say that instead of
        // showing "No key stored" for a key that still exists (§F7 UI path).
        setAiKeyStatus({ provider, stored: true, check: null });
        addToast(chatText(settings.uiLocale, 'keyRemoveFailed'), 'error');
      }
    } finally {
      if (generation === aiKeyCheckGenerationRef.current) setAiKeyBusy(false);
    }
  };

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
      addToast(t('toasts.couldNotUseFolder', { error: res.error }), 'error');
      return;
    }
    addToast(
      res.adopted
        ? t('toasts.switchedExisting')
        : t('toasts.dataMoved'),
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
        addToast(t('toasts.couldNotUseFolder', { error: res.error }), 'error');
        return;
      }
      addToast(
        res.adopted
          ? t('toasts.switchedExisting')
          : t('toasts.dataMoved'),
      );
      // Reboot so every module reads from the new location (boot reads the file).
      window.location.reload();
    } catch {
      addToast(t('toasts.couldNotChangeFolder'), 'error');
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
      addToast(t('toasts.couldNotChangeFolder'), 'error');
    } finally {
      setSwitchingToRoot(null);
    }
  };

  // Roots the user isn't already syncing through — shown as quick-pick buttons.
  const availableCloudRoots = syncStatus?.roots.filter(r => r.name !== syncStatus.root) ?? [];

  // AI translation target: the saved choice while that language exists, else
  // the home language, else English. The reconciliation is read-only — the
  // stored setting is never rewritten by simply opening Settings.
  const translationTargetValue = resolveTranslationTarget(settings.ai.translationTarget, homeLanguage, languages);
  const translationTargets = languages.some(l => l.id === translationTargetValue)
    ? languages
    : [...languages, { id: translationTargetValue, name: translationTargetValue }];

  // Effective UI locale: the saved preference, else whatever i18next resolved
  // (browser detector), else English.
  const effectiveUiLocale: UiLocale = isSupportedLocale(settings.uiLocale)
    ? settings.uiLocale
    : isSupportedLocale(i18n.resolvedLanguage)
      ? i18n.resolvedLanguage
      : 'en';

  // Returns the existing language whose id the (name, code) combo would
  // collide with — the duplicate-code guard shared by add + edit dialogs.
  // When a user renames a language's short code, the app re-keys everything
  // under the new id (AppContext). The only place that still referenced the
  // OLD id is this dialog's edit form (prefilled from the stored `lang.id`).
  // Re-deriving it from the current language list so the dialog always starts
  // from a valid, present id.
  const effectiveEditId = langToEdit?.id && languages.some(l => l.id === langToEdit.id)
    ? langToEdit.id
    : languages.find(l => l.name === langToEdit?.name)?.id ?? langToEdit?.id ?? '';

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
    // Resolve the id we are actually editing against: the stored `langToEdit.id`
    // may be stale after a rename (the app re-keys under the new id). Edit
    // against the id that actually exists in the current language list, falling
    // back to the stored id so the dialog can still be dismissed.
    const effectiveId = effectiveEditId || langToEdit.id;
    const existing = languages.find(l => l.id === effectiveId);
    if (!existing) {
      // The language the dialog was opened for no longer exists (deleted while
      // the dialog was open): bail rather than trying to mutate a missing row.
      setLangToEdit(null);
      addToast(t('settings.languageNoLongerExists'), 'info');
      return;
    }
    const { name: existingName } = existing;
    const newId = deriveLanguageId(editForm.name, editForm.code);
    const wordsMoved =
      newId !== effectiveId ? Object.values<WordAnnotation>(vocabulary).filter(v => v.language === effectiveId).length : 0;
    updateLanguage(effectiveId, {
      name: editForm.name,
      code: editForm.code,
      dictionaryUrlTemplate: editForm.url,
    });
    if (newId !== effectiveId) {
      addToast(
        wordsMoved > 0
          ? t('settings.renamedWithWords', { from: existingName, to: newId, count: wordsMoved })
          : t('settings.renamed', { from: existingName, to: newId }),
      );
    } else {
      addToast(t('settings.languageUpdated'));
    }
    setLangToEdit(null);
  };

  const exportData = async () => {
    if (exportingBackupRef.current) return;
    exportingBackupRef.current = true;
    setExportingBackup(true);
    try {
      const result = await exportBackup(
        { texts, vocabulary, languages, settings, gamification, readingProgress },
        { title: t('settings.exportBackup') },
      );
      if (result.outcome === 'shared') {
        addToast(t('toasts.backupShared'));
      } else if (result.outcome === 'downloaded') {
        // Name the exact file so it can be found in the browser's download
        // folder (Safar, 2026-12-15: a bare "downloaded" toast left him
        // hunting for an unnamed file).
        addToast(t('toasts.backupDownloaded', { filename: result.filename }));
      }
      // 'cancelled': no toast; exportBackup also leaves the auto-backup
      // timestamp untouched so a cancelled share never suppresses a backup.
    } catch {
      addToast(t('toasts.backupExportFailed'), 'error');
    } finally {
      exportingBackupRef.current = false;
      setExportingBackup(false);
    }
  };

  const importData = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (importingBackupRef.current) {
      e.target.value = '';
      return;
    }
    importingBackupRef.current = true;

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        let data: unknown;
        try {
          data = JSON.parse(event.target?.result as string);
        } catch {
          addToast(t('toasts.importFailed'), 'error');
          return;
        }
        if (!isValidBackupState(data)) {
          addToast(t('toasts.importFailed'), 'error');
          return;
        }
        // Pick only the known AppState fields (backups also carry version/exportedAt).
        // readingProgress is restored sanitized against the imported texts
        // (older backups without it sanitize to {}), and PRIV-03 consent
        // keeps a backup from silently re-enabling AI on this device.
        try {
          await importState({
            texts: sanitizeImportedTexts(data.texts),
            vocabulary: sanitizeImportedVocabulary(data.vocabulary),
            languages: data.languages,
            settings: applyImportAiConsent(data.settings, settings.ai.enabled),
            gamification: sanitizeImportedGamification(data.gamification),
            readingProgress: sanitizeImportedReadingProgress(data.readingProgress, data.texts),
            preferences,
          });
        } catch {
          // Durable save failed: previous state is preserved by importState,
          // so say exactly that instead of claiming the import landed.
          addToast(t('toasts.importSaveFailed'), 'error');
          return;
        }
        addToast(t('toasts.backupImported'));
      } finally {
        importingBackupRef.current = false;
      }
    };
    reader.onerror = () => {
      importingBackupRef.current = false;
      addToast(t('toasts.importFailed'), 'error');
    };
    try {
      reader.readAsText(file);
    } catch {
      importingBackupRef.current = false;
      addToast(t('toasts.importFailed'), 'error');
    }
    // Reset so re-selecting the same file triggers onChange again (e.g. retry after failure)
    e.target.value = '';
  };

  const handleClearAllData = async () => {
    // Ref-backed guard: re-entry protection independent of render timing,
    // alongside the state that disables the dialog buttons.
    if (clearingDataRef.current) return;
    clearingDataRef.current = true;
    setClearingData(true);
    try {
      await resetData();
      addToast(t('toasts.allDataCleared'), 'info');
      setClearDialogOpen(false);
    } catch {
      addToast(t('toasts.clearDataFailed'), 'error');
    } finally {
      clearingDataRef.current = false;
      setClearingData(false);
    }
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
    if (langTextCount > 0) removed.push(t('settings.textCount', { count: langTextCount }));
    if (langWordCount > 0) removed.push(t('settings.wordCount', { count: langWordCount }));
    addToast(
      removed.length > 0
        ? t('toasts.languageDeletedWith', { name: langToDelete.name, items: removed.join(', ') })
        : t('toasts.languageDeleted', { name: langToDelete.name }),
      'info',
    );
    setLangToDelete(null);
  };

  const openEditDialog = (lang: LanguageConfig) => {
    setLangToEdit(lang);
    // Prefill from the live language so a stale edit dialog (opened before a
    // rename landed) always starts from the current code name.
    const live = languages.find(l => l.id === lang.id) ?? lang;
    setEditForm({ name: live.name, code: live.id, url: live.dictionaryUrlTemplate ?? '' });
  };

  const ankiFields = [
    { key: 'definition' as const, label: t('settings.includeDefinition') },
    { key: 'imageUrl' as const, label: t('settings.includeImageUrl') },
    { key: 'tags' as const, label: t('settings.includeTags') },
    { key: 'sourceText' as const, label: t('settings.includeSourceText') },
  ];

  return (
    <PageLayout className="space-y-0">
      <PageHeader icon={Settings2} title={t('settings.title')} subtitle={t('settings.subtitle')} />

      <div className="mt-7 space-y-7 sm:mt-8 sm:space-y-8">
        {/* Appearance */}
        <section>
          <h3 className="flex items-center gap-2 text-lg font-semibold tracking-tight-apple">
            <Sun className="h-4 w-4 text-primary" />
            {t('settings.appearance')}
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">{t('settings.appearanceDesc')}</p>
          <div className="mt-4 rounded-2xl border border-hairline bg-card px-4 py-4 sm:px-5 flex flex-col items-stretch gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-0.5">
              <Label className="text-sm font-medium">{t('settings.theme')}</Label>
              <p className="text-xs text-muted-foreground">{t('settings.themeDesc')}</p>
            </div>
            <div
              role="group"
              aria-label={t('settings.theme')}
              className="grid w-full grid-cols-3 gap-1 rounded-control bg-muted p-1 sm:w-auto"
            >
              {([
                { value: 'light', label: t('settings.themeLight'), icon: Sun },
                { value: 'dark', label: t('settings.themeDark'), icon: Moon },
                { value: 'system', label: t('settings.themeSystem'), icon: Monitor },
              ] as const).map(option => {
                const active = theme === option.value;
                const Icon = option.icon;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTheme(option.value)}
                    className={cn(
                      'inline-flex h-11 min-h-11 items-center justify-center gap-1.5 rounded-[10px] px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      active
                        ? 'bg-card text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    <span className="truncate">{option.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <AtmosphereSettingsPanel />
        </section>

        {/* Interface language — chrome locale, independent of content languages */}
        <section>
          <h3 className="flex items-center gap-2 text-lg font-semibold tracking-tight-apple">
            <Globe className="h-4 w-4 text-primary" />
            {t('settings.uiLanguageTitle')}
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">{t('settings.uiLanguageDesc')}</p>
          <div className="mt-4 flex flex-col items-stretch gap-4 rounded-2xl border border-hairline bg-card px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div className="space-y-0.5">
              <Label className="text-sm font-medium">{t('settings.interfaceLanguage')}</Label>
            </div>
            <Select
              value={effectiveUiLocale}
              onValueChange={(val) => { if (val) updateSettings({ uiLocale: val as UiLocale }); }}
            >
              <SelectTrigger data-testid="ui-language-select" className="w-full sm:w-48 data-[size=default]:h-11 " aria-label={t('settings.interfaceLanguage')}>
                <Globe className="h-4 w-4 mr-2" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SUPPORTED_UI_LOCALES.map(locale => (
                  <SelectItem key={locale} value={locale}>{LOCALE_LABELS[locale]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </section>

        {/* Reading gestures */}
        <section className="touch-only-setting">
          <h3 className="flex items-center gap-2 text-lg font-semibold tracking-tight-apple">
            <MousePointer2 className="h-4 w-4 text-primary" />
            {t('settings.gestures')}
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">{t('settings.gesturesDesc')}</p>
          <div className="mt-4 flex flex-col items-stretch gap-4 rounded-2xl border border-hairline bg-card px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div className="space-y-0.5">
              <Label className="text-sm font-medium">{t('settings.doubleTap')}</Label>
              <p className="text-xs text-muted-foreground">{t('settings.doubleTapDesc')}</p>
            </div>
            <Select
              value={settings.doubleTapAction}
              onValueChange={(value) => {
                if (value) updateSettings({ doubleTapAction: value as AppState['settings']['doubleTapAction'] });
              }}
              items={[
                { value: 'ignore', label: t('settings.doubleTapAction.ignore') },
                { value: 'learning-1', label: t('settings.doubleTapAction.learning1') },
                { value: 'learning-2', label: t('settings.doubleTapAction.learning2') },
                { value: 'learning-3', label: t('settings.doubleTapAction.learning3') },
                { value: 'known', label: t('settings.doubleTapAction.known') },
                { value: 'annotate', label: t('settings.doubleTapAction.annotate') },
                { value: 'dictionary', label: t('settings.doubleTapAction.dictionary') },
                { value: 'ai-translate', label: t('settings.doubleTapAction.aiTranslate') },
                { value: 'none', label: t('settings.doubleTapAction.none') },
              ]}
            >
              <SelectTrigger className="w-full sm:w-64">
                <SelectValue placeholder={t('settings.chooseAction')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ignore">{t('settings.doubleTapAction.ignore')}</SelectItem>
                <SelectItem value="learning-1">{t('settings.doubleTapAction.learning1')}</SelectItem>
                <SelectItem value="learning-2">{t('settings.doubleTapAction.learning2')}</SelectItem>
                <SelectItem value="learning-3">{t('settings.doubleTapAction.learning3')}</SelectItem>
                <SelectItem value="known">{t('settings.doubleTapAction.known')}</SelectItem>
                <SelectItem value="annotate">{t('settings.doubleTapAction.annotate')}</SelectItem>
                <SelectItem value="dictionary">{t('settings.doubleTapAction.dictionary')}</SelectItem>
                <SelectItem value="ai-translate">{t('settings.doubleTapAction.aiTranslate')}</SelectItem>
                <SelectItem value="none">{t('settings.doubleTapAction.none')}</SelectItem>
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
                {t('settings.languagesTitle')}
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">{t('settings.languagesDesc')}</p>
            </div>
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:shrink-0 sm:flex-row sm:items-center">
              <Button variant="outline" className="gap-2 h-11 w-full sm:w-auto" onClick={() => setIsAddLangOpen(true)}>
                <Plus className="h-4 w-4" />
                {t('settings.addLanguage')}
              </Button>
            </div>
          </div>
          <div className="mt-4 rounded-2xl border border-hairline bg-card overflow-hidden">
            {languages.map((lang, index) => (
              <div
                key={lang.id}
                data-slot="language-row"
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
                    <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0" aria-label={t('settings.actionsForAria', { name: lang.name })}>
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => openEditDialog(lang)}>
                      <Pencil className="h-4 w-4 mr-2" />
                      {t('common.edit')}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => openEditDialog(lang)}>
                      <Globe className="h-4 w-4 mr-2" />
                      {t('settings.changeUrl')}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-destructive"
                      onClick={() => setLangToDelete(lang)}
                    >
                      <Trash2 className="h-4 w-4 mr-2" />
                      {t('common.delete')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ))}
            {languages.length === 0 && (
              <p className="px-5 py-6 text-sm text-muted-foreground">
                {t('settings.noLanguages')}
              </p>
            )}
          </div>
        </section>

        {/* Anki Export */}
        <section>
          <h3 className="flex items-center gap-2 text-lg font-semibold tracking-tight-apple">
            <Download className="h-4 w-4 text-primary" />
            {t('settings.ankiExport')}
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">{t('settings.ankiDesc')}</p>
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

        {/* Gamification */}
        <section>
          <h3 className="flex items-center gap-2 text-lg font-semibold tracking-tight-apple">
            <Target className="h-4 w-4 text-primary" />
            {t('settings.gamificationTitle')}
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">{t('settings.gamificationDesc')}</p>
          <div className="mt-4 overflow-hidden rounded-2xl border border-hairline bg-card">
            <GamificationSettingsPanel />
          </div>
        </section>

        {/* Data & Storage */}
        <section>
          <h3 className="flex items-center gap-2 text-lg font-semibold tracking-tight-apple">
            <HardDrive className="h-4 w-4 text-primary" />
            {t('settings.dataStorage')}
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">{t('settings.dataStorageDesc')}</p>
          <div className="mt-4 rounded-2xl border border-hairline bg-card overflow-hidden">
            <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
                  <Database className="h-4 w-4 text-primary" />
                </div>
                <div className="min-w-0">
                  <p className="font-medium text-sm">
                    {storageInfo?.kind === 'desktop' ? t('settings.localFolder') : t('settings.localBrowser')}
                  </p>
                  <p className="text-xs leading-relaxed text-muted-foreground mt-0.5">
                    {storageInfo?.kind === 'desktop'
                      ? t('settings.localFolderDesc')
                      : t('settings.localBrowserDesc')}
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
                  {t('settings.used', { size: formatBytes(storageInfo.sizeBytes) })}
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
                      <span className="font-medium">{t('settings.syncingVia', { root: syncStatus.root })}</span>
                      <span className="text-muted-foreground">{t('settings.syncingSuffix')}</span>
                    </span>
                  </p>
                ) : (
                  <p className="flex items-start gap-2 text-sm text-muted-foreground">
                    <Cloud className="h-4 w-4 mt-0.5 shrink-0" />
                    <span>
                      {t('settings.notSyncing')}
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
                        className="gap-1.5 h-11 w-full sm:h-10 sm:w-auto"
                        disabled={switchingToRoot !== null}
                        onClick={() => setCloudConfirm({ name: root.name, path: root.path })}
                      >
                        <Cloud className="h-4 w-4" />
                        {switchingToRoot === root.name ? t('settings.settingUp') : t('settings.useRoot', { name: root.name })}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {storageInfo?.kind === 'desktop' && (
              <div className="border-t border-hairline px-4 py-4 sm:px-5">
                <p className="mb-3 text-xs font-medium text-muted-foreground">{t('settings.storageLocation')}</p>
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                  <Button variant="outline" className="gap-2 h-11 w-full sm:w-auto" onClick={handleChangeFolder} disabled={isChangingFolder}>
                    <FolderOpen className="h-4 w-4" />
                    {isChangingFolder ? t('settings.choosing') : t('settings.changeFolder')}
                  </Button>
                  <Button variant="outline" className="gap-2 h-11 w-full sm:w-auto" onClick={() => { void revealInFinder(); }}>
                    <Folder className="h-4 w-4" />
                    {t('settings.showInFinder')}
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
                  <p className="font-medium text-sm">{t('settings.backup')}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{t('settings.backupDesc')}</p>
                </div>
              </div>
              <div className="mt-4 flex flex-col gap-2 sm:mt-0 sm:flex-row sm:shrink-0">
                <Button variant="outline" className="gap-2 h-11 w-full sm:w-auto" onClick={() => { void exportData(); }} disabled={exportingBackup} aria-busy={exportingBackup}>
                  <Download className="h-4 w-4" />
                  {exportingBackup ? t('settings.exportingBackup') : t('settings.exportBackup')}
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
                  {t('settings.importBackup')}
                </Button>
              </div>
            </div>
          </div>

          {/* How syncing works — short explainer for the folder-based model */}
          {storageInfo?.kind === 'desktop' && (
            <div className="mt-3">
              <Button
                variant="ghost"
                size="sm"
                className="min-h-11 gap-1.5 text-muted-foreground"
                onClick={() => setShowSyncHelp(v => !v)}
              >
                {t('settings.howSyncing')}
                <ChevronDown className={cn('h-3.5 w-3.5 transition-transform duration-200', showSyncHelp && 'rotate-180')} />
              </Button>
              {showSyncHelp && (
                <p className="mt-2 text-sm text-muted-foreground max-w-md leading-relaxed">
                  {t('settings.howSyncingBody')}
                </p>
              )}
            </div>
          )}
        </section>

      </div>

      <section className="mt-8" aria-labelledby="ai-settings-title" id="ai-settings">
        <h3 id="ai-settings-title" className="flex items-center gap-2 font-heading text-lg font-semibold"><Sparkles className="size-4 text-primary" />{chatText(settings.uiLocale, 'settingsTitle')}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{chatText(settings.uiLocale, 'settingsDesc')}</p>
        <div className="mt-4 overflow-hidden rounded-2xl border border-hairline bg-card">
          <div className="flex items-center justify-between gap-4 border-b border-hairline p-4 sm:p-5">
            <div><Label htmlFor="ai-enabled">{chatText(settings.uiLocale, 'enable')}</Label><p className="mt-1 max-w-xl text-xs leading-relaxed text-muted-foreground">{chatText(settings.uiLocale, 'privacy')}</p></div>
            <Switch id="ai-enabled" checked={settings.ai.enabled} onCheckedChange={enabled => updateSettings({ ai: { ...settings.ai, enabled } })} />
          </div>
          <div className="grid gap-5 p-4 sm:grid-cols-2 sm:p-5">
            <div className="space-y-2"><Label htmlFor="ai-provider">{chatText(settings.uiLocale, 'provider')}</Label>
              <Select value={settings.ai.provider} onValueChange={provider => { if (provider) { setAiKeyInput(''); updateSettings({ ai: { ...settings.ai, provider: provider as 'openrouter' | 'anthropic' } }); } }}>
                <SelectTrigger id="ai-provider" className="w-full min-h-11"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="openrouter">OpenRouter</SelectItem><SelectItem value="anthropic">Anthropic</SelectItem></SelectContent>
              </Select>
            </div>
            <div className="min-w-0 space-y-2"><Label id="ai-model-label" htmlFor={settings.ai.provider === 'openrouter' && !manualModel ? undefined : 'ai-model'}>{chatText(settings.uiLocale, 'model')}</Label>
              {settings.ai.provider === 'openrouter' && !manualModel ? (
                <AiModelPicker onManualEntry={() => { setManualModel(true); setModelIssue(null); }} />
              ) : (
                <Input id="ai-model" className="min-h-11 font-mono" value={settings.ai.provider === 'openrouter' ? settings.ai.openRouterModel : settings.ai.anthropicModel} onChange={event => { setModelIssue(null); updateSettings({ ai: { ...settings.ai, [settings.ai.provider === 'openrouter' ? 'openRouterModel' : 'anthropicModel']: event.target.value } }); }} />
              )}
              {settings.ai.provider === 'openrouter' && (
                <div className="space-y-1">
                  <p className="text-xs text-muted-foreground">{chatText(settings.uiLocale, manualModel ? 'modelHelp' : 'modelPickerHelp')}</p>
                  {manualModel && modelIssue && (
                    <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-2 text-xs leading-relaxed text-destructive">
                      <p>{chatText(settings.uiLocale, 'modelInvalid')}</p>
                      {modelIssue.suggestion && (
                        <Button type="button" variant="outline" size="sm" className="mt-1.5 min-h-11 max-w-full" onClick={() => { const id = modelIssue.suggestion!.id; updateSettings({ ai: { ...settings.ai, openRouterModel: id } }); setModelIssue(null); addToast(chatText(settings.uiLocale, 'modelApplied')); }}>
                          <span className="truncate">{chatText(settings.uiLocale, 'modelUseSuggestion')} · {modelIssue.suggestion.id}</span>
                        </Button>
                      )}
                    </div>
                  )}
                  <button type="button" className="inline-flex min-h-11 items-center text-xs font-semibold text-primary underline-offset-2 hover:underline" onClick={() => { setManualModel(!manualModel); setModelIssue(null); }}>
                    {chatText(settings.uiLocale, manualModel ? 'pickFromList' : 'manualEntry')}
                  </button>
                </div>
              )}
            </div>
            <div className="space-y-2"><Label htmlFor="ai-target">{chatText(settings.uiLocale, 'translateInto')}</Label>
              <Select value={translationTargetValue} onValueChange={target => { if (target) updateSettings({ ai: { ...settings.ai, translationTarget: target } }); }}>
                <SelectTrigger id="ai-target" className="w-full min-h-11"><SelectValue /></SelectTrigger>
                <SelectContent>{translationTargets.map(lang => <SelectItem key={lang.id} value={lang.id}>{lang.name}</SelectItem>)}</SelectContent>
              </Select>
              <p className="text-xs leading-relaxed text-muted-foreground">{chatText(settings.uiLocale, 'translateIntoHelp')}</p>
            </div>
            <div className="space-y-3 sm:col-span-2">
              <Label htmlFor="ai-key">{chatText(settings.uiLocale, 'apiKey')}</Label>
              <p role="status" className="text-xs text-muted-foreground">{aiKeyStatusText()}</p>
              <div className="flex flex-col gap-2 sm:flex-row"><Input id="ai-key" className="min-h-11 flex-1" type="password" autoComplete="off" value={aiKeyInput} onChange={event => setAiKeyInput(event.target.value)} />
                <Button type="button" className="min-h-11 shrink-0" disabled={!aiKeyInput.trim() || aiKeyBusy} onClick={() => void handleSaveAiKey()}>{aiKeyBusy ? chatText(settings.uiLocale, 'keyChecking') : chatText(settings.uiLocale, 'saveKey')}</Button>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" className="min-h-11" disabled={!aiKeyStored || aiKeyBusy} onClick={() => void handleTestAiKey()}>{chatText(settings.uiLocale, 'keyCheck')}</Button>
                <Button type="button" variant="ghost" size="sm" className="min-h-11" disabled={!aiKeyStored || aiKeyBusy} onClick={() => void handleRemoveAiKey()}>{chatText(settings.uiLocale, 'keyRemove')}</Button>
              </div>
              <label className="flex min-h-11 items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" className="size-4 accent-primary" checked={webKeyOptIn} onChange={event => setWebKeyOptIn(event.target.checked)} />{chatText(settings.uiLocale, 'webOptIn')}</label>
              <p className="text-xs leading-relaxed text-muted-foreground">{chatText(settings.uiLocale, 'webKeyHelp')}</p>
            </div>
          </div>
        </div>
      </section>

      {/* About — the full guide lives here as one collapsible section. Home
          links to it only from the empty state. */}
      <section className="mt-8" aria-label={t('guide.title')}>
        <UserGuide />
      </section>

      {/* Danger Zone — destructive actions, clearly separated */}
      <div className="mt-8 rounded-2xl border border-destructive/20 bg-destructive/5 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-full bg-destructive/10 flex items-center justify-center shrink-0">
            <AlertTriangle className="h-4 w-4 text-destructive" />
          </div>
          <div className="min-w-0">
            <p className="font-medium text-sm text-destructive">{t('settings.clearAllData')}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{t('settings.clearAllDesc')}</p>
          </div>
        </div>
        <Dialog
          open={clearDialogOpen}
          onOpenChange={(open) => {
            // Closing is forbidden while the durable clear is running, so a
            // stray Escape/backdrop click cannot hide the operation mid-flight.
            if (!open && clearingData) return;
            setClearDialogOpen(open);
          }}
        >
          <DialogTrigger asChild>
            <Button variant="destructive" className="gap-2 h-11 w-full sm:w-auto shrink-0">
              <Trash2 className="h-4 w-4" />
              {t('settings.clearAllData')}
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-xl font-semibold tracking-tight-apple text-destructive">
                <AlertTriangle className="h-5 w-5" />
                {t('settings.dangerZone')}
              </DialogTitle>
              <DialogDescription className="text-base">
                {t('settings.dangerBody')}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2 sm:gap-0">
              <Button variant="outline" disabled={clearingData} onClick={() => setClearDialogOpen(false)}>{t('common.cancel')}</Button>
              <Button variant="destructive" disabled={clearingData} onClick={() => void handleClearAllData()}>{t('settings.deleteEverything')}</Button>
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
              {t('settings.syncWith', { name: cloudConfirm?.name })}
            </DialogTitle>
            <DialogDescription className="text-base">
              {t('settings.syncBody', { path: `${cloudConfirm?.name}/Briklet` })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setCloudConfirm(null)}>{t('common.cancel')}</Button>
            <Button className="gap-2" onClick={confirmCloudSync} disabled={switchingToRoot !== null}>
              <Cloud className="h-4 w-4" />
              {switchingToRoot === cloudConfirm?.name ? t('settings.settingUp') : t('settings.useThisFolder')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add language */}
      <Dialog open={isAddLangOpen} onOpenChange={setIsAddLangOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-xl font-semibold tracking-tight-apple">{t('settings.addLanguageTitle')}</DialogTitle>
            <DialogDescription className="text-base">{t('settings.addLanguageDesc')}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="langName" className="text-base font-medium">{t('settings.languageName')}</Label>
              <Input 
                id="langName" 
                placeholder={t('settings.languageNamePlaceholder')}
                value={newLang.name}
                onChange={(e) => setNewLang({...newLang, name: e.target.value})}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="langCode" className="text-base font-medium">{t('settings.languageCode')}</Label>
              <Input 
                id="langCode" 
                placeholder={t('settings.languageCodePlaceholder')}
                value={newLang.code}
                onChange={(e) => setNewLang({...newLang, code: e.target.value})}
              />
              <p className="text-xs text-muted-foreground">{t('settings.languageCodeHelp')}</p>
              {addDuplicate && (
                <p className="text-xs text-destructive">
                  {t('settings.duplicateCode', { name: addDuplicate.name })}
                </p>
              )}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="langUrl" className="text-base font-medium">{t('settings.dictionaryUrl')}</Label>
              <Input 
                id="langUrl" 
                placeholder={t('settings.dictionaryUrlPlaceholder')}
                value={newLang.url}
                onChange={(e) => setNewLang({...newLang, url: e.target.value})}
              />
              <p className="text-xs text-muted-foreground">{t('settings.dictionaryUrlHelp')}</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsAddLangOpen(false)}>{t('common.cancel')}</Button>
            <Button onClick={handleAddLanguage} disabled={!newLang.name.trim() || !!addDuplicate}>{t('common.add')}</Button>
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
            <DialogTitle className="text-xl font-semibold tracking-tight-apple">{t('settings.editLanguageTitle')}</DialogTitle>
            <DialogDescription className="text-base">
              {t('settings.editLanguageDesc')}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="editLangName" className="text-base font-medium">{t('settings.languageName')}</Label>
              <Input
                id="editLangName"
                placeholder={t('settings.languageNamePlaceholder')}
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="editLangCode" className="text-base font-medium">{t('settings.languageCode')}</Label>
              <Input
                id="editLangCode"
                placeholder={t('settings.languageCodePlaceholder')}
                value={editForm.code}
                onChange={(e) => setEditForm({ ...editForm, code: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">{t('settings.languageCodeHelp')}</p>
              {editDuplicate && (
                <p className="text-xs text-destructive">
                  {t('settings.duplicateCode', { name: editDuplicate.name })}
                </p>
              )}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="editLangUrl" className="text-base font-medium">{t('settings.dictionaryUrl')}</Label>
              <Input
                id="editLangUrl"
                placeholder={t('settings.dictionaryUrlPlaceholder')}
                value={editForm.url}
                onChange={(e) => setEditForm({ ...editForm, url: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">{t('settings.dictionaryUrlHelp')}</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLangToEdit(null)}>{t('common.cancel')}</Button>
            <Button onClick={handleEditLanguage} disabled={!editForm.name.trim() || !!editDuplicate}>{t('common.save')}</Button>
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
              {t('settings.deleteLanguageTitle', { name: langToDelete?.name })}
            </DialogTitle>
            <DialogDescription className="text-base">
              {langTextCount > 0 || langWordCount > 0
                ? t('settings.deleteLanguageBody', { name: langToDelete?.name })
                : t('settings.deleteLanguageBodyEmpty', { name: langToDelete?.name })}
            </DialogDescription>
          </DialogHeader>
          {(langTextCount > 0 || langWordCount > 0) && (
            <ul className="text-sm text-muted-foreground space-y-1 pl-1">
              {langTextCount > 0 && (
                <li>• {t('settings.textCount', { count: langTextCount })}</li>
              )}
              {langWordCount > 0 && (
                <li>• {t('settings.wordCount', { count: langWordCount })}</li>
              )}
            </ul>
          )}
          <DialogFooter>
            <Button variant="outline" autoFocus onClick={() => setLangToDelete(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="destructive" className="gap-2" onClick={confirmDeleteLanguage}>
              <Trash2 className="h-4 w-4" />
              {t('settings.deleteLanguageButton')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageLayout>
  );
}
