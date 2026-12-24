import React, { createContext, useContext, useEffect } from 'react';
import { createPortal } from 'react-dom';

export interface HeaderPortalContextValue {
  container: HTMLElement | null;
  registerPortal: () => () => void;
}

export const HeaderPortalContext = createContext<HeaderPortalContextValue>({
  container: null,
  registerPortal: () => () => {},
});

export function HeaderPortal({ children }: { children: React.ReactNode }) {
  const { container, registerPortal } = useContext(HeaderPortalContext);

  useEffect(() => {
    return registerPortal();
  }, [registerPortal]);

  if (!container) return null;
  return createPortal(children, container);
}
