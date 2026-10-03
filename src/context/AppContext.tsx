import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { AppState, TextContent, WordAnnotation, LanguageConfig, AppSettings, BookChapter, ViewPreferences } from '../types';
import { defaultViewPreferences, normalizeViewPreferences } from '../lib/preferences';
import { chunkChapters, chunkPlainText, MAX_CHAPTER_CHARS } from '../lib/books';
import { loadState, saveState } from '../lib/storage';
import { CURRENT_SCHEMA_VERSION, migrateState } from '../lib/migrations';
import { applySaveWord, applyDeleteWord } from '../lib/vocab';
import { applyUpdateLanguage, deriveLanguageId, LanguageChanges } from '../lib/languages';
import { sampleTexts } from '../lib/sampleTexts';

interface AppContextType extends AppState {
  addText: (text: Omit<TextContent, 'id' | 'createdAt' | 'updatedAt'>) => void;
  updateText: (id: string, text: Partial<TextContent>) => void;
  deleteText: (id: string, options?: { cascadeVocab?: boolean }) => void;
  saveWord: (word: string, language: string, annotation: Partial<WordAnnotation>) => void;
  deleteWord: (word: string, language: string) => void;
  updateSettings: (settings: Partial<AppSettings>) => void;
  /** Persist a per-screen list filter selection (Library language, completion,
      Vocabulary language/status, Review language/status, Stats language). */
  updatePreferences: (preferences: Partial<ViewPreferences>) => void;
  saveReadingProgress: (textId: string, chapterIndex: number, scrollTop: number, pageIndex?: number, anchor?: number) => void;
  addLanguage: (name: string, dictionaryUrlTemplate?: string, code?: string) => void;
  updateLanguage: (id: string, changes: LanguageChanges) => void;
  deleteLanguage: (id: string) => void;
  importState: (state: AppState) => void;
  resetData: () => void;
  flushNow: () => Promise<void>;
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
  fontSize: 18,
  lineHeight: 1.6,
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
  hideParentWords: false,
};

const AppContext = createContext<AppContextType | undefined>(undefined);

const STORAGE_KEY = 'briklet_app_state';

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
});

/**
 * Normalize any loaded state (IndexedDB or legacy localStorage): re-chunk
 * oversized chapters (perf migration, idempotent), auto-chunk oversized
 * plain/pasted texts into chapters (so the reader never renders a whole
 * novel as one giant token stream), and default missing fields.
 */
const normalizeState = (raw: AppState): AppState => {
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
    // Merge so older saved states (missing newer settings) still get defaults
    // instead of silently falling back to falsy/undefined.
    settings: { ...defaultSettings, ...raw.settings },
    preferences: normalizeViewPreferences(raw.preferences),
  };
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Boot fast from the localStorage mirror (instant first paint, keeps legacy
  // users' data working), then reconcile with IndexedDB — the source of truth.
  const [state, setState] = useState<AppState>(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        const migrated = migrateState(JSON.parse(saved));
        if (migrated) return normalizeState(migrated);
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
  const mirrorDisabledRef = useRef(false);
  const persistTimerRef = useRef<number | null>(null);

  // Hydrate: IndexedDB wins when present; otherwise migrate the boot snapshot
  // (legacy localStorage or defaults) up into IndexedDB.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stored = await loadState<unknown>();
        if (cancelled) return;
        const migrated = stored ? migrateState(stored) : null;
        if (migrated) {
          setState(normalizeState(migrated));
        } else if (!stored) {
          // First run under IndexedDB: persist whatever we booted with.
          await saveState(stateRef.current);
        }
      } catch (e) {
        // IDB unavailable (private mode etc.) — localStorage mirror remains the store.
        console.error('IndexedDB unavailable, using localStorage', e);
      } finally {
        if (!cancelled) setHydrated(true);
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
    const latest = stateRef.current;
    saveState(latest).catch(() => {
      // IDB write failed — fall back to the mirror so nothing is lost.
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(latest));
      } catch (e) {
        console.error('Failed to persist state', e);
      }
    });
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
    const latest = stateRef.current;
    try {
      await saveState(latest);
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

  const addText = (text: Omit<TextContent, 'id' | 'createdAt' | 'updatedAt'>) => {
    const newText: TextContent = {
      ...text,
      id: uuidv4(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    setState(prev => ({ ...prev, texts: [newText, ...prev.texts] }));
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

  const saveWord = (word: string, language: string, annotation: Partial<WordAnnotation>) => {
    setState(prev => ({
      ...prev,
      vocabulary: applySaveWord(prev.vocabulary, word, language, annotation),
    }));
  };

  const deleteWord = (word: string, language: string) => {
    setState(prev => ({
      ...prev,
      vocabulary: applyDeleteWord(prev.vocabulary, word, language),
    }));
  };

  const updateSettings = (settings: Partial<AppSettings>) => {
    setState(prev => ({ ...prev, settings: { ...prev.settings, ...settings } }));
  };

  const updatePreferences = (preferences: Partial<ViewPreferences>) => {
    setState(prev => ({ ...prev, preferences: { ...prev.preferences, ...preferences } }));
  };

  const saveReadingProgress = (textId: string, chapterIndex: number, scrollTop: number, pageIndex?: number, anchor?: number) => {
    setState(prev => {
      const last = prev.readingProgress[textId];
      // Skip writes when the position barely moved — every save serializes the
      // WHOLE state (big books = MBs) to localStorage, so avoid it during
      // continuous scrolling.
      if (
        last &&
        last.chapterIndex === chapterIndex &&
        last.pageIndex === pageIndex &&
        last.anchor === anchor &&
        Math.abs(last.scrollTop - scrollTop) < 50
      ) {
        return prev;
      }
      return {
        ...prev,
        readingProgress: {
          ...prev.readingProgress,
          [textId]: { chapterIndex, scrollTop, pageIndex, anchor, updatedAt: Date.now() },
        },
      };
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
      return { ...prev, languages: [...prev.languages, newLang] };
    });
  };

  const updateLanguage = (id: string, changes: LanguageChanges) => {
    setState(prev => {
      // Renaming the code re-keys the vocabulary + re-tags texts atomically;
      // returns null on collision (safety net — the dialog warns first).
      const next = applyUpdateLanguage(prev.languages, prev.texts, prev.vocabulary, id, changes);
      return next ? { ...prev, ...next } : prev;
    });
  };

  const deleteLanguage = (id: string) => {
    setState(prev => ({
      ...prev,
      languages: prev.languages.filter(l => l.id !== id),
      // Cascade: texts and word annotations in that language become unusable without the language
      texts: prev.texts.filter(t => t.language !== id),
      vocabulary: Object.fromEntries(
        Object.entries<WordAnnotation>(prev.vocabulary).filter(
          ([, v]) => v.language !== id,
        ),
      ),
    }));
  };

  const importState = (state: AppState) => {
    setState(normalizeState({
      ...createDefaultState(),
      ...state,
      // Merge so older/partial backups don't leave required settings fields undefined
      settings: { ...defaultSettings, ...state.settings },
      preferences: normalizeViewPreferences(state.preferences),
    }));
  };

  const resetData = () => {
    setState(createDefaultState());
  };

  return (
    <AppContext.Provider value={{
      ...state,
      addText,
      updateText,
      deleteText,
      saveWord,
      deleteWord,
      updateSettings,
      updatePreferences,
      saveReadingProgress,
      addLanguage,
      updateLanguage,
      deleteLanguage,
      importState,
      resetData,
      flushNow,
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
