import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, X } from 'lucide-react';

export interface PersonnelComboboxProps {
  value: string;
  options: string[];
  dismissedOptions?: string[];
  placeholder?: string;
  readOnly?: boolean;
  readOnlyHint?: string;
  variant?: 'cell' | 'excel' | 'form';
  dataCellAttr?: { name: string; value: string };
  focusRingClass?: string;
  onCommit: (nextValue: string) => void;
  onNavigate?: (dir: 'down' | 'up' | 'left' | 'right') => void;
}

function normalizeNameKey(s: string): string {
  return s.trim().replace(/\s+/g, ' ').toLowerCase();
}

export const PersonnelCombobox: React.FC<PersonnelComboboxProps> = ({
  value,
  options,
  dismissedOptions = [],
  placeholder = '',
  readOnly = false,
  readOnlyHint,
  variant = 'cell',
  dataCellAttr,
  focusRingClass = 'focus:ring-[#64748B]',
  onCommit,
  onNavigate,
}) => {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [hasTyped, setHasTyped] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
    width: number;
    openUpward: boolean;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const skipBlurCommitRef = useRef(false);

  // Keep draft synced when external value changes while closed
  useEffect(() => {
    if (!open) {
      setDraft(value);
      setHasTyped(false);
    }
  }, [value, open]);

  const activeSet = useMemo(() => {
    const set = new Set<string>();
    for (const o of options) {
      const k = normalizeNameKey(o);
      if (k) set.add(k);
    }
    return set;
  }, [options]);

  const dismissedSet = useMemo(() => {
    const set = new Set<string>();
    for (const o of dismissedOptions) {
      const k = normalizeNameKey(o);
      if (k && !activeSet.has(k)) set.add(k);
    }
    return set;
  }, [dismissedOptions, activeSet]);

  const isCurrentValueDismissed = useMemo(() => {
    const k = normalizeNameKey(value);
    if (!k) return false;
    return dismissedSet.has(k) || (!activeSet.has(k) && options.length > 0);
  }, [value, dismissedSet, activeSet, options.length]);

  // CRITICAL FIX: Always show ALL active employees on click/focus.
  // Only filter once the user actively types a search query!
  const filteredOptions = useMemo(() => {
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const raw of options) {
      const clean = raw.trim();
      if (!clean) continue;
      const k = normalizeNameKey(clean);
      if (seen.has(k)) continue;
      seen.add(k);
      unique.push(clean);
    }

    if (!hasTyped) {
      return unique;
    }

    const q = normalizeNameKey(draft);
    if (!q) return unique;
    return unique.filter((opt) => normalizeNameKey(opt).includes(q));
  }, [options, hasTyped, draft]);

  const updateMenuPosition = () => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const minWidth = variant === 'form' ? rect.width : Math.max(rect.width, 188);
    const estHeight = Math.min(280, Math.max(120, filteredOptions.length * 32 + 48));
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpward = spaceBelow < estHeight && rect.top > estHeight;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - minWidth - 8));
    const top = openUpward ? Math.max(8, rect.top - 4) : Math.min(window.innerHeight - 8, rect.bottom + 3);
    setMenuPos({ top, left, width: minWidth, openUpward });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updateMenuPosition();
    const onScrollOrResize = () => updateMenuPosition();
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open, filteredOptions.length]);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open]);

  const commitValue = (rawVal: string) => {
    const cleaned = rawVal.trim();
    if (cleaned !== value) {
      onCommit(cleaned);
    }
  };

  const handleOpen = () => {
    if (readOnly) return;
    setDraft(value);
    setHasTyped(false);
    const idx = options.findIndex((o) => normalizeNameKey(o) === normalizeNameKey(value));
    setHighlightIdx(idx >= 0 ? idx : -1);
    setOpen(true);
  };

  const handleSelectOption = (nextVal: string) => {
    skipBlurCommitRef.current = true;
    setDraft(nextVal);
    setHasTyped(false);
    setOpen(false);
    if (nextVal !== value) {
      onCommit(nextVal);
    }
    window.requestAnimationFrame(() => {
      skipBlurCommitRef.current = false;
    });
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    if (readOnly) return;
    const nextFocused = e.relatedTarget as Node | null;
    if (nextFocused && menuRef.current?.contains(nextFocused)) {
      return;
    }
    setOpen(false);
    if (skipBlurCommitRef.current) return;
    commitValue(draft);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (readOnly) return;
    const input = e.currentTarget;

    if (e.key === 'ArrowDown') {
      if (open && filteredOptions.length > 0) {
        e.preventDefault();
        setHighlightIdx((prev) => (prev + 1) % filteredOptions.length);
        return;
      }
      if (onNavigate) {
        e.preventDefault();
        commitValue(draft);
        setOpen(false);
        onNavigate('down');
      }
    } else if (e.key === 'ArrowUp') {
      if (open && filteredOptions.length > 0) {
        e.preventDefault();
        setHighlightIdx((prev) => (prev <= 0 ? filteredOptions.length - 1 : prev - 1));
        return;
      }
      if (onNavigate) {
        e.preventDefault();
        commitValue(draft);
        setOpen(false);
        onNavigate('up');
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (open && highlightIdx >= 0 && highlightIdx < filteredOptions.length) {
        const picked = filteredOptions[highlightIdx];
        handleSelectOption(picked);
        if (onNavigate) onNavigate('down');
      } else {
        commitValue(draft);
        setOpen(false);
        if (onNavigate) onNavigate('down');
      }
    } else if (e.key === 'Tab') {
      if (onNavigate) {
        e.preventDefault();
        if (open && hasTyped && highlightIdx >= 0 && highlightIdx < filteredOptions.length) {
          handleSelectOption(filteredOptions[highlightIdx]);
        } else {
          commitValue(draft);
          setOpen(false);
        }
        onNavigate(e.shiftKey ? 'left' : 'right');
      } else {
        commitValue(draft);
        setOpen(false);
      }
    } else if (
      e.key === 'ArrowRight' &&
      onNavigate &&
      input.selectionStart === input.value.length &&
      input.selectionEnd === input.value.length
    ) {
      e.preventDefault();
      commitValue(draft);
      setOpen(false);
      onNavigate('right');
    } else if (
      e.key === 'ArrowLeft' &&
      onNavigate &&
      input.selectionStart === 0 &&
      input.selectionEnd === 0
    ) {
      e.preventDefault();
      commitValue(draft);
      setOpen(false);
      onNavigate('left');
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setDraft(value);
      setHasTyped(false);
      setOpen(false);
    }
  };

  if (readOnly) {
    return (
      <div
        className={`h-full w-full px-1.5 flex items-center justify-start ${
          variant === 'excel' ? 'text-[11px] font-sans' : 'text-[12px] italic font-normal'
        } leading-none ${
          value
            ? 'text-[#1E293B] dark:text-[#E2E8F0]'
            : 'text-[#94A3B8] dark:text-[#64748B]'
        }`}
        title={readOnlyHint || 'Только чтение'}
      >
        <span className="truncate">{value || '—'}</span>
      </div>
    );
  }

  const extraAttrs = dataCellAttr ? { [dataCellAttr.name]: dataCellAttr.value } : {};

  const inputClass =
    variant === 'form'
      ? 'w-full pl-3 pr-7 py-2 text-xs bg-[#FDF8D6]/60 dark:bg-[#2E2B14]/70 text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md outline-none focus:border-[#E6C800]'
      : variant === 'excel'
        ? 'w-full h-[30px] pl-1.5 pr-5 text-[11px] leading-none bg-transparent outline-none focus:bg-[#F7E87A] dark:focus:bg-[#464018] focus:ring-2 focus:ring-inset focus:ring-[#E6C800] text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#7A8491] dark:placeholder:text-[#7B8591]'
        : `w-full h-full pl-1.5 pr-5 text-[12px] leading-none italic font-normal bg-transparent outline-none transition-colors rounded-[3px] hover:bg-black/[0.03] dark:hover:bg-white/[0.04] focus:bg-white dark:focus:bg-[#121417] focus:ring-2 focus:ring-inset ${focusRingClass} placeholder:text-[#94A3B8] dark:placeholder:text-[#556070] text-left text-[#0F172A] dark:text-[#F3F5F7]`;

  return (
    <div
      ref={containerRef}
      className={`relative ${variant === 'form' ? 'w-full' : 'h-full w-full flex items-center'}`}
    >
      <input
        ref={inputRef}
        type="text"
        autoComplete="off"
        {...extraAttrs}
        value={open ? draft : value}
        placeholder={placeholder}
        onFocus={handleOpen}
        onClick={() => {
          if (!open) handleOpen();
        }}
        onChange={(e) => {
          const next = e.target.value;
          setDraft(next);
          setHasTyped(true);
          setHighlightIdx(0);
          if (!open) setOpen(true);
          if (variant === 'form') {
            onCommit(next);
          }
        }}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        className={inputClass}
      />

      <button
        type="button"
        tabIndex={-1}
        aria-label="Показать список фамилий"
        onMouseDown={(e) => {
          e.preventDefault();
          if (open) {
            setOpen(false);
          } else {
            inputRef.current?.focus();
            handleOpen();
          }
        }}
        className={`absolute right-0.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-[#64748B] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC] transition-colors ${
          variant === 'form' ? 'right-1.5' : ''
        }`}
      >
        <ChevronDown
          className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open &&
        menuPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={{
              position: 'fixed',
              left: `${menuPos.left}px`,
              width: `${menuPos.width}px`,
              ...(menuPos.openUpward
                ? { bottom: `${window.innerHeight - menuPos.top}px` }
                : { top: `${menuPos.top}px` }),
            }}
            className="z-[75] bg-white dark:bg-[#1B1F24] border border-[#CBD5E1] dark:border-[#3A414B] rounded-lg shadow-xl overflow-hidden text-xs"
          >
            {/* Header showing full staff count & quick clear */}
            <div className="px-2.5 py-1.5 bg-[#F8FAFC] dark:bg-[#222831] border-b border-[#E2E8F0] dark:border-[#2F3742] flex items-center justify-between gap-2 text-[10.5px] text-[#64748B] dark:text-[#94A3B8]">
              <span>
                {hasTyped && draft.trim()
                  ? `Найдено: ${filteredOptions.length} из ${options.length}`
                  : `В штате: ${options.length}`}
              </span>
              {value && (
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelectOption('');
                  }}
                  className="inline-flex items-center gap-0.5 text-[#DC2626] dark:text-[#FCA5A5] hover:underline font-medium"
                >
                  <X className="w-2.5 h-2.5" />
                  Очистить
                </button>
              )}
            </div>

            <div className="max-h-56 overflow-y-auto py-1">
              {/* If current cell holds an archived/dismissed historical surname, show it cleanly as archived */}
              {isCurrentValueDismissed && value.trim() && !hasTyped && (
                <div className="px-2.5 py-1.5 bg-[#FEF3C7]/50 dark:bg-[#332912]/60 border-b border-[#FDE68A]/70 dark:border-[#4D3D19] flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-[#92400E] dark:text-[#FDE68A] truncate">
                    {value}
                  </span>
                  <span className="text-[10px] font-medium text-[#B45309] dark:text-[#FBBF24] shrink-0">
                    уволен / архив
                  </span>
                </div>
              )}

              {filteredOptions.length === 0 ? (
                <div className="px-2.5 py-2 text-[11px] text-[#64748B] dark:text-[#94A3B8] space-y-1">
                  <div>Нет совпадений в справочнике</div>
                  {draft.trim() && (
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectOption(draft.trim());
                      }}
                      className="w-full text-left px-2 py-1 rounded bg-[#FDF8D6] dark:bg-[#2E2B14] text-[#121417] dark:text-[#F3F5F7] font-medium hover:bg-[#F7E87A] dark:hover:bg-[#3F3A16]"
                    >
                      Ввести «{draft.trim()}»
                    </button>
                  )}
                </div>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected = normalizeNameKey(opt) === normalizeNameKey(value);
                  const isHighlighted = idx === highlightIdx;
                  return (
                    <button
                      key={opt}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setHighlightIdx(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectOption(opt);
                      }}
                      className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between gap-2 transition-colors ${
                        isHighlighted
                          ? 'bg-[#FDF8D6] dark:bg-[#2E2B14] text-[#0F172A] dark:text-[#F8FAFC]'
                          : isSelected
                            ? 'bg-[#F1F5F9] dark:bg-[#232A33] text-[#0F172A] dark:text-[#F8FAFC] font-semibold'
                            : 'text-[#1E293B] dark:text-[#E2E8F0] hover:bg-[#F8FAFC] dark:hover:bg-[#232A33]'
                      }`}
                    >
                      <span className="truncate">{opt}</span>
                      {isSelected && (
                        <Check className="w-3.5 h-3.5 text-[#16A34A] dark:text-[#4ADE80] shrink-0" />
                      )}
                    </button>
                  );
                })
              )}

              {hasTyped &&
                draft.trim() &&
                filteredOptions.length > 0 &&
                !filteredOptions.some((o) => normalizeNameKey(o) === normalizeNameKey(draft)) && (
                  <div className="border-t border-[#E2E8F0] dark:border-[#2F3742] mt-1 pt-1 px-1">
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectOption(draft.trim());
                      }}
                      className="w-full px-2 py-1 text-left text-[11px] rounded text-[#475569] dark:text-[#CBD5E1] hover:bg-[#F1F5F9] dark:hover:bg-[#232A33] truncate"
                    >
                      Оставить: «{draft.trim()}»
                    </button>
                  </div>
                )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
