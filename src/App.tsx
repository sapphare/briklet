import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { ThemeProvider, useTheme } from './components/ThemeProvider';
import { TooltipProvider } from './components/ui/tooltip';
import { 
  BookOpen, 
  Library, 
  Table, 
  Brain, 
  BarChart3, 
  Settings as SettingsIcon,
  Home as HomeIcon,
  Menu,
  Moon,
  Search,
  Sun
} from 'lucide-react';
import { Button } from './components/ui/button';
import { ScrollArea } from './components/ui/scroll-area';
import { cn } from './lib/utils';
import { downloadBackup, getLastBackupTime } from './lib/backup';
import { subscribeGamificationNotifications } from './lib/gamification';
import { isDesktop } from './lib/storage';
import { isNativeAndroid } from './lib/platform';
import { selectReviewQueue } from './lib/reviewQueue';
import { motion, AnimatePresence } from 'motion/react';
import { App as NativeApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';

// Brikky launcher — one in-flow shell entry per breakpoint (sidebar footer
// on desktop, top-bar icon on mobile); never floating (F3/F4).
import ChatButton from './components/ChatButton';
import { LocaleProvider } from './components/LocaleProvider';
import { useTranslation } from 'react-i18next';
import i18n from './i18n';

// Views
import HomeView from './views/HomeView';
import LibraryView from './views/LibraryView';
import ReadingView from './views/ReadingView';
import VocabularyView from './views/VocabularyView';
import ReviewView from './views/ReviewView';
import StatsView from './views/StatsView';
import SettingsView from './views/SettingsView';

type View = 'home' | 'library' | 'reading' | 'vocabulary' | 'review' | 'stats' | 'settings';

// Toast Context
interface Toast {
  id: string;
  message: string;
  type: 'success' | 'error' | 'info';
}

interface ToastContextType {
  addToast: (message: string, type?: Toast['type']) => void;
}

const ToastContext = React.createContext<ToastContextType | undefined>(undefined);

export function useToast() {
  const context = React.useContext(ToastContext);
  if (!context) throw new Error('useToast must be used within ToastProvider');
  return context;
}

/**
 * Bridges AppContext's gamification milestones to the toast layer. It lives
 * INSIDE ToastProvider (AppContext cannot call useToast directly) and just
 * subscribes to the plain descriptors gamification.ts emits.
 */
function GamificationToaster() {
  const { addToast } = useToast();
  const { t } = useTranslation();
  useEffect(() => subscribeGamificationNotifications(({ key, params, type }) => {
    const resolvedParams = params && typeof params.nameKey === 'string'
      ? { ...params, name: t(params.nameKey) }
      : params;
    addToast(t(key, resolvedParams), type);
  }), [addToast, t]);
  return null;
}

/**
 * Bridges desktop external-sync notices (Batch C) to the toast layer:
 * AppContext lives above ToastProvider, so it dispatches a window event
 * with a locale key instead of calling useToast directly. Messages are
 * fixed copy only — never file paths or error details.
 */
function ExternalSyncToaster() {
  const { addToast } = useToast();
  const { t } = useTranslation();
  useEffect(() => {
    const onSyncToast = (event: Event) => {
      const key = (event as CustomEvent<{ key?: string }>).detail?.key;
      if (key === 'toasts.externalUpdate' || key === 'toasts.externalSyncPaused') {
        addToast(t(key), key === 'toasts.externalSyncPaused' ? 'info' : 'success');
      }
    };
    window.addEventListener('briklet:external-sync-toast', onSyncToast);
    return () => window.removeEventListener('briklet:external-sync-toast', onSyncToast);
  }, [addToast, t]);
  return null;
}

function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const addToast = useCallback((message: string, type: Toast['type'] = 'success') => {
    const id = Math.random().toString(36).slice(2);
    // One toast at a time (§9.8) — a new message replaces the previous one;
    // its id-keyed timeout below then only ever clears itself.
    setToasts([{ id, message, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 3000);
  }, []);

  return (
    <ToastContext.Provider value={{ addToast }}>
      <GamificationToaster />
      <ExternalSyncToaster />
      {children}
      {/* Toast container (§9.8): below the mobile top bar on phones so a
          toast never covers the bottom dock or primary actions; bottom-right
          on md+ as before. Display-only (no controls), so it never intercepts
          touches: in the immersive paged reader an achievement toast over
          the first line would otherwise swallow the next word's long-press. */}
      <div className="pointer-events-none fixed top-[calc(4rem+var(--app-safe-top)+0.5rem)] inset-x-4 md:top-auto md:inset-x-auto md:bottom-6 md:right-6 z-[100] flex flex-col gap-2">
        <AnimatePresence>
          {toasts.map(toast => (
            <motion.div
              key={toast.id}
              role={toast.type === 'error' ? 'alert' : 'status'}
              initial={{ opacity: 0, y: 20, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.95 }}
              className={cn(
                "brick-shadow-sm px-4 py-3 rounded-control border border-border",
                "bg-background text-foreground text-sm font-medium",
                toast.type === 'error' && "border-destructive/40",
                toast.type === 'info' && "border-primary/40"
              )}
            >
              {toast.message}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

// Command Palette
interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (view: View) => void;
  onOpenText: (id: string) => void;
}

// Shared by the sidebar nav badge and the mobile header badge: how many words
// are due right now — the same definition as the Review page's Deck Stats
// "Due Now" (due + not ignored). A 60s tick keeps it live while the app sits
// open (a word whose dueAt passes appears without any interaction). Each badge
// is its own component, so the tick only re-renders the badge, not the app.
function useDueCount(): number {
  const { vocabulary, settings, preferences, languages } = useApp();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  return useMemo(
    // The one shared selector (BRK-02): filtered due count under the
    // persisted review language/status + per-language policies, so the
    // badge always matches the Review hero and session deck. The 99+ cap
    // is visual only (DueBadge); aria-labels carry the full count.
    () => selectReviewQueue({ vocabulary, settings, preferences, languages, now }).counts.due,
    [vocabulary, settings, preferences, languages, now],
  );
}

// Due badge — hidden while the count is 0. Compact navigation anchors it to
// the icon instead of the whole button, keeping it inside the tap target and
// away from the bar/sidebar edge at narrow widths.
function DueBadge({ count, placement = 'inline', inverted = false }: { count: number; placement?: 'inline' | 'icon'; inverted?: boolean }) {
  if (count === 0) return null;
  return (
    <span
      data-slot="due-badge"
      aria-hidden="true"
      className={cn(
        "inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-bold leading-none tabular-nums shadow-sm",
        inverted ? "bg-primary-foreground text-primary" : "bg-primary text-primary-foreground",
        placement === 'icon' ? "absolute -right-2.5 -top-1.5" : "ml-auto",
      )}
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}


function CommandPalette({ open, onClose, onNavigate, onOpenText }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const { texts } = useApp();
  const { t } = useTranslation();

  const navItems = [
    { id: 'home' as View, label: t('nav.home'), icon: HomeIcon },
    { id: 'library' as View, label: t('nav.library'), icon: Library },
    { id: 'review' as View, label: t('nav.review'), icon: Brain },
    { id: 'vocabulary' as View, label: t('nav.vocabulary'), icon: Table },
    { id: 'stats' as View, label: t('nav.statistics'), icon: BarChart3 },
    { id: 'settings' as View, label: t('nav.settings'), icon: SettingsIcon },
  ];

  const filteredItems = navItems.filter(item => 
    item.label.toLowerCase().includes(query.toLowerCase())
  );

  const filteredTexts = texts.filter(t => 
    t.title.toLowerCase().includes(query.toLowerCase())
  ).slice(0, 5);

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  if (!open) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[200] bg-black/50 backdrop-blur-sm flex items-start justify-center pt-[20vh]"
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: -10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: -10 }}
          className="w-full max-w-lg bg-card border border-hairline rounded-2xl overflow-hidden brick-shadow-lg"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-3 px-4 py-3 border-b border-hairline">
            <Search className="h-5 w-5 text-muted-foreground" />
            <input
              autoFocus
              type="text"
              placeholder={t('app.searchPalettePlaceholder')}
              className="flex-1 bg-transparent text-lg outline-none placeholder:text-muted-foreground"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') onClose();
                if (e.key === 'Enter') {
                  // Enter: first nav match, else the first text match (opens it).
                  if (filteredItems.length > 0) {
                    onNavigate(filteredItems[0].id);
                    onClose();
                  } else if (filteredTexts.length > 0) {
                    onOpenText(filteredTexts[0].id);
                    onClose();
                  }
                }
              }}
            />
            <kbd className="text-xs text-muted-foreground bg-muted px-2 py-1 rounded">
              ESC
            </kbd>
          </div>
          
          <div className="max-h-[300px] overflow-auto p-2">
            {filteredItems.length > 0 && (
              <div className="mb-2">
                <p className="text-xs text-muted-foreground px-3 py-2 font-medium">{t('app.paletteNavigation')}</p>
                {filteredItems.map(item => (
                  <button
                    key={item.id}
                    className="w-full flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-muted transition-colors text-left"
                    onClick={() => {
                      onNavigate(item.id);
                      onClose();
                    }}
                  >
                    <item.icon className="h-4 w-4 text-muted-foreground" />
                    <span className="font-medium">{item.label}</span>
                  </button>
                ))}
              </div>
            )}
            
            {filteredTexts.length > 0 && (
              <div>
                <p className="text-xs text-muted-foreground px-3 py-2 font-medium">{t('app.paletteTexts')}</p>
                {filteredTexts.map(text => (
                  <button
                    key={text.id}
                    className="w-full flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-muted transition-colors text-left"
                    onClick={() => {
                      onOpenText(text.id);
                      onClose();
                    }}
                  >
                    <BookOpen className="h-4 w-4 text-muted-foreground" />
                    <div className="flex-1 min-w-0 text-start">
                      <p className="font-medium truncate"><bdi dir="auto">{text.title}</bdi></p>
                      <p className="text-xs text-muted-foreground truncate">{text.content.substring(0, 50)}...</p>
                    </div>
                  </button>
                ))}
              </div>
            )}
            
            {filteredItems.length === 0 && filteredTexts.length === 0 && (
              <p className="text-center text-muted-foreground py-8">{t('app.noResults')}</p>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

// Render-crash insurance: any error inside the app tree shows a reload screen
// instead of unmounting the whole app to a blank page (see HANDOFF §9 item 19).
interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    console.error('[briklet] render crash:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-screen flex-col items-center justify-center gap-4 bg-background text-foreground px-6">
          <h1 className="text-xl font-semibold tracking-tight-apple">{i18n.t('app.errorTitle')}</h1>
          <p className="text-sm text-muted-foreground max-w-sm text-center">
            {i18n.t('app.errorBody')}
          </p>
          <Button variant="outline" onClick={() => window.location.reload()}>
            {i18n.t('common.reload')}
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppContent() {
  const [currentView, setCurrentView] = useState<View>('home');
  const [selectedTextId, setSelectedTextId] = useState<string | null>(null);
  const [isCommandOpen, setIsCommandOpen] = useState(false);
  // One-shot navigation actions from Home: "Start Review" jumps straight into
  // a session, and the empty-state buttons hand off to the Library flows
  // (open the Add dialog / the import picker on arrival). Keys change per
  // click so re-entering the page re-triggers exactly once.
  const [reviewAutoStartKey, setReviewAutoStartKey] = useState<number | null>(null);
  const [isReviewSessionActive, setIsReviewSessionActive] = useState(false);
  const [libraryAction, setLibraryAction] = useState<'add' | 'import' | null>(null);
  const contentViewportRef = useRef<HTMLDivElement>(null);
  const { theme, setTheme } = useTheme();
  const { texts, vocabulary, languages, settings, gamification, readingProgress, updateSettings } = useApp();
  const { addToast } = useToast();
  const { t } = useTranslation();
  const dueCount = useDueCount();

  // The app has no router, so view changes are mirrored into real History
  // entries: one entry per forward step, each tagged with the view it belongs
  // to (`brikletView` + its trail index). The system/browser Back button then
  // retraces the path the user actually walked — Home → Review → Back → Home,
  // Vocabulary → Review → Back → Vocabulary — instead of us guessing or
  // hardcoding a destination. Transient state (an active review session, a
  // flipped/swiped card) never adds an entry, so Back can't step through
  // card states.
  const viewTrailRef = useRef<View[]>(['home']);
  const trailIndexRef = useRef(0);
  // file:// builds and opaque-origin documents can refuse History state; the
  // trail above is then the fallback so Back still walks the same path.
  const historyWritableRef = useRef(true);
  // Live state read inside the native listener (registered exactly once, so it
  // cannot close over a stale render).
  const backContextRef = useRef({ isCommandOpen, isReviewSessionActive });
  backContextRef.current = { isCommandOpen, isReviewSessionActive };

  // Reader exit capture (data13 #3 follow-up): ReadingView registers a
  // capture-only callback here while mounted. Every back path that LEAVES
  // the reader — its own Back button and Android hardware Back (both via
  // goBack below) and browser-History Back (handlePopState) — invokes it
  // BEFORE navigating away, while the reader DOM is still connected.
  // Passive unmount cleanups run after detach and can only fall back to
  // the stale debounced position, which is exactly the rapid-exit loss
  // this closes. Null whenever no reader is mounted (registration is
  // cleared on unmount), so non-reader navigation never captures.
  const readerExitCaptureRef = useRef<(() => void) | null>(null);

  // The one and only place a view actually changes: it also expires the
  // one-shot Home actions when the user leaves the page they target, so a
  // stale flag can never re-fire later (e.g. auto-opening the Add dialog after
  // a later visit).
  const navigate = useCallback((view: View) => {
    setCurrentView(view);
    if (view !== 'library') setLibraryAction(null);
    if (view !== 'review') {
      setReviewAutoStartKey(null);
      setIsReviewSessionActive(false);
    }
  }, []);

  const writeHistoryEntry = useCallback((view: View, index: number, replace = false) => {
    try {
      const entry = { brikletView: view, brikletIndex: index };
      if (replace) window.history.replaceState(entry, '');
      else window.history.pushState(entry, '');
      historyWritableRef.current = true;
    } catch {
      historyWritableRef.current = false;
    }
  }, []);

  // Public navigation entry point (sidebar, tab bar, Home CTAs, palette): one
  // forward step = one History entry + one trail slot.
  const go = (view: View) => {
    if (view !== currentView) {
      const index = trailIndexRef.current + 1;
      const trail = viewTrailRef.current.slice(0, index);
      trail[index] = view;
      viewTrailRef.current = trail;
      trailIndexRef.current = index;
      writeHistoryEntry(view, index);
    }
    navigate(view);
  };

  // Step back exactly one entry. The view switches right here, in the same
  // task, and the browser's history pointer is moved along with it — popstate
  // then confirms the same destination. (Waiting for the browser to pop first
  // would defer the teardown of the surface being left by a task, which the
  // reader's unmount save could observe mid-reflow.) Leaving a view unmounts
  // it, so Back can never grade a card, advance the deck or leave a stale
  // transform behind.
  const goBack = useCallback(() => {
    if (trailIndexRef.current <= 0) return;
    // Capture the reader position first, while still connected (see
    // readerExitCaptureRef). goBack is the funnel for the reader's own
    // Back button and for Android hardware Back (handleHardwareBack only
    // reaches this after its palette → overlay → review-session priority
    // checks, so those presses still never capture or navigate).
    // Re-capturing after exitWithSave is a write-free no-op:
    // saveReadingProgress dedupes an unchanged position.
    readerExitCaptureRef.current?.();
    trailIndexRef.current -= 1;
    navigate(viewTrailRef.current[trailIndexRef.current]);
    if (historyWritableRef.current) window.history.back();
  }, [navigate]);

  // The document's first entry is ours too — tag it so an early Back lands on
  // a real view instead of a foreign/empty entry.
  useEffect(() => {
    writeHistoryEntry(viewTrailRef.current[trailIndexRef.current], trailIndexRef.current, true);

    const handlePopState = (event: PopStateEvent) => {
      const entry = event.state as { brikletView?: View; brikletIndex?: number } | null;
      // An entry we did not create (the user walked out of the app): leave it
      // to the browser.
      if (!entry?.brikletView || typeof entry.brikletIndex !== 'number') return;
      // Browser-initiated Back/Forward: capture the reader BEFORE
      // navigate() detaches it. The echo of our own goBack() arrives with
      // the index already decremented (=== trailIndexRef.current) and
      // must neither capture nor navigate a second time — goBack already
      // did both. Forward entries capture into a null ref (no reader is
      // mounted while travelling forward into one), so they are no-ops.
      if (entry.brikletIndex !== trailIndexRef.current) {
        readerExitCaptureRef.current?.();
      }
      trailIndexRef.current = entry.brikletIndex;
      navigate(entry.brikletView);
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [navigate, writeHistoryEntry]);

  // The reader is a focused surface only while it actually has a text to show:
  // a History entry whose text was deleted meanwhile keeps the normal chrome
  // (and falls back to the Library) instead of hiding it around a dead reader.
  const openText = selectedTextId ? texts.find(t => t.id === selectedTextId) : undefined;
  const isFocusedSurface = (currentView === 'reading' && !!openText) || (currentView === 'review' && isReviewSessionActive);

  // Setup pages may be scrolled when a focused reader/review session starts.
  // Reset that shared viewport before hiding its overflow, otherwise the new
  // full-height surface begins at the old scroll offset behind the chrome.
  useEffect(() => {
    if (isFocusedSurface && contentViewportRef.current) {
      contentViewportRef.current.scrollTop = 0;
    }
  }, [isFocusedSurface]);

  // Android hardware Back. Capacitor hands the button to JS; with no listener
  // the OS simply closes the app, which is the bug this replaces. Priority:
  // palette → open overlay → the app's own History (one step, exactly like the
  // browser Back button) → Android's own meaning (close the app) at the root.
  const handleHardwareBack = useCallback(() => {
    if (backContextRef.current.isCommandOpen) {
      setIsCommandOpen(false);
      return;
    }

    // A modal owns the press: dismiss it rather than navigating (or exiting)
    // out from under it. Base UI listens for Escape on the document, so a
    // bubbling Escape from the overlay dismisses it.
    const overlay = document.querySelector<HTMLElement>('[role="dialog"]:not([data-closed]), [data-slot="word-status-arc"]');
    if (overlay) {
      overlay.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return;
    }

    // BRK-01: an active reading selection owns the press next — the shared
    // selection hook listens for this event and clears the selection; only
    // the following Back walks the view trail.
    const selectionBar = document.querySelector<HTMLElement>('[data-slot="word-selection-bar"]');
    if (selectionBar) {
      window.dispatchEvent(new CustomEvent('briklet:hardware-back'));
      return;
    }

    // An active review session owns the press next: ReviewView listens for
    // this event and stops the session, returning to its setup screen. Only
    // the following Back walks the view trail. (Android only in practice —
    // this handler is registered solely on native platforms below.)
    if (isNativeAndroid && backContextRef.current.isReviewSessionActive) {
      window.dispatchEvent(new CustomEvent('briklet:hardware-back'));
      return;
    }

    if (trailIndexRef.current > 0) {
      // goBack captures the reader position before navigating (see
      // readerExitCaptureRef) — hardware Back leaves exactly like the
      // reader's own Back button, never via the detached-DOM safety net.
      goBack();
      return;
    }

    void NativeApp.exitApp();
  }, [goBack]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const listener = NativeApp.addListener('backButton', () => handleHardwareBack());
    return () => {
      void listener.then(handle => handle.remove());
    };
  }, [handleHardwareBack]);

  const handleOpenText = (id: string) => {
    setSelectedTextId(id);
    go('reading');
  };

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Cmd/Ctrl + K for command palette
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setIsCommandOpen(true);
      }
      // Escape to close command palette
      if (e.key === 'Escape') {
        setIsCommandOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Auto-backup: silently save a JSON snapshot at most once per day,
  // debounced 8s after the last change so it never interrupts you.
  // Desktop (macOS): skipped — the data folder itself is the backup and
  // browser-style downloads don't work inside the WKWebView shell.
  // Android: skipped — a background timer must never open a share sheet.
  // readingProgress is deliberately NOT in the deps: it changes on every
  // scroll save and would keep resetting the 8s timer; the captured value may
  // be slightly stale, which is harmless for a daily snapshot.
  useEffect(() => {
    if (isDesktop() || isNativeAndroid) return;
    const hasData = texts.length > 0 || Object.keys(vocabulary).length > 0;
    if (!hasData) return;

    const DAY_MS = 24 * 60 * 60 * 1000;
    if (Date.now() - getLastBackupTime() < DAY_MS) return;

    const timer = setTimeout(() => {
      downloadBackup({ texts, vocabulary, languages, settings, gamification, readingProgress });
      addToast(t('toasts.dailyBackup'), 'info');
    }, 8000);

    return () => clearTimeout(timer);
    // gamification is intentionally omitted from deps: it changes on every
    // review/save and would keep resetting the 8s timer; a slightly stale
    // snapshot in the daily backup is harmless.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [texts, vocabulary, languages, settings, addToast]);

  const navItems = [
    { id: 'home', label: t('nav.home'), icon: HomeIcon },
    { id: 'library', label: t('nav.library'), icon: Library },
    { id: 'review', label: t('nav.review'), icon: Brain },
    { id: 'vocabulary', label: t('nav.vocabulary'), icon: Table },
    { id: 'stats', label: t('nav.statistics'), icon: BarChart3 },
    { id: 'settings', label: t('nav.settings'), icon: SettingsIcon },
  ];

  // Mobile bottom tab bar — the five main destinations. Settings stays out
  // (it's a gear in the mobile header) so the bar stays at the classic 5 tabs.
  const mobileNavItems = navItems.filter(item => item.id !== 'settings');

  const renderView = () => {
    switch (currentView) {
      case 'home':
        return (
          <HomeView
            onOpenText={handleOpenText}
            onStartReview={() => {
              setReviewAutoStartKey(Date.now());
              go('review');
            }}
            onViewAll={() => go('library')}
            onViewStats={() => go('stats')}
            onAddText={() => {
              setLibraryAction('add');
              go('library');
            }}
            onImportBook={() => {
              setLibraryAction('import');
              go('library');
            }}
          />
        );
      case 'library':
        return (
          <LibraryView
            onOpenText={handleOpenText}
            onConfigureAi={() => go('settings')}
            autoOpenAdd={libraryAction === 'add'}
            autoPickImport={libraryAction === 'import'}
          />
        );
      case 'reading':
        return openText ? (
          <ReadingView onConfigureAi={() => go('settings')} textId={openText.id} onBack={goBack} captureOnExitRef={readerExitCaptureRef} />
        ) : (
          <LibraryView onOpenText={handleOpenText} onConfigureAi={() => go('settings')} />
        );
      case 'vocabulary':
        return <VocabularyView onConfigureAi={() => go('settings')} />;
      case 'review':
        return (
          <ReviewView
            autoStartKey={reviewAutoStartKey}
            onReviewingChange={setIsReviewSessionActive}
            onConfigureAi={() => go('settings')}
            onOpenText={handleOpenText}
            onOpenLibrary={() => go('library')}
          />
        );
      case 'stats':
        return <StatsView />;
      case 'settings':
        return <SettingsView />;
    }
  };

  const toggleTheme = () => {
    const isDark =
      theme === 'dark' ||
      (theme === 'system' &&
        typeof window !== 'undefined' &&
        (document.documentElement.classList.contains('dark') ||
          window.matchMedia('(prefers-color-scheme: dark)').matches));
    setTheme(isDark ? 'light' : 'dark');
  };

  return (
    <div className="flex h-screen bg-background text-foreground overflow-hidden">
      {/* Command Palette */}
      <CommandPalette 
        open={isCommandOpen} 
        onClose={() => setIsCommandOpen(false)}
        onNavigate={go}
        onOpenText={handleOpenText}
      />

      {/* Sidebar — desktop only now: below md the navigation lives in the
          bottom tab bar (MobileTabBar), so the off-canvas drawer, hamburger,
          and edge-swipe gesture are gone on phones. Desktop still collapses
          to an icons-only rail (settings.sidebarCollapsed). */}
      <aside className={cn(
        "hidden md:flex md:relative inset-y-0 left-0 z-50 w-64 bg-sidebar border-r border-hairline",
        settings.sidebarCollapsed && "md:w-16"
      )}>
        <div className="flex flex-col h-full">
          <button
            type="button"
            onClick={() => go('home')}
            className={cn(
              "group app-sidebar-brand px-6 flex items-center gap-3 border-b border-hairline w-full cursor-pointer text-left select-none",
              settings.sidebarCollapsed && "md:justify-center md:px-0"
            )}
            aria-label={t('app.goHome')}
          >
            {/* Brick mark. Both bricks live in one fixed-size container whose
                bounds ARE the canonical logo, so the mark (28px tall ≈ 1.4×
                the 20px wordmark) never reflows the header. At rest the mark
                sits fully assembled; hover pulls it apart by a small translate
                delta on each brick — nothing scales, rotates or bounces. */}
            <span className="relative h-7 w-10 shrink-0" aria-hidden="true">
              {/* Hover: drifts 6px up-right. */}
              <span className="absolute left-0 top-0 h-4 w-8 rounded-[2px] bg-primary shadow-sm shadow-primary/20 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-[6px] group-hover:-translate-y-[6px] motion-reduce:transition-none" />
              {/* Hover: drifts 6px down-left. */}
              <span className="absolute left-2 top-3 h-4 w-8 rounded-[2px] bg-primary shadow-sm shadow-primary/20 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:-translate-x-[6px] group-hover:translate-y-[6px] motion-reduce:transition-none" />
            </span>
            <span className={cn("flex min-w-0 flex-col", settings.sidebarCollapsed && "md:hidden")}>
              <h1 className="font-heading text-xl font-black uppercase leading-none tracking-tight">Briklet</h1>
              <span className="mt-1 font-mono text-[8px] font-bold uppercase tracking-[0.3em] text-primary-text">{t('app.tagline')}</span>
            </span>
          </button>

          <ScrollArea className="flex-1 py-4">
            <nav className={cn("px-3 space-y-1", settings.sidebarCollapsed && "md:px-1")}>
              {navItems.map((item) => {
                const active = currentView === item.id || (currentView === 'reading' && item.id === 'library');
                return (
                  <Button
                    key={item.id}
                    variant={active ? 'secondary' : 'ghost'}
                    aria-label={item.id === 'review' && dueCount > 0
                      ? t('app.reviewAria', { count: dueCount })
                      : item.label}
                    className={cn(
                      "w-full justify-start gap-3 relative font-heading text-xs font-bold uppercase tracking-wider",
                      settings.sidebarCollapsed && "md:justify-center md:px-0",
                      active && "bg-primary text-primary-foreground shadow-sm shadow-primary/25 hover:bg-primary/90"
                    )}
                    onClick={() => go(item.id as View)}
                  >
                    <span className="relative shrink-0">
                      <item.icon className="h-4 w-4" />
                      {item.id === 'review' && settings.sidebarCollapsed && <DueBadge count={dueCount} placement="icon" inverted={active} />}
                    </span>
                    <span className={cn(settings.sidebarCollapsed && "md:hidden")}>{item.label}</span>
                    {item.id === 'review' && !settings.sidebarCollapsed && <DueBadge count={dueCount} inverted={active} />}
                  </Button>
                );
              })}
            </nav>
          </ScrollArea>

          {/* The one desktop Brikky entry (DESIGN §8.4 sidebar footer). Hidden
              on focused surfaces: the reader owns its own contextual entry.
              The version chip moved to Settings > About. */}
          {!isFocusedSurface && !settings.sidebarCollapsed && (
            <div className="border-t border-hairline p-3">
              <ChatButton showLabel onConfigure={() => go('settings')} />
            </div>
          )}
          {!isFocusedSurface && settings.sidebarCollapsed && (
            <div className="hidden border-t border-hairline p-2 md:flex md:justify-center">
              <ChatButton onConfigure={() => go('settings')} />
            </div>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {!isFocusedSurface && <header className="app-top-bar border-b border-hairline flex items-center justify-between px-3 sm:px-6 bg-background sticky top-0 z-30">
          <div className="flex items-center gap-4">
            {/* Burger — desktop only now: toggles the icons-only rail
                (persisted in settings). Below md the navigation lives in the
                bottom tab bar, so there is no drawer to open. */}
            <Button
              variant="ghost"
              size="icon"
              className="hidden md:inline-flex"
              aria-label={settings.sidebarCollapsed ? t('app.expandSidebar') : t('app.collapseSidebar')}
              onClick={() => updateSettings({ sidebarCollapsed: !settings.sidebarCollapsed })}
            >
              <Menu className="h-5 w-5" />
            </Button>
            {/* No shell page title on any width (F1): PageHeader owns the
                single visible title per screen. */}
          </div>
          
          <div className="flex items-center gap-2">
            {/* Command Palette Trigger */}
            <Button 
              variant="outline" 
              className="hidden md:flex gap-2 text-muted-foreground"
              onClick={() => setIsCommandOpen(true)}
            >
              <Search className="h-4 w-4" />
              <span className="text-sm">{t('app.search')}</span>
              <kbd className="text-[10px] bg-muted px-1.5 py-0.5 rounded ml-4">⌘K</kbd>
            </Button>

            {/* Brikky — mobile shell entry only (desktop uses the sidebar
                footer entry above, so exactly one shell entry per breakpoint).
                Ordinary screens only: this header never renders on focused
                reader/review surfaces. */}
            <span className="md:hidden">
              <ChatButton onConfigure={() => go('settings')} />
            </span>

            {/* Settings — mobile only (the bottom bar carries the five main
                destinations; Settings lives in the header as a gear) */}
            <Button
              variant={currentView === 'settings' ? 'secondary' : 'ghost'}
              size="icon"
              className="md:hidden h-11 w-11"
              aria-label={t('nav.settings')}
              onClick={() => go('settings')}
            >
              <SettingsIcon className="h-4 w-4" />
            </Button>

            {/* Theme Toggle */}
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleTheme}
              className="relative h-11 w-11 md:h-10 md:w-10"
              aria-label={t('app.toggleTheme')}
              title={t('app.toggleTheme')}
            >
              <Sun className="h-4 w-4 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" aria-hidden="true" />
              <Moon className="absolute h-4 w-4 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" aria-hidden="true" />
            </Button>
          </div>
        </header>}

        {/* Bottom bar is fixed below md, so the scroll area needs clearance
            (except in the reader, where the bar is hidden). Desktop has the
            sidebar instead — no padding. */}
        <div ref={contentViewportRef} className={cn(
          "flex-1 min-h-0",
          isFocusedSurface ? "overflow-hidden" : "overflow-auto app-bottom-clearance md:pb-0"
        )}>
          {/* min-h-full, not h-full: the wrapper must GROW with tall content so
              the scroll container's bottom padding (which clears the fixed
              mobile tab bar) lands BELOW the content — an h-full wrapper stays
              viewport-height and tall views overflow into the padding zone,
              hiding their last rows behind the bar. */}
          <AnimatePresence mode="wait">
            <motion.div
              key={currentView}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2, ease: 'easeInOut' }}
              className={isFocusedSurface ? "h-full min-h-0" : "min-h-full"}
            >
              {renderView()}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      {/* Mobile bottom tab bar — replaces the left drawer below md. The five
          main destinations (Settings lives in the header); hidden while
          reading, since the reader is a focused surface with its own Back. */}
      {!isFocusedSurface && (
      <nav data-native-android={isNativeAndroid ? 'true' : undefined} className="app-bottom-bar md:hidden fixed z-40 rounded-[20px] border border-hairline bg-card brick-shadow-lg">
        <div className="grid grid-cols-5 gap-0.5 p-1.5">
          {mobileNavItems.map(item => {
            const active = currentView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-label={item.id === 'review' && dueCount > 0
                  ? t('app.reviewAria', { count: dueCount })
                  : item.label}
                aria-current={active ? 'page' : undefined}
                onClick={() => go(item.id as View)}
                className={cn(
                  "relative flex min-h-[56px] touch-manipulation flex-col items-center justify-center gap-1 rounded-xl px-0.5 py-1.5 text-[11px] font-medium transition-[transform,color,background-color,box-shadow] duration-200 select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/60 active:scale-[0.96]",
                  active
                    ? "text-foreground"
                    : "text-muted-foreground hover:bg-background/35 hover:text-foreground",
                )}
              >
                {active && <span aria-hidden className="pointer-events-none absolute top-0 inset-x-3 h-[2px] rounded-full bg-primary" />}
                <span className="relative">
                  <item.icon className={cn("h-[22px] w-[22px]", active && "text-primary")} />
                  {item.id === 'review' && <DueBadge count={dueCount} placement="icon" />}
                </span>
                <span className="leading-none">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ThemeProvider defaultTheme="system" storageKey="briklet-theme">
      <AppProvider>
        <LocaleProvider>
        <TooltipProvider>
          <ToastProvider>
            <ErrorBoundary>
              <AppContent />
            </ErrorBoundary>
          </ToastProvider>
        </TooltipProvider>
        </LocaleProvider>
      </AppProvider>
    </ThemeProvider>
  );
}
