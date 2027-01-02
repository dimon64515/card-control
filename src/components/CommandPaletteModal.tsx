import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Banknote,
  CalendarClock,
  CreditCard,
  Gauge,
  Search,
  User,
  Wrench,
  X,
} from 'lucide-react';
import type { EquipmentJournalDocument } from '../modules/equipment/types';
import type { CashierReceiptRecord } from '../modules/cashier/types';
import type { CardSummary } from '../types/audit';
import { isoToRuDate, shiftKindLabel } from '../modules/equipment/formulaEngine';
import { formatMoney } from '../lib/formatters';

export interface CommandPaletteAction {
  id: string;
  category: 'Разделы' | 'Карты риска' | 'Смены' | 'Простои' | 'Касса' | 'Персонал';
  title: string;
  subtitle?: string;
  keywords: string;
  onSelect: () => void;
}

interface CommandPaletteModalProps {
  isOpen: boolean;
  onClose: () => void;
  navItems: {
    id: string;
    label: string;
    subtitle: string;
    onSelect: () => void;
  }[];
  equipmentDoc: EquipmentJournalDocument | null;
  cashierReceipts: CashierReceiptRecord[];
  cards: CardSummary[];
  canAccessCards: boolean;
  onInspectCard: (cardNumber: string) => void;
  onOpenEquipmentJournal: () => void;
  onOpenDowntimes: () => void;
  onOpenCashierArchive: () => void;
}

