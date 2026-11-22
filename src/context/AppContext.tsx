import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { AppState, TextContent, WordAnnotation, LanguageConfig, AppSettings, BookChapter, ViewPreferences, Notebook, Note, StudySet } from '../types';
import { defaultViewPreferences, normalizeViewPreferences } from '../lib/preferences';
import { chunkChapters, chunkPlainText, MAX_CHAPTER_CHARS } from '../lib/books';
import { loadStateWithRecovery, saveState } from '../lib/storage';
import {
  addNotebook as addNotebookRecord,
  updateNotebook as updateNotebookRecord,
  deleteNotebook as deleteNotebookRecord,
  addNote as addNoteRecord,
  updateNote as updateNoteRecord,
  deleteNote as deleteNoteRecord,
  addStudySet as addStudySetRecord,
  updateStudySet as updateStudySetRecord,
  deleteStudySet as deleteStudySetRecord,
  normalizeCollections,
} from '../lib/notebooks';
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
  /** Replace the library (already validated/migrated by src/lib/restore.ts). */
  importState: (state: AppState) => void;
  resetData: () => void;
  /** Awaited save of the current state; false means it is NOT durable. */
  flushNow: () => Promise<boolean>;
  /** Last confirmed durable write in this session. */
  lastSavedAt: number | null;
  /** Actionable message when the last save failed (null when healthy). */
  persistenceError: string | null;
  /** Set when the app started from the recovery slot instead of the primary store. */
  recoveryNotice: string | null;
  addNotebook: (name: string, description?: string) => void;
  updateNotebook: (id: string, patch: { name?: string; description?: string }) => void;
  deleteNotebook: (id: string) => void;
  addNote: (notebookId: string, title: string, content: string) => void;
  updateNote: (id: string, patch: Partial<Pick<Note, 'title' | 'content' | 'notebookId'>>) => void;
  deleteNote: (id: string) => void;
  addStudySet: (name: string, noteIds?: string[]) => void;
  updateStudySet: (id: string, patch: { name?: string; notes?: string[] }) => void;
  deleteStudySet: (id: string) => void;
}

