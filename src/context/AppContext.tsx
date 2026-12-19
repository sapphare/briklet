import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { AppState, TextContent, WordAnnotation, LanguageConfig, AppSettings, BookChapter, ViewPreferences, GamificationState } from '../types';
import { defaultViewPreferences, normalizeViewPreferences } from '../lib/preferences';
import { chunkChapters, chunkPlainText, MAX_CHAPTER_CHARS } from '../lib/books';
import { loadState, saveState, isDesktop, loadStateBundle, saveStateChecked } from '../lib/storage';
import { mergeExternalState, saveWithExternalMerge } from '../lib/externalSync';
import { CURRENT_SCHEMA_VERSION, DEFAULT_AI_SETTINGS, migrateState, normalizeAiSettings, normalizeReviewSettings } from '../lib/migrations';
import {
  applyActivity,
  createDefaultGamification,
  diffGamificationNotifications,
  emitGamificationNotifications,
  resetGoalsIfNeeded,
} from '../lib/gamification';
import { applySaveWord, applySaveEncounteredForm, applyDetachEncounteredForm, applyDeleteWord, WORD_MAX_CHARS, USAGE_CONTEXT_MAX_CHARS, type SaveWordAnnotation } from '../lib/vocab';
import { applyReviewEdit, type ReviewEditFailure, type ReviewEditPatch } from '../lib/reviewEdit';
import { isForbiddenKey } from '../lib/fold';
import { applyUpdateLanguage, deriveLanguageId, LanguageChanges } from '../lib/languages';
import { DEFAULT_ATMOSPHERE_SETTINGS, normalizeAtmosphereSettings } from '../lib/atmosphere';
import { sampleTexts } from '../lib/sampleTexts';
import { isNativeAndroid } from '../lib/platform';
import { reconcileHydratedState, settingsStamp } from '../lib/persistMerge';
import { deriveReadingState, mergeReadingProgress, textTotalChars, toGlobalOffset } from '../lib/readingProgress';
import { clearAllAiSessions } from '../components/BrikkyChatDialog';
import { deleteAiKey } from '../lib/ai/secureKey';
import { BACKUP_STORAGE_KEY, shouldSkipDesktopFlush } from '../lib/backup';

interface AppContextType extends AppState {
  /** Adds a text and returns its generated id, so a caller can open the
      reader immediately (AI Story "Save and read", §22). Existing callers
      that ignore the value keep compiling and behaving as before. */
  addText: (text: Omit<TextContent, 'id' | 'createdAt' | 'updatedAt'>) => string;
  updateText: (id: string, text: Partial<TextContent>) => void;
  deleteText: (id: string, options?: { cascadeVocab?: boolean }) => void;
  /** Save a word annotation. `options.trackActivity: false` updates the entry
      WITHOUT gamification (used by Review, where the SRS/status write is a
      system update rather than a user annotation). */
  saveWord: (word: string, language: string, annotation: Partial<WordAnnotation>, options?: { trackActivity?: boolean }) => void;
  /** Exact-restore ONE vocabulary entry (Review undo): replaces the entry
      wholesale — fields absent in `entry` stay absent, no partial merge,
      no gamification/activity side effects. `undefined` removes the entry.
      With `target`, any entry holding the same id+language under a different
      (renamed) key is removed first so Back never leaves a duplicate. */
  restoreWordSnapshot: (key: string, entry: WordAnnotation | undefined, target?: { entryId: string; language: string }) => void;
  /** Dedicated in-session Review card edit: atomic narrow update of word /
      translation / usageContext only, located by id+language, safe re-key on
      rename, collision/validation rejection; no gamification side effects. */
  updateReviewCard: (
    target: { id: string; language: string },
    patch: ReviewEditPatch,
  ) => { ok: true; entry: WordAnnotation; key: string } | { ok: false; reason: ReviewEditFailure };
  /** BRK-04 encountered-form save: attach to the lemma entry (default,
      records the surface form, no child card) or explicitly also save a
      linked separate word-form card. */
  saveEncounteredForm: (encountered: string, lemma: string, language: string, annotation: SaveWordAnnotation, options?: { separateCard?: boolean; trackActivity?: boolean; previousParentId?: string }) => void;
  detachEncounteredForm: (form: string, language: string, parentId?: string) => void;
  deleteWord: (word: string, language: string) => void;
  updateSettings: (settings: Partial<AppSettings>) => void;
  /** Persist a per-screen list filter selection (Library language, completion,
      Vocabulary language/status, Review language/status, Stats language). */
  updatePreferences: (preferences: Partial<ViewPreferences>) => void;
  saveReadingProgress: (textId: string, chapterIndex: number, scrollTop: number, pageIndex?: number, anchor?: number, meta?: { reachedGlobalOffset?: number; totalChars?: number; userNavigated?: boolean; canAutoComplete?: boolean }) => void;
  /** Mark a text as opened NOW (recency for Home Recently Opened / Continue
      Reading) without moving its saved position. Creates a zero entry for a
      first-ever open so an unchanged 0% open still counts as opened. */
  touchReadingProgress: (textId: string, chapterIndex: number) => void;
  /** Explicitly complete a text ("Mark as read") — the manual completion
      path for short texts that fit one viewport and never scroll. */
  markTextAsRead: (textId: string) => void;
  /** Remove a text's reading entry entirely (back to Not started / 0%). */
  resetReadingProgress: (textId: string) => void;
  addLanguage: (name: string, dictionaryUrlTemplate?: string, code?: string) => void;
  updateLanguage: (id: string, changes: LanguageChanges) => void;
  deleteLanguage: (id: string) => void;
  /** Apply a pure transformation to the gamification state (used by every
      activity hook and by the Settings gamification panel). */
  updateGamification: (updater: (prev: GamificationState) => GamificationState) => void;
  importState: (state: AppState) => Promise<void>;
  resetData: () => Promise<void>;
  flushNow: () => Promise<void>;
  /** Persisted "home base" language — used as the default for new texts,
      new vocabulary entries and new reading sessions. Stored in settings so
      it survives restarts and is independent of per-screen list filters. */
  homeLanguage: string;
  setHomeLanguage: (id: string) => void;
}