function getCategoryIcon(cat: CommandPaletteAction['category']) {
  switch (cat) {
    case 'Карты риска':
      return <CreditCard className="w-3.5 h-3.5 text-[#D97706] dark:text-[#E6C800] shrink-0" />;
    case 'Смены':
      return <CalendarClock className="w-3.5 h-3.5 text-[#2E8B3C] dark:text-[#46B958] shrink-0" />;
    case 'Простои':
      return <Wrench className="w-3.5 h-3.5 text-[#DC2626] dark:text-[#F87171] shrink-0" />;
    case 'Касса':
      return <Banknote className="w-3.5 h-3.5 text-[#2E8B3C] dark:text-[#46B958] shrink-0" />;
    case 'Персонал':
      return <User className="w-3.5 h-3.5 text-[#5B6470] dark:text-[#A7B0BA] shrink-0" />;
    default:
      return <Gauge className="w-3.5 h-3.5 text-[#121417] dark:text-[#E6C800] shrink-0" />;
  }
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  isOpen,
  onClose,
  navItems,
  equipmentDoc,
  cashierReceipts,
  cards,
  canAccessCards,
  onInspectCard,
  onOpenEquipmentJournal,
  onOpenDowntimes,
  onOpenCashierArchive,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  const allItems = useMemo<CommandPaletteAction[]>(() => {
    const list: CommandPaletteAction[] = [];

    // 1. Navigation items
    for (const nav of navItems) {
      list.push({
        id: `nav_${nav.id}`,
        category: 'Разделы',
        title: nav.label,
        subtitle: nav.subtitle,
        keywords: `${nav.label} ${nav.subtitle}`,
        onSelect: () => {
          nav.onSelect();
          onClose();
        },
      });
    }

    // 2. Discount cards (admin / manager only)
    if (canAccessCards && cards.length > 0) {
      for (const c of cards.slice(0, 120)) {
        list.push({
          id: `card_${c.cardNumber}`,
          category: 'Карты риска',
          title: `Карта ${c.cardNumber}`,
          subtitle: `${c.totalSwipes} пров. · скидка ${formatMoney(c.totalDiscount)}${c.topFillerName ? ` · ${c.topFillerName}` : ''}`,
          keywords: `${c.cardNumber} ${c.topFillerName || ''} ${c.riskLevel} ${c.status}`,
          onSelect: () => {
            onInspectCard(c.cardNumber);
            onClose();
          },
        });
      }
    }

    // 3. Cashier safe-bag receipts (latest 80)
    for (const r of cashierReceipts.slice(0, 80)) {
      list.push({
        id: `cash_${r.id}`,
        category: 'Касса',
        title: `Сейфпакет №${r.safeBagNumber}`,
        subtitle: `${isoToRuDate(r.handoverDate)} · ${r.cashierName} · ${formatMoney(r.totalAmount)}`,
        keywords: `${r.safeBagNumber} ${r.cashierName} ${r.handoverDate} ${isoToRuDate(r.handoverDate)} касса сейфпакет`,
        onSelect: () => {
          onOpenCashierArchive();
          onClose();
        },
      });
    }

    // 4. Equipment downtimes (latest 60)
    if (equipmentDoc?.downtimes?.length) {
      const recentDt = [...equipmentDoc.downtimes].slice(-60).reverse();
      for (const d of recentDt) {
        const refDate = d.startIsoDate || d.endIsoDate;
        list.push({
          id: `dt_${d.id}`,
          category: 'Простои',
          title: d.reason || 'Простой оборудования',
          subtitle: `${isoToRuDate(refDate)}${d.machinist ? ` · ${d.machinist}` : ''}${d.actions ? ` · ${d.actions}` : ''}`,
          keywords: `${d.reason} ${d.actions} ${d.machinist} ${refDate} ${isoToRuDate(refDate)} простой то`,
          onSelect: () => {
            onOpenDowntimes();
            onClose();
          },
        });
      }
    }

    // 5. Recent equipment shifts (latest 40)
    if (equipmentDoc?.entries?.length) {
      const recentShifts = [...equipmentDoc.entries].slice(-40).reverse();
      for (const s of recentShifts) {
        list.push({
          id: `sh_${s.id}`,
          category: 'Смены',
          title: `Смена ${isoToRuDate(s.isoDate)} (${shiftKindLabel(s.shiftKind)})`,
          subtitle: `${s.machinist || '—'} / ${s.filler || '—'}`,
          keywords: `${s.isoDate} ${isoToRuDate(s.isoDate)} ${s.machinist} ${s.filler} смена`,
          onSelect: () => {
            onOpenEquipmentJournal();
            onClose();
          },
        });
      }
    }

    // 6. Personnel directory
    if (equipmentDoc?.settings) {
      const staff = new Set<string>([
        ...(equipmentDoc.settings.machinists || []),
        ...(equipmentDoc.settings.fillers || []),
      ]);
      for (const person of staff) {
        const trimmed = person.trim();
        if (!trimmed) continue;
        const isMach = equipmentDoc.settings.machinists.includes(trimmed);
        const isFill = equipmentDoc.settings.fillers.includes(trimmed);
        const roleLabel = isMach && isFill ? 'Машинист / Наполнитель' : isMach ? 'Машинист' : 'Наполнитель';
        list.push({
          id: `staff_${trimmed}`,
          category: 'Персонал',
          title: trimmed,
          subtitle: roleLabel,
          keywords: `${trimmed} ${roleLabel}`,
          onSelect: () => {
            onOpenEquipmentJournal();
            onClose();
          },
        });
      }
    }

    return list;
  }, [
    canAccessCards,
    cards,
    cashierReceipts,
    equipmentDoc,
    navItems,
    onClose,
    onInspectCard,
    onOpenCashierArchive,
    onOpenDowntimes,
    onOpenEquipmentJournal,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // Show navigation items + top 6 recent items when query is empty
      const navOnly = allItems.filter((i) => i.category === 'Разделы');
      const extras = allItems.filter((i) => i.category !== 'Разделы').slice(0, 6);
      return [...navOnly, ...extras];
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    return allItems
      .filter((item) => {
        const hay = `${item.title} ${item.subtitle || ''} ${item.keywords}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      })
      .slice(0, 24);
  }, [allItems, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!isOpen) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((idx) => (filtered.length > 0 ? (idx + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((idx) =>
        filtered.length > 0 ? (idx - 1 + filtered.length) % filtered.length : 0
      );
    } else if (e.key === 'Enter' && filtered[activeIndex]) {
      e.preventDefault();
      filtered[activeIndex].onSelect();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-sm flex items-start justify-center pt-[10vh] px-3"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Быстрый поиск по станции"
        onKeyDown={handleKeyDown}
        className="w-full max-w-xl bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-2xl shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="px-4 py-3 border-b border-[#D4DAE1] dark:border-[#2B313A] flex items-center gap-2.5">
          <Search className="w-4 h-4 text-[#5B6470] dark:text-[#A7B0BA] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск по станции: разделы, № карты, № сейфпакета, дата, фамилия, простой..."
            className="flex-1 bg-transparent text-xs sm:text-sm text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#7A8491] outline-none"
          />
          <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono text-[#5B6470] dark:text-[#A7B0BA] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded">
            Esc
          </kbd>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть поиск"
            className="p-1 text-[#7A8491] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[58vh] overflow-y-auto divide-y divide-[#ECEFF2] dark:divide-[#262C36]">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA]">
              Ничего не найдено по запросу «{query}».
            </div>
          ) : (
            filtered.map((item, idx) => {
              const isSelected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={item.onSelect}
                  className={`w-full px-4 py-2.5 text-left flex items-center justify-between gap-3 transition-colors ${
                    isSelected
                      ? 'bg-[#FDF8D6]/85 dark:bg-[#2E2B14]/70'
                      : 'hover:bg-[#F4F5F7] dark:hover:bg-[#23282F]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {getCategoryIcon(item.category)}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] truncate">
                        {item.title}
                      </div>
                      {item.subtitle && (
                        <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] truncate">
                          {item.subtitle}
                        </div>
                      )}
                    </div>
                  </div>
                  <span className="text-[10px] font-medium text-[#7A8491] dark:text-[#8E98A4] whitespace-nowrap shrink-0">
                    {item.category}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-[#D4DAE1] dark:border-[#2B313A] bg-[#F8FAFC] dark:bg-[#161A1F] flex items-center justify-between text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
          <span className="inline-flex items-center gap-1.5">
            <Activity className="w-3 h-3 text-[#2E8B3C] dark:text-[#46B958]" />
            <span>↑↓ выбор · Enter перейти</span>
          </span>
          <span className="font-mono tabular-nums">{filtered.length} результатов</span>
        </div>
      </div>
    </div>
  );
};
