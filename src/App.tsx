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
import { isDesktop } from './lib/storage';
import { isDue } from './lib/srs';
import { parentWordKeys } from './lib/vocab';
import { motion, AnimatePresence } from 'motion/react';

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
                "liquid-glass px-4 py-3 rounded-full border border-hairline",
                "bg-background/90 text-foreground text-sm font-medium",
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
function DueBadge({ count, placement = 'inline' }: { count: number; placement?: 'inline' | 'icon' }) {
  if (count === 0) return null;
  return (
    <span
      data-slot="due-badge"
      aria-hidden="true"
      className={cn(
        "inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-bold leading-none text-primary-foreground tabular-nums shadow-sm",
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
  
  const navItems = [
    { id: 'home' as View, label: 'Home', icon: HomeIcon },
    { id: 'library' as View, label: 'Library', icon: Library },
    { id: 'vocabulary' as View, label: 'Vocabulary', icon: Table },
    { id: 'review' as View, label: 'Review', icon: Brain },
    { id: 'stats' as View, label: 'Statistics', icon: BarChart3 },
    { id: 'settings' as View, label: 'Settings', icon: SettingsIcon },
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
          className="liquid-glass liquid-glass-accent w-full max-w-lg bg-card/90 border border-hairline rounded-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-3 px-4 py-3 border-b border-hairline">
            <Search className="h-5 w-5 text-muted-foreground" />
            <input
              autoFocus
              type="text"
              placeholder="Type a command or search..."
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
                <p className="text-xs text-muted-foreground px-3 py-2 font-medium">Navigation</p>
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
                <p className="text-xs text-muted-foreground px-3 py-2 font-medium">Texts</p>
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
              <p className="text-center text-muted-foreground py-8">No results found</p>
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
          <h1 className="text-xl font-semibold tracking-tight-apple">Something went wrong</h1>
          <p className="text-sm text-muted-foreground max-w-sm text-center">
            Briklet hit an unexpected error. Reload to continue — your data is saved locally.
          </p>
          <Button variant="outline" onClick={() => window.location.reload()}>
            Reload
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
  // Where the reader's Back (and Escape) should land — whatever view opened
  // the text (Home's Continue Reading, the Library, the command palette).
  const [readingReturnView, setReadingReturnView] = useState<View>('home');
  // One-shot navigation actions from Home: "Start Review" jumps straight into
  // a session, and the empty-state buttons hand off to the Library flows
  // (open the Add dialog / the import picker on arrival). Keys change per
  // click so re-entering the page re-triggers exactly once.
  const [reviewAutoStartKey, setReviewAutoStartKey] = useState<number | null>(null);
  const [isReviewSessionActive, setIsReviewSessionActive] = useState(false);
  const [libraryAction, setLibraryAction] = useState<'add' | 'import' | null>(null);
  const contentViewportRef = useRef<HTMLDivElement>(null);
  const { theme, setTheme } = useTheme();
  const { texts, vocabulary, languages, settings, readingProgress, updateSettings } = useApp();
  const { addToast } = useToast();
  const dueCount = useDueCount();

  // Single navigation entry point: it also expires the one-shot Home actions
  // when the user leaves the page they target, so a stale flag can never
  // re-fire later (e.g. auto-opening the Add dialog after a later visit).
  const go = (view: View) => {
    setCurrentView(view);
    if (view !== 'library') setLibraryAction(null);
    if (view !== 'review') {
      setReviewAutoStartKey(null);
      setIsReviewSessionActive(false);
    }
  };

  const isFocusedSurface = currentView === 'reading' || (currentView === 'review' && isReviewSessionActive);

  // Setup pages may be scrolled when a focused reader/review session starts.
  // Reset that shared viewport before hiding its overflow, otherwise the new
  // full-height surface begins at the old scroll offset behind the chrome.
  useEffect(() => {
    if (isFocusedSurface && contentViewportRef.current) {
      contentViewportRef.current.scrollTop = 0;
    }
  }, [isFocusedSurface]);

  const handleOpenText = (id: string) => {
    setReadingReturnView(currentView);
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
      downloadBackup({ texts, vocabulary, languages, settings, readingProgress });
      addToast('Daily backup saved to your Downloads folder 💾', 'info');
    }, 8000);

    return () => clearTimeout(timer);
  }, [texts, vocabulary, languages, settings, addToast]);

  const navItems = [
    { id: 'home', label: 'Home', icon: HomeIcon },
    { id: 'library', label: 'Library', icon: Library },
    { id: 'vocabulary', label: 'Vocabulary', icon: Table },
    { id: 'review', label: 'Review', icon: Brain },
    { id: 'stats', label: 'Statistics', icon: BarChart3 },
    { id: 'settings', label: 'Settings', icon: SettingsIcon },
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
            autoOpenAdd={libraryAction === 'add'}
            autoPickImport={libraryAction === 'import'}
          />
        );
      case 'reading':
        return selectedTextId ? (
          <ReadingView textId={selectedTextId} onBack={() => go(readingReturnView)} />
        ) : (
          <LibraryView onOpenText={handleOpenText} />
        );
      case 'vocabulary':
        return <VocabularyView />;
      case 'review':
        return (
          <ReviewView
            autoStartKey={reviewAutoStartKey}
            onReviewingChange={setIsReviewSessionActive}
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
        onNavigate={(view) => {
          go(view);
          setSelectedTextId(null);
        }}
        onOpenText={handleOpenText}
      />

      {/* Sidebar — desktop only now: below md the navigation lives in the
          bottom tab bar (MobileTabBar), so the off-canvas drawer, hamburger,
          and edge-swipe gesture are gone on phones. Desktop still collapses
          to an icons-only rail (settings.sidebarCollapsed). */}
      <aside className={cn(
        "hidden md:flex md:relative inset-y-0 left-0 z-50 w-64 frosted-glass bg-sidebar/85 border-r border-hairline",
        settings.sidebarCollapsed && "md:w-16"
      )}>
        <div className="flex flex-col h-full">
          <button
            type="button"
            onClick={() => go('home')}
            className={cn(
              "p-6 flex items-center gap-3 border-b border-hairline w-full cursor-pointer text-left select-none",
              settings.sidebarCollapsed && "md:justify-center md:px-0"
            )}
            aria-label="Go to Home"
          >
            <img
              src="/logo.png"
              alt="Briklet"
              className="w-9 h-9 rounded-full object-cover"
            />
            <h1 className={cn("text-xl font-semibold tracking-tight-apple", settings.sidebarCollapsed && "md:hidden")}>
              Briklet
            </h1>
          </button>

          <ScrollArea className="flex-1 py-4">
            <nav className={cn("px-3 space-y-1", settings.sidebarCollapsed && "md:px-1")}>
              {navItems.map((item) => (
                <Button
                  key={item.id}
                  variant={currentView === item.id || (currentView === 'reading' && item.id === 'library') ? 'secondary' : 'ghost'}
                  aria-label={item.id === 'review' && dueCount > 0
                    ? `Review, ${dueCount} card${dueCount === 1 ? '' : 's'} due`
                    : item.label}
                  className={cn(
                    "w-full justify-start gap-3 relative",
                    settings.sidebarCollapsed && "md:justify-center md:px-0",
                    currentView === item.id && "bg-primary/10 text-primary hover:bg-primary/15"
                  )}
                  onClick={() => go(item.id as View)}
                >
                  <span className="relative shrink-0">
                    <item.icon className="h-4 w-4" />
                    {item.id === 'review' && settings.sidebarCollapsed && <DueBadge count={dueCount} placement="icon" />}
                  </span>
                  <span className={cn("font-medium", settings.sidebarCollapsed && "md:hidden")}>{item.label}</span>
                  {item.id === 'review' && !settings.sidebarCollapsed && <DueBadge count={dueCount} />}
                </Button>
              ))}
            </nav>
          </ScrollArea>

          <div className={cn("p-4 border-t border-hairline text-xs text-muted-foreground text-center", settings.sidebarCollapsed && "md:hidden")}>
            Briklet v1.0.0
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {!isFocusedSurface && <header className="app-top-bar border-b border-hairline flex items-center justify-between px-3 sm:px-6 frosted-glass bg-background/80 sticky top-0 z-30">
          <div className="flex items-center gap-4">
            {/* Burger — desktop only now: toggles the icons-only rail
                (persisted in settings). Below md the navigation lives in the
                bottom tab bar, so there is no drawer to open. */}
            <Button
              variant="ghost"
              size="icon"
              className="hidden md:inline-flex"
              aria-label={settings.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={() => updateSettings({ sidebarCollapsed: !settings.sidebarCollapsed })}
            >
              <Menu className="h-5 w-5" />
            </Button>
            <h2 className="text-sm font-medium text-muted-foreground uppercase tracking-wider">
              {navItems.find(i => i.id === currentView)?.label || 'Reading'}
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
              <span className="text-sm">Search...</span>
              <kbd className="text-[10px] bg-muted px-1.5 py-0.5 rounded ml-4">⌘K</kbd>
            </Button>

            {/* Settings — mobile only (the bottom bar carries the five main
                destinations; Settings lives in the header as a gear) */}
            <Button
              variant={currentView === 'settings' ? 'secondary' : 'ghost'}
              size="icon"
              className="md:hidden h-9 w-9"
              aria-label="Settings"
              onClick={() => go('settings')}
            >
              <SettingsIcon className="h-4 w-4" />
            </Button>

            {/* Theme Toggle */}
            <Button 
              variant="ghost" 
              size="icon"
              onClick={toggleTheme}
              className="h-9 w-9"
            >
              <Sun className="h-4 w-4 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
              <Moon className="absolute h-4 w-4 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
              <span className="sr-only">Toggle theme</span>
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
      <nav className="app-bottom-bar md:hidden fixed z-40 rounded-[28px] border border-white/30 frosted-glass bg-background/72 shadow-[0_14px_42px_rgba(24,18,10,0.18)] dark:border-white/15 dark:bg-background/68 dark:shadow-[0_16px_44px_rgba(0,0,0,0.42)]">
        <div className="grid grid-cols-5 gap-0.5 p-1.5">
          {mobileNavItems.map(item => {
            const active = currentView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-label={item.id === 'review' && dueCount > 0
                  ? `Review, ${dueCount} card${dueCount === 1 ? '' : 's'} due`
                  : item.label}
                aria-current={active ? 'page' : undefined}
                onClick={() => go(item.id as View)}
                className={cn(
                  "relative flex min-h-[58px] touch-manipulation flex-col items-center justify-center gap-1 rounded-[22px] px-0.5 py-1.5 text-[11px] font-medium transition-[transform,color,background-color,box-shadow] duration-200 select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/60 active:scale-[0.96]",
                  active
                    ? "liquid-glass -translate-y-1 border border-white/35 bg-background/72 text-primary shadow-[0_8px_22px_rgba(72,47,17,0.16)] dark:border-white/15 dark:bg-background/62 dark:shadow-[0_9px_24px_rgba(0,0,0,0.38)]"
                    : "text-muted-foreground hover:bg-background/35 hover:text-foreground",
                )}
              >
                <span className="relative">
                  <item.icon className="h-[22px] w-[22px]" />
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
        <TooltipProvider>
          <ToastProvider>
            <ErrorBoundary>
              <AppContent />
            </ErrorBoundary>
          </ToastProvider>
        </TooltipProvider>
      </AppProvider>
    </ThemeProvider>
  );
}
