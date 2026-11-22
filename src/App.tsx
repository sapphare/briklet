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
  Sun,
  Search
} from 'lucide-react';
import { Button } from './components/ui/button';
import { ScrollArea } from './components/ui/scroll-area';
import { cn } from './lib/utils';
import { downloadBackup, getLastBackupTime } from './lib/backup';
import { subscribeGamificationNotifications } from './lib/gamification';
import { isDesktop } from './lib/storage';
import { isDue } from './lib/srs';
import { parentWordKeys } from './lib/vocab';
import { motion, AnimatePresence } from 'motion/react';
import { App as NativeApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';

// Chat button — floating action button for the upcoming chat feature.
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

function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const addToast = useCallback((message: string, type: Toast['type'] = 'success') => {
    const id = Math.random().toString(36).slice(2);
    setToasts(prev => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 3000);
  }, []);

  return (
    <ToastContext.Provider value={{ addToast }}>
      <GamificationToaster />
      {children}
      {/* Toast Container */}
      <div className="fixed bottom-6 right-6 z-[100] flex flex-col gap-2">
        <AnimatePresence>
          {toasts.map(toast => (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: 20, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.95 }}
              className={cn(
                "brick-shadow-sm px-4 py-3 rounded-control border border-hairline",
                "bg-background text-foreground text-sm font-medium",
                toast.type === 'success' && "border-green-500/30",
                toast.type === 'error' && "border-red-500/30",
                toast.type === 'info' && "border-primary/30"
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
  const { vocabulary, settings } = useApp();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  return useMemo(() => {
    // Same definition as Review's Deck Stats "Due Now" — including the
    // hide-parent-words exclusion, so the badge always matches the deck.
    const parents = settings.hideParentWords ? parentWordKeys(vocabulary) : null;
    return Object.values(vocabulary).filter(w =>
      w.status !== 'ignore' &&
      isDue(w, now) &&
      (!parents || !parents.has(`${w.word.toLowerCase()}_${w.language}`)),
    ).length;
  }, [vocabulary, now, settings.hideParentWords]);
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
                    <div className="flex-1 min-w-0">
                      <p className="font-medium truncate">{text.title}</p>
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
  const { texts, vocabulary, languages, settings, gamification, updateSettings } = useApp();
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
  const backContextRef = useRef({ isCommandOpen });
  backContextRef.current = { isCommandOpen };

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
    const overlay = document.querySelector<HTMLElement>('[role="dialog"], [data-slot="word-status-arc"]');
    if (overlay) {
      overlay.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return;
    }

    if (trailIndexRef.current > 0) {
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
  // readingProgress is deliberately NOT in the deps: it changes on every
  // scroll save and would keep resetting the 8s timer; the captured value may
  // be slightly stale, which is harmless — import never restores positions.
  useEffect(() => {
    if (isDesktop()) return;
    const hasData = texts.length > 0 || Object.keys(vocabulary).length > 0;
    if (!hasData) return;

    const DAY_MS = 24 * 60 * 60 * 1000;
    if (Date.now() - getLastBackupTime() < DAY_MS) return;

    const timer = setTimeout(() => {
      downloadBackup({ texts, vocabulary, languages, settings, gamification });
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
          <ReadingView onConfigureAi={() => go('settings')} textId={openText.id} onBack={goBack} />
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
          />
        );
      case 'stats':
        return <StatsView />;
      case 'settings':
        return <SettingsView />;
    }
  };

  const toggleTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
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
              "group p-6 flex items-center gap-3 border-b border-hairline w-full cursor-pointer text-left select-none",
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
              <span className="mt-1 font-mono text-[8px] font-bold uppercase tracking-[0.3em] text-primary/80">{t('app.tagline')}</span>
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

          <div className={cn("border-t border-hairline p-4", settings.sidebarCollapsed && "md:hidden")}>
            <div className="flex items-center justify-between rounded-control border border-hairline bg-muted/40 px-3 py-2">
              <div className="flex flex-col">
                <span className="font-mono text-[7px] font-bold uppercase tracking-widest text-muted-foreground">{t('app.core')}</span>
                <span className="font-mono text-[9px] font-bold uppercase tracking-wider text-primary">v1.0.0</span>
              </div>
              <span className="h-2 w-2 rounded-full bg-green-500" aria-hidden="true" />
            </div>
          </div>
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
            <span className="hidden h-2 w-2 shrink-0 rounded-full bg-primary animate-pulse md:inline-block" aria-hidden="true" />
            <h2 className="font-heading text-xs font-bold text-foreground/80 uppercase tracking-wider">
              {navItems.find(i => i.id === currentView)?.label || t('nav.reading')}
            </h2>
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
              className="h-11 w-11 md:h-9 md:w-9"
            >
              <Sun className="h-4 w-4 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
              <Moon className="absolute h-4 w-4 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
              <span className="sr-only">{t('app.toggleTheme')}</span>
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

      {/* Floating chat button — outside the focused reader/review surface so
          it stays reachable from every non-focused view. */}
      {!isFocusedSurface && <ChatButton onConfigure={() => go('settings')} />}

      {/* Mobile bottom tab bar — replaces the left drawer below md. The five
          main destinations (Settings lives in the header); hidden while
          reading, since the reader is a focused surface with its own Back. */}
      {!isFocusedSurface && (
      <nav className="app-bottom-bar md:hidden fixed z-40 rounded-[28px] border border-hairline bg-card brick-shadow-lg">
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
                  "relative flex min-h-[60px] touch-manipulation flex-col items-center justify-center gap-1 rounded-[22px] px-0.5 py-1.5 text-[11px] font-medium transition-[transform,color,background-color,box-shadow] duration-200 select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/60 active:scale-[0.96]",
                  active
                    ? "-translate-y-1 border border-hairline bg-muted text-primary brick-shadow-sm"
                    : "text-muted-foreground hover:bg-background/35 hover:text-foreground",
                )}
              >
                <span className="relative">
                  <item.icon className="h-5 w-5" />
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
