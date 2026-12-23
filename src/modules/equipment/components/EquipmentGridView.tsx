import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  CloudDownload,
  Download,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ComputedDailyRow,
  ComputedEquipmentRow,
  ComputedShiftRow,
  EquipmentJournalDocument,
  EquipmentShiftEntry,
} from '../types';
import {
  formatDurationHMS,
  formatMeterHM,
  formatMonthLabelRu,
  formatRuNum,
  formatRuPercent,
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

interface FormulaBarInfo {
  cellLabel: string;
  formulaText: string;
  warningText?: string;
}

interface EquipmentGridViewProps {
  doc: EquipmentJournalDocument;
  computedRows: ComputedEquipmentRow[];
  selectedMonth: string; // 'ALL' or 'YYYY-MM'
  availableMonths: string[];
  shelfConfigured: boolean;
  onSelectMonth: (month: string) => void;
  onUpdateEntry: (entryId: string, patch: Partial<EquipmentShiftEntry>) => void;
  onDeleteDay: (isoDate: string) => void;
  onAddNextDay: () => void;
  onGenerateNextMonth: () => void;
  onImportExcelFile: (file: File) => void;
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
  widthClass: string;
  onCommit: (raw: string) => void;
  onFocusInfo: () => void;
  onNavigate: (entryId: string, field: EditableField, dir: 'down' | 'up') => void;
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
  widthClass,
  onCommit,
  onFocusInfo,
  onNavigate,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(displayValue);

  const startEdit = () => {
    setDraft(displayValue);
    setEditing(true);
    onFocusInfo();
  };

  const commit = () => {
    setEditing(false);
    if (draft !== displayValue) {
      onCommit(draft);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
      onNavigate(entryId, field, 'down');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      commit();
      onNavigate(entryId, field, 'down');
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      commit();
      onNavigate(entryId, field, 'up');
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setDraft(displayValue);
      setEditing(false);
    }
  };

  const alignClass =
    align === 'left' ? 'text-left' : align === 'center' ? 'text-center' : 'text-right';

  return (
    <td
      className={`border-r border-b border-[#CBD5E1] p-0 ${widthClass} ${
        warningMessage
          ? 'bg-[#FEF2F2]'
          : isShelfFilled
            ? 'bg-[#FEF9C3]'
            : 'bg-[#FEFCE8]'
      }`}
      title={warningMessage || (isShelfFilled ? 'Заполнено из Shelf (доступно для ручной правки)' : undefined)}
    >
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
        className={`w-full h-[30px] px-1.5 text-[11px] leading-none bg-transparent outline-none focus:bg-[#FEF08A] focus:ring-2 focus:ring-inset focus:ring-[#CA8A04] transition-colors ${alignClass} ${
          align === 'right' ? 'font-mono tabular-nums' : 'font-sans'
        } ${warningMessage ? 'text-[#B91C1C] font-semibold' : 'text-[#0F172A]'}`}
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
  onSelectMonth,
  onUpdateEntry,
  onDeleteDay,
  onAddNextDay,
  onGenerateNextMonth,
  onImportExcelFile,
  onExportExcel,
  onOpenShelfModal,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [compactView, setCompactView] = useState(false);
  const [formulaInfo, setFormulaInfo] = useState<FormulaBarInfo>({
    cellLabel: 'Подсказка',
    formulaText:
      'Жёлтые ячейки — ручной ввод (или автоподгрузка из Shelf). Голубые — автоматический расчёт по формулам Excel. Нажмите на любую ячейку, чтобы увидеть расчёт.',
  });

  const fileInputRef = useRef<HTMLInputElement>(null);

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

  const warningCount = useMemo(
    () =>
      visibleRows.reduce(
        (acc, r) => acc + (r.rowType === 'shift' ? r.warnings.length : 0),
        0
      ),
    [visibleRows]
  );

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

  const navigateVertical = (entryId: string, field: EditableField, dir: 'down' | 'up') => {
    const idx = shiftOrderIds.indexOf(entryId);
    if (idx === -1) return;
    const nextIdx = dir === 'down' ? idx + 1 : idx - 1;
    if (nextIdx < 0 || nextIdx >= shiftOrderIds.length) return;
    const nextId = shiftOrderIds[nextIdx];
    window.requestAnimationFrame(() => {
      const el = document.querySelector<HTMLInputElement>(
        `input[data-eq-cell="${nextId}::${field}"]`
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
            ? 'bg-[#16A34A] border-[#15803D]'
            : 'bg-[#DC2626] border-[#991B1B]'
        }`}
      />
      <span className="font-mono tabular-nums">{label}</span>
    </span>
  );

  const cellTextClass = compactView ? 'text-[10.5px]' : 'text-[11px]';

  return (
    <div className="space-y-3">
      {/* Hidden Excel Import Picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsm,.xlsx,.xls"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onImportExcelFile(f);
          e.target.value = '';
        }}
      />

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
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-3 flex flex-wrap items-center justify-between gap-2.5">
        {/* Left: Month switcher + employee filter */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center border border-[#E2E8F0] rounded-md bg-[#F8FAFC] overflow-hidden">
            <button
              type="button"
              onClick={handlePrevMonth}
              disabled={selectedMonth !== 'ALL' && monthIdx <= 0}
              className="px-2 py-1.5 text-[#475569] hover:bg-[#E2E8F0]/60 disabled:opacity-40 transition-colors"
              aria-label="Предыдущий месяц"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <select
              aria-label="Выбор месяца журнала"
              value={selectedMonth}
              onChange={(e) => onSelectMonth(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-semibold text-[#0F172A] bg-transparent outline-none"
            >
              <option value="ALL">Все месяцы ({availableMonths.length})</option>
              {availableMonths.map((m) => (
                <option key={m} value={m}>
                  {formatMonthLabelRu(m)}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleNextMonth}
              disabled={selectedMonth === 'ALL' || monthIdx >= availableMonths.length - 1}
              className="px-2 py-1.5 text-[#475569] hover:bg-[#E2E8F0]/60 disabled:opacity-40 transition-colors"
              aria-label="Следующий месяц"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Поиск даты или ФИО..."
              className="pl-8 pr-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-md text-[#0F172A] placeholder:text-[#94A3B8] outline-none focus:border-[#0F172A] w-44"
            />
          </div>

          <button
            type="button"
            onClick={() => setCompactView((v) => !v)}
            className="px-2.5 py-1.5 text-xs font-medium text-[#475569] bg-[#F8FAFC] border border-[#E2E8F0] rounded-md hover:bg-[#F1F5F9] whitespace-nowrap"
          >
            {compactView ? 'Стандартный вид' : 'Компактный вид'}
          </button>
        </div>

        {/* Right: Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenShelfModal()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0F172A] bg-[#FEF9C3] border border-[#CA8A04]/40 rounded-md hover:bg-[#FEF08A] transition-colors whitespace-nowrap"
            title={
              shelfConfigured
                ? 'Подтянуть количество заправок и реализацию по видам оплаты с сервера Shelf или из CSV'
                : 'Заполнить реализацию и количество заправок из CSV-отчёта Shelf'
            }
          >
            <CloudDownload className="w-3.5 h-3.5 text-[#A16207]" />
            Подтянуть из Shelf
          </button>

          <button
            type="button"
            onClick={onAddNextDay}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Сутки
          </button>

          <button
            type="button"
            onClick={onGenerateNextMonth}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#0F172A] bg-[#F8FAFC] border border-[#E2E8F0] rounded-md hover:bg-[#F1F5F9] transition-colors whitespace-nowrap"
            title="Сгенерировать все сутки следующего месяца (включая смену 00:00 - 08:00 на 1-е число)"
          >
            <CalendarPlus className="w-3.5 h-3.5 text-[#475569]" />
            + Месяц
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-md hover:bg-[#F8FAFC] transition-colors whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-[#475569]" />
            Импорт XLSM
          </button>

          <button
            type="button"
            onClick={onExportExcel}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-md hover:bg-[#F8FAFC] transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-[#475569]" />
            Экспорт XLSX
          </button>
        </div>
      </div>

      {/* Excel-Style Formula Bar (fx) + Quiet Legend */}
      <div className="bg-white border border-[#E2E8F0] rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <span className="font-mono italic font-bold text-xs text-[#64748B] px-1.5 py-0.5 bg-[#F1F5F9] rounded border border-[#E2E8F0] shrink-0">
            fx
          </span>
          <span className="text-xs font-semibold text-[#0F172A] shrink-0">
            {formulaInfo.cellLabel}:
          </span>
          <span className="text-xs font-mono text-[#334155] truncate">
            {formulaInfo.formulaText}
          </span>
          {formulaInfo.warningText && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#DC2626] shrink-0">
              <AlertTriangle className="w-3.5 h-3.5" />
              {formulaInfo.warningText}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 text-[11px] text-[#64748B] shrink-0">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-xs bg-[#FEFCE8] border border-[#CBD5E1]" />
            Ввод
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-xs bg-[#EFF6FF] border border-[#CBD5E1]" />
            Формула
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-xs bg-[#DBEAFE] border border-[#94A3B8]" />
            Сутки (итог)
          </span>
          {warningCount > 0 && (
            <span className="text-[#DC2626] font-semibold">
              · {warningCount} предупрежд.
            </span>
          )}
        </div>
      </div>

      {/* Main Excel-Parity Scrollable Spreadsheet Container */}
      <div className="bg-white border border-[#CBD5E1] rounded-lg overflow-hidden">
        <div className="overflow-x-auto max-h-[calc(100vh-250px)] overflow-y-auto">
          <table className="border-collapse w-max min-w-full select-none">
            <thead className="sticky top-0 z-20">
              <tr className="bg-[#F8FAFC] text-[#0F172A] text-[11px] font-semibold leading-tight">
                {/* Frozen 4 left columns */}
                <th className="sticky left-0 z-30 bg-[#F8FAFC] border-r border-b-2 border-[#94A3B8] px-2 py-2.5 text-center w-[84px] min-w-[84px]">
                  Дата
                </th>
                <th className="sticky left-[84px] z-30 bg-[#F8FAFC] border-r border-b-2 border-[#94A3B8] px-1.5 py-2.5 text-center w-[92px] min-w-[92px]">
                  Смена
                </th>
                <th className="sticky left-[176px] z-30 bg-[#F8FAFC] border-r border-b-2 border-[#94A3B8] px-2 py-2.5 text-center w-[118px] min-w-[118px]">
                  Фамилия машиниста
                </th>
                <th className="sticky left-[294px] z-30 bg-[#F8FAFC] border-r-2 border-b-2 border-[#94A3B8] px-2 py-2.5 text-center w-[118px] min-w-[118px] shadow-[2px_0_4px_-2px_rgba(15,23,42,0.12)]">
                  Фамилия наполнителя
                </th>

                {/* Compressor meter inputs */}
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[78px] min-w-[78px]">
                  Ввод КУ 1, ч
                </th>
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[78px] min-w-[78px]">
                  Ввод КУ 2, ч
                </th>
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[78px] min-w-[78px]">
                  Ввод КУ 3, ч
                </th>

                {/* Compressor deltas */}
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[84px] min-w-[84px]">
                  Наработка СКУ 1 за смену., ч
                </th>
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[82px] min-w-[82px]">
                  Наработка СКУ 2 за смену., ч
                </th>
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[82px] min-w-[82px]">
                  Наработка СКУ 3 за смену., ч
                </th>
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[94px] min-w-[94px]">
                  Наработка СКУ с начала месяца., ч
                </th>

                {/* Electricity */}
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[92px] min-w-[92px]">
                  Показания счетчика эл.эн. кВч
                </th>
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[88px] min-w-[88px]">
                  Расход счетчика эл.эн. кВч
                </th>
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[90px] min-w-[90px]">
                  Расход АГНКС с начала месяца кВч
                </th>

                {/* Realization */}
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[76px] min-w-[76px]">
                  Заправлено автомобилей., ед
                </th>
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[88px] min-w-[88px]">
                  реализовано наличка. м3
                </th>
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[88px] min-w-[88px]">
                  реализовано банковская. м3
                </th>
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[78px] min-w-[78px]">
                  реализовано топливная, м3
                </th>
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[78px] min-w-[78px]">
                  Ведомость м3
                </th>
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[92px] min-w-[92px] text-[#DC2626]">
                  реализовано всего. м3
                </th>

                {/* UZG & Efficiency */}
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[94px] min-w-[94px]">
                  УЗГ прямой м3
                </th>
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[88px] min-w-[88px]">
                  Поступило газа на вход АГНКС смена
                </th>
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[92px] min-w-[92px]">
                  Поступило газа с начала месяца
                </th>
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[68px] min-w-[68px]">
                  УРЭ кВт/ч.м.3
                </th>
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[82px] min-w-[82px]">
                  Производит. станции м3/ч
                </th>
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[86px] min-w-[86px]">
                  Расбаланс, м3
                </th>
                <th className="border-r border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[72px] min-w-[72px]">
                  Расбаланс, %
                </th>
                <th className="border-b-2 border-[#94A3B8] px-1.5 py-2 text-center w-[54px] min-w-[54px]">
                  Дейст.
                </th>
              </tr>
            </thead>

            <tbody>
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={28} className="p-10 text-center text-xs text-[#64748B]">
                    Нет строк по выбранному фильтру. Нажмите «+ Сутки» или импортируйте файл Excel.
                  </td>
                </tr>
              ) : (
                visibleRows.map((row) => {
                  if (row.rowType === 'daily') {
                    const d: ComputedDailyRow = row;
                    const dateClass = d.isFirstOfMonth
                      ? 'text-[#DC2626] font-bold italic'
                      : 'text-[#0F172A] font-semibold italic';
                    return (
                      <tr
                        key={d.id}
                        className={`bg-[#DBEAFE] text-[#0F172A] font-semibold italic ${cellTextClass}`}
                      >
                        <td
                          className={`sticky left-0 z-10 bg-[#DBEAFE] border-r border-b-2 border-[#94A3B8] px-2 py-1 text-center font-mono tabular-nums ${dateClass}`}
                        >
                          {d.dateRu}
                        </td>
                        <td className="sticky left-[84px] z-10 bg-[#DBEAFE] border-r border-b-2 border-[#94A3B8] px-2 py-1 text-left font-bold not-italic">
                          сутки
                        </td>
                        <td className="sticky left-[176px] z-10 bg-[#DBEAFE] border-r border-b-2 border-[#94A3B8] px-2 py-1" />
                        <td className="sticky left-[294px] z-10 bg-[#DBEAFE] border-r-2 border-b-2 border-[#94A3B8] px-2 py-1 shadow-[2px_0_4px_-2px_rgba(15,23,42,0.12)]" />

                        {/* KU inputs empty on сутки */}
                        <td className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1" />
                        <td className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1" />
                        <td className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1" />

                        {/* Col K: Cumulative KU hours */}
                        <td
                          onClick={() =>
                            setFormulaInfo({
                              cellLabel: `${d.dateRu} сутки · Наработка СКУ (с начала мес.)`,
                              formulaText: d.formulas.kuMonthCumMin,
                            })
                          }
                          className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1 text-right font-mono tabular-nums cursor-pointer hover:bg-[#BFDBFE]"
                        >
                          {formatDurationHMS(d.kuMonthCumMin)}
                        </td>
                        <td className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1" />
                        <td className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1" />

                        {/* Col N */}
                        <td
                          onClick={() =>
                            setFormulaInfo({
                              cellLabel: `${d.dateRu} сутки · Наработка СКУ (кол. N)`,
                              formulaText: d.formulas.colNMin,
                            })
                          }
                          className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1 text-right font-mono tabular-nums cursor-pointer hover:bg-[#BFDBFE]"
                        >
                          {formatDurationHMS(d.colNMin)}
                        </td>

                        {/* Col O: Last elec meter */}
                        <td className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1 text-right font-mono tabular-nums">
                          {d.elecLastReading !== null ? formatRuNum(d.elecLastReading, 3, true) : '0'}
                        </td>
                        {/* Col P: Elec month kWh */}
                        <td
                          onClick={() =>
                            setFormulaInfo({
                              cellLabel: `${d.dateRu} сутки · Расход эл.эн.`,
                              formulaText: d.formulas.elecMonthKwh,
                            })
                          }
                          className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1 text-right font-mono tabular-nums cursor-pointer hover:bg-[#BFDBFE]"
                        >
                          {formatRuNum(d.elecMonthKwh, 2)}
                        </td>
                        {/* Col Q: Elec month duplicate */}
                        <td className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1 text-right font-mono tabular-nums">
                          {formatRuNum(d.elecMonthKwh, 2)}
                        </td>

                        {/* Col R..V: Monthly realization cumulatives */}
                        <td className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1 text-right font-mono tabular-nums">
                          {d.vehiclesMonth}
                        </td>
                        <td className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1 text-right font-mono tabular-nums">
                          {formatRuNum(d.soldCashMonthM3, 2, true)}
                        </td>
                        <td className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1 text-right font-mono tabular-nums">
                          {formatRuNum(d.soldBankMonthM3, 2, true)}
                        </td>
                        <td className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1 text-right font-mono tabular-nums">
                          {formatRuNum(d.soldFuelCardMonthM3, 2, true)}
                        </td>
                        <td className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1" />

                        {/* Col W: Total sold month */}
                        <td
                          onClick={() =>
                            setFormulaInfo({
                              cellLabel: `${d.dateRu} сутки · Реализовано всего`,
                              formulaText: d.formulas.soldTotalMonthM3,
                            })
                          }
                          className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1 text-right font-mono tabular-nums cursor-pointer hover:bg-[#BFDBFE]"
                        >
                          {formatRuNum(d.soldTotalMonthM3, 2, true)}
                        </td>

                        {/* UZG blank on сутки */}
                        <td className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1" />

                        {/* Col AA & AB: Gas in month */}
                        <td
                          onClick={() =>
                            setFormulaInfo({
                              cellLabel: `${d.dateRu} сутки · Поступило газа`,
                              formulaText: d.formulas.gasInMonthM3,
                            })
                          }
                          className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1 text-right font-mono tabular-nums cursor-pointer hover:bg-[#BFDBFE]"
                        >
                          {Math.round(d.gasInMonthM3)}
                        </td>
                        <td className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1 text-right font-mono tabular-nums">
                          {Math.round(d.gasInMonthM3)}
                        </td>

                        {/* Col AC: URE */}
                        <td
                          onClick={() =>
                            setFormulaInfo({
                              cellLabel: `${d.dateRu} сутки · УРЭ`,
                              formulaText: d.formulas.ureKwhPerM3,
                            })
                          }
                          className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1 text-right font-mono tabular-nums cursor-pointer hover:bg-[#BFDBFE]"
                        >
                          {formatRuNum(d.ureKwhPerM3, 3)}
                        </td>

                        {/* Col AD: Productivity */}
                        <td
                          onClick={() =>
                            setFormulaInfo({
                              cellLabel: `${d.dateRu} сутки · Производительность`,
                              formulaText: d.formulas.productivityM3PerH,
                            })
                          }
                          className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1 text-right font-mono tabular-nums cursor-pointer hover:bg-[#BFDBFE]"
                        >
                          {d.productivityM3PerH}
                        </td>

                        {/* Col AE: Imbalance m3 + Traffic Light */}
                        <td
                          onClick={() =>
                            setFormulaInfo({
                              cellLabel: `${d.dateRu} сутки · Расбаланс м³`,
                              formulaText: d.formulas.imbalanceM3,
                            })
                          }
                          className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1 text-right cursor-pointer hover:bg-[#BFDBFE]"
                        >
                          {renderTrafficSignal(
                            d.imbalanceSignal,
                            d.imbalanceM3,
                            String(Math.round(d.imbalanceM3))
                          )}
                        </td>

                        {/* Col AF: Imbalance % */}
                        <td
                          onClick={() =>
                            setFormulaInfo({
                              cellLabel: `${d.dateRu} сутки · Расбаланс %`,
                              formulaText: d.formulas.imbalancePct,
                            })
                          }
                          className="border-r border-b-2 border-[#94A3B8] px-1.5 py-1 text-right font-mono tabular-nums cursor-pointer hover:bg-[#BFDBFE]"
                        >
                          {formatRuPercent(d.imbalancePct)}
                        </td>

                        {/* Action: Delete entire day */}
                        <td className="border-b-2 border-[#94A3B8] px-1 py-1 text-center">
                          <button
                            type="button"
                            onClick={() => onDeleteDay(d.isoDate)}
                            className="p-1 text-[#64748B] hover:text-[#DC2626] rounded transition-colors"
                            title={`Удалить сутки ${d.dateRu}`}
                            aria-label={`Удалить сутки ${d.dateRu}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  }

                  // Regular shift row
                  const s: ComputedShiftRow = row;
                  const warnMap = new Map(s.warnings.map((w) => [w.field, w.message]));
                  const isMonthFirstShift = s.isFirstOfMonth && s.entry.shiftKind === '00:00 - 08:00';
                  const topBorderClass = isMonthFirstShift ? 'border-t-2 border-t-[#0F172A]/40' : '';
                  const isShelf = s.entry.realizationSource === 'shelf';

                  return (
                    <tr
                      key={s.id}
                      className={`hover:brightness-[0.98] ${cellTextClass} ${topBorderClass}`}
                    >
                      {/* Frozen Date */}
                      <td
                        className={`sticky left-0 z-10 bg-white border-r border-b border-[#CBD5E1] px-2 py-1 text-center font-mono tabular-nums ${
                          s.isFirstOfMonth ? 'text-[#DC2626] font-bold italic' : 'text-[#0F172A]'
                        }`}
                      >
                        {s.dateRu}
                      </td>

                      {/* Frozen Shift */}
                      <td className="sticky left-[84px] z-10 bg-white border-r border-b border-[#CBD5E1] px-1.5 py-1 text-left text-[#0F172A] whitespace-nowrap">
                        {s.shiftLabel}
                      </td>

                      {/* Frozen Machinist (editable yellow) */}
                      <td className="sticky left-[176px] z-10 bg-[#FEFCE8] border-r border-b border-[#CBD5E1] p-0 w-[118px]">
                        <input
                          type="text"
                          data-eq-cell={`${s.id}::machinist`}
                          list="eq-machinists-list"
                          defaultValue={s.entry.machinist}
                          key={`${s.id}_m_${s.entry.machinist}`}
                          onFocus={() =>
                            setFormulaInfo({
                              cellLabel: `${s.dateRu} ${s.shiftLabel} · Машинист`,
                              formulaText: 'Редактируемое поле (подсказки из «Служебных параметров»)',
                            })
                          }
                          onBlur={(e) => {
                            if (e.target.value.trim() !== s.entry.machinist) {
                              commitField(s.id, 'machinist', e.target.value);
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === 'ArrowDown') {
                              e.preventDefault();
                              (e.target as HTMLInputElement).blur();
                              navigateVertical(s.id, 'machinist', 'down');
                            } else if (e.key === 'ArrowUp') {
                              e.preventDefault();
                              (e.target as HTMLInputElement).blur();
                              navigateVertical(s.id, 'machinist', 'up');
                            }
                          }}
                          className="w-full h-[30px] px-1.5 text-[11px] bg-transparent outline-none focus:bg-[#FEF08A] focus:ring-2 focus:ring-inset focus:ring-[#CA8A04] text-[#0F172A]"
                        />
                      </td>

                      {/* Frozen Filler (editable yellow) */}
                      <td className="sticky left-[294px] z-10 bg-[#FEFCE8] border-r-2 border-b border-[#CBD5E1] border-r-[#94A3B8] p-0 w-[118px] shadow-[2px_0_4px_-2px_rgba(15,23,42,0.12)]">
                        <input
                          type="text"
                          data-eq-cell={`${s.id}::filler`}
                          list="eq-fillers-list"
                          defaultValue={s.entry.filler}
                          key={`${s.id}_f_${s.entry.filler}`}
                          onFocus={() =>
                            setFormulaInfo({
                              cellLabel: `${s.dateRu} ${s.shiftLabel} · Наполнитель`,
                              formulaText: 'Редактируемое поле (подсказки из «Служебных параметров»)',
                            })
                          }
                          onBlur={(e) => {
                            if (e.target.value.trim() !== s.entry.filler) {
                              commitField(s.id, 'filler', e.target.value);
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === 'ArrowDown') {
                              e.preventDefault();
                              (e.target as HTMLInputElement).blur();
                              navigateVertical(s.id, 'filler', 'down');
                            } else if (e.key === 'ArrowUp') {
                              e.preventDefault();
                              (e.target as HTMLInputElement).blur();
                              navigateVertical(s.id, 'filler', 'up');
                            }
                          }}
                          className="w-full h-[30px] px-1.5 text-[11px] bg-transparent outline-none focus:bg-[#FEF08A] focus:ring-2 focus:ring-inset focus:ring-[#CA8A04] text-[#0F172A]"
                        />
                      </td>

                      {/* KU 1, 2, 3 Inputs */}
                      <EditableCell
                        entryId={s.id}
                        field="ku1ReadingMin"
                        displayValue={formatMeterHM(s.entry.ku1ReadingMin)}
                        placeholder="ЧЧЧЧЧ:ММ"
                        widthClass="w-[78px]"
                        warningMessage={warnMap.get('ku1ReadingMin')}
                        onCommit={(raw) => commitField(s.id, 'ku1ReadingMin', raw)}
                        onFocusInfo={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Ввод КУ 1`,
                            formulaText: 'Формат ЧЧЧЧЧ:ММ (например 13472:11)',
                            warningText: warnMap.get('ku1ReadingMin'),
                          })
                        }
                        onNavigate={navigateVertical}
                      />
                      <EditableCell
                        entryId={s.id}
                        field="ku2ReadingMin"
                        displayValue={formatMeterHM(s.entry.ku2ReadingMin)}
                        placeholder="ЧЧЧЧЧ:ММ"
                        widthClass="w-[78px]"
                        warningMessage={warnMap.get('ku2ReadingMin')}
                        onCommit={(raw) => commitField(s.id, 'ku2ReadingMin', raw)}
                        onFocusInfo={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Ввод КУ 2`,
                            formulaText: 'Формат ЧЧЧЧЧ:ММ (например 11963:10)',
                            warningText: warnMap.get('ku2ReadingMin'),
                          })
                        }
                        onNavigate={navigateVertical}
                      />
                      <EditableCell
                        entryId={s.id}
                        field="ku3ReadingMin"
                        displayValue={formatMeterHM(s.entry.ku3ReadingMin)}
                        placeholder="ЧЧЧЧЧ:ММ"
                        widthClass="w-[78px]"
                        warningMessage={warnMap.get('ku3ReadingMin')}
                        onCommit={(raw) => commitField(s.id, 'ku3ReadingMin', raw)}
                        onFocusInfo={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Ввод КУ 3`,
                            formulaText: 'Формат ЧЧЧЧЧ:ММ (например 14517:16)',
                            warningText: warnMap.get('ku3ReadingMin'),
                          })
                        }
                        onNavigate={navigateVertical}
                      />

                      {/* Calculated KU deltas */}
                      <td
                        onClick={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Наработка СКУ 1`,
                            formulaText: s.formulas.ku1DeltaMin || 'Нет ввода КУ 1 → пусто',
                          })
                        }
                        className="bg-[#EFF6FF] border-r border-b border-[#CBD5E1] px-1.5 py-1 text-right font-mono tabular-nums cursor-pointer hover:bg-[#DBEAFE]"
                      >
                        {s.ku1DeltaMin !== null ? formatDurationHMS(s.ku1DeltaMin) : '—'}
                      </td>
                      <td
                        onClick={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Наработка СКУ 2`,
                            formulaText: s.formulas.ku2DeltaMin || 'Нет ввода КУ 2 → пусто',
                          })
                        }
                        className="bg-[#EFF6FF] border-r border-b border-[#CBD5E1] px-1.5 py-1 text-right font-mono tabular-nums cursor-pointer hover:bg-[#DBEAFE]"
                      >
                        {s.ku2DeltaMin !== null ? formatDurationHMS(s.ku2DeltaMin) : '—'}
                      </td>
                      <td
                        onClick={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Наработка СКУ 3`,
                            formulaText: s.formulas.ku3DeltaMin || 'Нет ввода КУ 3 → пусто',
                          })
                        }
                        className="bg-[#EFF6FF] border-r border-b border-[#CBD5E1] px-1.5 py-1 text-right font-mono tabular-nums cursor-pointer hover:bg-[#DBEAFE]"
                      >
                        {s.ku3DeltaMin !== null ? formatDurationHMS(s.ku3DeltaMin) : '—'}
                      </td>
                      <td
                        onClick={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Сумма СКУ за смену`,
                            formulaText: s.formulas.kuTotalShiftMin || 'Нет ввода КУ → пусто',
                          })
                        }
                        className="bg-[#EFF6FF] border-r border-b border-[#CBD5E1] px-1.5 py-1 text-right font-mono tabular-nums cursor-pointer hover:bg-[#DBEAFE]"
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
                        warningMessage={warnMap.get('elecReading')}
                        onCommit={(raw) => commitField(s.id, 'elecReading', raw)}
                        onFocusInfo={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Показания счётчика эл.эн.`,
                            formulaText: `Текущий множитель (Служебный!D2) = ${doc.settings.elecMultiplier}`,
                            warningText: warnMap.get('elecReading'),
                          })
                        }
                        onNavigate={navigateVertical}
                      />
                      <td
                        onClick={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Расход эл.эн.`,
                            formulaText: s.formulas.elecConsumedKwh,
                          })
                        }
                        className="bg-[#EFF6FF] border-r border-b border-[#CBD5E1] px-1.5 py-1 text-right font-mono tabular-nums cursor-pointer hover:bg-[#DBEAFE]"
                      >
                        {formatRuNum(s.elecConsumedKwh, 2)}
                      </td>
                      <td className="bg-[#EFF6FF] border-r border-b border-[#CBD5E1] px-1.5 py-1" />

                      {/* Realization Inputs (Manual or Shelf) */}
                      <EditableCell
                        entryId={s.id}
                        field="vehiclesCount"
                        displayValue={
                          s.entry.vehiclesCount !== null ? String(s.entry.vehiclesCount) : ''
                        }
                        widthClass="w-[76px]"
                        isShelfFilled={isShelf}
                        onCommit={(raw) => commitField(s.id, 'vehiclesCount', raw)}
                        onFocusInfo={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Заправлено авто`,
                            formulaText: isShelf
                              ? 'Подтянуто из Shelf GasStation (можно поправить вручную)'
                              : 'Ручной ввод или кнопка «Подтянуть из Shelf»',
                          })
                        }
                        onNavigate={navigateVertical}
                      />
                      <EditableCell
                        entryId={s.id}
                        field="soldCashM3"
                        displayValue={
                          s.entry.soldCashM3 !== null ? formatRuNum(s.entry.soldCashM3, 2, true) : ''
                        }
                        widthClass="w-[88px]"
                        isShelfFilled={isShelf}
                        onCommit={(raw) => commitField(s.id, 'soldCashM3', raw)}
                        onFocusInfo={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Реализовано наличка`,
                            formulaText: 'Объём реализации за наличный расчёт, м³',
                          })
                        }
                        onNavigate={navigateVertical}
                      />
                      <EditableCell
                        entryId={s.id}
                        field="soldBankM3"
                        displayValue={
                          s.entry.soldBankM3 !== null ? formatRuNum(s.entry.soldBankM3, 2, true) : ''
                        }
                        widthClass="w-[88px]"
                        isShelfFilled={isShelf}
                        onCommit={(raw) => commitField(s.id, 'soldBankM3', raw)}
                        onFocusInfo={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Реализовано банковская`,
                            formulaText: 'Объём реализации по банковским картам, м³',
                          })
                        }
                        onNavigate={navigateVertical}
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
                        isShelfFilled={isShelf}
                        onCommit={(raw) => commitField(s.id, 'soldFuelCardM3', raw)}
                        onFocusInfo={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Реализовано топливная`,
                            formulaText: 'Объём реализации по топливным картам, м³',
                          })
                        }
                        onNavigate={navigateVertical}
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
                        isShelfFilled={isShelf}
                        onCommit={(raw) => commitField(s.id, 'soldStatementM3', raw)}
                        onFocusInfo={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Ведомость`,
                            formulaText: 'Объём реализации по ведомости / договорам, м³',
                          })
                        }
                        onNavigate={navigateVertical}
                      />

                      {/* Total Realized (Col W) */}
                      <td
                        onClick={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Реализовано всего`,
                            formulaText: s.formulas.soldTotalM3,
                          })
                        }
                        className="bg-[#EFF6FF] border-r border-b border-[#CBD5E1] px-1.5 py-1 text-right font-mono tabular-nums font-medium cursor-pointer hover:bg-[#DBEAFE]"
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
                        warningMessage={warnMap.get('uzgDirectM3')}
                        onCommit={(raw) => commitField(s.id, 'uzgDirectM3', raw)}
                        onFocusInfo={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · УЗГ прямой`,
                            formulaText: 'Показание узла учёта газа на входе АГНКС, м³',
                            warningText: warnMap.get('uzgDirectM3'),
                          })
                        }
                        onNavigate={navigateVertical}
                      />

                      {/* Gas In Shift & Month */}
                      <td
                        onClick={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Поступило газа`,
                            formulaText: s.formulas.gasInShiftM3,
                          })
                        }
                        className="bg-[#EFF6FF] border-r border-b border-[#CBD5E1] px-1.5 py-1 text-right font-mono tabular-nums cursor-pointer hover:bg-[#DBEAFE]"
                      >
                        {formatRuNum(s.gasInShiftM3, 1)}
                      </td>
                      <td
                        onClick={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Поступило с начала мес.`,
                            formulaText: s.formulas.gasInMonthM3,
                          })
                        }
                        className="bg-[#EFF6FF] border-r border-b border-[#CBD5E1] px-1.5 py-1 text-right font-mono tabular-nums cursor-pointer hover:bg-[#DBEAFE]"
                      >
                        {formatRuNum(s.gasInMonthM3, 1)}
                      </td>

                      {/* URE */}
                      <td
                        onClick={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · УРЭ`,
                            formulaText: s.formulas.ureKwhPerM3,
                          })
                        }
                        className="bg-[#EFF6FF] border-r border-b border-[#CBD5E1] px-1.5 py-1 text-right font-mono tabular-nums cursor-pointer hover:bg-[#DBEAFE]"
                      >
                        {formatRuNum(s.ureKwhPerM3, 3)}
                      </td>

                      {/* Productivity */}
                      <td
                        onClick={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Производительность`,
                            formulaText: s.formulas.productivityM3PerH,
                          })
                        }
                        className="bg-[#EFF6FF] border-r border-b border-[#CBD5E1] px-1.5 py-1 text-right font-mono tabular-nums cursor-pointer hover:bg-[#DBEAFE]"
                      >
                        {s.productivityM3PerH}
                      </td>

                      {/* Imbalance m3 + Traffic Light */}
                      <td
                        onClick={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Расбаланс м³`,
                            formulaText: s.formulas.imbalanceM3,
                          })
                        }
                        className="bg-[#EFF6FF] border-r border-b border-[#CBD5E1] px-1.5 py-1 text-right cursor-pointer hover:bg-[#DBEAFE]"
                      >
                        {renderTrafficSignal(
                          s.imbalanceSignal,
                          s.imbalanceM3,
                          String(Math.round(s.imbalanceM3))
                        )}
                      </td>

                      {/* Imbalance % */}
                      <td
                        onClick={() =>
                          setFormulaInfo({
                            cellLabel: `${s.dateRu} ${s.shiftLabel} · Расбаланс %`,
                            formulaText: s.formulas.imbalancePct,
                          })
                        }
                        className="bg-[#EFF6FF] border-r border-b border-[#CBD5E1] px-1.5 py-1 text-right font-mono tabular-nums cursor-pointer hover:bg-[#DBEAFE]"
                      >
                        {formatRuPercent(s.imbalancePct)}
                      </td>

                      {/* Quick Shelf Pull for this shift */}
                      <td className="bg-white border-b border-[#CBD5E1] px-1 py-1 text-center">
                        <button
                          type="button"
                          onClick={() =>
                            onOpenShelfModal({
                              isoDate: s.isoDate,
                              shiftKind: s.entry.shiftKind,
                            })
                          }
                          className="p-1 text-[#64748B] hover:text-[#A16207] rounded transition-colors"
                          title={`Подтянуть реализацию из Shelf за смену ${s.dateRu} (${s.shiftLabel})`}
                          aria-label={`Подтянуть из Shelf за ${s.dateRu} ${s.shiftLabel}`}
                        >
                          <CloudDownload className="w-3.5 h-3.5" />
                        </button>
                      </td>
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
