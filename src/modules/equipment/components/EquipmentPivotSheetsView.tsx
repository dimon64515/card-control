import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  Filter,
  MinusSquare,
  PlusSquare,
} from 'lucide-react';
import { ComputedEquipmentRow, EquipmentShiftKind } from '../types';
import { formatDurationHMS, formatRuNum } from '../formulaEngine';
import {
  buildPivotTree,
  formatRuIntSpaced,
  PivotDayNode,
  PivotMonthNode,
  PivotYearNode,
} from '../pivotEngine';

export type PivotSheetKind = 'moto' | 'kso' | 'balance';

export interface EquipmentPivotSheetsViewProps {
  sheet: PivotSheetKind;
  computedRows: ComputedEquipmentRow[];
  onExportSheet: (sheet: PivotSheetKind, selectedShifts: EquipmentShiftKind[]) => void;
  onJumpToMonthInJournal?: (monthKey: string) => void;
}

const ALL_SHIFT_KINDS: { kind: EquipmentShiftKind; label: string }[] = [
  { kind: '00:00 - 08:00', label: '00:00 - 08:00' },
  { kind: 'day', label: 'день' },
  { kind: 'night', label: 'ночь' },
];

const SHEET_META: Record<
  PivotSheetKind,
  { title: string; subtitle: string; emptyHint: string }
> = {
  moto: {
    title: 'Сводная таблица «Моточасы»',
    subtitle:
      'Суммарная наработка СКУ 1 / 2 / 3 по месяцам, дням и сменам + средняя производительность станции (м³/ч)',
    emptyHint: 'Нет сменных записей для расчёта моточасов.',
  },
  kso: {
    title: 'Сводная таблица «КСО»',
    subtitle:
      'Реализация, поступление газа, расбаланс, количество заправленных авто, наработка СКУ и расход эл.эн.',
    emptyHint: 'Нет сменных записей для сводной КСО.',
  },
  balance: {
    title: 'Сводная таблица «Баланс газа»',
    subtitle:
      'Реализовано, поступило на вход АГНКС, расбаланс, количество автомобилей и расбаланс на 1 авто (м³)',
    emptyHint: 'Нет сменных записей для баланса газа.',
  },
};

function fmtDur(min: number): string {
  return formatDurationHMS(min) || '0:00:00';
}

function fmtPerVehicle(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return formatRuNum(val, 2);
}

function TreeToggle({
  expanded,
  onClick,
  ariaLabel,
  dark = false,
}: {
  expanded: boolean;
  onClick: () => void;
  ariaLabel: string;
  dark?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={ariaLabel}
      className={`inline-flex items-center justify-center w-4 h-4 rounded-[2px] border text-[10px] leading-none shrink-0 transition-colors ${
        dark
          ? 'border-white/40 text-white hover:bg-white/15'
          : 'border-[#64748B] bg-white text-[#0F172A] hover:bg-[#F1F5F9]'
      }`}
    >
      {expanded ? '−' : '+'}
    </button>
  );
}

