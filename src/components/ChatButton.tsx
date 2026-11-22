import { useEffect, useRef, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { Button } from './ui/button';
import { useApp } from '../context/AppContext';
import { chatText } from '../locales/chat';
import BrikkyChatDialog from './BrikkyChatDialog';

/** Interactive elements the floating button must never cover on touch screens. */
const AVOID_SELECTOR = 'button, select, input, textarea, a[href], [role="combobox"], [role="switch"], [role="radio"], [role="slider"]';

export default function ChatButton({ currentTextId, onConfigure, inline = false }: { currentTextId?: string | null; onConfigure?: () => void; inline?: boolean }) {
  const [open, setOpen] = useState(false);
  const { settings, texts } = useApp();
  const currentText = texts.find(text => text.id === currentTextId);
  const label = currentText ? `${chatText(settings.uiLocale, 'askAboutReading')}: ${currentText.title}` : chatText(settings.uiLocale, 'title');
  const buttonRef = useRef<HTMLButtonElement>(null);
  // Phone layouts have little free space: rather than sitting on a CTA or a
  // form control, the floating button fades out while its box overlaps one.
  // Desktop keeps the classic always-visible FAB.
  const [covered, setCovered] = useState(false);

  useEffect(() => {
    if (inline) return;
    const element = buttonRef.current;
    if (!element) return;
    const phone = window.matchMedia('(max-width: 767px)');
    let frame = 0;
    const overlaps = (a: DOMRect, b: DOMRect) => !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
    const check = () => {
      frame = 0;
      if (!phone.matches) { setCovered(false); return; }
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height) { setCovered(false); return; }
      const nodes = document.querySelectorAll<HTMLElement>(AVOID_SELECTOR);
      let hit = false;
      for (const node of nodes) {
        if (node === element || element.contains(node)) continue;
        if (node.closest('[role="dialog"]')) continue; // modal content has its own layer
        const style = getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') continue;
        const rect = node.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        if (overlaps(box, rect)) { hit = true; break; }
      }
      setCovered(hit);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(check); };
    const scroller = document.querySelector('main > div[class*="overflow-auto"]');
    scroller?.addEventListener('scroll', schedule, { passive: true } as AddEventListenerOptions);
    window.addEventListener('resize', schedule);
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'aria-expanded'] });
    const timer = window.setInterval(schedule, 400);
    schedule();
    return () => {
      scroller?.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      observer.disconnect();
      window.clearInterval(timer);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [inline]);

  const floatingClasses = covered
    ? 'pointer-events-none opacity-0'
    : 'opacity-100';

  return <>
    <Button
      ref={buttonRef}
      type="button"
      size={inline ? "icon" : "default"}
      variant={inline ? "ghost" : "default"}
      className={inline
        ? "shrink-0 min-h-11 min-w-11"
        : `fixed bottom-[calc(5.75rem_+_var(--app-safe-bottom))] right-4 z-40 size-11 gap-2 px-0 max-sm:bottom-[calc(6rem_+_var(--app-safe-bottom))] max-sm:size-14 brick-shadow transition-opacity duration-150 sm:w-auto sm:px-4 md:bottom-5 md:right-5 ${floatingClasses}`}
      aria-label={label}
      title={label}
      aria-hidden={!inline && covered ? true : undefined}
      tabIndex={!inline && covered ? -1 : undefined}
      onClick={() => setOpen(true)}
    ><MessageCircle className="h-5 w-5" />{!inline && <span className="hidden sm:inline">{chatText(settings.uiLocale, 'title')}</span>}</Button>
    <BrikkyChatDialog open={open} onOpenChange={setOpen} currentTextId={currentTextId} onConfigure={onConfigure} />
  </>;
}