const defaultLanguages: LanguageConfig[] = [
  { id: 'en', name: 'English', dictionaryUrlTemplate: 'https://www.merriam-webster.com/dictionary/{word}' },
  { id: 'es', name: 'Spanish', dictionaryUrlTemplate: 'https://www.spanishdict.com/translate/{word}' },
  { id: 'fr', name: 'French', dictionaryUrlTemplate: 'https://www.wordreference.com/enfr/{word}' },
  { id: 'de', name: 'German', dictionaryUrlTemplate: 'https://www.dict.cc/?s={word}' },
  { id: 'ru', name: 'Russian', dictionaryUrlTemplate: 'https://en.openrussian.org/ru/{word}' },
  { id: 'fa', name: 'Persian', dictionaryUrlTemplate: 'https://abadis.ir/fa-to-en/?word={word}' },
  { id: 'ar', name: 'Arabic', dictionaryUrlTemplate: 'https://www.almaany.com/en/dict/ar-en/{word}/' },
  { id: 'it', name: 'Italian', dictionaryUrlTemplate: 'https://www.wordreference.com/enit/{word}' },
];

const defaultSettings: AppSettings = {
  uiLocale: 'en',
  ai: DEFAULT_AI_SETTINGS,
  fontSize: 18,
  // Fresh installs: Android starts at the tighter 1.5 reading rhythm; web/
  // desktop/iOS keep 1.6. Saved settings always win over this default
  // (normalizeState spreads the stored value last), so an explicit user
  // preference — or a state saved before this default existed — is preserved.
  lineHeight: isNativeAndroid ? 1.5 : 1.6,
  useBookFont: true,
  readerMode: 'paged',
  doubleTapAction: 'ignore',
  ankiExportFields: {
    definition: true,
    imageUrl: true,
    tags: true,
    sourceText: true,
  },
  sidebarCollapsed: false,
  reviewPolicyByLanguage: {},
  atmosphere: { ...DEFAULT_ATMOSPHERE_SETTINGS },
};

const AppContext = createContext<AppContextType | undefined>(undefined);

/** Settings always travel with a recency stamp (see lib/persistMerge.ts). */
const stampedSettings = (settings: AppSettings) => ({ settings, settingsUpdatedAt: Date.now() });

const STORAGE_KEY = 'briklet_app_state';

// P2-2: stamped only when a durable import/reset could not reach IndexedDB
// and fell back to the localStorage mirror. While it matches the boot
// mirror's settingsUpdatedAt, the mirror is the sole copy of the new full
// state and wins hydration wholesale (see reconcileHydratedState). Cleared
// on every successful IndexedDB save.
const MIRROR_AUTHORITATIVE_KEY = 'briklet_mirror_authoritative_ts';

const readAuthoritativeMirrorStamp = (): number => {
  try {
    const raw = localStorage.getItem(MIRROR_AUTHORITATIVE_KEY);
    const stamp = raw ? Number(raw) : 0;
    return Number.isFinite(stamp) && stamp > 0 ? stamp : 0;
  } catch {
    return 0;
  }
};

const clearAuthoritativeMirrorFlag = (): void => {
  try { localStorage.removeItem(MIRROR_AUTHORITATIVE_KEY); } catch { /* best-effort */ }
};

const createDefaultState = (): AppState => ({
  // Current schema version — see src/lib/migrations.ts.
  schemaVersion: CURRENT_SCHEMA_VERSION,
  // Pre-installed samples (one short public-domain text per default language)
  // — see lib/sampleTexts.ts. Only fresh state gets them; imported backups
  // replace the whole texts array, and existing saved states keep their own.
  texts: sampleTexts.map(t => ({
    ...t,
    id: `sample-${t.language}`,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  })),
  vocabulary: {},
  languages: defaultLanguages,
  settings: defaultSettings,
  preferences: defaultViewPreferences,
  readingProgress: {},
  gamification: createDefaultGamification(),
});

/**
 * Normalize any loaded state (IndexedDB or legacy localStorage): re-chunk
 * oversized chapters (perf migration, idempotent), auto-chunk oversized
 * plain/pasted texts into chapters (so the reader never renders a whole
 * novel as one giant token stream), and default missing fields.
 */
