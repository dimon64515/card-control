import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  CloudDownload,
  Cpu,
  Download,
  Fuel,
  Gauge,
  Lock,
  Moon,
  Plus,
  Search,
  SlidersHorizontal,
  Sun,
  Trash2,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { UserRole } from '../../../lib/authClient';
import { HeaderPortal } from '../../../lib/headerPortal';
import {
  ComputedDailyRow,
  ComputedEquipmentRow,
  ComputedShiftRow,
  EquipmentJournalDocument,
  EquipmentShiftEntry,
  OperatorEditWindow,
} from '../types';
import {
  getOperatorEditRangeClient,
  isShiftEditableByOperatorClient,
} from '../storageClient';
import {
  formatDurationHMS,
  formatMeterHM,
  formatMonthLabelRu,
  formatRuInt,
  formatRuNum,
  formatRuPercent,
  groupIntegerDigits,
  isoToRuDate,
  parseHoursMinutes,
  parseLocalizedNumber,
} from '../formulaEngine';
import { PersonnelCombobox } from './PersonnelCombobox';

type EditableField =
  | 'machinist'
  | 'filler'
  | 'ku1ReadingMin'
  | 'ku2ReadingMin'
  | 'ku3ReadingMin'
  | 'elecReading'
  | 'vehiclesCount'
  | 'soldCashM3'
  | 'soldBankM3'
  | 'soldFuelCardM3'
  | 'soldStatementM3'
  | 'uzgDirectM3';

const EDITABLE_FIELD_ORDER: EditableField[] = [
  'machinist',
  'filler',
  'ku1ReadingMin',
  'ku2ReadingMin',
  'ku3ReadingMin',
  'elecReading',
  'vehiclesCount',
  'soldCashM3',
  'soldBankM3',
  'soldFuelCardM3',
  'soldStatementM3',
  'uzgDirectM3',
];

type BlockKey = 'ku' | 'sku' | 'elec' | 'sales' | 'uzg';
type ShiftFilter = 'all' | 'day' | 'night';
type RowVisibilityMode = 'all' | 'daily_only' | 'shifts_only';
type DailyMetricMode = 'month_cum' | 'day_only';

export interface EquipmentJournalCardsViewProps {
  doc: EquipmentJournalDocument;
  computedRows: ComputedEquipmentRow[];
  selectedMonth: string;
  availableMonths: string[];
  shelfConfigured: boolean;
  userRole: UserRole;
  todayIso: string;
  operatorWindow: OperatorEditWindow;
  hasTodayEntries: boolean;
  handoffOpen: boolean;
  onToggleHandoff: () => void;
  onSelectMonth: (month: string) => void;
  onUpdateEntry: (entryId: string, patch: Partial<EquipmentShiftEntry>) => void;
  onDeleteDay: (isoDate: string) => void;
  onAddNextDay: () => void;
  onAddToday: () => void;
  onExportExcel: () => void;
  onOpenShelfModal: (preset?: {
    isoDate: string;
    shiftKind?: EquipmentShiftEntry['shiftKind'];
  }) => void;
  onOpenSkuModal: (preset?: {
    isoDate: string;
    shiftKind?: EquipmentShiftEntry['shiftKind'];
  }) => void;
}

function getTodayIsoLocal(): string {
  const now = new Date();
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function formatShortHM(totalMin: number | null): string {
  if (totalMin === null || !Number.isFinite(totalMin)) return '—';
  const sign = totalMin < 0 ? '−' : '';
  const abs = Math.round(Math.abs(totalMin));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `${sign}${groupIntegerDigits(String(h))}:${m < 10 ? `0${m}` : m}`;
}

interface InlineCardCellProps {
  entryId: string;
  field: EditableField;
  displayValue: string;
  align?: 'left' | 'right' | 'center';
  placeholder?: string;
  listId?: string;
  warningMessage?: string;
  isShelfFilled?: boolean;
  readOnly?: boolean;
  readOnlyHint?: string;
  focusRingClass: string;
  onCloudImport?: () => void;
  cloudTitle?: string;
  onCommit: (raw: string) => void;
  onNavigate: (
    entryId: string,
    field: EditableField,
    dir: 'down' | 'up' | 'left' | 'right'
  ) => void;
}

const InlineCardCell: React.FC<InlineCardCellProps> = ({
  entryId,
  field,
  displayValue,
  align = 'right',
  placeholder = '',
  listId,
  warningMessage,
  isShelfFilled = false,
  readOnly = false,
  readOnlyHint,
  focusRingClass,
  onCloudImport,
  cloudTitle,
  onCommit,
  onNavigate,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(displayValue);

  const startEdit = () => {
    if (readOnly) return;
    setDraft(displayValue);
    setEditing(true);
  };

  const commit = () => {
    if (readOnly) return;
    setEditing(false);
    if (draft !== displayValue) {
      onCommit(draft);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (readOnly) return;
    const input = e.currentTarget;
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      commit();
      onNavigate(entryId, field, 'down');
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      commit();
      onNavigate(entryId, field, 'up');
    } else if (e.key === 'Tab') {
      e.preventDefault();
      commit();
      onNavigate(entryId, field, e.shiftKey ? 'left' : 'right');
    } else if (
      e.key === 'ArrowRight' &&
      input.selectionStart === input.value.length &&
      input.selectionEnd === input.value.length
    ) {
      e.preventDefault();
      commit();
      onNavigate(entryId, field, 'right');
    } else if (e.key === 'ArrowLeft' && input.selectionStart === 0 && input.selectionEnd === 0) {
      e.preventDefault();
      commit();
      onNavigate(entryId, field, 'left');
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setDraft(displayValue);
      setEditing(false);
    }
  };

  const alignClass =
    align === 'left' ? 'text-left' : align === 'center' ? 'text-center' : 'text-right';

  if (readOnly) {
    return (
      <div
        className={`h-full w-full px-1.5 flex items-center ${
          align === 'left'
            ? 'justify-start'
            : align === 'center'
              ? 'justify-center'
              : 'justify-end'
        } text-[12px] leading-none italic font-normal ${align === 'right' ? 'tabular-nums' : ''} ${
          warningMessage
            ? 'text-[#991B1B] dark:text-[#FCA5A5] bg-[#FEF2F2]/80 dark:bg-[#2A1519]/80'
            : displayValue
              ? 'text-[#020617] dark:text-[#F8FAFC]'
              : 'text-[#64748B] dark:text-[#64748B]'
        }`}
        title={warningMessage || readOnlyHint || 'Только чтение'}
      >
        <span className="truncate">{displayValue || '—'}</span>
      </div>
    );
  }

  return (
    <div
      className={`relative h-full w-full flex items-center ${
        warningMessage
          ? 'bg-[#FEF2F2] dark:bg-[#2A1519]'
          : isShelfFilled
            ? 'bg-[#ECFDF5]/60 dark:bg-[#143322]/45'
            : ''
      }`}
      title={
        warningMessage ||
        (isShelfFilled ? 'Заполнено из Shelf (можно скорректировать вручную)' : 'Кликните для ввода')
      }
    >
      {onCloudImport && (
        <button
          type="button"
          tabIndex={-1}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation();
            onCloudImport();
          }}
          title={cloudTitle || 'Подтянуть из Shelf'}
          aria-label={cloudTitle || 'Подтянуть из Shelf'}
          className="absolute left-0.5 top-1/2 -translate-y-1/2 z-10 w-4 h-4 inline-flex items-center justify-center rounded text-[#16A34A] dark:text-[#4ADE80] hover:bg-[#DCFCE7] dark:hover:bg-[#14532D]/60 transition-colors"
        >
          <CloudDownload className="w-3 h-3" />
        </button>
      )}
      <input
        type="text"
        data-card-cell={`${entryId}::${field}`}
        list={listId}
        value={editing ? draft : displayValue}
        placeholder={placeholder}
        onFocus={startEdit}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={handleKeyDown}
        className={`w-full h-full ${
          onCloudImport ? 'pl-5 pr-1.5' : 'px-1.5'
        } text-[12px] leading-none italic font-normal bg-transparent outline-none transition-colors rounded-[3px] hover:bg-black/[0.03] dark:hover:bg-white/[0.04] focus:bg-white dark:focus:bg-[#121417] focus:ring-2 focus:ring-inset ${focusRingClass} placeholder:text-[#94A3B8] dark:placeholder:text-[#556070] ${alignClass} ${
          align === 'right' ? 'tabular-nums' : ''
        } ${
          warningMessage
            ? 'text-[#991B1B] dark:text-[#FCA5A5]'
            : 'text-[#020617] dark:text-[#F8FAFC]'
        }`}
      />
    </div>
  );
};

const BLOCK_META: {
  key: BlockKey;
  label: string;
  dotClass: string;
  activeBgClass: string;
}[] = [
  {
    key: 'ku',
    label: 'Показания КУ',
    dotClass: 'bg-[#0284C7]',
    activeBgClass:
      'bg-[#E0F2FE] text-[#0C4A6E] border-[#7DD3FC] dark:bg-[#162A40] dark:text-[#BAE6FD] dark:border-[#1E4B73]',
  },
  {
    key: 'sku',
    label: 'Наработка СКУ',
    dotClass: 'bg-[#D97706]',
    activeBgClass:
      'bg-[#FEF3C7] text-[#78350F] border-[#FCD34D] dark:bg-[#332912] dark:text-[#FDE68A] dark:border-[#6B5014]',
  },
  {
    key: 'elec',
    label: 'Электроэнергия',
    dotClass: 'bg-[#16A34A]',
    activeBgClass:
      'bg-[#DCFCE7] text-[#14532D] border-[#86EFAC] dark:bg-[#153320] dark:text-[#86EFAC] dark:border-[#225C36]',
  },
  {
    key: 'sales',
    label: 'Реализация',
    dotClass: 'bg-[#7C3AED]',
    activeBgClass:
      'bg-[#EDE9FE] text-[#4C1D95] border-[#C4B5FD] dark:bg-[#2B2145] dark:text-[#DDD6FE] dark:border-[#4C397A]',
  },
  {
    key: 'uzg',
    label: 'УЗГ и баланс',
    dotClass: 'bg-[#0891B2]',
    activeBgClass:
      'bg-[#CFFAFE] text-[#155E75] border-[#67E8F9] dark:bg-[#14353E] dark:text-[#A5F3FC] dark:border-[#1D5B6B]',
  },
];

const DEFAULT_VISIBLE_BLOCKS: Record<BlockKey, boolean> = {
  ku: true,
  sku: true,
  elec: true,
  sales: true,
  uzg: true,
};

