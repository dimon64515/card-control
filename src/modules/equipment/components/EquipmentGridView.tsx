import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  CloudDownload,
  Download,
  Lock,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { UserRole } from '../../../lib/authClient';
import {
  ComputedDailyRow,
  ComputedEquipmentRow,
  ComputedShiftRow,
  EquipmentJournalDocument,
  EquipmentShiftEntry,
  OperatorEditWindow,
} from '../types';
import { isShiftEditableByOperatorClient } from '../storageClient';
import {
  formatDurationHMS,
  formatMeterHM,
  formatMonthLabelRu,
  formatRuNum,
  formatRuPercent,
  isoToRuDate,
  parseHoursMinutes,
  parseLocalizedNumber,
} from '../formulaEngine';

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

function getTodayIsoLocal(): string {
  const now = new Date();
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

interface EquipmentGridViewProps {
  doc: EquipmentJournalDocument;
  computedRows: ComputedEquipmentRow[];
  selectedMonth: string; // 'ALL' or 'YYYY-MM'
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
  onOpenShelfModal: (preset?: { isoDate: string; shiftKind?: EquipmentShiftEntry['shiftKind'] }) => void;
}

interface EditableCellProps {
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
  widthClass: string;
  onCloudImport?: () => void;
  cloudTitle?: string;
  onCommit: (raw: string) => void;
  onNavigate: (
    entryId: string,
    field: EditableField,
    dir: 'down' | 'up' | 'left' | 'right'
  ) => void;
}

const EditableCell: React.FC<EditableCellProps> = ({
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
  widthClass,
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
      <td
        className={`border-r border-b border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 relative ${widthClass} ${
          warningMessage
            ? 'bg-[#FEF2F2] dark:bg-[#2A1519] text-[#DC2626] dark:text-[#FCA5A5] font-semibold'
            : 'bg-[#F8F9FA] dark:bg-[#1E2228] text-[#5B6470] dark:text-[#A7B0BA]'
        } ${alignClass} ${align === 'right' ? 'font-mono tabular-nums' : 'font-sans'} text-[11px]`}
        title={warningMessage || readOnlyHint || 'Только чтение'}
      >
        {displayValue || '—'}
      </td>
    );
  }

  return (
    <td
      className={`border-r border-b border-[#D4DAE1] dark:border-[#3A414B] p-0 relative ${widthClass} ${
        warningMessage
          ? 'bg-[#FEF2F2] dark:bg-[#2A1519]'
          : isShelfFilled
            ? 'bg-[#FAF0A8] dark:bg-[#3A3516]'
            : 'bg-[#FDF8D6] dark:bg-[#2E2B14]'
      }`}
      title={
        warningMessage ||
        (isShelfFilled ? 'Заполнено из Shelf (доступно для ручной правки)' : undefined)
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
          title={cloudTitle || 'Автоматически подтянуть из Shelf за эту смену'}
          aria-label={cloudTitle || 'Подтянуть из Shelf'}
          className="absolute left-0.5 top-1/2 -translate-y-1/2 z-10 w-4 h-4 inline-flex items-center justify-center rounded text-[#2E8B3C] dark:text-[#46B958] hover:bg-[#EDF7EF] dark:hover:bg-[#16291A] transition-colors"
        >
          <CloudDownload className="w-3 h-3" />
        </button>
      )}
      <input
        type="text"
        data-eq-cell={`${entryId}::${field}`}
        list={listId}
        value={editing ? draft : displayValue}
        placeholder={placeholder}
        onFocus={startEdit}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={handleKeyDown}
        className={`w-full h-[30px] ${
          onCloudImport ? 'pl-5 pr-1.5' : 'px-1.5'
        } text-[11px] leading-none bg-transparent outline-none focus:bg-[#F7E87A] dark:focus:bg-[#464018] focus:ring-2 focus:ring-inset focus:ring-[#E6C800] placeholder:text-[#7A8491] dark:placeholder:text-[#7B8591] transition-colors ${alignClass} ${
          align === 'right' ? 'font-mono tabular-nums' : 'font-sans'
        } ${
          warningMessage
            ? 'text-[#DC2626] dark:text-[#FCA5A5] font-semibold'
            : 'text-[#121417] dark:text-[#F3F5F7]'
        }`}
      />
    </td>
  );
};