const normalizeState = (raw: AppState): AppState => {
  const defaultGamification = createDefaultGamification();
  const gamification = raw.gamification ?? defaultGamification;
  const texts = Array.isArray(raw.texts)
    ? raw.texts.map((t: TextContent) => {
        if (Array.isArray(t.chapters) && t.chapters.length > 0) {
          try {
            const split = chunkChapters(t.chapters as BookChapter[]);
            return split.length === t.chapters.length ? t : { ...t, chapters: split };
          } catch {
            // Never let one malformed entry wipe the whole state.
            return t;
          }
        }
        // Pasted/plain text with no chapters: if it's novel-sized, chunk it
        // into bounded chapters (perf migration — the reader's token mode
        // would otherwise render 100k+ word spans at once).
        if (t.content && t.content.length > MAX_CHAPTER_CHARS && t.format !== 'epub' && t.format !== 'fb2') {
          try {
            return { ...t, chapters: chunkPlainText(t.content, t.title) };
          } catch {
            return t;
          }
        }
        return t;
      })
    : raw.texts;
  return {
    ...raw,
    texts,
    readingProgress: raw.readingProgress ?? {},
    gamification: {
      ...defaultGamification,
      ...gamification,
      streak: {
        ...defaultGamification.streak,
        ...gamification.streak,
        freezeAvailable: gamification.streak?.freezeAvailable ?? false,
      },
      settings: { ...defaultGamification.settings, ...gamification.settings },
    },
    // Merge so older saved states (missing newer settings) still get defaults
    // instead of silently falling back to falsy/undefined.
    // Backup import and boot normalization go through the same AI rule as the
    // v8 migration: a v7 backup with homeLanguage gets that target, not 'en'.
    // Review policies go through the shared v11 rule (legacy hideParentWords
    // → 'forms-only', valid entries preserved, legacy field stripped) —
    // backup import bypasses migrateState, so this boundary must map it too.
    settings: normalizeReviewSettings(
      {
        ...defaultSettings,
        ...raw.settings,
        ai: normalizeAiSettings(raw.settings.ai, raw.settings.homeLanguage),
        atmosphere: normalizeAtmosphereSettings(raw.settings?.atmosphere),
      },
      Array.isArray(raw.languages) ? raw.languages : defaultLanguages,
      raw.vocabulary && typeof raw.vocabulary === 'object'
        ? Object.values(raw.vocabulary).map(v => (v as WordAnnotation)?.language).filter((l): l is string => typeof l === 'string')
        : [],
    ),
    preferences: normalizeViewPreferences(raw.preferences, Array.isArray(raw.languages) ? raw.languages : undefined),
  };
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Boot fast from the localStorage mirror (instant first paint, keeps legacy
  // users' data working), then reconcile with IndexedDB — the source of truth.
  // F1 (bai14-persist-review): only a snapshot that really came from a readable
  // mirror may compete with IndexedDB settings by recency. Defaults must never
  // look "newer" than saved settings.
  const bootedFromMirrorRef = useRef(false);
  const [state, setState] = useState<AppState>(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(STORAGE_KEY);
    } catch (e) {
      // Storage access can be denied outright (blocked cookies, some private
      // modes): the read throws SecurityError. Boot from IndexedDB and never
      // treat the defaults as a user-authored snapshot.
      console.error('localStorage unavailable, booting from IndexedDB', e);
    }
    if (saved) {
      try {
        const migrated = migrateState(JSON.parse(saved));
        if (migrated) {
          bootedFromMirrorRef.current = true;
          return normalizeState(migrated);
        }
      } catch (e) {
        console.error('Failed to parse saved state', e);
      }
    }
    return createDefaultState();
  });

  // Latest state for the async hydration effect (avoids stale closures).
  const stateRef = useRef(state);
  stateRef.current = state;

  // Persistence is gated on hydration so the boot snapshot (or IDB data)
  // can't be clobbered by a premature write of the default state.
  const [hydrated, setHydrated] = useState(false);
  // Synchronous hydration flag for flushPersist: React state lags a render,
  // and a pagehide/beforeunload landing between the IDB read finishing and
  // the re-render must never flush the boot snapshot over stored data.
  const hydratedRef = useRef(false);
  // Bumped when a durable import/reset commits, so a still-pending hydration
  // read can tell its stored snapshot went stale and must not overwrite the
  // freshly imported/cleared state (P2-1).
  const durableEpochRef = useRef(0);
  const mirrorDisabledRef = useRef(false);
  const persistTimerRef = useRef<number | null>(null);

  // --- Batch C desktop live sync (desktop only; browser path unchanged) ---
  // diskRevisionRef always names the revision of the state last known to
  // match the file on disk; every desktop write is revision-checked, and
  // saves serialize through one promise chain so they can never overlap.
  const diskRevisionRef = useRef<string | null>(null);
  const savingRef = useRef<Promise<void> | null>(null);
  const durableInFlightRef = useRef(false);
  const desktopReadErrorRef = useRef(false);
  const delayMs = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms));

  // AppContext lives above ToastProvider: surface sync notices through a
  // window event the in-provider bridge in App.tsx renders as a toast.
  // Fixed locale keys only — never paths or error details.
  const toastExternalSync = useCallback((key: 'toasts.externalUpdate' | 'toasts.externalSyncPaused') => {
    try {
      window.dispatchEvent(new CustomEvent('briklet:external-sync-toast', { detail: { key } }));
    } catch { /* window gone */ }
  }, []);

  const normalizeExternalBundle = useCallback((raw: unknown): AppState | null => {
    try {
      const migrated = migrateState(raw);
      return migrated ? normalizeState(migrated) : null;
    } catch {
      return null;
    }
  }, []);

  // One revision-checked desktop save via the pure Batch C recovery ladder
  // (busy retry → conflict merge-retry → pause), unit-tested in
  // scripts/test-external-sync.mjs.
  const saveDesktopChecked = useCallback((toSave: AppState): Promise<boolean> => saveWithExternalMerge(toSave, {
    save: (state, revision) => saveStateChecked(state, revision),
    loadBundle: () => loadStateBundle<unknown>(),
    normalizeExternal: normalizeExternalBundle,
    getLocal: () => stateRef.current,
    applyMerged: (merged) => {
      stateRef.current = merged;
      setState(merged);
    },
    notifyPaused: () => toastExternalSync('toasts.externalSyncPaused'),
    notifyUpdated: () => toastExternalSync('toasts.externalUpdate'),
    delay: delayMs,
    getRevision: () => diskRevisionRef.current,
    setRevision: (revision) => { diskRevisionRef.current = revision; },
    isReadBlocked: () => desktopReadErrorRef.current,
  }), [normalizeExternalBundle, toastExternalSync]);

  // Serialize desktop saves: each queued run starts only after the previous
  // one settles; polls pause while the chain is non-empty.
  const enqueueDesktopSave = useCallback((toSave: AppState): Promise<void> => {
    const run = () => saveDesktopChecked(toSave);
    const chained: Promise<void> = (savingRef.current ?? Promise.resolve()).then(run, run).then(() => undefined);
    savingRef.current = chained;
    void chained.then(
      () => { if (savingRef.current === chained) savingRef.current = null; },
      () => { if (savingRef.current === chained) savingRef.current = null; },
    );
    return chained;
  }, [saveDesktopChecked]);

  // One external-change check (poll tick / focus / visible). Revision-equal
  // or unreadable bundles are no-ops; a moved revision merges external
  // texts/vocabulary into local state (local desktop-owned fields win) and
  // persists cleanly when the merge differs from the file on disk.
  const checkExternalNow = useCallback(async () => {
    if (!isDesktop() || savingRef.current || durableInFlightRef.current) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    const bundle = await loadStateBundle<unknown>();
    if (bundle.error) {
      desktopReadErrorRef.current = true;
      return;
    }
    desktopReadErrorRef.current = false;
    if (!bundle.state || bundle.revision === diskRevisionRef.current) return;
    const external = normalizeExternalBundle(bundle.state);
    if (!external) return;
    const flushPending = persistTimerRef.current !== null;
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    const merged = mergeExternalState(stateRef.current, external);
    diskRevisionRef.current = bundle.revision;
    if (merged.appliedExternal || flushPending) {
      stateRef.current = merged.state;
      setState(merged.state);
      if (merged.appliedExternal) toastExternalSync('toasts.externalUpdate');
    }
    if (flushPending || JSON.stringify(merged.state) !== JSON.stringify(external)) {
      await enqueueDesktopSave(merged.state);
    }
  }, [enqueueDesktopSave, normalizeExternalBundle, toastExternalSync]);

  // Hydrate: IndexedDB wins when present; otherwise migrate the boot snapshot
  // (legacy localStorage or defaults) up into IndexedDB.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const startEpoch = durableEpochRef.current;
        let stored: unknown;
        if (isDesktop()) {
          // Batch C: hydrate from the revision-tracked bundle. An errored
          // bundle (unreadable/unsafe disk state) keeps the boot snapshot
          // in memory and must never be written back over the file.
          const bundle = await loadStateBundle<unknown>();
          if (bundle.error) {
            desktopReadErrorRef.current = true;
            return;
          }
          desktopReadErrorRef.current = false;
          diskRevisionRef.current = bundle.revision;
          stored = bundle.state ?? undefined;
        } else {
          stored = await loadState<unknown>();
        }
        // An import/reset that committed while the read was in flight wins:
        // applying this older stored snapshot would undo it (P2-1).
        if (cancelled || durableEpochRef.current !== startEpoch) return;
        const migrated = stored ? migrateState(stored) : null;
        if (migrated) {
          const idbState = normalizeState(migrated);
          // Rapid-exit races (data13 #3) reconciled in one place
          // (lib/persistMerge): ordinarily the mirror's newer settings and
          // per-text newest readingProgress merge over IndexedDB; after a
          // mirror-fallback import/reset (P2-2) the stamped mirror is the
          // sole copy of the new full state and wins wholesale. F1: only a
          // genuinely readable mirror is a user snapshot — with no mirror,
          // IndexedDB wins untouched and boot defaults (no recency) can
          // never overwrite saved settings.
          const reconciled = reconcileHydratedState(idbState, stateRef.current, {
            bootedFromMirror: bootedFromMirrorRef.current,
            mirrorAuthoritativeStamp: readAuthoritativeMirrorStamp(),
          });
          // Sync the ref BEFORE setState renders: when the finally block
          // opens the flush guard, stateRef must already hold the hydrated
          // state, never the boot snapshot (P2-1).
          stateRef.current = reconciled.state;
          setState(reconciled.state);
          if (reconciled.convergeIdb) {
            if (isDesktop()) {
              void enqueueDesktopSave(reconciled.state).catch(() => undefined);
            } else {
              saveState(reconciled.state).then(() => clearAuthoritativeMirrorFlag()).catch(() => {
                // Best-effort convergence; the synchronous mirror still holds
                // the winning state and will be reconciled again on next boot.
              });
            }
          } else {
            // IndexedDB is authoritative: any mirror-fallback flag is stale.
            clearAuthoritativeMirrorFlag();
          }
        } else if (!stored) {
          // First run under IndexedDB: persist whatever we booted with.
          // (Desktop errored bundles returned above, so disk is never
          // clobbered by this boot snapshot.)
          if (isDesktop()) {
            await enqueueDesktopSave(stateRef.current);
          } else {
            await saveState(stateRef.current);
            clearAuthoritativeMirrorFlag();
          }
        }
      } catch (e) {
        // IDB unavailable (private mode etc.) — localStorage mirror remains the store.
        console.error('IndexedDB unavailable, using localStorage', e);
      } finally {
        if (!cancelled) {
          hydratedRef.current = true;
          setHydrated(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced persist: serializing the WHOLE state (all books, chapters,
  // images, fonts) to IndexedDB + localStorage on EVERY state change froze
  // reading — a page turn, a scroll save, or an annotation save each wrote
  // megabytes of JSON on the main thread. Now writes coalesce into one pass
  // ~1s after the last change, with a flush on tab close/hide so nothing is
  // lost when the user navigates away quickly. First write is immediate (the
  // hydration path), subsequent ones debounced.
  const flushPersist = useCallback(() => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    // Pre-hydration guard (DATA-01): pagehide/beforeunload/visibilitychange
    // before the IDB hydration finishes must never overwrite stored data
    // with the boot snapshot/defaults.
    if (!hydratedRef.current) return;
    const desktop = isDesktop();
    // F-6 (C-G04): an explicit import/reset durable write owns the disk while
    // in flight; flushing the pre-commit snapshot here could briefly overwrite
    // it with the new revision.
    if (shouldSkipDesktopFlush(desktop, durableInFlightRef.current)) return;
    const latest = stateRef.current;
    if (desktop) {
      // Batch C: serialized revision-checked save (conflict merge inside).
      void enqueueDesktopSave(latest);
    } else {
      saveState(latest).then(() => clearAuthoritativeMirrorFlag()).catch(() => {
        // IDB write failed — fall back to the mirror so nothing is lost.
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(latest));
        } catch (e) {
          console.error('Failed to persist state', e);
        }
      });
    }
    if (!mirrorDisabledRef.current) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(latest));
      } catch {
        mirrorDisabledRef.current = true;
      }
    }
  }, []);

  // Immediate, awaited write of the latest state. Used before switching the
  // desktop data folder so the copy Python makes is guaranteed current
  // (normal persistence is debounced by up to 500 ms).
  const flushNow = useCallback(async () => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    const desktop = isDesktop();
    // F-6 (C-G04): mirror flushPersist's durable-write gate so an awaited
    // flush can never enqueue a stale snapshot behind an import/reset.
    if (shouldSkipDesktopFlush(desktop, durableInFlightRef.current)) return;
    const latest = stateRef.current;
    try {
      if (desktop) {
        await enqueueDesktopSave(latest);
      } else {
        await saveState(latest);
        clearAuthoritativeMirrorFlag();
      }
    } catch (e) {
      console.error('Failed to persist state', e);
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(latest));
    } catch {
      mirrorDisabledRef.current = true;
    }
  }, []);

  // Schedule a write after the current burst of changes settles (500ms — short
  // enough to not lose more than half a second of progress, long enough to
  // coalesce rapid page turns / scroll saves / annotation taps).
  useEffect(() => {
    if (!hydrated) return;
    if (persistTimerRef.current !== null) window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = window.setTimeout(flushPersist, 500);
    return () => {
      if (persistTimerRef.current !== null) window.clearTimeout(persistTimerRef.current);
    };
  }, [state, hydrated, flushPersist]);

  // Never lose the last change: flush when the tab is hidden, closing, or
  // navigating away (pagehide is the most reliable teardown event — it fires
  // on mobile app switches and bfcache entries too; debounce alone would wait
  // up to 500ms and could drop the final state). IDB writes fired here are
  // best-effort; the localStorage mirror (when enabled) is the synchronous
  // safety net.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushPersist();
    };
    window.addEventListener('pagehide', flushPersist);
    window.addEventListener('beforeunload', flushPersist);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flushPersist);
      window.removeEventListener('beforeunload', flushPersist);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [flushPersist]);

  // Batch C live desktop visibility: poll the on-disk revision every 1500ms
  // while visible (and immediately on focus/becoming visible) so external
  // (MCP) writes appear in the open app within ~1.5s. Skips while a save or
  // durable import/reset is in flight; cleaned up on unmount.
  useEffect(() => {
    if (!hydrated || !isDesktop()) return;
    const check = () => { void checkExternalNow(); };
    const timer = window.setInterval(check, 1500);
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', check);
    };
  }, [hydrated, checkExternalNow]);

  const addText = (text: Omit<TextContent, 'id' | 'createdAt' | 'updatedAt'>) => {
    const newText: TextContent = {
      ...text,
      id: uuidv4(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    setState(prev => ({ ...prev, texts: [newText, ...prev.texts] }));
    return newText.id;
  };

  const updateText = (id: string, text: Partial<TextContent>) => {
    setState(prev => ({
      ...prev,
      texts: prev.texts.map(t => t.id === id ? { ...t, ...text, updatedAt: Date.now() } : t),
    }));
  };

  const deleteText = (id: string, options?: { cascadeVocab?: boolean }) => {
    setState(prev => ({
      ...prev,
      texts: prev.texts.filter(t => t.id !== id),
      // Optional cascade: also drop word annotations that were created from this text
      vocabulary: options?.cascadeVocab
        ? Object.fromEntries(
            Object.entries<WordAnnotation>(prev.vocabulary).filter(
              ([, v]) => v.sourceTextId !== id,
            ),
          )
        : prev.vocabulary,
    }));
  };

  /** Single funnel for every gamification write: computes the next snapshot,
      commits it, then emits milestone notifications for the toast layer. */
  const updateGamification = useCallback((updater: (prev: GamificationState) => GamificationState) => {
    const prev = stateRef.current;
    const nextGamification = updater(prev.gamification);
    if (nextGamification === prev.gamification) return;
    const next = { ...prev, gamification: nextGamification };
    // Keep the ref current so back-to-back calls in one tick see each other.
    stateRef.current = next;
    setState(next);
    emitGamificationNotifications(diffGamificationNotifications(prev.gamification, nextGamification));
  }, []);

  // Boundary guards for every vocabulary write (Gate A-G04): hard length
  // caps and prototype-key rejection, enforced here as well as in the pure
  // helpers so no caller can bypass them.
  const guardSaveWordInput = (word: string, language: string, annotation: SaveWordAnnotation) => {
    const cleanWord = (word ?? '').trim().slice(0, WORD_MAX_CHARS);
    const lang = (language ?? '').trim();
    if (!cleanWord || !lang || isForbiddenKey(cleanWord) || isForbiddenKey(lang)) return null;
    const capped: SaveWordAnnotation = { ...annotation };
    if (typeof capped.usageContext === 'string') {
      capped.usageContext = capped.usageContext.slice(0, USAGE_CONTEXT_MAX_CHARS);
    }
    if (typeof capped.parentWord === 'string' && isForbiddenKey(capped.parentWord)) {
      capped.parentWord = '';
    }
    return { word: cleanWord, language: lang, annotation: capped };
  };

  const commitVocabulary = (
    nextVocabulary: AppState['vocabulary'],
    isNew: boolean,
    options?: { trackActivity?: boolean },
  ) => {
    const prev = stateRef.current;
    // A new word earns more XP and counts toward the "words learned" goal; an
    // edit to an existing word is an annotation. Achievement checks see the
    // NEXT vocabulary so "first word" / count milestones unlock immediately.
    const appContext = { vocabulary: nextVocabulary, texts: prev.texts };
    const nextGamification = options?.trackActivity === false
      ? prev.gamification
      : applyActivity(prev.gamification, appContext, isNew
        ? {
            xp: { amount: 5, source: 'add_word', description: 'gamification.xp.addWord' },
            goal: { type: 'words_learned', increment: 1 },
            streak: 'add_word',
          }
        : {
            xp: { amount: 3, source: 'annotate', description: 'gamification.xp.annotate' },
            streak: 'annotate',
          });

    const next = { ...prev, vocabulary: nextVocabulary, gamification: nextGamification };
    stateRef.current = next;
    setState(next);
    if (nextGamification !== prev.gamification) {
      emitGamificationNotifications(diffGamificationNotifications(prev.gamification, nextGamification));
    }
  };

  const saveWord = (word: string, language: string, annotation: Partial<WordAnnotation>, options?: { trackActivity?: boolean }) => {
    const guarded = guardSaveWordInput(word, language, annotation);
    if (!guarded) return;
    const prev = stateRef.current;
    const key = `${guarded.word.toLowerCase()}_${guarded.language}`;
    const isNew = !prev.vocabulary[key];
    const nextVocabulary = applySaveWord(prev.vocabulary, guarded.word, guarded.language, guarded.annotation);
    commitVocabulary(nextVocabulary, isNew, options);
  };

  // Review in-session edit: one dedicated narrow updater for word /
  // translation / usageContext. Locates the entry by id+language, re-keys
  // safely on rename, rejects empty/forbidden/overlong/colliding edits, and
  // writes state directly — never saveWord/commitVocabulary/applyActivity, so
  // XP, streak, goals and achievements are untouched. Returns the updated
  // entry so ReviewView can sync its deck snapshot by id.
  const updateReviewCard = (
    target: { id: string; language: string },
    patch: ReviewEditPatch,
  ): { ok: true; entry: WordAnnotation; key: string } | { ok: false; reason: ReviewEditFailure } => {
    const prev = stateRef.current;
    const result = applyReviewEdit(prev.vocabulary, target, patch, Date.now());
    if (!result.ok) return result;
    const next = { ...prev, vocabulary: result.vocabulary };
    stateRef.current = next;
    setState(next);
    return { ok: true, entry: result.entry, key: result.key };
  };

  // Review undo only: put the EXACT pre-grade entry back (or remove the key
  // when the word had no entry before grading). Deliberately bypasses
  // saveWord/commitVocabulary — no merge (graded SRS fields must not linger
  // when they were previously absent) and no gamification side effects.
  // With `target`, a renamed entry (same id+language at another key) is
  // removed first, so restoring an old snapshot never leaves a duplicate.
  const restoreWordSnapshot = (
    key: string,
    entry: WordAnnotation | undefined,
    target?: { entryId: string; language: string },
  ) => {
    const prev = stateRef.current;
    const nextVocabulary = { ...prev.vocabulary };
    if (target) {
      for (const existingKey of Object.keys(nextVocabulary)) {
        if (existingKey === key) continue;
        const existing = nextVocabulary[existingKey];
        if (existing && existing.id === target.entryId && existing.language === target.language) {
          delete nextVocabulary[existingKey];
        }
      }
    }
    if (entry === undefined) {
      delete nextVocabulary[key];
    } else {
      nextVocabulary[key] = entry;
    }
    const next = { ...prev, vocabulary: nextVocabulary };
    stateRef.current = next;
    setState(next);
  };

  const saveEncounteredForm = (
    encountered: string,
    lemma: string,
    language: string,
    annotation: SaveWordAnnotation,
    options?: { separateCard?: boolean; trackActivity?: boolean; previousParentId?: string },
  ) => {
    const guarded = guardSaveWordInput(encountered, language, annotation);
    if (!guarded) return;
    const cleanLemma = (lemma ?? '').trim().slice(0, WORD_MAX_CHARS);
    if (cleanLemma && isForbiddenKey(cleanLemma)) return;
    const prev = stateRef.current;
    const result = applySaveEncounteredForm(
      prev.vocabulary,
      guarded.word,
      cleanLemma,
      guarded.language,
      guarded.annotation,
      { separateCard: options?.separateCard === true, previousParentId: options?.previousParentId },
    );
    const isNew = !prev.vocabulary[result.savedKey];
    commitVocabulary(result.vocabulary, isNew, options);
  };

  const detachEncounteredForm = (form: string, language: string, parentId?: string) => {
    const cleanForm = (form ?? '').trim();
    const lang = (language ?? '').trim();
    if (!cleanForm || !lang || isForbiddenKey(cleanForm) || isForbiddenKey(lang)) return;
    const nextVocabulary = applyDetachEncounteredForm(stateRef.current.vocabulary, cleanForm, lang, parentId);
    commitVocabulary(nextVocabulary, false, { trackActivity: false });
  };

  const deleteWord = (word: string, language: string) => {
    setState(prev => ({
      ...prev,
      vocabulary: applyDeleteWord(prev.vocabulary, word, language),
    }));
  };

  const updateSettings = (settings: Partial<AppSettings>) => {
    setState(prev => {
      const patch: Partial<AppSettings> & Record<string, unknown> = { ...settings };
      // The retired legacy switch must never write back into v11 settings.
      delete patch.hideParentWords;
      const nextSettings: AppSettings = { ...prev.settings, ...patch } as AppSettings;
      if (patch.reviewPolicyByLanguage !== undefined) {
        const incoming = patch.reviewPolicyByLanguage;
        const sanitized: Record<string, AppSettings['reviewPolicyByLanguage'][string]> = {
          ...(prev.settings.reviewPolicyByLanguage ?? {}),
        };
        if (incoming && typeof incoming === 'object' && !Array.isArray(incoming)) {
          for (const [language, policy] of Object.entries(incoming as Record<string, unknown>)) {
            if (!language || isForbiddenKey(language)) continue;
            if (policy === 'parents-only' || policy === 'forms-only' || policy === 'both') {
              sanitized[language] = policy;
            }
          }
        }
        nextSettings.reviewPolicyByLanguage = sanitized;
      }
      return { ...prev, ...stampedSettings(nextSettings) };
    });
  };

  const updatePreferences = (preferences: Partial<ViewPreferences>) => {
    setState(prev => {
      // Strict validation at the context boundary (Gate A-G12): review
      // filters are whitelisted/coerced exactly as on load, and
      // prototype-pollution keys in the patch are stripped.
      const merged = normalizeViewPreferences(
        { ...prev.preferences, ...preferences },
        prev.languages,
      );
      return { ...prev, preferences: merged };
    });
  };

  const saveReadingProgress = (textId: string, chapterIndex: number, scrollTop: number, pageIndex?: number, anchor?: number, meta?: { reachedGlobalOffset?: number; totalChars?: number; userNavigated?: boolean; canAutoComplete?: boolean }) => {
    setState(prev => {
      const last = prev.readingProgress[textId];
      const text = prev.texts.find(t => t.id === textId);
      // Readers pass the furthest offset they can see plus the document
      // size; fall back to measuring the text itself for older callers.
      const totalChars = meta?.totalChars ?? (text ? textTotalChars(text) : 0);
      // Legacy seeding (P1-1): a pre-M10 entry (no explicit status /
      // progressPercent / furthestAnchor) must keep the progress it
      // derived to before this save — seed those fields from
      // deriveReadingState + the global resume offset before merging, so
      // a non-navigation paged open or a backward scroll can never
      // downgrade it below its pre-upgrade percent.
      let seededLast = last;
      if (last && text && last.status === undefined) {
        const derived = deriveReadingState(last, text);
        const textTotal = textTotalChars(text);
        const globalBaseline = text.chapters && text.chapters.length > 0
          ? toGlobalOffset(text, last.chapterIndex ?? 0, last.anchor ?? 0)
          : (last.anchor ?? 0);
        seededLast = {
          ...last,
          status: derived.status,
          progressPercent: Math.max(last.progressPercent ?? 0, derived.progressPercent),
          furthestAnchor: Math.max(
            last.furthestAnchor ?? 0,
            globalBaseline,
            derived.progressPercent > 0 && textTotal > 0
              ? Math.round((derived.progressPercent / 100) * textTotal) : 0,
          ),
        };
      }
      const merged = mergeReadingProgress(seededLast, {
        chapterIndex,
        scrollTop,
        pageIndex,
        anchor,
        reachedGlobalOffset: meta?.reachedGlobalOffset,
        totalChars,
        userNavigated: meta?.userNavigated,
        canAutoComplete: meta?.canAutoComplete,
        text,
      });
      // Skip writes when nothing meaningful moved — every save serializes
      // the WHOLE state (big books = MBs) to localStorage, so avoid it
      // during continuous scrolling. The furthest/status fields are part
      // of "meaningful": a save that only advances progress must land.
      if (
        last &&
        last.chapterIndex === merged.chapterIndex &&
        last.pageIndex === merged.pageIndex &&
        last.anchor === merged.anchor &&
        last.furthestAnchor === merged.furthestAnchor &&
        last.progressPercent === merged.progressPercent &&
        last.status === merged.status &&
        Math.abs(last.scrollTop - scrollTop) < 50
      ) {
        return prev;
      }
      return {
        ...prev,
        readingProgress: {
          ...prev.readingProgress,
          [textId]: merged,
        },
      };
    });
  };

  // Open-recency touch (data13 #3): opening/reopening a text stamps
  // updatedAt immediately, even if the reader never scrolls and the position
  // never changes (saveReadingProgress dedupes unchanged positions, and the
  // chaptered leave-save is dirty-gated — both used to leave an unchanged
  // open invisible to Home). An existing entry keeps its exact position and
  // progress; a first-ever open gets a zero 'not-started' entry at the given
  // chapter (-1 flat) so merely opening — even a 1-viewport short text —
  // never looks in-progress or completed.
  const touchReadingProgress = (textId: string, chapterIndex: number) => {
    setState(prev => {
      const last = prev.readingProgress[textId];
      const now = Date.now();
      return {
        ...prev,
        readingProgress: {
          ...prev.readingProgress,
          [textId]: last
            ? { ...last, updatedAt: now }
            : {
                chapterIndex,
                scrollTop: 0,
                pageIndex: chapterIndex >= 0 ? 0 : undefined,
                anchor: 0,
                furthestAnchor: 0,
                progressPercent: 0,
                status: 'not-started' as const,
                updatedAt: now,
              },
        },
      };
    });
  };

  // Explicit completion ("Mark as read"): the manual path for short texts
  // that fit one viewport (they never auto-complete) — and a valid shortcut
  // for any text. The resume position is preserved; only the furthest
  // progress + status advance.
  const markTextAsRead = (textId: string) => {
    setState(prev => {
      const text = prev.texts.find(t => t.id === textId);
      if (!text) return prev;
      const last = prev.readingProgress[textId];
      const now = Date.now();
      const hasChapters = Boolean(text.chapters && text.chapters.length > 0);
      return {
        ...prev,
        readingProgress: {
          ...prev.readingProgress,
          [textId]: {
            chapterIndex: last?.chapterIndex ?? (hasChapters ? 0 : -1),
            scrollTop: last?.scrollTop ?? 0,
            pageIndex: last?.pageIndex ?? (hasChapters ? 0 : undefined),
            anchor: last?.anchor ?? 0,
            furthestAnchor: textTotalChars(text),
            progressPercent: 100,
            status: 'completed' as const,
            completedAt: last?.completedAt ?? now,
            updatedAt: now,
          },
        },
      };
    });
  };

  // Reset: drop the entry entirely so the Reader, Library, Home and
  // Continue Reading all show Not started / 0% again (until reopened).
  // Reader exit-saves after an in-reader reset are suppressed by the
  // readers themselves (see their reset guards) so nothing stale
  // resurrects the entry.
  const resetReadingProgress = (textId: string) => {
    setState(prev => {
      if (!(textId in prev.readingProgress)) return prev;
      const readingProgress = { ...prev.readingProgress };
      delete readingProgress[textId];
      return { ...prev, readingProgress };
    });
  };

  const addLanguage = (name: string, dictionaryUrlTemplate?: string, code?: string) => {
    // The short code (de, fr, en, ru, fa, ua …) becomes the language id —
    // vocabulary keys are `${word}_${language}` and every other module keys
    // off the id. Fall back to deriving one from the name.
    const id = deriveLanguageId(name, code);
    setState(prev => {
      // Duplicate-code guard (the dialog warns first; this is the safety net).
      if (prev.languages.some(l => l.id === id)) return prev;
      const newLang: LanguageConfig = { id, name, dictionaryUrlTemplate };
      // If this is the first time a language is added and no home language
      // has ever been chosen, default to it so new texts start in a real
      // language instead of the fallback 'en'.
      const nextHome = !prev.settings.homeLanguage && prev.languages.length === 0
        ? id
        : prev.settings.homeLanguage;
      return { ...prev, languages: [...prev.languages, newLang], ...stampedSettings({ ...prev.settings, homeLanguage: nextHome }) };
    });
  };

  const updateLanguage = (id: string, changes: LanguageChanges) => {
    setState(prev => {
      // Renaming the code re-keys the vocabulary + re-tags texts atomically;
      // returns null on collision (safety net — the dialog warns first).
      const next = applyUpdateLanguage(prev.languages, prev.texts, prev.vocabulary, id, changes);
      if (!next) return prev;
      // A code rename re-keys the language under a NEW id. If that language was
      // the "home base", move the pointer along with it — otherwise the stored
      // homeLanguage would dangle on an id that no longer exists, which left
      // the Settings switch showing a raw code (e.g. "de") and new entries
      // defaulting to a dead language. Mirrors applyUpdateLanguage's id logic.
      const existing = prev.languages.find(l => l.id === id);
      const newId = changes.code === undefined
        ? id
        : deriveLanguageId(changes.name.trim() || existing?.name || id, changes.code);
      const nextHome = prev.settings.homeLanguage === id ? newId : prev.settings.homeLanguage;
      return { ...prev, ...next, ...stampedSettings({ ...prev.settings, homeLanguage: nextHome }) };
    });
  };

  const deleteLanguage = (id: string) => {
    setState(prev => {
      const nextLanguages = prev.languages.filter(l => l.id !== id);
      // Cascade: texts and word annotations in that language become unusable without the language
      const nextTexts = prev.texts.filter(t => t.language !== id);
      const nextVocab = Object.fromEntries(
        Object.entries<WordAnnotation>(prev.vocabulary).filter(
          ([, v]) => v.language !== id,
        ),
      );
      // Keep homeLanguage healthy: if the deleted language was the home base,
      // fall back to the first remaining configured language (or 'en' as a
      // last-resort sentinel that still exists in the default set).
      const nextHome = prev.settings.homeLanguage && nextLanguages.some(l => l.id === prev.settings.homeLanguage)
        ? prev.settings.homeLanguage
        : nextLanguages[0]?.id ?? 'en';
      return {
        ...prev,
        languages: nextLanguages,
        texts: nextTexts,
        vocabulary: nextVocab,
        ...stampedSettings({ ...prev.settings, homeLanguage: nextHome }),
      };
    });
  };

  // Durable write for import/reset (DATA-02): cancel any pending debounced
  // persist, await IndexedDB commit, and only then may the caller commit
  // React state — a fast close/reload right after can never resurrect the
  // old library. Desktop (JSON file) failures throw as-is; on browser/
  // Android a localStorage-mirror fallback counts as durable, but if BOTH
  // backends fail the error propagates so callers keep the previous state.
  const persistStateDurably = async (nextState: AppState, options?: { clearing?: boolean }): Promise<void> => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    if (isDesktop()) {
      // Batch C: explicit import/reset is the newest intent and replaces the
      // whole file — refresh the disk revision and retry (≤2) on
      // conflict/busy WITHOUT merging external entries back. Await any
      // in-flight save first so the queue can never overwrite this write.
      durableInFlightRef.current = true;
      try {
        if (savingRef.current) {
          try { await savingRef.current; } catch { /* the retry loop below re-checks disk */ }
        }
        for (let attempt = 0; attempt < 3; attempt++) {
          const bundle = await loadStateBundle<unknown>();
          if (bundle.error) throw new Error('Desktop state could not be read safely');
          const res = await saveStateChecked(nextState, bundle.revision);
          if (res.ok) {
            diskRevisionRef.current = res.revision;
            desktopReadErrorRef.current = false;
            return;
          }
          if (attempt < 2 && 'busy' in res && res.busy) {
            await delayMs(250);
            continue;
          }
          if (attempt < 2 && 'conflict' in res && res.conflict) continue;
          throw new Error('Desktop state could not be saved');
        }
        throw new Error('Desktop state could not be saved');
      } finally {
        durableInFlightRef.current = false;
      }
    }
    const clearing = options?.clearing === true;
    // Durable full-state replacement (import/reset): always re-enable the
    // mirror before writing it — a previously disabled oversized mirror
    // must never survive behind as stale texts/settings/progress (P2-2).
    mirrorDisabledRef.current = false;
    try {
      await saveState(nextState);
    } catch (idbError) {
      // Mirror fallback: durable only because the mirror now holds the full
      // new state — stamp it authoritative so next boot's hydration takes
      // it wholesale instead of resurrecting stale IndexedDB fields.
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState));
        localStorage.setItem(MIRROR_AUTHORITATIVE_KEY, String(settingsStamp(nextState)));
      } catch {
        if (clearing) {
          try { localStorage.removeItem(STORAGE_KEY); } catch { /* best-effort */ }
        }
        throw idbError;
      }
      return;
    }
    // IndexedDB committed: a previous fallback flag is obsolete, and the
    // mirror sync is best-effort — if it cannot hold the new state, drop
    // the stale mirror entirely rather than let it leak on next boot.
    clearAuthoritativeMirrorFlag();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState));
    } catch {
      try { localStorage.removeItem(STORAGE_KEY); } catch { /* best-effort */ }
      if (!clearing) mirrorDisabledRef.current = true;
    }
  };

  const importState = async (state: AppState): Promise<void> => {
    const next = normalizeState({
      ...createDefaultState(),
      ...state,
      // Merge so older/partial backups don't leave required settings fields undefined
      settings: { ...defaultSettings, ...state.settings },
      preferences: normalizeViewPreferences(state.preferences, state.languages),
      // An import is a deliberate, newest intent: outrank any older mirror or
      // IDB record so a fast close right after importing cannot undo it.
      // Monotonic even if the device clock went backwards (P2-2).
      settingsUpdatedAt: Math.max(Date.now(), settingsStamp(stateRef.current) + 1),
    });
    // PRIV-03 defense-in-depth at the context boundary (SettingsView applies
    // the same consent rule): a backup can never enable AI on a device where
    // AI is currently off.
    const localAiEnabled = stateRef.current.settings.ai.enabled;
    next.settings.ai.enabled = localAiEnabled ? Boolean(next.settings.ai.enabled) : false;
    // Persist BEFORE committing React state: on failure the previous state
    // stays intact and the error propagates to the caller.
    await persistStateDurably(next);
    durableEpochRef.current += 1;
    stateRef.current = next;
    setState(next);
    clearAllAiSessions();
  };

  const resetData = async (): Promise<void> => {
    // Explicit stamp: a reset is a deliberate, newest intent and must outrank a
    // stale mirror/IDB settings record after a fast close. The defaults
    // themselves stay unstamped so a mirror-less boot can never masquerade as
    // a user change (F1).
    const next: AppState = {
      ...createDefaultState(),
      // Monotonic stamp, same rule as import (P2-2).
      settingsUpdatedAt: Math.max(Date.now(), settingsStamp(stateRef.current) + 1),
    };
    // DATA-02: stored AI keys go too. Deleted unconditionally BEFORE any
    // mutation (P2-3): reading a key can fail (decrypt/bridge error →
    // null) while the stored ciphertext remains, and every backend's
    // delete is idempotent — so never gate deletion on a successful read.
    // A failed delete still rejects with React state untouched rather than
    // claim a clear that left a key behind. Successful deletes notify
    // readiness listeners.
    for (const provider of ['openrouter', 'anthropic'] as const) {
      await deleteAiKey(provider);
    }
    await persistStateDurably(next, { clearing: true });
    durableEpochRef.current += 1;
    stateRef.current = next;
    setState(next);
    clearAllAiSessions();
    try { localStorage.removeItem(BACKUP_STORAGE_KEY); } catch { /* best-effort */ }
  };

  // Roll the daily (local midnight) and weekly (Monday) goals over on app
  // start — the state may have been left open across a boundary. Gated on
  // hydration so it never races the IndexedDB/backup load.
  useEffect(() => {
    if (!hydrated) return;
    const refresh = () => {
      const prev = stateRef.current;
      const nextGamification = resetGoalsIfNeeded(prev.gamification);
      if (nextGamification.goals.daily === prev.gamification.goals.daily &&
          nextGamification.goals.weekly === prev.gamification.goals.weekly) return;
      const next = { ...prev, gamification: nextGamification };
      stateRef.current = next;
      setState(next);
    };
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [hydrated]);

  const { settings, languages } = state;

  // The stored home language can outlive its target (renamed code or an id
  // that no longer exists in an imported/legacy state). Validate it here so no
  // consumer ever sees a dead id — the switch, new texts, and new vocabulary
  // entries all fall back to the first configured language instead.
  const homeLanguage = settings.homeLanguage && languages.some(l => l.id === settings.homeLanguage)
    ? settings.homeLanguage
    : languages[0]?.id ?? 'en';

  return (
    <AppContext.Provider value={{
      ...state,
      addText,
      updateText,
      deleteText,
      saveWord,
      restoreWordSnapshot,
      updateReviewCard,
      saveEncounteredForm,
      detachEncounteredForm,
      deleteWord,
      updateSettings,
      updatePreferences,
      saveReadingProgress,
      touchReadingProgress,
      markTextAsRead,
      resetReadingProgress,
      addLanguage,
      updateLanguage,
      deleteLanguage,
      importState,
      resetData,
      flushNow,
      updateGamification,
      homeLanguage,
      setHomeLanguage: (id: string) => {
        setState(prev => ({
          ...prev,
          ...stampedSettings({ ...prev.settings, homeLanguage: id }),
        }));
      },
    }}>
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used within an AppProvider');
  return context;
};