export const EquipmentPivotSheetsView: React.FC<EquipmentPivotSheetsViewProps> = ({
  sheet,
  computedRows,
  onExportSheet,
  onJumpToMonthInJournal,
}) => {
  const [selectedShifts, setSelectedShifts] = useState<EquipmentShiftKind[]>([
    '00:00 - 08:00',
    'day',
    'night',
  ]);
  const [expandedYears, setExpandedYears] = useState<Record<string, boolean>>({});
  const [expandedMonths, setExpandedMonths] = useState<Record<string, boolean>>({});
  const [expandedDays, setExpandedDays] = useState<Record<string, boolean>>({});

  const tree = useMemo(
    () => buildPivotTree(computedRows, selectedShifts),
    [computedRows, selectedShifts]
  );

  // Auto-expand years and the latest non-empty month on first load or when dataset changes
  useEffect(() => {
    if (tree.years.length === 0) return;
    setExpandedYears((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      const next: Record<string, boolean> = {};
      for (const y of tree.years) next[y.year] = true;
      return next;
    });
    setExpandedMonths((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      const allMonths = tree.years.flatMap((y) => y.months);
      const populated = allMonths.filter(
        (m) => m.agg.soldM3 > 0 || m.agg.ku1Min > 0 || m.agg.ku2Min > 0 || m.agg.ku3Min > 0
      );
      const target = populated[populated.length - 1] ?? allMonths[allMonths.length - 1];
      return target ? { [target.monthKey]: true } : {};
    });
  }, [tree.years]);

  const toggleShift = (kind: EquipmentShiftKind) => {
    setSelectedShifts((prev) => {
      if (prev.includes(kind)) {
        if (prev.length === 1) return prev; // Keep at least one shift active
        return prev.filter((k) => k !== kind);
      }
      return [...prev, kind];
    });
  };

  const toggleYear = (year: string) => {
    setExpandedYears((prev) => ({ ...prev, [year]: !prev[year] }));
  };

  const toggleMonth = (monthKey: string) => {
    setExpandedMonths((prev) => ({ ...prev, [monthKey]: !prev[monthKey] }));
  };

  const toggleDay = (isoDate: string) => {
    setExpandedDays((prev) => ({ ...prev, [isoDate]: !prev[isoDate] }));
  };

  const expandAllMonths = () => {
    const nextYears: Record<string, boolean> = {};
    const nextMonths: Record<string, boolean> = {};
    for (const y of tree.years) {
      nextYears[y.year] = true;
      for (const m of y.months) {
        nextMonths[m.monthKey] = true;
      }
    }
    setExpandedYears(nextYears);
    setExpandedMonths(nextMonths);
  };

  const collapseAllMonths = () => {
    const nextYears: Record<string, boolean> = {};
    for (const y of tree.years) nextYears[y.year] = true;
    setExpandedYears(nextYears);
    setExpandedMonths({});
    setExpandedDays({});
  };

  const meta = SHEET_META[sheet];
  const shiftFilterSummary =
    selectedShifts.length === ALL_SHIFT_KINDS.length
      ? 'Все смены (несколько элементов)'
      : ALL_SHIFT_KINDS.filter((s) => selectedShifts.includes(s.kind))
          .map((s) => s.label)
          .join(', ');

  return (
    <div className="space-y-3">
      {/* Compact Excel Pivot Filter & Action Bar */}
      <div className="bg-white border border-[#E2E8F0] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-[#0F172A]">{meta.title}</h2>
          <p className="text-[11px] text-[#64748B] mt-0.5">{meta.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Excel-like Shift Slicer */}
          <div className="inline-flex items-center gap-2 px-2.5 py-1.5 bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-xs">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#475569] whitespace-nowrap">
              <Filter className="w-3 h-3 text-[#64748B]" />
              Смена:
            </span>
            <div className="flex items-center gap-2">
              {ALL_SHIFT_KINDS.map((s) => {
                const checked = selectedShifts.includes(s.kind);
                return (
                  <label
                    key={s.kind}
                    className="inline-flex items-center gap-1 cursor-pointer select-none whitespace-nowrap text-[11px] text-[#0F172A]"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleShift(s.kind)}
                      className="rounded border-[#94A3B8] text-[#0F172A] focus:ring-[#0F172A] w-3.5 h-3.5"
                    />
                    <span>{s.label}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={expandAllMonths}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#334155] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC] transition-colors whitespace-nowrap shrink-0"
            title="Развернуть все месяцы по дням"
          >
            <PlusSquare className="w-3.5 h-3.5 text-[#64748B]" />
            Развернуть
          </button>

          <button
            type="button"
            onClick={collapseAllMonths}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#334155] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC] transition-colors whitespace-nowrap shrink-0"
            title="Свернуть все месяцы"
          >
            <MinusSquare className="w-3.5 h-3.5 text-[#64748B]" />
            Свернуть
          </button>

          <button
            type="button"
            onClick={() => onExportSheet(sheet, selectedShifts)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Экспорт листа XLSX
          </button>
        </div>
      </div>

      {/* Pivot Table Container */}
      {tree.years.length === 0 ? (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-10 text-center text-xs text-[#64748B]">
          {meta.emptyHint}
        </div>
      ) : sheet === 'moto' ? (
        <MotoPivotTable
          years={tree.years}
          grandTotal={tree.grandTotal}
          expandedYears={expandedYears}
          expandedMonths={expandedMonths}
          expandedDays={expandedDays}
          onToggleYear={toggleYear}
          onToggleMonth={toggleMonth}
          onToggleDay={toggleDay}
          onJumpToMonthInJournal={onJumpToMonthInJournal}
        />
      ) : sheet === 'kso' ? (
        <KsoPivotTable
          years={tree.years}
          grandTotal={tree.grandTotal}
          shiftFilterSummary={shiftFilterSummary}
          expandedYears={expandedYears}
          expandedMonths={expandedMonths}
          expandedDays={expandedDays}
          onToggleYear={toggleYear}
          onToggleMonth={toggleMonth}
          onToggleDay={toggleDay}
          onJumpToMonthInJournal={onJumpToMonthInJournal}
        />
      ) : (
        <BalancePivotTable
          years={tree.years}
          grandTotal={tree.grandTotal}
          shiftFilterSummary={shiftFilterSummary}
          expandedYears={expandedYears}
          expandedMonths={expandedMonths}
          expandedDays={expandedDays}
          onToggleYear={toggleYear}
          onToggleMonth={toggleMonth}
          onToggleDay={toggleDay}
          onJumpToMonthInJournal={onJumpToMonthInJournal}
        />
      )}
    </div>
  );
};

/* ============================================================================
 * 1. Лист «Моточасы» (Чёрная шапка, жёлтые дни, голубые числовые столбцы)
 * ============================================================================ */
interface MotoTableProps {
  years: PivotYearNode[];
  grandTotal: ReturnType<typeof buildPivotTree>['grandTotal'];
  expandedYears: Record<string, boolean>;
  expandedMonths: Record<string, boolean>;
  expandedDays: Record<string, boolean>;
  onToggleYear: (y: string) => void;
  onToggleMonth: (m: string) => void;
  onToggleDay: (d: string) => void;
  onJumpToMonthInJournal?: (monthKey: string) => void;
}

const MotoPivotTable: React.FC<MotoTableProps> = ({
  years,
  grandTotal,
  expandedYears,
  expandedMonths,
  expandedDays,
  onToggleYear,
  onToggleMonth,
  onToggleDay,
  onJumpToMonthInJournal,
}) => {
  const showYearRows = years.length > 1;

  const renderMonthBlock = (month: PivotMonthNode) => {
    const isMonthOpen = Boolean(expandedMonths[month.monthKey]);
    return (
      <React.Fragment key={month.monthKey}>
        <tr
          onClick={() => onToggleMonth(month.monthKey)}
          className="cursor-pointer bg-[#DDE7F7] hover:bg-[#CFDFF5] border-b border-[#B8CCE4] transition-colors"
        >
          <td className="px-3 py-1.5 text-left font-semibold text-[#1E293B] border-r border-[#B8CCE4] whitespace-nowrap">
            <div className="inline-flex items-center gap-2">
              <TreeToggle
                expanded={isMonthOpen}
                onClick={() => onToggleMonth(month.monthKey)}
                ariaLabel={`Переключить месяц ${month.monthShort}`}
              />
              <span>{month.monthShort}</span>
              {!showYearRows && (
                <span className="text-[10px] font-normal text-[#64748B]">
                  {month.monthKey.slice(0, 4)}
                </span>
              )}
              {onJumpToMonthInJournal && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onJumpToMonthInJournal(month.monthKey);
                  }}
                  className="ml-1 text-[10px] font-normal text-[#2563EB] hover:underline"
                  title="Открыть этот месяц в Журнале показателей"
                >
                  в журнал
                </button>
              )}
            </div>
          </td>
          <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold text-[#334155] border-r border-[#C9D8EC]">
            {fmtDur(month.agg.ku1Min)}
          </td>
          <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold text-[#334155] border-r border-[#C9D8EC]">
            {fmtDur(month.agg.ku2Min)}
          </td>
          <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold text-[#334155] border-r border-[#C9D8EC]">
            {fmtDur(month.agg.ku3Min)}
          </td>
          <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold text-[#334155]">
            {formatRuNum(month.agg.avgProductivity, 2)}
          </td>
        </tr>

        {isMonthOpen &&
          month.days.map((day: PivotDayNode) => {
            const isDayOpen = Boolean(expandedDays[day.isoDate]);
            return (
              <React.Fragment key={day.isoDate}>
                <tr
                  onClick={() => onToggleDay(day.isoDate)}
                  className="cursor-pointer border-b border-[#CBD5E1]/80 hover:brightness-[0.98]"
                >
                  <td className="pl-7 pr-3 py-1 text-left font-semibold text-[#0F172A] bg-[#FEF08A] border-r border-[#CBD5E1] whitespace-nowrap">
                    <div className="inline-flex items-center gap-2">
                      <TreeToggle
                        expanded={isDayOpen}
                        onClick={() => onToggleDay(day.isoDate)}
                        ariaLabel={`Показать смены за ${day.dayLabel}`}
                      />
                      <span>{day.dayLabel}</span>
                    </div>
                  </td>
                  <td className="px-3 py-1 text-right font-mono tabular-nums font-semibold text-[#0F172A] bg-[#E2ECF9] border-r border-[#CBD5E1]">
                    {fmtDur(day.agg.ku1Min)}
                  </td>
                  <td className="px-3 py-1 text-right font-mono tabular-nums font-semibold text-[#0F172A] bg-[#E2ECF9] border-r border-[#CBD5E1]">
                    {fmtDur(day.agg.ku2Min)}
                  </td>
                  <td className="px-3 py-1 text-right font-mono tabular-nums font-semibold text-[#0F172A] bg-[#E2ECF9] border-r border-[#CBD5E1]">
                    {fmtDur(day.agg.ku3Min)}
                  </td>
                  <td className="px-3 py-1 text-right font-mono tabular-nums font-semibold text-[#0F172A] bg-[#E2ECF9]">
                    {formatRuNum(day.agg.avgProductivity, 2)}
                  </td>
                </tr>

                {isDayOpen &&
                  day.shifts.map((sh) => (
                    <tr
                      key={sh.id}
                      className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] text-[#475569]"
                    >
                      <td className="pl-12 pr-3 py-1 text-left border-r border-[#E2E8F0] whitespace-nowrap">
                        <span className="font-medium text-[#0F172A]">{sh.shiftLabel}</span>
                        {sh.machinist && (
                          <span className="ml-2 text-[#64748B]">({sh.machinist})</span>
                        )}
                      </td>
                      <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#E2E8F0]">
                        {fmtDur(sh.agg.ku1Min)}
                      </td>
                      <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#E2E8F0]">
                        {fmtDur(sh.agg.ku2Min)}
                      </td>
                      <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#E2E8F0]">
                        {fmtDur(sh.agg.ku3Min)}
                      </td>
                      <td className="px-3 py-1 text-right font-mono tabular-nums">
                        {formatRuNum(sh.agg.avgProductivity, 2)}
                      </td>
                    </tr>
                  ))}
              </React.Fragment>
            );
          })}
      </React.Fragment>
    );
  };

  return (
    <div className="bg-white border border-[#CBD5E1] rounded-lg overflow-hidden shadow-xs">
      <div className="overflow-x-auto">
        <table className="w-full max-w-[920px] border-collapse text-xs">
          <thead>
            <tr className="bg-[#0B0F17] text-white">
              <th className="px-3 py-2.5 text-left font-semibold border-r border-[#334155] min-w-[170px]">
                Месяц / Дата
              </th>
              <th className="px-3 py-2.5 text-right font-semibold border-r border-[#334155] min-w-[130px]">
                СКУ 1 за смену., ч
              </th>
              <th className="px-3 py-2.5 text-right font-semibold border-r border-[#334155] min-w-[140px]">
                Наработка СКУ 2 за смену., ч
              </th>
              <th className="px-3 py-2.5 text-right font-semibold border-r border-[#334155] min-w-[175px]">
                Сумма по полю Наработка СКУ 3 за смену., ч
              </th>
              <th className="px-3 py-2.5 text-right font-semibold min-w-[185px]">
                Среднее по полю Производительность станции м3/ч
              </th>
            </tr>
          </thead>

          <tbody>
            {years.map((yearNode) => {
              const isYearOpen = expandedYears[yearNode.year] ?? true;
              if (!showYearRows) {
                return (
                  <React.Fragment key={yearNode.year}>
                    {yearNode.months.map(renderMonthBlock)}
                  </React.Fragment>
                );
              }
              return (
                <React.Fragment key={yearNode.year}>
                  <tr
                    onClick={() => onToggleYear(yearNode.year)}
                    className="cursor-pointer bg-[#CBD5E1] font-bold text-[#0F172A] border-b border-[#94A3B8]"
                  >
                    <td className="px-3 py-1.5 text-left border-r border-[#94A3B8]">
                      <div className="inline-flex items-center gap-2">
                        <TreeToggle
                          expanded={isYearOpen}
                          onClick={() => onToggleYear(yearNode.year)}
                          ariaLabel={`Переключить год ${yearNode.year}`}
                        />
                        <span>{yearNode.year}</span>
                      </div>
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#94A3B8]">
                      {fmtDur(yearNode.agg.ku1Min)}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#94A3B8]">
                      {fmtDur(yearNode.agg.ku2Min)}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#94A3B8]">
                      {fmtDur(yearNode.agg.ku3Min)}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                      {formatRuNum(yearNode.agg.avgProductivity, 2)}
                    </td>
                  </tr>
                  {isYearOpen && yearNode.months.map(renderMonthBlock)}
                </React.Fragment>
              );
            })}
          </tbody>

          <tfoot>
            <tr className="bg-[#0B0F17] text-white font-bold">
              <td className="px-3 py-2 text-left border-r border-[#334155]">Общий итог</td>
              <td className="px-3 py-2 text-right font-mono tabular-nums border-r border-[#334155]">
                {fmtDur(grandTotal.ku1Min)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums border-r border-[#334155]">
                {fmtDur(grandTotal.ku2Min)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums border-r border-[#334155]">
                {fmtDur(grandTotal.ku3Min)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatRuNum(grandTotal.avgProductivity, 2)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. Лист «КСО» (Тёмно-синяя шапка #1E3A5F, синяя полосатая сводная)
 * ============================================================================ */
interface KsoTableProps {
  years: PivotYearNode[];
  grandTotal: ReturnType<typeof buildPivotTree>['grandTotal'];
  shiftFilterSummary: string;
  expandedYears: Record<string, boolean>;
  expandedMonths: Record<string, boolean>;
  expandedDays: Record<string, boolean>;
  onToggleYear: (y: string) => void;
  onToggleMonth: (m: string) => void;
  onToggleDay: (d: string) => void;
  onJumpToMonthInJournal?: (monthKey: string) => void;
}

const KsoPivotTable: React.FC<KsoTableProps> = ({
  years,
  grandTotal,
  shiftFilterSummary,
  expandedYears,
  expandedMonths,
  expandedDays,
  onToggleYear,
  onToggleMonth,
  onToggleDay,
  onJumpToMonthInJournal,
}) => {
  return (
    <div className="bg-white border border-[#93B4D8] rounded-lg overflow-hidden shadow-xs">
      {/* Authentic Pivot Filter Strip */}
      <div className="px-3 py-1.5 bg-[#EFF6FF] border-b border-[#BFDBFE] flex items-center gap-3 text-[11px]">
        <span className="font-semibold text-[#1E3A5F]">Смена</span>
        <span className="text-[#334155] font-mono">{shiftFilterSummary}</span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-[#1E3A5F] text-white">
              <th className="px-3 py-2.5 text-left font-semibold border-r border-[#33547D] min-w-[140px]">
                Месяц
              </th>
              <th className="px-3 py-2.5 text-right font-semibold border-r border-[#33547D] min-w-[115px]">
                Реализовано всего м3
              </th>
              <th className="px-3 py-2.5 text-right font-semibold border-r border-[#33547D] min-w-[125px]">
                Поступило газа на вход АГНКС
              </th>
              <th className="px-3 py-2.5 text-right font-semibold border-r border-[#33547D] min-w-[100px]">
                Расбалансс, м3
              </th>
              <th className="px-3 py-2.5 text-right font-semibold border-r border-[#33547D] min-w-[115px]">
                Заправлено автомобилей., ед.
              </th>
              <th className="px-3 py-2.5 text-right font-semibold border-r border-[#33547D] min-w-[125px]">
                Сумма по полю Наработка СКУ 1 за смену., ч
              </th>
              <th className="px-3 py-2.5 text-right font-semibold border-r border-[#33547D] min-w-[125px]">
                Сумма по полю Наработка СКУ 2 за смену., ч
              </th>
              <th className="px-3 py-2.5 text-right font-semibold border-r border-[#33547D] min-w-[125px]">
                Сумма по полю Наработка СКУ 3 за смену., ч
              </th>
              <th className="px-3 py-2.5 text-right font-semibold min-w-[120px]">
                Сумма по полю Расход счетчика эл.эн.
              </th>
            </tr>
          </thead>

          <tbody>
            {years.map((yearNode) => {
              const isYearOpen = expandedYears[yearNode.year] ?? true;
              return (
                <React.Fragment key={yearNode.year}>
                  {/* Year Header Row */}
                  <tr
                    onClick={() => onToggleYear(yearNode.year)}
                    className="cursor-pointer bg-[#E8F0FA] hover:bg-[#DCE7F6] font-bold text-[#0F172A] border-b border-[#B4C8E2]"
                  >
                    <td className="px-3 py-1.5 text-left whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <TreeToggle
                          expanded={isYearOpen}
                          onClick={() => onToggleYear(yearNode.year)}
                          ariaLabel={`Переключить год ${yearNode.year}`}
                        />
                        <span>{yearNode.year}</span>
                      </div>
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                      {!isYearOpen ? formatRuIntSpaced(yearNode.agg.soldM3) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                      {!isYearOpen ? formatRuIntSpaced(yearNode.agg.gasInM3) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                      {!isYearOpen ? formatRuIntSpaced(yearNode.agg.imbalanceM3) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                      {!isYearOpen ? formatRuIntSpaced(yearNode.agg.vehicles) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                      {!isYearOpen ? fmtDur(yearNode.agg.ku1Min) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                      {!isYearOpen ? fmtDur(yearNode.agg.ku2Min) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                      {!isYearOpen ? fmtDur(yearNode.agg.ku3Min) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                      {!isYearOpen ? formatRuIntSpaced(yearNode.agg.elecKwh) : ''}
                    </td>
                  </tr>

                  {isYearOpen &&
                    yearNode.months.map((month) => {
                      const isMonthOpen = Boolean(expandedMonths[month.monthKey]);
                      return (
                        <React.Fragment key={month.monthKey}>
                          <tr
                            onClick={() => onToggleMonth(month.monthKey)}
                            className="cursor-pointer bg-[#C5D8F1] hover:bg-[#B8CFEE] font-bold text-[#0F172A] border-b border-[#9DB8DC]"
                          >
                            <td className="pl-6 pr-3 py-1.5 text-left whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <TreeToggle
                                  expanded={isMonthOpen}
                                  onClick={() => onToggleMonth(month.monthKey)}
                                  ariaLabel={`Переключить месяц ${month.monthShort}`}
                                />
                                <span>{month.monthShort}</span>
                                {onJumpToMonthInJournal && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onJumpToMonthInJournal(month.monthKey);
                                    }}
                                    className="ml-1 text-[10px] font-normal text-[#1D4ED8] hover:underline"
                                  >
                                    в журнал
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                              {formatRuIntSpaced(month.agg.soldM3)}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                              {formatRuIntSpaced(month.agg.gasInM3)}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                              {formatRuIntSpaced(month.agg.imbalanceM3)}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                              {formatRuIntSpaced(month.agg.vehicles)}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                              {fmtDur(month.agg.ku1Min)}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                              {fmtDur(month.agg.ku2Min)}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                              {fmtDur(month.agg.ku3Min)}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                              {formatRuIntSpaced(month.agg.elecKwh)}
                            </td>
                          </tr>

                          {isMonthOpen &&
                            month.days.map((day, idx) => {
                              const isDayOpen = Boolean(expandedDays[day.isoDate]);
                              const rowBg = idx % 2 === 0 ? 'bg-[#D9E6F7]' : 'bg-[#E5EEF9]';
                              return (
                                <React.Fragment key={day.isoDate}>
                                  <tr
                                    onClick={() => onToggleDay(day.isoDate)}
                                    className={`cursor-pointer ${rowBg} hover:bg-[#CFE0F5] text-[#0F172A] border-b border-[#B8CCE4]`}
                                  >
                                    <td className="pl-10 pr-3 py-1 text-left whitespace-nowrap">
                                      <div className="inline-flex items-center gap-1.5">
                                        {isDayOpen ? (
                                          <ChevronDown className="w-3 h-3 text-[#475569]" />
                                        ) : (
                                          <ChevronRight className="w-3 h-3 text-[#64748B]" />
                                        )}
                                        <span>{day.dayLabel}</span>
                                      </div>
                                    </td>
                                    <td className="px-3 py-1 text-right font-mono tabular-nums">
                                      {formatRuIntSpaced(day.agg.soldM3)}
                                    </td>
                                    <td className="px-3 py-1 text-right font-mono tabular-nums">
                                      {formatRuIntSpaced(day.agg.gasInM3)}
                                    </td>
                                    <td className="px-3 py-1 text-right font-mono tabular-nums">
                                      {formatRuIntSpaced(day.agg.imbalanceM3)}
                                    </td>
                                    <td className="px-3 py-1 text-right font-mono tabular-nums">
                                      {formatRuIntSpaced(day.agg.vehicles)}
                                    </td>
                                    <td className="px-3 py-1 text-right font-mono tabular-nums">
                                      {fmtDur(day.agg.ku1Min)}
                                    </td>
                                    <td className="px-3 py-1 text-right font-mono tabular-nums">
                                      {fmtDur(day.agg.ku2Min)}
                                    </td>
                                    <td className="px-3 py-1 text-right font-mono tabular-nums">
                                      {fmtDur(day.agg.ku3Min)}
                                    </td>
                                    <td className="px-3 py-1 text-right font-mono tabular-nums">
                                      {formatRuIntSpaced(day.agg.elecKwh)}
                                    </td>
                                  </tr>

                                  {isDayOpen &&
                                    day.shifts.map((sh) => (
                                      <tr
                                        key={sh.id}
                                        className="bg-white text-[11px] text-[#475569] border-b border-[#E2E8F0]"
                                      >
                                        <td className="pl-14 pr-3 py-1 text-left whitespace-nowrap">
                                          <span className="font-medium text-[#0F172A]">
                                            {sh.shiftLabel}
                                          </span>
                                          {sh.machinist && (
                                            <span className="ml-1.5 text-[#64748B]">
                                              · {sh.machinist}
                                            </span>
                                          )}
                                        </td>
                                        <td className="px-3 py-1 text-right font-mono tabular-nums">
                                          {formatRuIntSpaced(sh.agg.soldM3)}
                                        </td>
                                        <td className="px-3 py-1 text-right font-mono tabular-nums">
                                          {formatRuIntSpaced(sh.agg.gasInM3)}
                                        </td>
                                        <td className="px-3 py-1 text-right font-mono tabular-nums">
                                          {formatRuIntSpaced(sh.agg.imbalanceM3)}
                                        </td>
                                        <td className="px-3 py-1 text-right font-mono tabular-nums">
                                          {formatRuIntSpaced(sh.agg.vehicles)}
                                        </td>
                                        <td className="px-3 py-1 text-right font-mono tabular-nums">
                                          {fmtDur(sh.agg.ku1Min)}
                                        </td>
                                        <td className="px-3 py-1 text-right font-mono tabular-nums">
                                          {fmtDur(sh.agg.ku2Min)}
                                        </td>
                                        <td className="px-3 py-1 text-right font-mono tabular-nums">
                                          {fmtDur(sh.agg.ku3Min)}
                                        </td>
                                        <td className="px-3 py-1 text-right font-mono tabular-nums">
                                          {formatRuIntSpaced(sh.agg.elecKwh)}
                                        </td>
                                      </tr>
                                    ))}
                                </React.Fragment>
                              );
                            })}
                        </React.Fragment>
                      );
                    })}
                </React.Fragment>
              );
            })}
          </tbody>

          <tfoot>
            <tr className="bg-[#1E3A5F] text-white font-bold">
              <td className="px-3 py-2 text-left">Общий итог</td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatRuIntSpaced(grandTotal.soldM3)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatRuIntSpaced(grandTotal.gasInM3)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatRuIntSpaced(grandTotal.imbalanceM3)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatRuIntSpaced(grandTotal.vehicles)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {fmtDur(grandTotal.ku1Min)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {fmtDur(grandTotal.ku2Min)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {fmtDur(grandTotal.ku3Min)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatRuIntSpaced(grandTotal.elecKwh)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
};

/* ============================================================================
 * 3. Лист «Баланс газа» (Тёмная шапка, кремово-жёлтая Excel-тема + Итог)
 * ============================================================================ */
interface BalanceTableProps {
  years: PivotYearNode[];
  grandTotal: ReturnType<typeof buildPivotTree>['grandTotal'];
  shiftFilterSummary: string;
  expandedYears: Record<string, boolean>;
  expandedMonths: Record<string, boolean>;
  expandedDays: Record<string, boolean>;
  onToggleYear: (y: string) => void;
  onToggleMonth: (m: string) => void;
  onToggleDay: (d: string) => void;
  onJumpToMonthInJournal?: (monthKey: string) => void;
}

const BalancePivotTable: React.FC<BalanceTableProps> = ({
  years,
  grandTotal,
  shiftFilterSummary,
  expandedYears,
  expandedMonths,
  expandedDays,
  onToggleYear,
  onToggleMonth,
  onToggleDay,
  onJumpToMonthInJournal,
}) => {
  return (
    <div className="bg-white border border-[#EAB308]/50 rounded-lg overflow-hidden shadow-xs">
      {/* Authentic Warm Filter Strip */}
      <div className="px-3 py-1.5 bg-[#FEF9C3] border-b border-[#FDE047] flex items-center gap-3 text-[11px]">
        <span className="font-semibold text-[#713F12]">Смена</span>
        <span className="text-[#451A03] font-mono">{shiftFilterSummary}</span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full max-w-[960px] border-collapse text-xs">
          <thead>
            <tr className="bg-[#333333] text-white">
              <th className="px-3 py-2.5 text-left font-semibold border-r border-[#525252] min-w-[155px]">
                Даты
              </th>
              <th className="px-3 py-2.5 text-right font-semibold border-r border-[#525252] min-w-[130px]">
                реализовано всего. м3
              </th>
              <th className="px-3 py-2.5 text-right font-semibold border-r border-[#525252] min-w-[140px]">
                Поступило газа на вход АГНКС
              </th>
              <th className="px-3 py-2.5 text-right font-semibold border-r border-[#525252] min-w-[125px]">
                Расбаланс+-, м3
              </th>
              <th className="px-3 py-2.5 text-right font-semibold border-r border-[#525252] min-w-[125px]">
                Заправлено автомобилей
              </th>
              <th className="px-3 py-2.5 text-right font-semibold min-w-[110px]">
                На 1 авто м3
              </th>
            </tr>
          </thead>

          <tbody>
            {years.map((yearNode) => {
              const isYearOpen = expandedYears[yearNode.year] ?? true;
              return (
                <React.Fragment key={yearNode.year}>
                  <tr
                    onClick={() => onToggleYear(yearNode.year)}
                    className="cursor-pointer bg-[#FDE68A] hover:bg-[#FCD34D] font-bold text-[#0F172A] border-b border-[#F59E0B]/40"
                  >
                    <td className="px-3 py-1.5 text-left border-r border-[#F59E0B]/30 whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <TreeToggle
                          expanded={isYearOpen}
                          onClick={() => onToggleYear(yearNode.year)}
                          ariaLabel={`Переключить год ${yearNode.year}`}
                        />
                        <span>{yearNode.year}</span>
                      </div>
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#F59E0B]/20">
                      {!isYearOpen ? formatRuIntSpaced(yearNode.agg.soldM3) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#F59E0B]/20">
                      {!isYearOpen ? formatRuIntSpaced(yearNode.agg.gasInM3) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#F59E0B]/20">
                      {!isYearOpen ? formatRuIntSpaced(yearNode.agg.imbalanceM3) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#F59E0B]/20">
                      {!isYearOpen ? formatRuIntSpaced(yearNode.agg.vehicles) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                      {!isYearOpen ? fmtPerVehicle(yearNode.agg.imbalancePerVehicle) : ''}
                    </td>
                  </tr>

                  {isYearOpen &&
                    yearNode.months.map((month) => {
                      const isMonthOpen = Boolean(expandedMonths[month.monthKey]);
                      return (
                        <React.Fragment key={month.monthKey}>
                          <tr
                            onClick={() => onToggleMonth(month.monthKey)}
                            className="cursor-pointer bg-[#FEF3C7] hover:bg-[#FDE68A] font-bold text-[#0F172A] border-b border-[#F59E0B]/30"
                          >
                            <td className="pl-6 pr-3 py-1.5 text-left border-r border-[#F59E0B]/25 whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <TreeToggle
                                  expanded={isMonthOpen}
                                  onClick={() => onToggleMonth(month.monthKey)}
                                  ariaLabel={`Переключить месяц ${month.monthShort}`}
                                />
                                <span>{month.monthShort}</span>
                                {onJumpToMonthInJournal && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onJumpToMonthInJournal(month.monthKey);
                                    }}
                                    className="ml-1 text-[10px] font-normal text-[#B45309] hover:underline"
                                  >
                                    в журнал
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#F59E0B]/20">
                              {!isMonthOpen ? formatRuIntSpaced(month.agg.soldM3) : ''}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#F59E0B]/20">
                              {!isMonthOpen ? formatRuIntSpaced(month.agg.gasInM3) : ''}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#F59E0B]/20">
                              {!isMonthOpen ? formatRuIntSpaced(month.agg.imbalanceM3) : ''}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#F59E0B]/20">
                              {!isMonthOpen ? formatRuIntSpaced(month.agg.vehicles) : ''}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                              {!isMonthOpen ? fmtPerVehicle(month.agg.imbalancePerVehicle) : ''}
                            </td>
                          </tr>

                          {isMonthOpen && (
                            <>
                              {month.days.map((day) => {
                                const isDayOpen = Boolean(expandedDays[day.isoDate]);
                                return (
                                  <React.Fragment key={day.isoDate}>
                                    <tr
                                      onClick={() => onToggleDay(day.isoDate)}
                                      className="cursor-pointer bg-[#FFFBEB] hover:bg-[#FEF3C7] text-[#0F172A] border-b border-[#FDE68A]"
                                    >
                                      <td className="pl-11 pr-3 py-1 text-left border-r border-[#FDE68A] whitespace-nowrap">
                                        <div className="inline-flex items-center gap-1.5">
                                          {isDayOpen ? (
                                            <ChevronDown className="w-3 h-3 text-[#92400E]" />
                                          ) : (
                                            <ChevronRight className="w-3 h-3 text-[#B45309]" />
                                          )}
                                          <span>{day.dayLabel}</span>
                                        </div>
                                      </td>
                                      <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#FDE68A]/70">
                                        {formatRuIntSpaced(day.agg.soldM3)}
                                      </td>
                                      <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#FDE68A]/70">
                                        {formatRuIntSpaced(day.agg.gasInM3)}
                                      </td>
                                      <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#FDE68A]/70">
                                        {formatRuIntSpaced(day.agg.imbalanceM3)}
                                      </td>
                                      <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#FDE68A]/70">
                                        {formatRuIntSpaced(day.agg.vehicles)}
                                      </td>
                                      <td className="px-3 py-1 text-right font-mono tabular-nums">
                                        {fmtPerVehicle(day.agg.imbalancePerVehicle)}
                                      </td>
                                    </tr>

                                    {isDayOpen &&
                                      day.shifts.map((sh) => (
                                        <tr
                                          key={sh.id}
                                          className="bg-white text-[11px] text-[#475569] border-b border-[#FEF3C7]"
                                        >
                                          <td className="pl-16 pr-3 py-1 text-left border-r border-[#FEF3C7] whitespace-nowrap">
                                            <span className="font-medium text-[#0F172A]">
                                              {sh.shiftLabel}
                                            </span>
                                            {sh.machinist && (
                                              <span className="ml-1.5 text-[#64748B]">
                                                · {sh.machinist}
                                              </span>
                                            )}
                                          </td>
                                          <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#FEF3C7]">
                                            {formatRuIntSpaced(sh.agg.soldM3)}
                                          </td>
                                          <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#FEF3C7]">
                                            {formatRuIntSpaced(sh.agg.gasInM3)}
                                          </td>
                                          <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#FEF3C7]">
                                            {formatRuIntSpaced(sh.agg.imbalanceM3)}
                                          </td>
                                          <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#FEF3C7]">
                                            {formatRuIntSpaced(sh.agg.vehicles)}
                                          </td>
                                          <td className="px-3 py-1 text-right font-mono tabular-nums">
                                            {fmtPerVehicle(sh.agg.imbalancePerVehicle)}
                                          </td>
                                        </tr>
                                      ))}
                                  </React.Fragment>
                                );
                              })}

                              {/* Explicit Excel Month Subtotal Row: "окт Итог" */}
                              <tr className="bg-[#FEF3C7] font-semibold text-[#0F172A] border-b border-[#F59E0B]/40">
                                <td className="pl-6 pr-3 py-1.5 text-left border-r border-[#F59E0B]/25 whitespace-nowrap">
                                  {month.monthShort} Итог
                                </td>
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#F59E0B]/20">
                                  {formatRuIntSpaced(month.agg.soldM3)}
                                </td>
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#F59E0B]/20">
                                  {formatRuIntSpaced(month.agg.gasInM3)}
                                </td>
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#F59E0B]/20">
                                  {formatRuIntSpaced(month.agg.imbalanceM3)}
                                </td>
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#F59E0B]/20">
                                  {formatRuIntSpaced(month.agg.vehicles)}
                                </td>
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                                  {fmtPerVehicle(month.agg.imbalancePerVehicle)}
                                </td>
                              </tr>
                            </>
                          )}
                        </React.Fragment>
                      );
                    })}

                  {/* Explicit Excel Year Subtotal Row: "2026 Итог" */}
                  {isYearOpen && (
                    <tr className="bg-[#FDE68A] font-bold text-[#0F172A] border-b border-[#D97706]/50">
                      <td className="px-3 py-1.5 text-left border-r border-[#D97706]/30 whitespace-nowrap">
                        {yearNode.year} Итог
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#D97706]/25">
                        {formatRuIntSpaced(yearNode.agg.soldM3)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#D97706]/25">
                        {formatRuIntSpaced(yearNode.agg.gasInM3)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#D97706]/25">
                        {formatRuIntSpaced(yearNode.agg.imbalanceM3)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#D97706]/25">
                        {formatRuIntSpaced(yearNode.agg.vehicles)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                        {fmtPerVehicle(yearNode.agg.imbalancePerVehicle)}
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>

          <tfoot>
            <tr className="bg-[#333333] text-white font-bold text-[13px]">
              <td className="px-3 py-2 text-left border-r border-[#525252]">Общий итог</td>
              <td className="px-3 py-2 text-right font-mono tabular-nums border-r border-[#525252]">
                {formatRuIntSpaced(grandTotal.soldM3)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums border-r border-[#525252]">
                {formatRuIntSpaced(grandTotal.gasInM3)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums border-r border-[#525252]">
                {formatRuIntSpaced(grandTotal.imbalanceM3)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums border-r border-[#525252]">
                {formatRuIntSpaced(grandTotal.vehicles)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {fmtPerVehicle(grandTotal.imbalancePerVehicle)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
};
