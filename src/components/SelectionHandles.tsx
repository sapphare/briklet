import type { PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/utils';

export interface SelectionHandlePosition {
  x: number;
  y: number;
}

interface SelectionHandlesProps {
  start: SelectionHandlePosition | null;
  end: SelectionHandlePosition | null;
  onHandlePointerDown: (end: 'start' | 'end', event: ReactPointerEvent<HTMLButtonElement>) => void;
  onHandlePointerMove?: (end: 'start' | 'end', event: ReactPointerEvent<HTMLButtonElement>) => void;
  onHandlePointerUp?: (end: 'start' | 'end', event: ReactPointerEvent<HTMLButtonElement>) => void;
}

/**
 * BRK-01 selection handles (UX §1.5): 24px knobs with 44px invisible hit
 * areas (`touch-action: none` so a handle drag never scrolls), anchored to
 * the bottom leading/trailing corners of the first/last selected runs by the
 * hook. Slots: `word-selection-handle-start` / `word-selection-handle-end`.
 */
export default function SelectionHandles({ start, end, onHandlePointerDown, onHandlePointerMove, onHandlePointerUp }: SelectionHandlesProps) {
  const { t } = useTranslation();
  const renderHandle = (endName: 'start' | 'end', pos: SelectionHandlePosition | null) =>
    pos ? (
      <button
        key={endName}
        type="button"
        data-slot={endName === 'start' ? 'word-selection-handle-start' : 'word-selection-handle-end'}
        aria-label={t(endName === 'start' ? 'reading.selectionStartHandleAria' : 'reading.selectionEndHandleAria')}
        className={cn(
          'fixed z-[101] flex h-11 w-11 items-center justify-center -translate-x-1/2 -translate-y-1/2 rounded-full',
          'touch-none select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
        )}
        style={{ left: pos.x, top: pos.y, touchAction: 'none' }}
        onPointerDown={(e) => onHandlePointerDown(endName, e)}
        onPointerMove={onHandlePointerMove ? (e) => onHandlePointerMove(endName, e) : undefined}
        onPointerUp={onHandlePointerUp ? (e) => onHandlePointerUp(endName, e) : undefined}
        onPointerCancel={onHandlePointerUp ? (e) => onHandlePointerUp(endName, e) : undefined}
      >
        <span
          aria-hidden="true"
          className="block h-6 w-6 rounded-full border-2 border-background bg-primary shadow-[0_1px_4px_rgba(0,0,0,0.25)] dark:bg-primary-text"
        />
      </button>
    ) : null;

  return (
    <>
      {renderHandle('start', start)}
      {renderHandle('end', end)}
    </>
  );
}