const defaultLanguages: LanguageConfig[] = [
  { id: 'en', name: 'English', dictionaryUrlTemplate: 'https://www.merriam-webster.com/dictionary/{word}' },
  { id: 'es', name: 'Spanish', dictionaryUrlTemplate: 'https://www.spanishdict.com/translate/{word}' },
  { id: 'fr', name: 'French', dictionaryUrlTemplate: 'https://www.wordreference.com/enfr/{word}' },
  { id: 'de', name: 'German', dictionaryUrlTemplate: 'https://www.dict.cc/?s={word}' },
  { id: 'ru', name: 'Russian', dictionaryUrlTemplate: 'https://en.openrussian.org/ru/{word}' },
  { id: 'fa', name: 'Persian', dictionaryUrlTemplate: 'https://abadis.ir/fatoen/{word}/' },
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
  notebooks: {},
  notes: {},
  studySets: {},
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
    // Notebook data is repaired on EVERY load path (IndexedDB, desktop JSON,
    // recovery slot): orphan notes and dangling study-set references are
    // dropped here so no consumer ever sees an inconsistent relationship.
    ...normalizeCollections(raw),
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
  const [persistenceError, setPersistenceError] = useState<string | null>(null);
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const mirrorDisabledRef = useRef(false);
  const persistTimerRef = useRef<number | null>(null);

  // Hydrate: the primary store (IndexedDB / desktop JSON) wins when readable;
  // a corrupt primary falls back to the single recovery slot and SAYS SO.
  // Only a truly empty store is treated as a first run.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await loadStateWithRecovery<unknown>();
        if (cancelled) return;
        if (result.status === 'ok' || result.status === 'recovered') {
          const migrated = migrateState(result.state);
          if (migrated) {
            setState(normalizeState(migrated));
            if (result.status === 'recovered') {
              setRecoveryNotice(
                'Your saved library could not be read, so the last confirmed copy was restored. ' +
                (result.savedAt ? `Recovered from ${new Date(result.savedAt).toLocaleString()}. ` : '') +
                'Check your library before adding new data.',
              );
            }
          } else {
            setPersistenceError(
              'Saved data could not be migrated. Nothing was overwritten; restore a backup from Settings → Data & Storage.',
            );
          }
        } else if (result.status === 'empty') {
          // First run: persist whatever we booted with (mirror or defaults).
          const saved = await saveState(stateRef.current);
          if (saved.ok) setLastSavedAt(Date.now());
          else setPersistenceError(saved.message ?? null);
        } else {
          setPersistenceError(
            `${result.message} Your existing stored data was left untouched — restore a backup from Settings → Data & Storage before relying on this session.`,
          );
        }
      } catch (e) {
        console.error('Failed to load saved state', e);
        setPersistenceError('Could not read local storage. Your data stays in this session; avoid closing the app.');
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
    void saveState(latest).then(result => {
      if (result.ok) {
        setLastSavedAt(Date.now());
        setPersistenceError(null);
        return;
      }
      // A failed write is NEVER reported as saved. Keep the synchronous mirror
      // as a last resort for the next boot.
      setPersistenceError(result.message ?? 'Could not save your data.');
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
  const flushNow = useCallback(async (): Promise<boolean> => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    const latest = stateRef.current;
    const result = await saveState(latest);
    if (result.ok) {
      setLastSavedAt(Date.now());
      setPersistenceError(null);
    } else {
      setPersistenceError(result.message ?? 'Could not save your data.');
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(latest));
    } catch {
      mirrorDisabledRef.current = true;
    }
    return result.ok;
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

  /**
   * Replace the whole library with an already validated/migrated backup.
   * `undefined` collections (a caller that did not supply them) keep the
   * device's current ones; an explicitly empty collection clears them. The
   * missing-vs-empty decision itself is made in `src/lib/restore.ts` and shown
   * to the user before this is called.
   */
  const importState = (incoming: AppState) => {
    setState(prev => normalizeState({
      ...createDefaultState(),
      ...incoming,
      // Merge so older/partial backups don't leave required settings undefined
      settings: { ...defaultSettings, ...incoming.settings },
      preferences: normalizeViewPreferences(incoming.preferences),
      notebooks: incoming.notebooks ?? prev.notebooks,
      notes: incoming.notes ?? prev.notes,
      studySets: incoming.studySets ?? prev.studySets,
    }));
  };

  const addNotebook = (name: string, description?: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const now = Date.now();
    const notebook: Notebook = {
      id: uuidv4(),
      name: trimmed,
      description: description?.trim() || undefined,
      createdAt: now,
      updatedAt: now,
    };
    setState(prev => ({ ...prev, ...addNotebookRecord(prev, notebook) }));
  };

  const updateNotebook = (id: string, patch: { name?: string; description?: string }) => {
    setState(prev => ({ ...prev, ...updateNotebookRecord(prev, id, patch) }));
  };

  /** Cascade is documented in src/lib/notebooks.ts: notes go, study sets stay. */
  const deleteNotebook = (id: string) => {
    setState(prev => ({ ...prev, ...deleteNotebookRecord(prev, id) }));
  };

  const addNote = (notebookId: string, title: string, content: string) => {
    const now = Date.now();
    const note: Note = {
      id: uuidv4(),
      notebookId,
      title: title.trim() || 'Untitled note',
      content,
      createdAt: now,
      updatedAt: now,
    };
    setState(prev => ({ ...prev, ...addNoteRecord(prev, note) }));
  };

  const updateNote = (id: string, patch: Partial<Pick<Note, 'title' | 'content' | 'notebookId'>>) => {
    setState(prev => ({ ...prev, ...updateNoteRecord(prev, id, patch) }));
  };

  const deleteNote = (id: string) => {
    setState(prev => ({ ...prev, ...deleteNoteRecord(prev, id) }));
  };

  const addStudySet = (name: string, noteIds?: string[]) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const now = Date.now();
    const set: StudySet = {
      id: uuidv4(),
      name: trimmed,
      notes: noteIds ?? [],
      createdAt: now,
      updatedAt: now,
    };
    setState(prev => ({ ...prev, ...addStudySetRecord(prev, set) }));
  };

  const updateStudySet = (id: string, patch: { name?: string; notes?: string[] }) => {
    setState(prev => ({ ...prev, ...updateStudySetRecord(prev, id, patch) }));
  };

  const deleteStudySet = (id: string) => {
    setState(prev => ({ ...prev, ...deleteStudySetRecord(prev, id) }));
  };

  const resetData = () => {
    setState(createDefaultState());
    setRecoveryNotice(null);
    setPersistenceError(null);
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
      lastSavedAt,
      persistenceError,
      recoveryNotice,
      addNotebook,
      updateNotebook,
      deleteNotebook,
      addNote,
      updateNote,
      deleteNote,
      addStudySet,
      updateStudySet,
      deleteStudySet,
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
