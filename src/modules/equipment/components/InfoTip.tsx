import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';

export interface InfoTipProps {
  /** Tooltip body text or structured JSX */
  content: React.ReactNode;
  /** Accessible label for the small info trigger */
  ariaLabel?: string;
  /** Optional subtle visual size */
  size?: 'xs' | 'sm';
  /** Extra classes on trigger button */
  className?: string;
}

interface PopoverCoords {
  top: number;
  left: number;
  placement: 'top' | 'bottom';
}

/**
 * Unobtrusive hover/focus info icon that renders its tooltip via a body portal,
 * ensuring it is never clipped by overflow-x-auto / overflow-hidden table wrappers.
 */
export const InfoTip: React.FC<InfoTipProps> = ({
  content,
  ariaLabel = 'Подсказка',
  size = 'sm',
  className = '',
}) => {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);

  const computeCoords = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const tooltipHalfW = 140;
    const margin = 12;
    const rawCenterX = rect.left + rect.width / 2;
    const clampedX = Math.max(
      margin + tooltipHalfW,
      Math.min(window.innerWidth - margin - tooltipHalfW, rawCenterX)
    );
    const placeBelow = rect.top < 110;
    setCoords({
      left: clampedX,
      top: placeBelow ? rect.bottom + 8 : rect.top - 8,
      placement: placeBelow ? 'bottom' : 'top',
    });
  }, []);

  const handleOpen = useCallback(() => {
    computeCoords();
    setOpen(true);
  }, [computeCoords]);

  const handleClose = useCallback(() => {
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onScrollOrResize = () => computeCoords();
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open, computeCoords]);

  const iconCls = size === 'xs' ? 'w-3 h-3' : 'w-3.5 h-3.5';

  return (
    <span className="inline-flex items-center align-middle">
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        onMouseEnter={handleOpen}
        onMouseLeave={handleClose}
        onFocus={handleOpen}
        onBlur={handleClose}
        onClick={(e) => {
          e.stopPropagation();
          if (open) {
            handleClose();
          } else {
            handleOpen();
          }
        }}
        className={`inline-flex items-center justify-center rounded text-[#98A2AE] dark:text-[#66707C] hover:text-[#3E4652] dark:hover:text-[#D1D8E0] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E6C800] transition-colors duration-150 p-0.5 ${className}`}
      >
        <Info className={iconCls} strokeWidth={1.75} />
      </button>

      {open &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            style={{
              position: 'fixed',
              left: `${coords.left}px`,
              top: `${coords.top}px`,
              transform:
                coords.placement === 'top'
                  ? 'translate(-50%, -100%)'
                  : 'translate(-50%, 0)',
            }}
            className="z-[9999] pointer-events-none w-max max-w-[280px] rounded-md bg-[#161A1F] dark:bg-[#252B33] text-[#F3F5F7] border border-[#2F3640] dark:border-[#3E4754] shadow-lg px-2.5 py-2 text-[11px] font-normal leading-relaxed text-left whitespace-normal"
          >
            {content}
          </div>,
          document.body
        )}
    </span>
  );
};
