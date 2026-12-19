import { useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { Button } from './ui/button';
import { useApp } from '../context/AppContext';
import { chatText } from '../locales/chat';
import { cn } from '../lib/utils';
import BrikkyChatDialog from './BrikkyChatDialog';

/**
 * The one Brikky launcher. Redesign F3/F4 removed the floating FAB (it covered
 * cards and empty states) and the duplicate reader header buttons: this is now
 * a plain in-flow shell/reader button that opens the same dialog everywhere.
 * `showLabel` renders the "Brikky" text row (desktop sidebar footer); the
 * default is icon-only with an accessible name (mobile shell bar, collapsed
 * sidebar rail).
 */
export default function ChatButton({ currentTextId, onConfigure, showLabel = false, className }: {
  currentTextId?: string | null;
  onConfigure?: () => void;
  showLabel?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const { settings, texts } = useApp();
  const currentText = texts.find(text => text.id === currentTextId);
  const label = currentText ? `${chatText(settings.uiLocale, 'askAboutReading')}: ${currentText.title}` : chatText(settings.uiLocale, 'title');

  return <>
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className={cn('shrink-0 min-h-11 min-w-11', showLabel && 'h-11 w-full justify-start gap-2 px-2', className)}
      aria-label={label}
      title={label}
      onClick={() => setOpen(true)}
    >
      <MessageCircle className="h-5 w-5 shrink-0" />
      {showLabel && <span>{chatText(settings.uiLocale, 'title')}</span>}
    </Button>
    <BrikkyChatDialog open={open} onOpenChange={setOpen} currentTextId={currentTextId} onConfigure={onConfigure} />
  </>;
}