export const EquipmentJournalCardsView: React.FC<EquipmentJournalCardsViewProps> = ({
  doc,
  computedRows,
  selectedMonth,
  availableMonths,
  shelfConfigured,
  userRole,
  todayIso: serverTodayIso,
  operatorWindow,
  hasTodayEntries,
  handoffOpen,
  onToggleHandoff,
  onSelectMonth,
  onUpdateEntry,
  onDeleteDay,
  onAddNextDay,
  onAddToday,
  onExportExcel,
  onOpenShelfModal,
  onOpenSkuModal,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [shiftFilter, setShiftFilter] = useState<ShiftFilter>('all');
  const [rowMode, setRowMode] = useState<RowVisibilityMode>('all');
  const [dailyMetricMode, setDailyMetricMode] = useState<DailyMetricMode>('day_only');
  const [visibleBlocks, setVisibleBlocks] =
    useState<Record<BlockKey, boolean>>(DEFAULT_VISIBLE_BLOCKS);
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [hoveredRowId, setHoveredRowId] = useState<string | null>(null);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [confirmDeleteIso, setConfirmDeleteIso] = useState<string | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const filterMenuRef = useRef<HTMLDivElement>(null);
  const lastScrolledMonthRef = useRef<string | null>(null);

  const todayIso = serverTodayIso || getTodayIsoLocal();
  const canEditAllDays = userRole === 'admin' || userRole === 'manager';
  const operatorRange = useMemo(
    () => getOperatorEditRangeClient(operatorWindow),
    [operatorWindow]
  );
  const operatorLockHint = `Оператор может редактировать смены с ${isoToRuDate(operatorRange.minIso)} по ${isoToRuDate(operatorRange.maxIso)} (±${operatorRange.windowDays} дня от текущей даты)`;

  // Close filter dropdown on outside click or Escape
  useEffect(() => {
    if (!filterMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (filterMenuRef.current && !filterMenuRef.current.contains(e.target as Node)) {
        setFilterMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFilterMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [filterMenuOpen]);

  // Precompute running monthly electricity and daily payment sums per row so cards have zero visual holes
  const enrichedMaps = useMemo(() => {
    const runningElecByShiftId = new Map<string, number>();
    const runningSkuByShiftId = new Map<string, number>();
    const dailyPaymentsByDate = new Map<
      string,
      { cash: number; bank: number; fuelCard: number; statement: number }
    >();

    let activeMonth = '';
    let cumElec = 0;
    let cumSkuMin = 0;

    for (const row of computedRows) {
      if (row.monthKey !== activeMonth) {
        activeMonth = row.monthKey;
        if (doc.baseline && doc.baseline.monthKey === activeMonth) {
          cumElec = doc.baseline.cumElecKwh;
          cumSkuMin = doc.baseline.cumKuTotalMin;
        } else {
          cumElec = 0;
          cumSkuMin = 0;
        }
      }

      if (row.rowType === 'shift') {
        cumElec = Math.round((cumElec + row.elecConsumedKwh) * 100) / 100;
        cumSkuMin += row.kuTotalShiftMin ?? 0;
        runningElecByShiftId.set(row.id, cumElec);
        runningSkuByShiftId.set(row.id, cumSkuMin);

        const prev = dailyPaymentsByDate.get(row.isoDate) || {
          cash: 0,
          bank: 0,
          fuelCard: 0,
          statement: 0,
        };
        dailyPaymentsByDate.set(row.isoDate, {
          cash: Math.round((prev.cash + (row.entry.soldCashM3 ?? 0)) * 100) / 100,
          bank: Math.round((prev.bank + (row.entry.soldBankM3 ?? 0)) * 100) / 100,
          fuelCard: Math.round((prev.fuelCard + (row.entry.soldFuelCardM3 ?? 0)) * 100) / 100,
          statement: Math.round((prev.statement + (row.entry.soldStatementM3 ?? 0)) * 100) / 100,
        });
      }
    }

    return { runningElecByShiftId, runningSkuByShiftId, dailyPaymentsByDate };
  }, [computedRows, doc.baseline]);

  // Filtered rows respecting month, search query, shift type, and row visibility mode
  const visibleRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();

    const matchedDates = new Set<string>();
    const monthScoped = computedRows.filter(
      (r) => selectedMonth === 'ALL' || r.monthKey === selectedMonth
    );

    for (const row of monthScoped) {
      if (row.rowType === 'shift') {
        const shiftMatch =
          shiftFilter === 'all' ||
          (shiftFilter === 'day' && row.entry.shiftKind === 'day') ||
          (shiftFilter === 'night' &&
            (row.entry.shiftKind === 'night' || row.entry.shiftKind === '00:00 - 08:00'));

        const queryMatch =
          !q ||
          row.dateRu.includes(q) ||
          row.shiftLabel.toLowerCase().includes(q) ||
          row.entry.machinist.toLowerCase().includes(q) ||
          row.entry.filler.toLowerCase().includes(q);

        if (shiftMatch && queryMatch) {
          matchedDates.add(row.isoDate);
        }
      }
    }

    return monthScoped.filter((row) => {
      if (rowMode === 'daily_only' && row.rowType !== 'daily') return false;
      if (rowMode === 'shifts_only' && row.rowType !== 'shift') return false;

      if (row.rowType === 'daily') {
        if (shiftFilter !== 'all') {
          return matchedDates.has(row.isoDate);
        }
        if (!q) return true;
        return row.dateRu.includes(q) || matchedDates.has(row.isoDate);
      }

      const shiftMatch =
        shiftFilter === 'all' ||
        (shiftFilter === 'day' && row.entry.shiftKind === 'day') ||
        (shiftFilter === 'night' &&
          (row.entry.shiftKind === 'night' || row.entry.shiftKind === '00:00 - 08:00'));

      if (!shiftMatch) return false;
      if (!q) return true;

      return (
        row.dateRu.includes(q) ||
        row.shiftLabel.toLowerCase().includes(q) ||
        row.entry.machinist.toLowerCase().includes(q) ||
        row.entry.filler.toLowerCase().includes(q)
      );
    });
  }, [computedRows, selectedMonth, searchTerm, shiftFilter, rowMode]);

  const shiftOrderIds = useMemo(
    () => visibleRows.filter((r): r is ComputedShiftRow => r.rowType === 'shift').map((r) => r.id),
    [visibleRows]
  );

  const prevLastVisibleIsoRef = useRef<string | null>(null);
  const lastVisibleIso =
    visibleRows.length > 0 ? visibleRows[visibleRows.length - 1].isoDate : null;

  // Auto-scroll to the very bottom on initial open, month switch, or when a new day is appended
  useEffect(() => {
    if (visibleRows.length === 0) return;
    const container = scrollContainerRef.current;
    if (!container) return;

    const monthChanged = lastScrolledMonthRef.current !== selectedMonth;
    const newDayAppended =
      lastScrolledMonthRef.current === selectedMonth &&
      prevLastVisibleIsoRef.current !== null &&
      lastVisibleIso !== null &&
      lastVisibleIso > prevLastVisibleIsoRef.current;

    prevLastVisibleIsoRef.current = lastVisibleIso;

    if (!monthChanged && !newDayAppended) return;

    lastScrolledMonthRef.current = selectedMonth;
    const scrollToBottom = () => {
      const el = scrollContainerRef.current;
      if (!el) return;
      el.scrollTop = el.scrollHeight;
    };

    scrollToBottom();
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      scrollToBottom();
      raf2 = window.requestAnimationFrame(scrollToBottom);
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [lastVisibleIso, selectedMonth, visibleRows.length]);

  const monthIdx = availableMonths.indexOf(selectedMonth);
  const handlePrevMonth = () => {
    if (selectedMonth === 'ALL' && availableMonths.length > 0) {
      onSelectMonth(availableMonths[availableMonths.length - 1]);
    } else if (monthIdx > 0) {
      onSelectMonth(availableMonths[monthIdx - 1]);
    }
  };
  const handleNextMonth = () => {
    if (monthIdx >= 0 && monthIdx < availableMonths.length - 1) {
      onSelectMonth(availableMonths[monthIdx + 1]);
    }
  };

  const toggleBlock = (key: BlockKey) => {
    setVisibleBlocks((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      if (!Object.values(next).some(Boolean)) return prev;
      return next;
    });
  };

  const navigateCell = (
    entryId: string,
    field: EditableField,
    dir: 'down' | 'up' | 'left' | 'right'
  ) => {
    let targetId = entryId;
    let targetField = field;

    if (dir === 'down' || dir === 'up') {
      const idx = shiftOrderIds.indexOf(entryId);
      if (idx === -1) return;
      const nextIdx = dir === 'down' ? idx + 1 : idx - 1;
      if (nextIdx < 0 || nextIdx >= shiftOrderIds.length) return;
      targetId = shiftOrderIds[nextIdx];
    } else {
      const fIdx = EDITABLE_FIELD_ORDER.indexOf(field);
      if (fIdx === -1) return;
      const nextFIdx = dir === 'right' ? fIdx + 1 : fIdx - 1;
      if (nextFIdx >= 0 && nextFIdx < EDITABLE_FIELD_ORDER.length) {
        targetField = EDITABLE_FIELD_ORDER[nextFIdx];
      } else if (dir === 'right') {
        const rowIdx = shiftOrderIds.indexOf(entryId);
        if (rowIdx === -1 || rowIdx + 1 >= shiftOrderIds.length) return;
        targetId = shiftOrderIds[rowIdx + 1];
        targetField = EDITABLE_FIELD_ORDER[0];
      } else {
        const rowIdx = shiftOrderIds.indexOf(entryId);
        if (rowIdx <= 0) return;
        targetId = shiftOrderIds[rowIdx - 1];
        targetField = EDITABLE_FIELD_ORDER[EDITABLE_FIELD_ORDER.length - 1];
      }
    }

    setSelectedRowId(targetId);
    window.requestAnimationFrame(() => {
      const el = document.querySelector<HTMLInputElement>(
        `input[data-card-cell="${targetId}::${targetField}"]`
      );
      if (el) {
        el.focus();
        el.select();
      }
    });
  };

  const commitField = (entryId: string, field: EditableField, raw: string) => {
    if (field === 'machinist' || field === 'filler') {
      onUpdateEntry(entryId, { [field]: raw.trim() });
      return;
    }
    if (field === 'ku1ReadingMin' || field === 'ku2ReadingMin' || field === 'ku3ReadingMin') {
      const parsed = parseHoursMinutes(raw);
      onUpdateEntry(entryId, { [field]: parsed, kuSource: 'manual' });
      return;
    }
    if (field === 'vehiclesCount') {
      const parsed = parseLocalizedNumber(raw);
      onUpdateEntry(entryId, {
        vehiclesCount: parsed !== null ? Math.max(0, Math.round(parsed)) : null,
        realizationSource: 'manual',
      });
      return;
    }
    const parsed = parseLocalizedNumber(raw);
    const patch: Partial<EquipmentShiftEntry> = { [field]: parsed };
    if (
      field === 'soldCashM3' ||
      field === 'soldBankM3' ||
      field === 'soldFuelCardM3' ||
      field === 'soldStatementM3'
    ) {
      patch.realizationSource = 'manual';
    }
    onUpdateEntry(entryId, patch);
  };

  const renderDateShiftChip = (
    dateRu: string,
    shiftKind: EquipmentShiftEntry['shiftKind'],
    isFirstOfMonth: boolean,
    isCurrentDay: boolean
  ) => {
    const isDay = shiftKind === 'day';
    const isNight = shiftKind === 'night';
    const chipStyle = isDay
      ? 'bg-[#FEF3C7] text-[#451A03] border-[#F59E0B]/60 dark:bg-[#3B2E12] dark:text-[#FCD34D] dark:border-[#F59E0B]/55'
      : isNight
        ? 'bg-[#E0E7FF] text-[#1E1B4B] border-[#6366F1]/55 dark:bg-[#1E2240] dark:text-[#A5B4FC] dark:border-[#6366F1]/55'
        : 'bg-[#E0F2FE] text-[#082F49] border-[#0284C7]/55 dark:bg-[#122B3B] dark:text-[#7DD3FC] dark:border-[#0284C7]/55';
    const todayRing = isCurrentDay ? 'ring-1 ring-[#16A34A] dark:ring-[#4ADE80]' : '';
    const weightClass = 'font-normal not-italic';
    const shiftTitle = isDay
      ? 'Дневная смена'
      : isNight
        ? 'Ночная смена'
        : 'Смена 00:00 - 08:00';

    return (
      <span
        title={`${dateRu} — ${shiftTitle}`}
        className={`inline-flex items-center justify-between gap-1 px-1.5 py-[3px] rounded border text-[12px] leading-none tabular-nums whitespace-nowrap ${chipStyle} ${todayRing} ${weightClass}`}
      >
        <span className={isFirstOfMonth ? 'text-[#991B1B] dark:text-[#FCA5A5]' : undefined}>
          {dateRu}
        </span>
        {isDay ? (
          <Sun
            className="w-3 h-3 shrink-0 text-[#D97706] dark:text-[#FBBF24]"
            aria-label="День"
          />
        ) : isNight ? (
          <Moon
            className="w-3 h-3 shrink-0 text-[#4F46E5] dark:text-[#818CF8]"
            aria-label="Ночь"
          />
        ) : (
          <Clock
            className="w-3 h-3 shrink-0 text-[#0284C7] dark:text-[#38BDF8]"
            aria-label="00:00 - 08:00"
          />
        )}
      </span>
    );
  };

  const selectedRow = useMemo(
    () => visibleRows.find((r) => r.id === selectedRowId) || null,
    [visibleRows, selectedRowId]
  );

  const rowInteractiveClass = (rowId: string, isDaily: boolean) => {
    const isHovered = hoveredRowId === rowId;
    const isSelected = selectedRowId === rowId;
    if (isDaily) {
      return isSelected
        ? 'ring-2 ring-inset ring-[#E6C800]'
        : isHovered
          ? 'brightness-[0.96] dark:brightness-[1.1]'
          : '';
    }
    if (isSelected) {
      return 'bg-[#FEF9C3]/80 dark:bg-[#3D3615]/70 ring-2 ring-inset ring-[#E6C800]';
    }
    if (isHovered) {
      return 'bg-black/[0.035] dark:bg-white/[0.05]';
    }
    return '';
  };

  const hiddenBlocksCount = Object.values(visibleBlocks).filter((v) => !v).length;
  const activeDropdownFiltersCount =
    (shiftFilter !== 'all' ? 1 : 0) +
    (rowMode !== 'all' ? 1 : 0) +
    (dailyMetricMode !== 'day_only' ? 1 : 0) +
    hiddenBlocksCount;

  const hasFiltersActive =
    searchTerm.trim().length > 0 || activeDropdownFiltersCount > 0;

  const resetAllFilters = () => {
    setSearchTerm('');
    setShiftFilter('all');
    setRowMode('all');
    setDailyMetricMode('day_only');
    setVisibleBlocks(DEFAULT_VISIBLE_BLOCKS);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Clean Prioritized Header Toolbar */}
      <HeaderPortal>
        {/* Left: Month selector + Filters Dropdown + Live search */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg bg-[#F4F5F7] dark:bg-[#1B1F24] overflow-hidden">
            <button
              type="button"
              onClick={handlePrevMonth}
              disabled={selectedMonth !== 'ALL' && monthIdx <= 0}
              className="px-2 py-1.5 text-[#5B6470] dark:text-[#A7B0BA] hover:bg-[#ECEFF2] dark:hover:bg-[#2B313A] disabled:opacity-40 transition-colors"
              aria-label="Предыдущий месяц"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <select
              aria-label="Выбор месяца журнала"
              value={selectedMonth}
              onChange={(e) => onSelectMonth(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] bg-transparent outline-none"
            >
              <option value="ALL" className="dark:bg-[#1B1F24]">
                Все месяцы ({availableMonths.length})
              </option>
              {availableMonths.map((m) => (
                <option key={m} value={m} className="dark:bg-[#1B1F24]">
                  {formatMonthLabelRu(m)}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleNextMonth}
              disabled={selectedMonth === 'ALL' || monthIdx >= availableMonths.length - 1}
              className="px-2 py-1.5 text-[#5B6470] dark:text-[#A7B0BA] hover:bg-[#ECEFF2] dark:hover:bg-[#2B313A] disabled:opacity-40 transition-colors"
              aria-label="Следующий месяц"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Filters Dropdown Menu next to Month Selector */}
          <div ref={filterMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setFilterMenuOpen((v) => !v)}
              aria-expanded={filterMenuOpen}
              aria-haspopup="dialog"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                filterMenuOpen || activeDropdownFiltersCount > 0
                  ? 'bg-[#FDF8D6] dark:bg-[#2E2B14] border-[#E6C800] text-[#121417] dark:text-[#F3F5F7]'
                  : 'bg-[#F4F5F7] dark:bg-[#1B1F24] border-[#D4DAE1] dark:border-[#3A414B] text-[#121417] dark:text-[#F3F5F7] hover:bg-[#ECEFF2] dark:hover:bg-[#2B313A]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#5B6470] dark:text-[#A7B0BA]" />
              <span>Фильтры</span>
              {activeDropdownFiltersCount > 0 && (
                <span className="font-mono tabular-nums text-[11px] font-bold text-[#9A7B00] dark:text-[#E6C800]">
                  ({activeDropdownFiltersCount})
                </span>
              )}
              <ChevronDown
                className={`w-3.5 h-3.5 text-[#5B6470] dark:text-[#A7B0BA] transition-transform ${
                  filterMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {filterMenuOpen && (
              <div
                role="dialog"
                aria-label="Настройки фильтров и отображения журнала"
                className="absolute left-0 top-full mt-1.5 z-50 w-[336px] max-w-[calc(100vw-24px)] bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-xl shadow-xl p-3.5 space-y-3.5"
              >
                {/* Shift Filter */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#5B6470] dark:text-[#A7B0BA]">
                    Смена
                  </div>
                  <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#ECEFF2] dark:bg-[#121417] rounded-lg">
                    {(
                      [
                        { id: 'all', label: 'Все' },
                        { id: 'day', label: 'День' },
                        { id: 'night', label: 'Ночь' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setShiftFilter(opt.id)}
                        className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          shiftFilter === opt.id
                            ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] shadow-xs font-semibold'
                            : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Row Hierarchy Filter */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#5B6470] dark:text-[#A7B0BA]">
                    Строки таблицы
                  </div>
                  <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#ECEFF2] dark:bg-[#121417] rounded-lg">
                    {(
                      [
                        { id: 'all', label: 'Все строки' },
                        { id: 'daily_only', label: 'Сутки' },
                        { id: 'shifts_only', label: 'Смены' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setRowMode(opt.id)}
                        className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          rowMode === opt.id
                            ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] shadow-xs font-semibold'
                            : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Daily Summary Mode */}
                {rowMode !== 'shifts_only' && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-[#5B6470] dark:text-[#A7B0BA]">
                      Значения в строке «Итого за сутки»
                    </div>
                    <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#ECEFF2] dark:bg-[#121417] rounded-lg">
                      <button
                        type="button"
                        onClick={() => setDailyMetricMode('day_only')}
                        className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          dailyMetricMode === 'day_only'
                            ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] shadow-xs font-semibold'
                            : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                        }`}
                      >
                        За сутки
                      </button>
                      <button
                        type="button"
                        onClick={() => setDailyMetricMode('month_cum')}
                        className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          dailyMetricMode === 'month_cum'
                            ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] shadow-xs font-semibold'
                            : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                        }`}
                      >
                        С начала месяца
                      </button>
                    </div>
                  </div>
                )}

                {/* Functional Blocks Visibility */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#5B6470] dark:text-[#A7B0BA]">
                    Отображаемые блоки
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {BLOCK_META.map((blk) => {
                      const active = visibleBlocks[blk.key];
                      return (
                        <button
                          key={blk.key}
                          type="button"
                          onClick={() => toggleBlock(blk.key)}
                          aria-pressed={active}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap ${
                            active
                              ? blk.activeBgClass
                              : 'bg-transparent text-[#7A8491] border-[#D4DAE1] dark:border-[#3A414B] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`w-2 h-2 rounded-xs shrink-0 ${
                              active ? blk.dotClass : 'bg-[#CBD5E1] dark:bg-[#475569]'
                            }`}
                          />
                          {blk.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Footer Reset / Close */}
                <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#2C3440] flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    disabled={!hasFiltersActive}
                    className="text-xs font-medium text-[#DC2626] dark:text-[#FCA5A5] hover:underline disabled:opacity-40 disabled:no-underline"
                  >
                    Сбросить всё
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMenuOpen(false)}
                    className="px-3 py-1 text-xs font-semibold bg-[#121417] dark:bg-[#23282F] text-white rounded-md hover:bg-[#23282F] dark:hover:bg-[#2F3640]"
                  >
                    Готово
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#7A8491] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Дата или фамилия..."
              className="pl-8 pr-7 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#7A8491] outline-none focus:border-[#E6C800] w-44 transition-colors"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                aria-label="Очистить поиск"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#7A8491] hover:text-[#121417] dark:hover:text-[#F3F5F7]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Right: Clean button hierarchy (Quiet secondary group + 1 primary CTA) */}
        <div className="flex flex-wrap items-center gap-2">
          {!canEditAllDays && (
            <span
              className="hidden xl:inline-flex items-center gap-1.5 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap mr-1"
              title={operatorLockHint}
            >
              <Lock className="w-3 h-3 text-[#9A7B00] dark:text-[#E6C800]" />
              {`±${operatorRange.windowDays} дня (${isoToRuDate(operatorRange.minIso).slice(0, 5)}–${isoToRuDate(operatorRange.maxIso).slice(0, 5)})`}
            </span>
          )}

          {/* Secondary Utility Group */}
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                onOpenShelfModal(
                  canEditAllDays
                    ? undefined
                    : operatorWindow.allowPrevNight
                      ? { isoDate: operatorWindow.yesterdayIso, shiftKind: 'night' }
                      : { isoDate: todayIso }
                )
              }
              title={
                shelfConfigured
                  ? 'Автоматически подтянуть реализацию из Shelf'
                  : 'Импорт реализации из CSV-отчёта Shelf'
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] hover:bg-[#F4F5F7] dark:hover:bg-[#2B313A] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <CloudDownload className="w-3.5 h-3.5 text-[#16A34A] dark:text-[#4ADE80]" />
              Shelf
            </button>

            <button
              type="button"
              onClick={() =>
                onOpenSkuModal(
                  canEditAllDays
                    ? undefined
                    : operatorWindow.allowPrevNight
                      ? { isoDate: operatorWindow.yesterdayIso, shiftKind: 'night' }
                      : { isoDate: todayIso }
                )
              }
              title="Опрос компрессоров СКУ (TCP :1966) и импорт kompressor_watch.csv"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] hover:bg-[#F4F5F7] dark:hover:bg-[#2B313A] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Cpu className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#38BDF8]" />
              СКУ
            </button>

            {canEditAllDays ? (
              <button
                type="button"
                onClick={onAddNextDay}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] hover:bg-[#F4F5F7] dark:hover:bg-[#2B313A] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 text-[#5B6470] dark:text-[#A7B0BA]" />
                Сутки
              </button>
            ) : (
              !hasTodayEntries && (
                <button
                  type="button"
                  onClick={onAddToday}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] hover:bg-[#F4F5F7] dark:hover:bg-[#2B313A] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Сегодня
                </button>
              )
            )}

            <button
              type="button"
              onClick={onExportExcel}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] hover:bg-[#F4F5F7] dark:hover:bg-[#2B313A] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-[#5B6470] dark:text-[#A7B0BA]" />
              <span className="hidden sm:inline">XLSX</span>
            </button>
          </div>

          {/* Single Primary CTA */}
          <button
            type="button"
            onClick={onToggleHandoff}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              handoffOpen
                ? 'bg-[#121417] text-[#E6C800] dark:bg-[#F3F5F7] dark:text-[#121417]'
                : 'bg-[#E6C800] text-[#121417] hover:bg-[#F2D829]'
            }`}
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            {handoffOpen ? 'Скрыть сдачу' : 'Сдать смену'}
          </button>
        </div>
      </HeaderPortal>

      {/* Main Isolated Pastel Functional Block Cards (Full-Height Synchronized Row Track) */}
      {visibleRows.length === 0 ? (
        <div className="m-3 sm:m-4 bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-xl p-12 text-center space-y-3">
          <p className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
            Нет записей по текущему фильтру
          </p>
          <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
            Измените параметры фильтра или добавьте новые сутки в журнал.
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            {hasFiltersActive && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="px-3.5 py-2 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg hover:bg-[#ECEFF2] dark:hover:bg-[#2B313A]"
              >
                Сбросить фильтры
              </button>
            )}
            {canEditAllDays && (
              <button
                type="button"
                onClick={onAddNextDay}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" />
                Добавить сутки
              </button>
            )}
          </div>
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          className={`journal-arial-cyr flex-1 overflow-auto min-h-[420px] ${
            selectedRow ? 'max-h-[calc(100vh-128px)]' : 'max-h-[calc(100vh-91px)]'
          }`}
        >
          <div className="flex items-start gap-0 w-max min-w-full">
            {/* =================================================================
                BLOCK 1: СМЕНА И ПЕРСОНАЛ (Sticky Left Card — Slimmer Personnel Columns)
                ================================================================= */}
            <div className="sticky left-0 z-20 shrink-0 border-r border-b border-[#CBD5E1] dark:border-[#3A414B] bg-white dark:bg-[#181C21] overflow-clip shadow-[6px_0_16px_-10px_rgba(15,23,42,0.18)] dark:shadow-[6px_0_18px_-8px_rgba(0,0,0,0.6)]">
              <table className="border-collapse table-fixed w-[304px]">
                <colgroup>
                  <col className="w-[116px]" />
                  <col className="w-[94px]" />
                  <col className="w-[94px]" />
                </colgroup>
                <thead className="sticky top-0 z-30">
                  <tr className="h-[32px] bg-[#EEF2F6] dark:bg-[#222933] border-b border-[#CBD5E1] dark:border-[#3A414B]">
                    <th colSpan={3} className="px-2.5 text-left font-semibold">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[#1E293B] dark:text-[#F1F5F9]">
                          <Users className="w-3.5 h-3.5 text-[#475569] dark:text-[#94A3B8]" />
                          Смена и персонал
                        </span>
                        <span className="text-[11px] font-normal text-[#64748B] dark:text-[#94A3B8]">
                          Закреплено
                        </span>
                      </div>
                    </th>
                  </tr>
                  <tr className="h-[26px] bg-[#F8FAFC] dark:bg-[#1B2028] border-b border-[#CBD5E1] dark:border-[#3A414B] text-[11.5px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                    <th className="px-2 text-left border-r border-[#E2E8F0] dark:border-[#2C3440]">
                      Дата
                    </th>
                    <th className="px-1.5 text-left border-r border-[#E2E8F0] dark:border-[#2C3440]">
                      Машинист
                    </th>
                    <th className="px-1.5 text-left">Наполнитель</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((row) => {
                    if (row.rowType === 'daily') {
                      const d: ComputedDailyRow = row;
                      return (
                        <tr
                          key={d.id}
                          data-card-row-iso={d.isoDate}
                          onMouseEnter={() => setHoveredRowId(d.id)}
                          onMouseLeave={() => setHoveredRowId(null)}
                          onClick={() =>
                            setSelectedRowId((prev) => (prev === d.id ? null : d.id))
                          }
                          className={`h-[32px] bg-[#E2E8F0] dark:bg-[#252C36] text-[#1E293B] dark:text-[#E2E8F0] font-bold cursor-pointer border-b-2 border-[#CBD5E1] dark:border-[#3A4350] transition-colors ${rowInteractiveClass(
                            d.id,
                            true
                          )}`}
                        >
                          <td colSpan={3} className="px-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-[11.5px] font-bold tracking-wide text-[#334155] dark:text-[#CBD5E1] whitespace-nowrap">
                                  ИТОГО ЗА СУТКИ
                                </span>
                                <span
                                  className="text-[#94A3B8] dark:text-[#64748B]"
                                  aria-hidden="true"
                                >
                                  ·
                                </span>
                                <span className="tabular-nums text-[12px] font-bold not-italic text-[#020617] dark:text-[#F8FAFC]">
                                  {d.dateRu}
                                </span>
                                <span className="text-[11px] font-bold not-italic text-[#64748B] dark:text-[#94A3B8] truncate">
                                  {dailyMetricMode === 'day_only' ? '(день)' : '(мес.)'}
                                </span>
                              </div>

                              {canEditAllDays && (
                                <div
                                  className="shrink-0"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {confirmDeleteIso === d.isoDate ? (
                                    <div className="inline-flex items-center gap-0.5">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setConfirmDeleteIso(null);
                                          onDeleteDay(d.isoDate);
                                        }}
                                        className="p-0.5 bg-[#DC2626] text-white rounded hover:bg-[#B91C1C]"
                                        title={`Удалить сутки ${d.dateRu}`}
                                        aria-label={`Подтвердить удаление ${d.dateRu}`}
                                      >
                                        <Check className="w-3 h-3" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteIso(null)}
                                        className="p-0.5 text-[#475569] dark:text-[#CBD5E1] hover:text-[#0F172A] dark:hover:text-white rounded"
                                        title="Отмена"
                                        aria-label="Отмена удаления"
                                      >
                                        <X className="w-3 h-3" />
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteIso(d.isoDate)}
                                      className="p-0.5 text-[#64748B] dark:text-[#94A3B8] hover:text-[#DC2626] dark:hover:text-[#FCA5A5] rounded transition-colors"
                                      title={`Удалить сутки ${d.dateRu}`}
                                      aria-label={`Удалить сутки ${d.dateRu}`}
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    }

                    const s: ComputedShiftRow = row;
                    const isCurrentDay = s.isoDate === todayIso;
                    const isInOperatorWindow = isShiftEditableByOperatorClient(
                      s.isoDate,
                      s.entry.shiftKind,
                      operatorWindow
                    );
                    const isRowEditable = canEditAllDays || isInOperatorWindow;

                    return (
                      <tr
                        key={s.id}
                        data-card-row-iso={s.isoDate}
                        onMouseEnter={() => setHoveredRowId(s.id)}
                        onMouseLeave={() => setHoveredRowId(null)}
                        onClick={() => setSelectedRowId(s.id)}
                        onFocusCapture={() => setSelectedRowId(s.id)}
                        className={`h-[30px] border-b border-[#E2E8F0] dark:border-[#28303B] transition-colors ${rowInteractiveClass(
                          s.id,
                          false
                        )}`}
                      >
                        <td className="px-1.5 text-center border-r border-[#E2E8F0] dark:border-[#28303B]">
                          {renderDateShiftChip(
                            s.dateRu,
                            s.entry.shiftKind,
                            s.isFirstOfMonth,
                            isCurrentDay
                          )}
                        </td>
                        <td className="p-0 h-[30px] border-r border-[#E2E8F0] dark:border-[#28303B]">
                          <PersonnelCombobox
                            value={s.entry.machinist}
                            options={doc.settings.machinists}
                            dismissedOptions={doc.settings.dismissedMachinists}
                            placeholder="Машинист"
                            readOnly={!isRowEditable}
                            readOnlyHint={operatorLockHint}
                            variant="cell"
                            dataCellAttr={{ name: 'data-card-cell', value: `${s.id}::machinist` }}
                            focusRingClass="focus:ring-[#64748B]"
                            onCommit={(raw) => commitField(s.id, 'machinist', raw)}
                            onNavigate={(dir) => navigateCell(s.id, 'machinist', dir)}
                          />
                        </td>
                        <td className="p-0 h-[30px]">
                          <PersonnelCombobox
                            value={s.entry.filler}
                            options={doc.settings.fillers}
                            dismissedOptions={doc.settings.dismissedFillers}
                            placeholder="Наполн."
                            readOnly={!isRowEditable}
                            readOnlyHint={operatorLockHint}
                            variant="cell"
                            dataCellAttr={{ name: 'data-card-cell', value: `${s.id}::filler` }}
                            focusRingClass="focus:ring-[#64748B]"
                            onCommit={(raw) => commitField(s.id, 'filler', raw)}
                            onNavigate={(dir) => navigateCell(s.id, 'filler', dir)}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* =================================================================
                BLOCK 2: ПОКАЗАНИЯ КУ (ч) — Soft Sky Blue Pastel Card
                ================================================================= */}
            {visibleBlocks.ku && (
              <div className="shrink-0 border-b border-r border-[#BFDBFE] dark:border-[#1E3A5F] bg-[#F8FBFF] dark:bg-[#141D26] overflow-clip">
                <table className="border-collapse table-fixed w-[252px]">
                  <colgroup>
                    <col className="w-[84px]" />
                    <col className="w-[84px]" />
                    <col className="w-[84px]" />
                  </colgroup>
                  <thead className="sticky top-0 z-10">
                    <tr className="h-[32px] bg-[#E0F2FE] dark:bg-[#162A40] border-b border-[#BFDBFE] dark:border-[#1E3A5F]">
                      <th colSpan={3} className="px-2.5 text-left font-semibold">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[#0C4A6E] dark:text-[#BAE6FD]">
                            <Gauge className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#38BDF8]" />
                            Показания КУ
                          </span>
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                onOpenSkuModal(
                                  canEditAllDays
                                    ? undefined
                                    : operatorWindow.allowPrevNight
                                      ? { isoDate: operatorWindow.yesterdayIso, shiftKind: 'night' }
                                      : { isoDate: todayIso }
                                )
                              }
                              title="Снять показания компрессоров СКУ или загрузить CSV"
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/80 dark:bg-[#1E3A5F]/80 hover:bg-white dark:hover:bg-[#254A78] text-[10.5px] font-semibold text-[#0369A1] dark:text-[#7DD3FC] border border-[#93C5FD]/80 dark:border-[#2C5587] transition-colors"
                            >
                              <Cpu className="w-2.5 h-2.5" />
                              СКУ
                            </button>
                            <span className="text-[11px] text-[#0369A1] dark:text-[#7DD3FC]">
                              ч:мин
                            </span>
                          </div>
                        </div>
                      </th>
                    </tr>
                    <tr className="h-[26px] bg-[#EFF6FF] dark:bg-[#132233] border-b border-[#BFDBFE] dark:border-[#1E3A5F] text-[11.5px] font-semibold text-[#0369A1] dark:text-[#7DD3FC]">
                      <th className="px-1.5 text-right border-r border-[#DBEAFE] dark:border-[#1B314D]">
                        Ввод КУ 1
                      </th>
                      <th className="px-1.5 text-right border-r border-[#DBEAFE] dark:border-[#1B314D]">
                        Ввод КУ 2
                      </th>
                      <th className="px-1.5 text-right">Ввод КУ 3</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => {
                      if (row.rowType === 'daily') {
                        const d: ComputedDailyRow = row;
                        return (
                          <tr
                            key={d.id}
                            onMouseEnter={() => setHoveredRowId(d.id)}
                            onMouseLeave={() => setHoveredRowId(null)}
                            onClick={() =>
                              setSelectedRowId((prev) => (prev === d.id ? null : d.id))
                            }
                            className={`h-[32px] bg-[#DBEAFE] dark:bg-[#1B3552] text-[#020617] dark:text-[#F8FAFC] font-bold not-italic border-b-2 border-[#93C5FD] dark:border-[#264B73] cursor-pointer transition-colors ${rowInteractiveClass(
                              d.id,
                              true
                            )}`}
                          >
                            <td
                              title={`Суточная наработка КУ 1: ${formatDurationHMS(d.ku1DailyMin, true)}`}
                              className="px-1.5 text-right tabular-nums text-[12px] font-bold not-italic border-r border-[#BFDBFE] dark:border-[#264B73]"
                            >
                              {formatShortHM(d.ku1DailyMin)}
                            </td>
                            <td
                              title={`Суточная наработка КУ 2: ${formatDurationHMS(d.ku2DailyMin, true)}`}
                              className="px-1.5 text-right tabular-nums text-[12px] font-bold not-italic border-r border-[#BFDBFE] dark:border-[#264B73]"
                            >
                              {formatShortHM(d.ku2DailyMin)}
                            </td>
                            <td
                              title={`Суточная наработка КУ 3: ${formatDurationHMS(d.ku3DailyMin, true)}`}
                              className="px-1.5 text-right tabular-nums text-[12px] font-bold not-italic"
                            >
                              {formatShortHM(d.ku3DailyMin)}
                            </td>
                          </tr>
                        );
                      }

                      const s: ComputedShiftRow = row;
                      const warnMap = new Map(s.warnings.map((w) => [w.field, w.message]));
                      const isRowEditable =
                        canEditAllDays ||
                        isShiftEditableByOperatorClient(
                          s.isoDate,
                          s.entry.shiftKind,
                          operatorWindow
                        );

                      return (
                        <tr
                          key={s.id}
                          onMouseEnter={() => setHoveredRowId(s.id)}
                          onMouseLeave={() => setHoveredRowId(null)}
                          onClick={() => setSelectedRowId(s.id)}
                          onFocusCapture={() => setSelectedRowId(s.id)}
                          className={`h-[30px] border-b border-[#DBEAFE] dark:border-[#1B314D] transition-colors ${rowInteractiveClass(
                            s.id,
                            false
                          )}`}
                        >
                          <td className="p-0 h-[30px] border-r border-[#DBEAFE] dark:border-[#1B314D]">
                            <InlineCardCell
                              entryId={s.id}
                              field="ku1ReadingMin"
                              displayValue={formatMeterHM(s.entry.ku1ReadingMin, true)}
                              placeholder="0000:00"
                              warningMessage={warnMap.get('ku1ReadingMin')}
                              isShelfFilled={
                                s.entry.kuSource === 'sku_live' || s.entry.kuSource === 'sku_csv'
                              }
                              readOnly={!isRowEditable}
                              readOnlyHint={operatorLockHint}
                              focusRingClass="focus:ring-[#0284C7]"
                              onCloudImport={
                                isRowEditable
                                  ? () =>
                                      onOpenSkuModal({
                                        isoDate: s.isoDate,
                                        shiftKind: s.entry.shiftKind,
                                      })
                                  : undefined
                              }
                              cloudTitle={`Снять показания КУ с СКУ за ${s.dateRu} (${s.shiftLabel})`}
                              onCommit={(raw) => commitField(s.id, 'ku1ReadingMin', raw)}
                              onNavigate={navigateCell}
                            />
                          </td>
                          <td className="p-0 h-[30px] border-r border-[#DBEAFE] dark:border-[#1B314D]">
                            <InlineCardCell
                              entryId={s.id}
                              field="ku2ReadingMin"
                              displayValue={formatMeterHM(s.entry.ku2ReadingMin, true)}
                              placeholder="0000:00"
                              warningMessage={warnMap.get('ku2ReadingMin')}
                              isShelfFilled={
                                s.entry.kuSource === 'sku_live' || s.entry.kuSource === 'sku_csv'
                              }
                              readOnly={!isRowEditable}
                              readOnlyHint={operatorLockHint}
                              focusRingClass="focus:ring-[#0284C7]"
                              onCommit={(raw) => commitField(s.id, 'ku2ReadingMin', raw)}
                              onNavigate={navigateCell}
                            />
                          </td>
                          <td className="p-0 h-[30px]">
                            <InlineCardCell
                              entryId={s.id}
                              field="ku3ReadingMin"
                              displayValue={formatMeterHM(s.entry.ku3ReadingMin, true)}
                              placeholder="0000:00"
                              warningMessage={warnMap.get('ku3ReadingMin')}
                              isShelfFilled={
                                s.entry.kuSource === 'sku_live' || s.entry.kuSource === 'sku_csv'
                              }
                              readOnly={!isRowEditable}
                              readOnlyHint={operatorLockHint}
                              focusRingClass="focus:ring-[#0284C7]"
                              onCommit={(raw) => commitField(s.id, 'ku3ReadingMin', raw)}
                              onNavigate={navigateCell}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* =================================================================
                BLOCK 3: НАРАБОТКА СКУ (ч) — Warm Sand / Amber Pastel Card
                ================================================================= */}
            {visibleBlocks.sku && (
              <div className="shrink-0 border-b border-r border-[#FDE68A] dark:border-[#4D3D19] bg-[#FFFDF5] dark:bg-[#1F1C14] overflow-clip">
                <table className="border-collapse table-fixed w-[290px]">
                  <colgroup>
                    <col className="w-[66px]" />
                    <col className="w-[66px]" />
                    <col className="w-[66px]" />
                    <col className="w-[92px]" />
                  </colgroup>
                  <thead className="sticky top-0 z-10">
                    <tr className="h-[32px] bg-[#FEF3C7] dark:bg-[#332912] border-b border-[#FDE68A] dark:border-[#4D3D19]">
                      <th colSpan={4} className="px-2.5 text-left font-semibold">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[#78350F] dark:text-[#FDE68A]">
                            <Clock className="w-3.5 h-3.5 text-[#D97706] dark:text-[#FBBF24]" />
                            Наработка СКУ
                          </span>
                          <span className="text-[11.5px] text-[#92400E] dark:text-[#FCD34D]">
                            ч:мин
                          </span>
                        </div>
                      </th>
                    </tr>
                    <tr className="h-[26px] bg-[#FFFBEB] dark:bg-[#262011] border-b border-[#FDE68A] dark:border-[#4D3D19] text-[11.5px] font-semibold text-[#92400E] dark:text-[#FCD34D]">
                      <th className="px-1.5 text-right border-r border-[#FEF3C7] dark:border-[#3A2F15]">
                        СКУ 1
                      </th>
                      <th className="px-1.5 text-right border-r border-[#FEF3C7] dark:border-[#3A2F15]">
                        СКУ 2
                      </th>
                      <th className="px-1.5 text-right border-r border-[#FEF3C7] dark:border-[#3A2F15]">
                        СКУ 3
                      </th>
                      <th className="px-2 text-right font-bold">
                        {dailyMetricMode === 'month_cum' ? 'С нач. мес.' : 'Всего'}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => {
                      if (row.rowType === 'daily') {
                        const d: ComputedDailyRow = row;
                        return (
                          <tr
                            key={d.id}
                            onMouseEnter={() => setHoveredRowId(d.id)}
                            onMouseLeave={() => setHoveredRowId(null)}
                            onClick={() =>
                              setSelectedRowId((prev) => (prev === d.id ? null : d.id))
                            }
                            className={`h-[32px] bg-[#FDE68A]/75 dark:bg-[#3E3114] text-[#020617] dark:text-[#F8FAFC] font-bold not-italic border-b-2 border-[#F59E0B]/45 dark:border-[#6B5014] cursor-pointer transition-colors ${rowInteractiveClass(
                              d.id,
                              true
                            )}`}
                          >
                            <td className="px-1.5 text-right tabular-nums text-[12px] font-bold not-italic border-r border-[#F59E0B]/25 dark:border-[#574317]">
                              {formatShortHM(d.ku1DailyMin)}
                            </td>
                            <td className="px-1.5 text-right tabular-nums text-[12px] font-bold not-italic border-r border-[#F59E0B]/25 dark:border-[#574317]">
                              {formatShortHM(d.ku2DailyMin)}
                            </td>
                            <td className="px-1.5 text-right tabular-nums text-[12px] font-bold not-italic border-r border-[#F59E0B]/25 dark:border-[#574317]">
                              {formatShortHM(d.ku3DailyMin)}
                            </td>
                            <td
                              title={d.formulas.kuMonthCumMin}
                              className="px-2 text-right tabular-nums text-[12.5px] font-bold not-italic"
                            >
                              {dailyMetricMode === 'month_cum'
                                ? formatShortHM(d.kuMonthCumMin)
                                : formatShortHM(d.dailyKuSumMin)}
                            </td>
                          </tr>
                        );
                      }

                      const s: ComputedShiftRow = row;
                      const runningSku = enrichedMaps.runningSkuByShiftId.get(s.id) ?? null;

                      return (
                        <tr
                          key={s.id}
                          onMouseEnter={() => setHoveredRowId(s.id)}
                          onMouseLeave={() => setHoveredRowId(null)}
                          onClick={() => setSelectedRowId(s.id)}
                          onFocusCapture={() => setSelectedRowId(s.id)}
                          className={`h-[30px] border-b border-[#FEF3C7] dark:border-[#332912] text-[#020617] dark:text-[#F8FAFC] font-normal not-italic transition-colors ${rowInteractiveClass(
                            s.id,
                            false
                          )}`}
                        >
                          <td
                            title={s.formulas.ku1DeltaMin}
                            className="px-1.5 text-right tabular-nums text-[12px] font-normal not-italic border-r border-[#FEF3C7] dark:border-[#332912]"
                          >
                            {formatShortHM(s.ku1DeltaMin)}
                          </td>
                          <td
                            title={s.formulas.ku2DeltaMin}
                            className="px-1.5 text-right tabular-nums text-[12px] font-normal not-italic border-r border-[#FEF3C7] dark:border-[#332912]"
                          >
                            {formatShortHM(s.ku2DeltaMin)}
                          </td>
                          <td
                            title={s.formulas.ku3DeltaMin}
                            className="px-1.5 text-right tabular-nums text-[12px] font-normal not-italic border-r border-[#FEF3C7] dark:border-[#332912]"
                          >
                            {formatShortHM(s.ku3DeltaMin)}
                          </td>
                          <td
                            title={s.formulas.kuTotalShiftMin}
                            className="px-2 text-right tabular-nums text-[12.5px] font-normal not-italic text-[#020617] dark:text-[#FCD34D]"
                          >
                            {dailyMetricMode === 'month_cum'
                              ? formatShortHM(runningSku)
                              : formatShortHM(s.kuTotalShiftMin)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* =================================================================
                BLOCK 4: ЭЛЕКТРОЭНЕРГИЯ (кВт·ч) — Soft Mint / Green Pastel Card
                ================================================================= */}
            {visibleBlocks.elec && (
              <div className="shrink-0 border-b border-r border-[#BBF7D0] dark:border-[#1E462C] bg-[#F5FCF7] dark:bg-[#131F18] overflow-clip">
                <table className="border-collapse table-fixed w-[262px]">
                  <colgroup>
                    <col className="w-[86px]" />
                    <col className="w-[84px]" />
                    <col className="w-[92px]" />
                  </colgroup>
                  <thead className="sticky top-0 z-10">
                    <tr className="h-[32px] bg-[#DCFCE7] dark:bg-[#153320] border-b border-[#BBF7D0] dark:border-[#1E462C]">
                      <th colSpan={3} className="px-2.5 text-left font-semibold">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[#14532D] dark:text-[#86EFAC]">
                            <Zap className="w-3.5 h-3.5 text-[#16A34A] dark:text-[#4ADE80]" />
                            Электроэнергия
                          </span>
                          <span className="text-[11.5px] text-[#15803D] dark:text-[#86EFAC]">
                            кВт·ч
                          </span>
                        </div>
                      </th>
                    </tr>
                    <tr className="h-[26px] bg-[#F0FDF4] dark:bg-[#13291B] border-b border-[#BBF7D0] dark:border-[#1E462C] text-[11.5px] font-semibold text-[#15803D] dark:text-[#86EFAC]">
                      <th className="px-1.5 text-right border-r border-[#DCFCE7] dark:border-[#1A3B26]">
                        Счётчик
                      </th>
                      <th className="px-1.5 text-right border-r border-[#DCFCE7] dark:border-[#1A3B26]">
                        За смену
                      </th>
                      <th className="px-2 text-right font-bold">С нач. мес.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => {
                      if (row.rowType === 'daily') {
                        const d: ComputedDailyRow = row;
                        return (
                          <tr
                            key={d.id}
                            onMouseEnter={() => setHoveredRowId(d.id)}
                            onMouseLeave={() => setHoveredRowId(null)}
                            onClick={() =>
                              setSelectedRowId((prev) => (prev === d.id ? null : d.id))
                            }
                            className={`h-[32px] bg-[#BBF7D0]/75 dark:bg-[#1B4329] text-[#020617] dark:text-[#F8FAFC] font-bold not-italic border-b-2 border-[#4ADE80]/55 dark:border-[#245C38] cursor-pointer transition-colors ${rowInteractiveClass(
                              d.id,
                              true
                            )}`}
                          >
                            <td className="px-1.5 text-right tabular-nums text-[12px] font-bold not-italic border-r border-[#86EFAC]/50 dark:border-[#245C38]">
                              {d.elecLastReading !== null
                                ? formatRuNum(d.elecLastReading, 3, true)
                                : '—'}
                            </td>
                            <td
                              title={`Расход эл.эн. за сутки ${d.dateRu}`}
                              className="px-1.5 text-right tabular-nums text-[12px] font-bold not-italic border-r border-[#86EFAC]/50 dark:border-[#245C38]"
                            >
                              {formatRuNum(d.elecDailyKwh, 1)}
                            </td>
                            <td
                              title={d.formulas.elecMonthKwh}
                              className="px-2 text-right tabular-nums text-[12.5px] font-bold not-italic"
                            >
                              {formatRuNum(d.elecMonthKwh, 1)}
                            </td>
                          </tr>
                        );
                      }

                      const s: ComputedShiftRow = row;
                      const warnMap = new Map(s.warnings.map((w) => [w.field, w.message]));
                      const isRowEditable =
                        canEditAllDays ||
                        isShiftEditableByOperatorClient(
                          s.isoDate,
                          s.entry.shiftKind,
                          operatorWindow
                        );
                      const runningElec = enrichedMaps.runningElecByShiftId.get(s.id) ?? 0;

                      return (
                        <tr
                          key={s.id}
                          onMouseEnter={() => setHoveredRowId(s.id)}
                          onMouseLeave={() => setHoveredRowId(null)}
                          onClick={() => setSelectedRowId(s.id)}
                          onFocusCapture={() => setSelectedRowId(s.id)}
                          className={`h-[30px] border-b border-[#DCFCE7] dark:border-[#1A3B26] text-[#020617] dark:text-[#F8FAFC] font-normal transition-colors ${rowInteractiveClass(
                            s.id,
                            false
                          )}`}
                        >
                          <td className="p-0 h-[30px] border-r border-[#DCFCE7] dark:border-[#1A3B26]">
                            <InlineCardCell
                              entryId={s.id}
                              field="elecReading"
                              displayValue={
                                s.entry.elecReading !== null
                                  ? formatRuNum(s.entry.elecReading, 3, true)
                                  : ''
                              }
                              placeholder="0,000"
                              warningMessage={warnMap.get('elecReading')}
                              readOnly={!isRowEditable}
                              readOnlyHint={operatorLockHint}
                              focusRingClass="focus:ring-[#16A34A]"
                              onCommit={(raw) => commitField(s.id, 'elecReading', raw)}
                              onNavigate={navigateCell}
                            />
                          </td>
                          <td
                            title={s.formulas.elecConsumedKwh}
                            className="px-1.5 text-right tabular-nums text-[12px] font-normal not-italic border-r border-[#DCFCE7] dark:border-[#1A3B26]"
                          >
                            {s.elecConsumedKwh > 0 ? formatRuNum(s.elecConsumedKwh, 1) : '—'}
                          </td>
                          <td className="px-2 text-right tabular-nums text-[12.5px] font-normal not-italic text-[#020617] dark:text-[#86EFAC]">
                            {runningElec > 0 ? formatRuNum(runningElec, 1) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* =================================================================
                BLOCK 5: РЕАЛИЗАЦИЯ И СБЫТ (м³) — Soft Lavender / Violet Card
                ================================================================= */}
            {visibleBlocks.sales && (
              <div className="shrink-0 border-b border-r border-[#DDD6FE] dark:border-[#3B2E5E] bg-[#FAF7FF] dark:bg-[#1B1726] overflow-clip">
                <table className="border-collapse table-fixed w-[456px]">
                  <colgroup>
                    <col className="w-[66px]" />
                    <col className="w-[80px]" />
                    <col className="w-[80px]" />
                    <col className="w-[74px]" />
                    <col className="w-[68px]" />
                    <col className="w-[88px]" />
                  </colgroup>
                  <thead className="sticky top-0 z-10">
                    <tr className="h-[32px] bg-[#EDE9FE] dark:bg-[#2B2145] border-b border-[#DDD6FE] dark:border-[#3B2E5E]">
                      <th colSpan={6} className="px-2.5 text-left font-semibold">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[#4C1D95] dark:text-[#DDD6FE]">
                            <Fuel className="w-3.5 h-3.5 text-[#7C3AED] dark:text-[#A78BFA]" />
                            Реализация и сбыт
                          </span>
                          <span className="text-[11.5px] text-[#6D28D9] dark:text-[#C4B5FD]">
                            авто · м³
                          </span>
                        </div>
                      </th>
                    </tr>
                    <tr className="h-[26px] bg-[#F5F3FF] dark:bg-[#211A36] border-b border-[#DDD6FE] dark:border-[#3B2E5E] text-[11.5px] font-semibold text-[#6D28D9] dark:text-[#C4B5FD]">
                      <th className="px-1.5 text-right border-r border-[#EDE9FE] dark:border-[#31264F]">
                        Авто
                      </th>
                      <th className="px-1.5 text-right border-r border-[#EDE9FE] dark:border-[#31264F]">
                        Наличные
                      </th>
                      <th className="px-1.5 text-right border-r border-[#EDE9FE] dark:border-[#31264F]">
                        Безнал
                      </th>
                      <th className="px-1.5 text-right border-r border-[#EDE9FE] dark:border-[#31264F]">
                        Карты
                      </th>
                      <th className="px-1.5 text-right border-r border-[#EDE9FE] dark:border-[#31264F]">
                        Ведом.
                      </th>
                      <th className="px-2 text-right font-bold text-[#4C1D95] dark:text-[#EDE9FE]">
                        Всего, м³
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => {
                      if (row.rowType === 'daily') {
                        const d: ComputedDailyRow = row;
                        const dayPay = enrichedMaps.dailyPaymentsByDate.get(d.isoDate) || {
                          cash: 0,
                          bank: 0,
                          fuelCard: 0,
                          statement: 0,
                        };
                        const isCum = dailyMetricMode === 'month_cum';

                        return (
                          <tr
                            key={d.id}
                            onMouseEnter={() => setHoveredRowId(d.id)}
                            onMouseLeave={() => setHoveredRowId(null)}
                            onClick={() =>
                              setSelectedRowId((prev) => (prev === d.id ? null : d.id))
                            }
                            className={`h-[32px] bg-[#DDD6FE]/80 dark:bg-[#362959] text-[#020617] dark:text-[#F8FAFC] font-bold not-italic border-b-2 border-[#A78BFA]/60 dark:border-[#533E85] cursor-pointer transition-colors ${rowInteractiveClass(
                              d.id,
                              true
                            )}`}
                          >
                            <td className="px-1.5 text-right tabular-nums text-[12px] font-bold not-italic border-r border-[#C4B5FD]/60 dark:border-[#4A3875]">
                              {formatRuInt(isCum ? d.vehiclesMonth : d.vehiclesDaily)}
                            </td>
                            <td className="px-1.5 text-right tabular-nums text-[12px] font-bold not-italic border-r border-[#C4B5FD]/60 dark:border-[#4A3875]">
                              {formatRuNum(isCum ? d.soldCashMonthM3 : dayPay.cash, 1, true)}
                            </td>
                            <td className="px-1.5 text-right tabular-nums text-[12px] font-bold not-italic border-r border-[#C4B5FD]/60 dark:border-[#4A3875]">
                              {formatRuNum(isCum ? d.soldBankMonthM3 : dayPay.bank, 1, true)}
                            </td>
                            <td className="px-1.5 text-right tabular-nums text-[12px] font-bold not-italic border-r border-[#C4B5FD]/60 dark:border-[#4A3875]">
                              {formatRuNum(
                                isCum ? d.soldFuelCardMonthM3 : dayPay.fuelCard,
                                1,
                                true
                              )}
                            </td>
                            <td className="px-1.5 text-right tabular-nums text-[12px] font-bold not-italic border-r border-[#C4B5FD]/60 dark:border-[#4A3875]">
                              {!isCum && dayPay.statement > 0
                                ? formatRuNum(dayPay.statement, 1, true)
                                : '—'}
                            </td>
                            <td
                              title={d.formulas.soldTotalMonthM3}
                              className="px-2 text-right tabular-nums text-[12.5px] font-bold not-italic"
                            >
                              {formatRuNum(isCum ? d.soldTotalMonthM3 : d.soldDailyM3, 1, true)}
                            </td>
                          </tr>
                        );
                      }

                      const s: ComputedShiftRow = row;
                      const isShelf = s.entry.realizationSource === 'shelf';
                      const isInOperatorWindow = isShiftEditableByOperatorClient(
                        s.isoDate,
                        s.entry.shiftKind,
                        operatorWindow
                      );
                      const isRowEditable = canEditAllDays || isInOperatorWindow;
                      const handleCellCloudImport =
                        isInOperatorWindow && isRowEditable
                          ? () =>
                              onOpenShelfModal({
                                isoDate: s.isoDate,
                                shiftKind: s.entry.shiftKind,
                              })
                          : undefined;
                      const cellCloudTitle = `Подтянуть из Shelf за ${s.dateRu} (${s.shiftLabel})`;

                      return (
                        <tr
                          key={s.id}
                          onMouseEnter={() => setHoveredRowId(s.id)}
                          onMouseLeave={() => setHoveredRowId(null)}
                          onClick={() => setSelectedRowId(s.id)}
                          onFocusCapture={() => setSelectedRowId(s.id)}
                          className={`h-[30px] border-b border-[#EDE9FE] dark:border-[#2F244A] transition-colors ${rowInteractiveClass(
                            s.id,
                            false
                          )}`}
                        >
                          <td className="p-0 h-[30px] border-r border-[#EDE9FE] dark:border-[#2F244A]">
                            <InlineCardCell
                              entryId={s.id}
                              field="vehiclesCount"
                              displayValue={
                                s.entry.vehiclesCount !== null
                                  ? formatRuInt(s.entry.vehiclesCount)
                                  : ''
                              }
                              placeholder="0"
                              isShelfFilled={isShelf}
                              readOnly={!isRowEditable}
                              readOnlyHint={operatorLockHint}
                              focusRingClass="focus:ring-[#7C3AED]"
                              onCloudImport={handleCellCloudImport}
                              cloudTitle={cellCloudTitle}
                              onCommit={(raw) => commitField(s.id, 'vehiclesCount', raw)}
                              onNavigate={navigateCell}
                            />
                          </td>
                          <td className="p-0 h-[30px] border-r border-[#EDE9FE] dark:border-[#2F244A]">
                            <InlineCardCell
                              entryId={s.id}
                              field="soldCashM3"
                              displayValue={
                                s.entry.soldCashM3 !== null
                                  ? formatRuNum(s.entry.soldCashM3, 2, true)
                                  : ''
                              }
                              placeholder="0,0"
                              isShelfFilled={isShelf}
                              readOnly={!isRowEditable}
                              readOnlyHint={operatorLockHint}
                              focusRingClass="focus:ring-[#7C3AED]"
                              onCommit={(raw) => commitField(s.id, 'soldCashM3', raw)}
                              onNavigate={navigateCell}
                            />
                          </td>
                          <td className="p-0 h-[30px] border-r border-[#EDE9FE] dark:border-[#2F244A]">
                            <InlineCardCell
                              entryId={s.id}
                              field="soldBankM3"
                              displayValue={
                                s.entry.soldBankM3 !== null
                                  ? formatRuNum(s.entry.soldBankM3, 2, true)
                                  : ''
                              }
                              placeholder="0,0"
                              isShelfFilled={isShelf}
                              readOnly={!isRowEditable}
                              readOnlyHint={operatorLockHint}
                              focusRingClass="focus:ring-[#7C3AED]"
                              onCommit={(raw) => commitField(s.id, 'soldBankM3', raw)}
                              onNavigate={navigateCell}
                            />
                          </td>
                          <td className="p-0 h-[30px] border-r border-[#EDE9FE] dark:border-[#2F244A]">
                            <InlineCardCell
                              entryId={s.id}
                              field="soldFuelCardM3"
                              displayValue={
                                s.entry.soldFuelCardM3 !== null
                                  ? formatRuNum(s.entry.soldFuelCardM3, 2, true)
                                  : ''
                              }
                              placeholder="0,0"
                              isShelfFilled={isShelf}
                              readOnly={!isRowEditable}
                              readOnlyHint={operatorLockHint}
                              focusRingClass="focus:ring-[#7C3AED]"
                              onCommit={(raw) => commitField(s.id, 'soldFuelCardM3', raw)}
                              onNavigate={navigateCell}
                            />
                          </td>
                          <td className="p-0 h-[30px] border-r border-[#EDE9FE] dark:border-[#2F244A]">
                            <InlineCardCell
                              entryId={s.id}
                              field="soldStatementM3"
                              displayValue={
                                s.entry.soldStatementM3 !== null
                                  ? formatRuNum(s.entry.soldStatementM3, 2, true)
                                  : ''
                              }
                              placeholder="0,0"
                              isShelfFilled={isShelf}
                              readOnly={!isRowEditable}
                              readOnlyHint={operatorLockHint}
                              focusRingClass="focus:ring-[#7C3AED]"
                              onCommit={(raw) => commitField(s.id, 'soldStatementM3', raw)}
                              onNavigate={navigateCell}
                            />
                          </td>
                          <td
                            title={s.formulas.soldTotalM3}
                            className="px-2 text-right tabular-nums text-[12.5px] font-normal not-italic text-[#020617] dark:text-[#EDE9FE]"
                          >
                            {s.soldTotalM3 > 0 ? formatRuNum(s.soldTotalM3, 1, true) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* =================================================================
                BLOCK 6: УЗГ И ЭФФЕКТИВНОСТЬ — Soft Cyan / Teal Pastel Card
                ================================================================= */}
            {visibleBlocks.uzg && (
              <div className="shrink-0 border-b border-r border-[#A5F3FC] dark:border-[#1B4954] bg-[#F4FCFC] dark:bg-[#122024] overflow-clip">
                <table className="border-collapse table-fixed w-[420px]">
                  <colgroup>
                    <col className="w-[94px]" />
                    <col className="w-[76px]" />
                    <col className="w-[62px]" />
                    <col className="w-[54px]" />
                    <col className="w-[74px]" />
                    <col className="w-[60px]" />
                  </colgroup>
                  <thead className="sticky top-0 z-10">
                    <tr className="h-[32px] bg-[#CFFAFE] dark:bg-[#14353E] border-b border-[#A5F3FC] dark:border-[#1B4954]">
                      <th colSpan={6} className="px-2.5 text-left font-semibold">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[#155E75] dark:text-[#A5F3FC]">
                            <Activity className="w-3.5 h-3.5 text-[#0891B2] dark:text-[#22D3EE]" />
                            УЗГ и баланс газа
                          </span>
                          <span className="text-[11.5px] text-[#0E7490] dark:text-[#67E8F9]">
                            м³ · кВт·ч/м³
                          </span>
                        </div>
                      </th>
                    </tr>
                    <tr className="h-[26px] bg-[#ECFEFF] dark:bg-[#122B32] border-b border-[#A5F3FC] dark:border-[#1B4954] text-[11.5px] font-semibold text-[#0E7490] dark:text-[#67E8F9]">
                      <th className="px-1.5 text-right border-r border-[#CFFAFE] dark:border-[#193E48]">
                        УЗГ прям.
                      </th>
                      <th className="px-1.5 text-right border-r border-[#CFFAFE] dark:border-[#193E48]">
                        Вход, м³
                      </th>
                      <th className="px-1.5 text-right border-r border-[#CFFAFE] dark:border-[#193E48]">
                        УРЭ
                      </th>
                      <th className="px-1.5 text-right border-r border-[#CFFAFE] dark:border-[#193E48]">
                        м³/ч
                      </th>
                      <th className="px-1.5 text-right border-r border-[#CFFAFE] dark:border-[#193E48] font-bold">
                        Баланс
                      </th>
                      <th className="px-1.5 text-right font-bold">%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => {
                      if (row.rowType === 'daily') {
                        const d: ComputedDailyRow = row;
                        const isCum = dailyMetricMode === 'month_cum';
                        const shownGasIn = isCum ? d.gasInMonthM3 : d.gasInDailyM3;
                        const shownImb = isCum
                          ? d.imbalanceM3
                          : Math.round((d.gasInDailyM3 - d.soldDailyM3) * 100) / 100;
                        const shownImbPct = isCum
                          ? d.imbalancePct
                          : d.soldDailyM3 > 0
                            ? shownImb / d.soldDailyM3
                            : 0;
                        const shownSignal =
                          shownImb <= doc.settings.imbalanceGreenMaxM3 ? 'green' : 'red';

                        return (
                          <tr
                            key={d.id}
                            onMouseEnter={() => setHoveredRowId(d.id)}
                            onMouseLeave={() => setHoveredRowId(null)}
                            onClick={() =>
                              setSelectedRowId((prev) => (prev === d.id ? null : d.id))
                            }
                            className={`h-[32px] bg-[#A5F3FC]/70 dark:bg-[#194450] text-[#020617] dark:text-[#F8FAFC] font-bold not-italic border-b-2 border-[#22D3EE]/50 dark:border-[#246375] cursor-pointer transition-colors ${rowInteractiveClass(
                              d.id,
                              true
                            )}`}
                          >
                            <td className="px-1.5 text-right tabular-nums text-[11.5px] font-bold not-italic text-[#0F172A] dark:text-[#A5F3FC] border-r border-[#67E8F9]/60 dark:border-[#225866]">
                              Итог
                            </td>
                            <td
                              title={d.formulas.gasInMonthM3}
                              className="px-1.5 text-right tabular-nums text-[12px] font-bold not-italic border-r border-[#67E8F9]/60 dark:border-[#225866]"
                            >
                              {formatRuInt(shownGasIn)}
                            </td>
                            <td
                              title={d.formulas.ureKwhPerM3}
                              className="px-1.5 text-right tabular-nums text-[12px] font-bold not-italic border-r border-[#67E8F9]/60 dark:border-[#225866]"
                            >
                              {formatRuNum(d.ureKwhPerM3, 3)}
                            </td>
                            <td
                              title={d.formulas.productivityM3PerH}
                              className="px-1.5 text-right tabular-nums text-[12px] font-bold not-italic border-r border-[#67E8F9]/60 dark:border-[#225866]"
                            >
                              {formatRuInt(d.productivityM3PerH)}
                            </td>
                            <td
                              title={d.formulas.imbalanceM3}
                              className={`px-1.5 text-right tabular-nums text-[12.5px] font-bold not-italic border-r border-[#67E8F9]/60 dark:border-[#225866] ${
                                shownSignal === 'green'
                                  ? 'text-[#14532D] dark:text-[#4ADE80]'
                                  : 'text-[#991B1B] dark:text-[#FCA5A5]'
                              }`}
                            >
                              {formatRuInt(shownImb, true)}
                            </td>
                            <td
                              title={d.formulas.imbalancePct}
                              className="px-1.5 text-right tabular-nums text-[12px] font-bold not-italic"
                            >
                              {formatRuPercent(shownImbPct)}
                            </td>
                          </tr>
                        );
                      }

                      const s: ComputedShiftRow = row;
                      const warnMap = new Map(s.warnings.map((w) => [w.field, w.message]));
                      const isRowEditable =
                        canEditAllDays ||
                        isShiftEditableByOperatorClient(
                          s.isoDate,
                          s.entry.shiftKind,
                          operatorWindow
                        );

                      return (
                        <tr
                          key={s.id}
                          onMouseEnter={() => setHoveredRowId(s.id)}
                          onMouseLeave={() => setHoveredRowId(null)}
                          onClick={() => setSelectedRowId(s.id)}
                          onFocusCapture={() => setSelectedRowId(s.id)}
                          className={`h-[30px] border-b border-[#CFFAFE] dark:border-[#193E48] text-[#020617] dark:text-[#F8FAFC] font-normal transition-colors ${rowInteractiveClass(
                            s.id,
                            false
                          )}`}
                        >
                          <td className="p-0 h-[30px] border-r border-[#CFFAFE] dark:border-[#193E48]">
                            <InlineCardCell
                              entryId={s.id}
                              field="uzgDirectM3"
                              displayValue={
                                s.entry.uzgDirectM3 !== null
                                  ? formatRuNum(s.entry.uzgDirectM3, 1, true)
                                  : ''
                              }
                              placeholder="0,0"
                              warningMessage={warnMap.get('uzgDirectM3')}
                              readOnly={!isRowEditable}
                              readOnlyHint={operatorLockHint}
                              focusRingClass="focus:ring-[#0891B2]"
                              onCommit={(raw) => commitField(s.id, 'uzgDirectM3', raw)}
                              onNavigate={navigateCell}
                            />
                          </td>
                          <td
                            title={s.formulas.gasInShiftM3}
                            className="px-1.5 text-right tabular-nums text-[12px] font-normal not-italic border-r border-[#CFFAFE] dark:border-[#193E48]"
                          >
                            {s.gasInShiftM3 > 0 ? formatRuInt(s.gasInShiftM3) : '—'}
                          </td>
                          <td
                            title={s.formulas.ureKwhPerM3}
                            className="px-1.5 text-right tabular-nums text-[12px] font-normal not-italic border-r border-[#CFFAFE] dark:border-[#193E48]"
                          >
                            {s.ureKwhPerM3 > 0 ? formatRuNum(s.ureKwhPerM3, 3) : '—'}
                          </td>
                          <td
                            title={s.formulas.productivityM3PerH}
                            className="px-1.5 text-right tabular-nums text-[12px] font-normal not-italic border-r border-[#CFFAFE] dark:border-[#193E48]"
                          >
                            {s.productivityM3PerH > 0 ? formatRuInt(s.productivityM3PerH) : '—'}
                          </td>
                          <td
                            title={s.formulas.imbalanceM3}
                            className={`px-1.5 text-right tabular-nums text-[12px] font-normal not-italic border-r border-[#CFFAFE] dark:border-[#193E48] ${
                              s.imbalanceSignal === 'green'
                                ? 'text-[#14532D] dark:text-[#4ADE80]'
                                : 'text-[#991B1B] dark:text-[#FCA5A5]'
                            }`}
                          >
                            {s.gasInShiftM3 > 0 || s.soldTotalM3 > 0
                              ? formatRuInt(s.imbalanceM3, true)
                              : '—'}
                          </td>
                          <td
                            title={s.formulas.imbalancePct}
                            className="px-1.5 text-right tabular-nums text-[12px] font-normal not-italic"
                          >
                            {s.soldTotalM3 > 0 ? formatRuPercent(s.imbalancePct) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Selected Row Formula Inspector Bar */}
      {selectedRow && (
        <div className="journal-arial-cyr shrink-0 bg-white dark:bg-[#1B1F24] border-t border-[#D4DAE1] dark:border-[#3A414B] px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#5B6470] dark:text-[#A7B0BA]">
            <span
              className={`${
                selectedRow.rowType === 'daily' ? 'font-bold' : 'font-normal'
              } text-[#020617] dark:text-[#F8FAFC]`}
            >
              {selectedRow.rowType === 'daily'
                ? `Итог за сутки ${selectedRow.dateRu}`
                : `Смена ${selectedRow.dateRu} (${selectedRow.shiftLabel})`}
            </span>
            <span aria-hidden="true">·</span>
            {selectedRow.rowType === 'shift' ? (
              <>
                <span className="tabular-nums font-normal text-[#020617] dark:text-[#F8FAFC]">
                  СКУ: {formatDurationHMS(selectedRow.kuTotalShiftMin, true) || '—'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums font-normal text-[#020617] dark:text-[#F8FAFC]">
                  Эл.эн: {selectedRow.formulas.elecConsumedKwh}
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums font-normal text-[#020617] dark:text-[#F8FAFC]">
                  Сбыт: {formatRuNum(selectedRow.soldTotalM3, 2)} м³
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums font-normal text-[#020617] dark:text-[#F8FAFC]">
                  Баланс: {selectedRow.formulas.imbalanceM3} (
                  {formatRuPercent(selectedRow.imbalancePct)})
                </span>
              </>
            ) : (
              <>
                <span className="tabular-nums font-bold text-[#020617] dark:text-[#F8FAFC]">
                  СКУ сут.: {formatDurationHMS(selectedRow.dailyKuSumMin, true)} (мес.:{' '}
                  {formatDurationHMS(selectedRow.kuMonthCumMin, true)})
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums font-bold text-[#020617] dark:text-[#F8FAFC]">
                  Эл.эн сут.: {formatRuNum(selectedRow.elecDailyKwh, 1)} кВт·ч
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums font-bold text-[#020617] dark:text-[#F8FAFC]">
                  Газ сут.: {formatRuNum(selectedRow.soldDailyM3, 1)} м³ (
                  {formatRuInt(selectedRow.vehiclesDaily)} авто)
                </span>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={() => setSelectedRowId(null)}
            className="p-1 text-[#5B6470] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded"
            aria-label="Скрыть детали строки"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