export const EquipmentGridView: React.FC<EquipmentGridViewProps> = ({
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
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [compactView, setCompactView] = useState(false);
  const [confirmDeleteIso, setConfirmDeleteIso] = useState<string | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const lastScrolledMonthRef = useRef<string | null>(null);

  const todayIso = serverTodayIso || getTodayIsoLocal();
  const canEditAllDays = userRole === 'admin' || userRole === 'manager';
  const operatorLockHint = operatorWindow.allowPrevNight
    ? `Оператор может редактировать ${isoToRuDate(todayIso)} и вчерашнюю ночь ${isoToRuDate(operatorWindow.yesterdayIso)} (до ${operatorWindow.prevNightUntilHour}:00)`
    : `Оператор может редактировать только сегодняшний день (${isoToRuDate(todayIso)})`;

  const visibleRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return computedRows.filter((row) => {
      if (selectedMonth !== 'ALL' && row.monthKey !== selectedMonth) {
        return false;
      }
      if (!q) return true;
      if (row.rowType === 'shift') {
        return (
          row.dateRu.includes(q) ||
          row.shiftLabel.toLowerCase().includes(q) ||
          row.entry.machinist.toLowerCase().includes(q) ||
          row.entry.filler.toLowerCase().includes(q)
        );
      }
      return row.dateRu.includes(q);
    });
  }, [computedRows, selectedMonth, searchTerm]);

  const shiftOrderIds = useMemo(
    () => visibleRows.filter((r): r is ComputedShiftRow => r.rowType === 'shift').map((r) => r.id),
    [visibleRows]
  );

  // Auto-scroll to today's (or active editable) row on initial open / month switch
  useEffect(() => {
    if (visibleRows.length === 0) return;
    if (lastScrolledMonthRef.current === selectedMonth) return;
    const container = scrollContainerRef.current;
    if (!container) return;

    const targetIso =
      operatorWindow.allowPrevNight &&
      visibleRows.some((r) => r.isoDate === operatorWindow.yesterdayIso)
        ? operatorWindow.yesterdayIso
        : todayIso;

    const rowEl =
      container.querySelector<HTMLTableRowElement>(`tr[data-eq-row-iso="${targetIso}"]`) ||
      container.querySelector<HTMLTableRowElement>(`tr[data-eq-row-iso="${todayIso}"]`);

    if (rowEl) {
      lastScrolledMonthRef.current = selectedMonth;
      window.requestAnimationFrame(() => {
        rowEl.scrollIntoView({ block: 'center', behavior: 'auto' });
      });
    } else if (selectedMonth !== 'ALL') {
      lastScrolledMonthRef.current = selectedMonth;
    }
  }, [operatorWindow.allowPrevNight, operatorWindow.yesterdayIso, selectedMonth, todayIso, visibleRows]);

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

    window.requestAnimationFrame(() => {
      const el = document.querySelector<HTMLInputElement>(
        `input[data-eq-cell="${targetId}::${targetField}"]`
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
      onUpdateEntry(entryId, { [field]: parsed });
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

  const renderTrafficSignal = (signal: 'green' | 'red', value: number, label: string) => (
    <span className="inline-flex items-center justify-between gap-1.5 w-full">
      <span
        aria-label={signal === 'green' ? 'В пределах порога' : 'Внимание по порогу'}
        className={`w-2.5 h-2.5 rounded-full shrink-0 border ${
          signal === 'green'
            ? 'bg-[#2E8B3C] border-[#236E2E]'
            : 'bg-[#DC2626] border-[#991B1B]'
        }`}
      />
      <span className="font-mono tabular-nums">{label}</span>
    </span>
  );

  const cellTextClass = compactView ? 'text-[10.5px]' : 'text-[11px]';

  return (
    <div className="space-y-3">
      {/* Datalists for quick autocomplete */}
      <datalist id="eq-machinists-list">
        {doc.settings.machinists.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <datalist id="eq-fillers-list">
        {doc.settings.fillers.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>

      {/* Primary Workspace Toolbar */}
      <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-3 flex flex-wrap items-center justify-between gap-2.5">
        {/* Left: Month switcher + employee filter */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center border border-[#D4DAE1] dark:border-[#3A414B] rounded-md bg-[#F4F5F7] dark:bg-[#23282F] overflow-hidden">
            <button
              type="button"
              onClick={handlePrevMonth}
              disabled={selectedMonth !== 'ALL' && monthIdx <= 0}
              className="px-2 py-1.5 text-[#5B6470] dark:text-[#A7B0BA] hover:bg-[#ECEFF2] dark:hover:bg-[#2B313A] disabled:opacity-40 transition-colors"
              aria-label="Предыдущий месяц"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <select
              aria-label="Выбор месяца журнала"
              value={selectedMonth}
              onChange={(e) => onSelectMonth(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] bg-transparent outline-none"
            >
              <option value="ALL" className="dark:bg-[#1B1F24]">Все месяцы ({availableMonths.length})</option>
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
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#7A8491] dark:text-[#7B8591] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Поиск даты или ФИО..."
              className="pl-8 pr-3 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#7A8491] dark:placeholder:text-[#7B8591] outline-none focus:border-[#E6C800] w-44"
            />
          </div>

          <button
            type="button"
            onClick={() => setCompactView((v) => !v)}
            className="px-2.5 py-1.5 text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md hover:bg-[#ECEFF2] dark:hover:bg-[#2B313A] hover:text-[#121417] dark:hover:text-[#F3F5F7] whitespace-nowrap"
          >
            {compactView ? 'Стандартный вид' : 'Компактный вид'}
          </button>
        </div>

        {/* Right: Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {!canEditAllDays && (
            <span
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap"
              title={operatorLockHint}
            >
              <Lock className="w-3 h-3 text-[#9A7B00] dark:text-[#E6C800]" />
              {operatorWindow.allowPrevNight
                ? `Правка: ${isoToRuDate(todayIso)} и ночь ${isoToRuDate(operatorWindow.yesterdayIso)}`
                : `Правка: ${isoToRuDate(todayIso)}`}
            </span>
          )}

          <button
            type="button"
            onClick={onToggleHandoff}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              handoffOpen
                ? 'bg-[#121417] text-[#E6C800] dark:bg-[#F3F5F7] dark:text-[#121417]'
                : 'bg-[#E6C800] text-[#121417] hover:bg-[#F2D829]'
            }`}
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            {handoffOpen ? 'Скрыть форму смены' : 'Сдать смену'}
          </button>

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
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#2E8B3C] dark:text-[#46B958] bg-[#EDF7EF] dark:bg-[#16291A] border border-[#2E8B3C]/40 dark:border-[#46B958]/40 rounded-md hover:bg-[#2E8B3C] hover:text-white dark:hover:bg-[#2E8B3C] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            title={
              shelfConfigured
                ? canEditAllDays
                  ? 'Автоматически подтянуть количество заправок и реализацию по видам оплаты с сервера Shelf'
                  : `Подтянуть реализацию из Shelf (${operatorLockHint})`
                : 'Подключите учётные данные Shelf в .env для автоматической загрузки'
            }
          >
            <CloudDownload className="w-3.5 h-3.5" />
            {canEditAllDays ? 'Подтянуть из Shelf' : 'Shelf'}
          </button>

          {canEditAllDays ? (
            <button
              type="button"
              onClick={onAddNextDay}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] hover:bg-[#ECEFF2] dark:hover:bg-[#2B313A] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Сутки
            </button>
          ) : (
            !hasTodayEntries && (
              <button
                type="button"
                onClick={onAddToday}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] hover:bg-[#ECEFF2] dark:hover:bg-[#2B313A] rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Сегодня ({isoToRuDate(todayIso)})
              </button>
            )
          )}

          <button
            type="button"
            onClick={onExportExcel}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md hover:bg-[#ECEFF2] dark:hover:bg-[#23282F] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5 text-[#5B6470] dark:text-[#A7B0BA]" />
            Экспорт XLSX
          </button>
        </div>
      </div>

      {/* Main Excel-Parity Scrollable Spreadsheet Container */}
      <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
        <div
          ref={scrollContainerRef}
          className="overflow-x-auto max-h-[calc(100vh-200px)] overflow-y-auto"
        >
          <table className="border-collapse w-max min-w-full select-none">
            <thead className="sticky top-0 z-20">
              <tr className="bg-[#ECEFF2] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] text-[11px] font-semibold leading-tight">
                {/* Frozen 4 left columns */}
                <th className="sticky left-0 z-30 bg-[#ECEFF2] dark:bg-[#23282F] border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-2 py-2.5 text-center w-[84px] min-w-[84px]">
                  Дата
                </th>
                <th className="sticky left-[84px] z-30 bg-[#ECEFF2] dark:bg-[#23282F] border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2.5 text-center w-[92px] min-w-[92px]">
                  Смена
                </th>
                <th className="sticky left-[176px] z-30 bg-[#ECEFF2] dark:bg-[#23282F] border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-2 py-2.5 text-center w-[118px] min-w-[118px]">
                  Фамилия машиниста
                </th>
                <th className="sticky left-[294px] z-30 bg-[#ECEFF2] dark:bg-[#23282F] border-r-2 border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-2 py-2.5 text-center w-[118px] min-w-[118px] shadow-[2px_0_4px_-2px_rgba(18,20,23,0.14)] dark:shadow-[2px_0_4px_-2px_rgba(0,0,0,0.55)]">
                  Фамилия наполнителя
                </th>

                {/* Compressor meter inputs */}
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[78px] min-w-[78px]">
                  Ввод КУ 1, ч
                </th>
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[78px] min-w-[78px]">
                  Ввод КУ 2, ч
                </th>
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[78px] min-w-[78px]">
                  Ввод КУ 3, ч
                </th>

                {/* Compressor deltas */}
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[84px] min-w-[84px]">
                  Наработка СКУ 1 за смену., ч
                </th>
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[82px] min-w-[82px]">
                  Наработка СКУ 2 за смену., ч
                </th>
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[82px] min-w-[82px]">
                  Наработка СКУ 3 за смену., ч
                </th>
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[94px] min-w-[94px]">
                  Наработка СКУ с начала месяца., ч
                </th>

                {/* Electricity */}
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[92px] min-w-[92px]">
                  Показания счетчика эл.эн. кВч
                </th>
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[88px] min-w-[88px]">
                  Расход счетчика эл.эн. кВч
                </th>
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[90px] min-w-[90px]">
                  Расход АГНКС с начала месяца кВч
                </th>

                {/* Realization */}
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[76px] min-w-[76px]">
                  Заправлено автомобилей., ед
                </th>
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[88px] min-w-[88px]">
                  реализовано наличка. м3
                </th>
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[88px] min-w-[88px]">
                  реализовано банковская. м3
                </th>
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[78px] min-w-[78px]">
                  реализовано топливная, м3
                </th>
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[78px] min-w-[78px]">
                  Ведомость м3
                </th>
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[92px] min-w-[92px] text-[#9A7B00] dark:text-[#E6C800]">
                  реализовано всего. м3
                </th>

                {/* UZG & Efficiency */}
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[94px] min-w-[94px]">
                  УЗГ прямой м3
                </th>
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[88px] min-w-[88px]">
                  Поступило газа на вход АГНКС смена
                </th>
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[92px] min-w-[92px]">
                  Поступило газа с начала месяца
                </th>
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[68px] min-w-[68px]">
                  УРЭ кВт/ч.м.3
                </th>
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[82px] min-w-[82px]">
                  Производит. станции м3/ч
                </th>
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[86px] min-w-[86px]">
                  Расбаланс, м3
                </th>
                <th className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[72px] min-w-[72px]">
                  Расбаланс, %
                </th>
                <th className="border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-2 text-center w-[54px] min-w-[54px]">
                  Дейст.
                </th>
              </tr>
            </thead>

            <tbody>
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={28} className="p-10 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                    Нет строк по выбранному фильтру. Нажмите «+ Сутки» или импортируйте файл Excel.
                  </td>
                </tr>
              ) : (
                visibleRows.map((row) => {
                  if (row.rowType === 'daily') {
                    const d: ComputedDailyRow = row;
                    const dateClass = d.isFirstOfMonth
                      ? 'text-[#DC2626] dark:text-[#F87171] font-bold italic'
                      : 'text-[#121417] dark:text-[#F3F5F7] font-semibold italic';
                    return (
                      <tr
                        key={d.id}
                        className={`bg-[#EDF7EF] dark:bg-[#16291A] text-[#121417] dark:text-[#F3F5F7] font-semibold italic ${cellTextClass}`}
                      >
                        <td
                          className={`sticky left-0 z-10 bg-[#EDF7EF] dark:bg-[#16291A] border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-2 py-1 text-center font-mono tabular-nums ${dateClass}`}
                        >
                          {d.dateRu}
                        </td>
                        <td className="sticky left-[84px] z-10 bg-[#EDF7EF] dark:bg-[#16291A] border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-2 py-1 text-left font-bold not-italic text-[#2E8B3C] dark:text-[#46B958]">
                          сутки
                        </td>
                        <td className="sticky left-[176px] z-10 bg-[#EDF7EF] dark:bg-[#16291A] border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-2 py-1" />
                        <td className="sticky left-[294px] z-10 bg-[#EDF7EF] dark:bg-[#16291A] border-r-2 border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-2 py-1 shadow-[2px_0_4px_-2px_rgba(18,20,23,0.14)] dark:shadow-[2px_0_4px_-2px_rgba(0,0,0,0.55)]" />

                        {/* KU inputs empty on сутки */}
                        <td className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1" />
                        <td className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1" />
                        <td className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1" />

                        {/* Col K: Cumulative KU hours */}
                        <td
                          title={d.formulas.kuMonthCumMin}
                          className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums"
                        >
                          {formatDurationHMS(d.kuMonthCumMin)}
                        </td>
                        <td className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1" />
                        <td className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1" />

                        {/* Col N */}
                        <td
                          title={d.formulas.colNMin}
                          className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums"
                        >
                          {formatDurationHMS(d.colNMin)}
                        </td>

                        {/* Col O: Last elec meter */}
                        <td className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums">
                          {d.elecLastReading !== null ? formatRuNum(d.elecLastReading, 3, true) : '0'}
                        </td>
                        {/* Col P: Elec month kWh */}
                        <td
                          title={d.formulas.elecMonthKwh}
                          className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums"
                        >
                          {formatRuNum(d.elecMonthKwh, 2)}
                        </td>
                        {/* Col Q: Elec month duplicate */}
                        <td className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums">
                          {formatRuNum(d.elecMonthKwh, 2)}
                        </td>

                        {/* Col R..V: Monthly realization cumulatives */}
                        <td className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums">
                          {d.vehiclesMonth}
                        </td>
                        <td className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums">
                          {formatRuNum(d.soldCashMonthM3, 2, true)}
                        </td>
                        <td className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums">
                          {formatRuNum(d.soldBankMonthM3, 2, true)}
                        </td>
                        <td className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums">
                          {formatRuNum(d.soldFuelCardMonthM3, 2, true)}
                        </td>
                        <td className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1" />

                        {/* Col W: Total sold month */}
                        <td
                          title={d.formulas.soldTotalMonthM3}
                          className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums"
                        >
                          {formatRuNum(d.soldTotalMonthM3, 2, true)}
                        </td>

                        {/* UZG blank on сутки */}
                        <td className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1" />

                        {/* Col AA & AB: Gas in month */}
                        <td
                          title={d.formulas.gasInMonthM3}
                          className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums"
                        >
                          {Math.round(d.gasInMonthM3)}
                        </td>
                        <td className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums">
                          {Math.round(d.gasInMonthM3)}
                        </td>

                        {/* Col AC: URE */}
                        <td
                          title={d.formulas.ureKwhPerM3}
                          className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums"
                        >
                          {formatRuNum(d.ureKwhPerM3, 3)}
                        </td>

                        {/* Col AD: Productivity */}
                        <td
                          title={d.formulas.productivityM3PerH}
                          className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums"
                        >
                          {d.productivityM3PerH}
                        </td>

                        {/* Col AE: Imbalance m3 + Traffic Light */}
                        <td
                          title={d.formulas.imbalanceM3}
                          className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1 text-right"
                        >
                          {renderTrafficSignal(
                            d.imbalanceSignal,
                            d.imbalanceM3,
                            String(Math.round(d.imbalanceM3))
                          )}
                        </td>

                        {/* Col AF: Imbalance % */}
                        <td
                          title={d.formulas.imbalancePct}
                          className="border-r border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums"
                        >
                          {formatRuPercent(d.imbalancePct)}
                        </td>

                        {/* Action: Delete entire day (Admin & Manager only, two-step confirmation) */}
                        <td className="border-b-2 border-[#BFC7D1] dark:border-[#3A414B] px-1 py-1 text-center whitespace-nowrap">
                          {canEditAllDays ? (
                            confirmDeleteIso === d.isoDate ? (
                              <div className="inline-flex items-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmDeleteIso(null);
                                    onDeleteDay(d.isoDate);
                                  }}
                                  className="p-0.5 bg-[#DC2626] text-white rounded hover:bg-[#B91C1C]"
                                  title={`Подтвердить удаление ${d.dateRu}`}
                                  aria-label={`Подтвердить удаление ${d.dateRu}`}
                                >
                                  <Check className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteIso(null)}
                                  className="p-0.5 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded"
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
                                className="p-1 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#DC2626] dark:hover:text-[#F87171] rounded transition-colors"
                                title={`Удалить сутки ${d.dateRu}`}
                                aria-label={`Удалить сутки ${d.dateRu}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )
                          ) : (
                            <Lock
                              className="w-3 h-3 mx-auto text-[#BFC7D1] dark:text-[#4B5563]"
                              aria-hidden="true"
                            />
                          )}
                        </td>
                      </tr>
                    );
                  }

                  // Regular shift row
                  const s: ComputedShiftRow = row;
                  const warnMap = new Map(s.warnings.map((w) => [w.field, w.message]));
                  const isMonthFirstShift = s.isFirstOfMonth && s.entry.shiftKind === '00:00 - 08:00';
                  const topBorderClass = isMonthFirstShift
                    ? 'border-t-2 border-t-[#E6C800]'
                    : '';
                  const isShelf = s.entry.realizationSource === 'shelf';
                  const isCurrentDay = s.isoDate === todayIso;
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
                      data-eq-row-iso={s.isoDate}
                      className={`hover:brightness-[0.98] dark:hover:brightness-[1.08] ${cellTextClass} ${topBorderClass}`}
                    >
                      {/* Frozen Date */}
                      <td
                        className={`sticky left-0 z-10 bg-white dark:bg-[#1B1F24] border-r border-b border-[#D4DAE1] dark:border-[#3A414B] px-2 py-1 text-center font-mono tabular-nums ${
                          s.isFirstOfMonth
                            ? 'text-[#DC2626] dark:text-[#F87171] font-bold italic'
                            : isCurrentDay
                              ? 'text-[#2E8B3C] dark:text-[#46B958] font-bold'
                              : 'text-[#121417] dark:text-[#F3F5F7]'
                        }`}
                      >
                        {s.dateRu}
                      </td>

                      {/* Frozen Shift */}
                      <td className="sticky left-[84px] z-10 bg-white dark:bg-[#1B1F24] border-r border-b border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 text-left text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                        {s.shiftLabel}
                      </td>

                      {/* Frozen Machinist */}
                      {isRowEditable ? (
                        <td className="sticky left-[176px] z-10 bg-[#FDF8D6] dark:bg-[#2E2B14] border-r border-b border-[#D4DAE1] dark:border-[#3A414B] p-0 w-[118px]">
                          <input
                            type="text"
                            data-eq-cell={`${s.id}::machinist`}
                            list="eq-machinists-list"
                            defaultValue={s.entry.machinist}
                            key={`${s.id}_m_${s.entry.machinist}`}
                            onBlur={(e) => {
                              if (e.target.value.trim() !== s.entry.machinist) {
                                commitField(s.id, 'machinist', e.target.value);
                              }
                            }}
                            onKeyDown={(e) => {
                              const input = e.currentTarget;
                              if (e.key === 'Enter' || e.key === 'ArrowDown') {
                                e.preventDefault();
                                input.blur();
                                navigateCell(s.id, 'machinist', 'down');
                              } else if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                input.blur();
                                navigateCell(s.id, 'machinist', 'up');
                              } else if (e.key === 'Tab') {
                                e.preventDefault();
                                input.blur();
                                navigateCell(s.id, 'machinist', e.shiftKey ? 'left' : 'right');
                              } else if (
                                e.key === 'ArrowRight' &&
                                input.selectionStart === input.value.length &&
                                input.selectionEnd === input.value.length
                              ) {
                                e.preventDefault();
                                input.blur();
                                navigateCell(s.id, 'machinist', 'right');
                              }
                            }}
                            className="w-full h-[30px] px-1.5 text-[11px] bg-transparent outline-none focus:bg-[#F7E87A] dark:focus:bg-[#464018] focus:ring-2 focus:ring-inset focus:ring-[#E6C800] text-[#121417] dark:text-[#F3F5F7]"
                          />
                        </td>
                      ) : (
                        <td
                          title={operatorLockHint}
                          className="sticky left-[176px] z-10 bg-[#F8F9FA] dark:bg-[#1E2228] border-r border-b border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 w-[118px] text-[11px] text-[#5B6470] dark:text-[#A7B0BA] truncate"
                        >
                          {s.entry.machinist || '—'}
                        </td>
                      )}

                      {/* Frozen Filler */}
                      {isRowEditable ? (
                        <td className="sticky left-[294px] z-10 bg-[#FDF8D6] dark:bg-[#2E2B14] border-r-2 border-b border-[#D4DAE1] dark:border-[#3A414B] border-r-[#BFC7D1] dark:border-r-[#3A414B] p-0 w-[118px] shadow-[2px_0_4px_-2px_rgba(18,20,23,0.14)] dark:shadow-[2px_0_4px_-2px_rgba(0,0,0,0.55)]">
                          <input
                            type="text"
                            data-eq-cell={`${s.id}::filler`}
                            list="eq-fillers-list"
                            defaultValue={s.entry.filler}
                            key={`${s.id}_f_${s.entry.filler}`}
                            onBlur={(e) => {
                              if (e.target.value.trim() !== s.entry.filler) {
                                commitField(s.id, 'filler', e.target.value);
                              }
                            }}
                            onKeyDown={(e) => {
                              const input = e.currentTarget;
                              if (e.key === 'Enter' || e.key === 'ArrowDown') {
                                e.preventDefault();
                                input.blur();
                                navigateCell(s.id, 'filler', 'down');
                              } else if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                input.blur();
                                navigateCell(s.id, 'filler', 'up');
                              } else if (e.key === 'Tab') {
                                e.preventDefault();
                                input.blur();
                                navigateCell(s.id, 'filler', e.shiftKey ? 'left' : 'right');
                              } else if (
                                e.key === 'ArrowRight' &&
                                input.selectionStart === input.value.length &&
                                input.selectionEnd === input.value.length
                              ) {
                                e.preventDefault();
                                input.blur();
                                navigateCell(s.id, 'filler', 'right');
                              } else if (
                                e.key === 'ArrowLeft' &&
                                input.selectionStart === 0 &&
                                input.selectionEnd === 0
                              ) {
                                e.preventDefault();
                                input.blur();
                                navigateCell(s.id, 'filler', 'left');
                              }
                            }}
                            className="w-full h-[30px] px-1.5 text-[11px] bg-transparent outline-none focus:bg-[#F7E87A] dark:focus:bg-[#464018] focus:ring-2 focus:ring-inset focus:ring-[#E6C800] text-[#121417] dark:text-[#F3F5F7]"
                          />
                        </td>
                      ) : (
                        <td
                          title={operatorLockHint}
                          className="sticky left-[294px] z-10 bg-[#F8F9FA] dark:bg-[#1E2228] border-r-2 border-b border-[#D4DAE1] dark:border-[#3A414B] border-r-[#BFC7D1] dark:border-r-[#3A414B] px-1.5 py-1 w-[118px] text-[11px] text-[#5B6470] dark:text-[#A7B0BA] truncate shadow-[2px_0_4px_-2px_rgba(18,20,23,0.14)] dark:shadow-[2px_0_4px_-2px_rgba(0,0,0,0.55)]"
                        >
                          {s.entry.filler || '—'}
                        </td>
                      )}

                      {/* KU 1, 2, 3 Inputs */}
                      <EditableCell
                        entryId={s.id}
                        field="ku1ReadingMin"
                        displayValue={formatMeterHM(s.entry.ku1ReadingMin)}
                        placeholder="ЧЧЧЧЧ:ММ"
                        widthClass="w-[78px]"
                        readOnly={!isRowEditable}
                        readOnlyHint={operatorLockHint}
                        warningMessage={warnMap.get('ku1ReadingMin')}
                        onCommit={(raw) => commitField(s.id, 'ku1ReadingMin', raw)}
                        onNavigate={navigateCell}
                      />
                      <EditableCell
                        entryId={s.id}
                        field="ku2ReadingMin"
                        displayValue={formatMeterHM(s.entry.ku2ReadingMin)}
                        placeholder="ЧЧЧЧЧ:ММ"
                        widthClass="w-[78px]"
                        readOnly={!isRowEditable}
                        readOnlyHint={operatorLockHint}
                        warningMessage={warnMap.get('ku2ReadingMin')}
                        onCommit={(raw) => commitField(s.id, 'ku2ReadingMin', raw)}
                        onNavigate={navigateCell}
                      />
                      <EditableCell
                        entryId={s.id}
                        field="ku3ReadingMin"
                        displayValue={formatMeterHM(s.entry.ku3ReadingMin)}
                        placeholder="ЧЧЧЧЧ:ММ"
                        widthClass="w-[78px]"
                        readOnly={!isRowEditable}
                        readOnlyHint={operatorLockHint}
                        warningMessage={warnMap.get('ku3ReadingMin')}
                        onCommit={(raw) => commitField(s.id, 'ku3ReadingMin', raw)}
                        onNavigate={navigateCell}
                      />

                      {/* Calculated KU deltas */}
                      <td
                        title={s.formulas.ku1DeltaMin || undefined}
                        className="bg-[#F4F5F7] dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border-r border-b border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums"
                      >
                        {s.ku1DeltaMin !== null ? formatDurationHMS(s.ku1DeltaMin) : '—'}
                      </td>
                      <td
                        title={s.formulas.ku2DeltaMin || undefined}
                        className="bg-[#F4F5F7] dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border-r border-b border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums"
                      >
                        {s.ku2DeltaMin !== null ? formatDurationHMS(s.ku2DeltaMin) : '—'}
                      </td>
                      <td
                        title={s.formulas.ku3DeltaMin || undefined}
                        className="bg-[#F4F5F7] dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border-r border-b border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums"
                      >
                        {s.ku3DeltaMin !== null ? formatDurationHMS(s.ku3DeltaMin) : '—'}
                      </td>
                      <td
                        title={s.formulas.kuTotalShiftMin || undefined}
                        className="bg-[#F4F5F7] dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border-r border-b border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums"
                      >
                        {s.kuTotalShiftMin !== null ? formatDurationHMS(s.kuTotalShiftMin) : '—'}
                      </td>

                      {/* Electricity Input + Calculated */}
                      <EditableCell
                        entryId={s.id}
                        field="elecReading"
                        displayValue={
                          s.entry.elecReading !== null
                            ? formatRuNum(s.entry.elecReading, 3, true)
                            : ''
                        }
                        widthClass="w-[92px]"
                        readOnly={!isRowEditable}
                        readOnlyHint={operatorLockHint}
                        warningMessage={warnMap.get('elecReading')}
                        onCommit={(raw) => commitField(s.id, 'elecReading', raw)}
                        onNavigate={navigateCell}
                      />
                      <td
                        title={s.formulas.elecConsumedKwh}
                        className="bg-[#F4F5F7] dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border-r border-b border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums"
                      >
                        {formatRuNum(s.elecConsumedKwh, 2)}
                      </td>
                      <td className="bg-[#F4F5F7] dark:bg-[#1B1F24] border-r border-b border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1" />

                      {/* Realization Inputs (Manual or Shelf; cloud button shown ONLY on current day) */}
                      <EditableCell
                        entryId={s.id}
                        field="vehiclesCount"
                        displayValue={
                          s.entry.vehiclesCount !== null ? String(s.entry.vehiclesCount) : ''
                        }
                        widthClass="w-[76px]"
                        readOnly={!isRowEditable}
                        readOnlyHint={operatorLockHint}
                        isShelfFilled={isShelf}
                        onCloudImport={handleCellCloudImport}
                        cloudTitle={cellCloudTitle}
                        onCommit={(raw) => commitField(s.id, 'vehiclesCount', raw)}
                        onNavigate={navigateCell}
                      />
                      <EditableCell
                        entryId={s.id}
                        field="soldCashM3"
                        displayValue={
                          s.entry.soldCashM3 !== null ? formatRuNum(s.entry.soldCashM3, 2, true) : ''
                        }
                        widthClass="w-[88px]"
                        readOnly={!isRowEditable}
                        readOnlyHint={operatorLockHint}
                        isShelfFilled={isShelf}
                        onCloudImport={handleCellCloudImport}
                        cloudTitle={cellCloudTitle}
                        onCommit={(raw) => commitField(s.id, 'soldCashM3', raw)}
                        onNavigate={navigateCell}
                      />
                      <EditableCell
                        entryId={s.id}
                        field="soldBankM3"
                        displayValue={
                          s.entry.soldBankM3 !== null ? formatRuNum(s.entry.soldBankM3, 2, true) : ''
                        }
                        widthClass="w-[88px]"
                        readOnly={!isRowEditable}
                        readOnlyHint={operatorLockHint}
                        isShelfFilled={isShelf}
                        onCloudImport={handleCellCloudImport}
                        cloudTitle={cellCloudTitle}
                        onCommit={(raw) => commitField(s.id, 'soldBankM3', raw)}
                        onNavigate={navigateCell}
                      />
                      <EditableCell
                        entryId={s.id}
                        field="soldFuelCardM3"
                        displayValue={
                          s.entry.soldFuelCardM3 !== null
                            ? formatRuNum(s.entry.soldFuelCardM3, 2, true)
                            : ''
                        }
                        widthClass="w-[78px]"
                        readOnly={!isRowEditable}
                        readOnlyHint={operatorLockHint}
                        isShelfFilled={isShelf}
                        onCloudImport={handleCellCloudImport}
                        cloudTitle={cellCloudTitle}
                        onCommit={(raw) => commitField(s.id, 'soldFuelCardM3', raw)}
                        onNavigate={navigateCell}
                      />
                      <EditableCell
                        entryId={s.id}
                        field="soldStatementM3"
                        displayValue={
                          s.entry.soldStatementM3 !== null
                            ? formatRuNum(s.entry.soldStatementM3, 2, true)
                            : ''
                        }
                        widthClass="w-[78px]"
                        readOnly={!isRowEditable}
                        readOnlyHint={operatorLockHint}
                        isShelfFilled={isShelf}
                        onCloudImport={handleCellCloudImport}
                        cloudTitle={cellCloudTitle}
                        onCommit={(raw) => commitField(s.id, 'soldStatementM3', raw)}
                        onNavigate={navigateCell}
                      />

                      {/* Total Realized (Col W) */}
                      <td
                        title={s.formulas.soldTotalM3}
                        className="bg-[#F4F5F7] dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border-r border-b border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums font-medium"
                      >
                        {formatRuNum(s.soldTotalM3, 2, true)}
                      </td>

                      {/* UZG Direct */}
                      <EditableCell
                        entryId={s.id}
                        field="uzgDirectM3"
                        displayValue={
                          s.entry.uzgDirectM3 !== null
                            ? formatRuNum(s.entry.uzgDirectM3, 1, true)
                            : ''
                        }
                        widthClass="w-[94px]"
                        readOnly={!isRowEditable}
                        readOnlyHint={operatorLockHint}
                        warningMessage={warnMap.get('uzgDirectM3')}
                        onCommit={(raw) => commitField(s.id, 'uzgDirectM3', raw)}
                        onNavigate={navigateCell}
                      />

                      {/* Gas In Shift & Month */}
                      <td
                        title={s.formulas.gasInShiftM3}
                        className="bg-[#F4F5F7] dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border-r border-b border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums"
                      >
                        {formatRuNum(s.gasInShiftM3, 1)}
                      </td>
                      <td
                        title={s.formulas.gasInMonthM3}
                        className="bg-[#F4F5F7] dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border-r border-b border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums"
                      >
                        {formatRuNum(s.gasInMonthM3, 1)}
                      </td>

                      {/* URE */}
                      <td
                        title={s.formulas.ureKwhPerM3}
                        className="bg-[#F4F5F7] dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border-r border-b border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums"
                      >
                        {formatRuNum(s.ureKwhPerM3, 3)}
                      </td>

                      {/* Productivity */}
                      <td
                        title={s.formulas.productivityM3PerH}
                        className="bg-[#F4F5F7] dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border-r border-b border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums"
                      >
                        {s.productivityM3PerH}
                      </td>

                      {/* Imbalance m3 + Traffic Light */}
                      <td
                        title={s.formulas.imbalanceM3}
                        className="bg-[#F4F5F7] dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border-r border-b border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 text-right"
                      >
                        {renderTrafficSignal(
                          s.imbalanceSignal,
                          s.imbalanceM3,
                          String(Math.round(s.imbalanceM3))
                        )}
                      </td>

                      {/* Imbalance % */}
                      <td
                        title={s.formulas.imbalancePct}
                        className="bg-[#F4F5F7] dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border-r border-b border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 text-right font-mono tabular-nums"
                      >
                        {formatRuPercent(s.imbalancePct)}
                      </td>

                      {/* Empty action cell on shift rows (delete day sits on сутки row; cloud icons sit inside current-day cells) */}
                      <td className="bg-white dark:bg-[#1B1F24] border-b border-[#D4DAE1] dark:border-[#3A414B] px-1 py-1 text-center" />
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
