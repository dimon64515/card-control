import { useEffect } from 'react';

const STYLE_ELEMENT_ID = 'limon-dynamic-print-page';

/**
 * Dynamically synchronizes the active `@page` orientation and margins in `<head>`.
 *
 * Avoids Chromium/Firefox named-page transition quirks (such as an empty first page
 * or wrong orientation in the print dialog when switching between A4 landscape
 * shift schedules and A4 portrait receipts/vacation schedules).
 */
export function usePrintPageStyle(
  orientation: 'landscape' | 'portrait',
  margin: string
): void {
  useEffect(() => {
    let styleEl = document.getElementById(STYLE_ELEMENT_ID) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = STYLE_ELEMENT_ID;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = `@page { size: A4 ${orientation}; margin: ${margin}; }`;

    return () => {
      const current = document.getElementById(STYLE_ELEMENT_ID);
      if (current) {
        current.textContent = '';
      }
    };
  }, [orientation, margin]);
}
