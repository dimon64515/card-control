import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  Filter,
  MinusSquare,
  PlusSquare,
  RotateCcw,
} from 'lucide-react';
import { ComputedEquipmentRow, EquipmentShiftKind } from '../types';
import { HeaderPortal } from '../../../lib/headerPortal';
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

interface PivotColumnDef {
  id: string;
  label: string;
  align: 'left' | 'right';
  defaultWidth: number;
  minWidth: number;
}

const MAX_COL_WIDTH = 800;
const PIVOT_COL_WIDTHS_STORAGE_KEY = 'limon_pivot_col_widths_v1';

const SHEET_COLUMNS: Record<PivotSheetKind, PivotColumnDef[]> = {
  moto: [
    { id: 'period', label: 'Месяц / Дата', align: 'left', defaultWidth: 200, minWidth: 110 },
    { id: 'ku1', label: 'СКУ 1 за смену., ч', align: 'right', defaultWidth: 155, minWidth: 64 },
    { id: 'ku2', label: 'Наработка СКУ 2 за смену., ч', align: 'right', defaultWidth: 165, minWidth: 64 },
    {
      id: 'ku3',
      label: 'Сумма по полю Наработка СКУ 3 за смену., ч',
      align: 'right',
      defaultWidth: 195,
      minWidth: 64,
    },
    {
      id: 'avgProd',
      label: 'Среднее по полю Производительность станции м3/ч',
      align: 'right',
      defaultWidth: 205,
      minWidth: 64,
    },
  ],
  kso: [
    { id: 'period', label: 'Месяц', align: 'left', defaultWidth: 165, minWidth: 100 },
    { id: 'sold', label: 'Реализовано всего м3', align: 'right', defaultWidth: 125, minWidth: 64 },
    { id: 'gasIn', label: 'Поступило газа на вход АГНКС', align: 'right', defaultWidth: 135, minWidth: 64 },
    { id: 'imbalance', label: 'Расбалансс, м3', align: 'right', defaultWidth: 110, minWidth: 64 },
    { id: 'vehicles', label: 'Заправлено автомобилей., ед.', align: 'right', defaultWidth: 125, minWidth: 64 },
    {
      id: 'ku1',
      label: 'Сумма по полю Наработка СКУ 1 за смену., ч',
      align: 'right',
      defaultWidth: 135,
      minWidth: 64,
    },
    {
      id: 'ku2',
      label: 'Сумма по полю Наработка СКУ 2 за смену., ч',
      align: 'right',
      defaultWidth: 135,
      minWidth: 64,
    },
    {
      id: 'ku3',
      label: 'Сумма по полю Наработка СКУ 3 за смену., ч',
      align: 'right',
      defaultWidth: 135,
      minWidth: 64,
    },
    {
      id: 'elec',
      label: 'Сумма по полю Расход счетчика эл.эн.',
      align: 'right',
      defaultWidth: 130,
      minWidth: 64,
    },
  ],
  balance: [
    { id: 'period', label: 'Даты', align: 'left', defaultWidth: 180, minWidth: 100 },
    { id: 'sold', label: 'реализовано всего. м3', align: 'right', defaultWidth: 155, minWidth: 64 },
    { id: 'gasIn', label: 'Поступило газа на вход АГНКС', align: 'right', defaultWidth: 165, minWidth: 64 },
    { id: 'imbalance', label: 'Расбаланс+-, м3', align: 'right', defaultWidth: 150, minWidth: 64 },
    { id: 'vehicles', label: 'Заправлено автомобилей', align: 'right', defaultWidth: 160, minWidth: 64 },
    { id: 'perVehicle', label: 'На 1 авто м3', align: 'right', defaultWidth: 150, minWidth: 64 },
  ],
};

type AllPivotWidths = Record<PivotSheetKind, Record<string, number>>;

function getDefaultSheetWidths(sheet: PivotSheetKind): Record<string, number> {
  const map: Record<string, number> = {};
  for (const col of SHEET_COLUMNS[sheet]) {
    map[col.id] = col.defaultWidth;
  }
  return map;
}

function getDefaultAllWidths(): AllPivotWidths {
  return {
    moto: getDefaultSheetWidths('moto'),
    kso: getDefaultSheetWidths('kso'),
    balance: getDefaultSheetWidths('balance'),
  };
}

function loadAllPivotColumnWidths(): AllPivotWidths {
  const defaults = getDefaultAllWidths();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(PIVOT_COL_WIDTHS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Record<PivotSheetKind, Record<string, unknown>>>;
    if (!parsed || typeof parsed !== 'object') return defaults;

    const result: AllPivotWidths = getDefaultAllWidths();
    (['moto', 'kso', 'balance'] as PivotSheetKind[]).forEach((sheetKey) => {
      const savedSheet = parsed[sheetKey];
      if (!savedSheet || typeof savedSheet !== 'object') return;
      for (const col of SHEET_COLUMNS[sheetKey]) {
        const val = savedSheet[col.id];
        if (typeof val === 'number' && Number.isFinite(val)) {
          result[sheetKey][col.id] = Math.max(
            col.minWidth,
            Math.min(MAX_COL_WIDTH, Math.round(val))
          );
        }
      }
    });
    return result;
  } catch {
    return defaults;
  }
}

function saveAllPivotColumnWidths(widths: AllPivotWidths): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PIVOT_COL_WIDTHS_STORAGE_KEY, JSON.stringify(widths));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

interface PivotColumnResizeController {
  columns: PivotColumnDef[];
  widths: Record<string, number>;
  totalWidth: number;
  resizingColId: string | null;
  isCustomized: boolean;
  startResize: (e: React.PointerEvent<HTMLDivElement>, colId: string) => void;
  resetColumn: (colId: string) => void;
  resetSheet: () => void;
}

function usePivotColumnWidths(sheet: PivotSheetKind): PivotColumnResizeController {
  const [allWidths, setAllWidths] = useState<AllPivotWidths>(() => loadAllPivotColumnWidths());
  const allWidthsRef = useRef<AllPivotWidths>(allWidths);
  const [resizingColId, setResizingColId] = useState<string | null>(null);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    allWidthsRef.current = allWidths;
  }, [allWidths]);

  // Sync changes made in other browser tabs
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== PIVOT_COL_WIDTHS_STORAGE_KEY) return;
      const loaded = loadAllPivotColumnWidths();
      allWidthsRef.current = loaded;
      setAllWidths(loaded);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Clean up any active drag listeners on unmount or sheet switch
  useEffect(() => {
    return () => {
      cleanupDragRef.current?.();
      cleanupDragRef.current = null;
    };
  }, [sheet]);

  const columns = SHEET_COLUMNS[sheet];
  const widths = allWidths[sheet];

  const totalWidth = useMemo(
    () => columns.reduce((sum, col) => sum + (widths[col.id] ?? col.defaultWidth), 0),
    [columns, widths]
  );

  const isCustomized = useMemo(
    () => columns.some((col) => (widths[col.id] ?? col.defaultWidth) !== col.defaultWidth),
    [columns, widths]
  );

  const resetColumn = useCallback(
    (colId: string) => {
      const col = SHEET_COLUMNS[sheet].find((c) => c.id === colId);
      if (!col) return;
      const nextAll: AllPivotWidths = {
        ...allWidthsRef.current,
        [sheet]: {
          ...allWidthsRef.current[sheet],
          [colId]: col.defaultWidth,
        },
      };
      allWidthsRef.current = nextAll;
      setAllWidths(nextAll);
      saveAllPivotColumnWidths(nextAll);
    },
    [sheet]
  );

  const resetSheet = useCallback(() => {
    const nextAll: AllPivotWidths = {
      ...allWidthsRef.current,
      [sheet]: getDefaultSheetWidths(sheet),
    };
    allWidthsRef.current = nextAll;
    setAllWidths(nextAll);
    saveAllPivotColumnWidths(nextAll);
  }, [sheet]);

  const startResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, colId: string) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      e.stopPropagation();

      const col = SHEET_COLUMNS[sheet].find((c) => c.id === colId);
      if (!col) return;

      cleanupDragRef.current?.();

      const startX = e.clientX;
      const startWidth = allWidthsRef.current[sheet][colId] ?? col.defaultWidth;
      const prevUserSelect = document.body.style.userSelect;
      const prevCursor = document.body.style.cursor;

      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'col-resize';
      setResizingColId(colId);

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const nextWidth = Math.max(
          col.minWidth,
          Math.min(MAX_COL_WIDTH, Math.round(startWidth + (moveEvent.clientX - startX)))
        );
        if (allWidthsRef.current[sheet][colId] === nextWidth) return;
        const nextAll: AllPivotWidths = {
          ...allWidthsRef.current,
          [sheet]: {
            ...allWidthsRef.current[sheet],
            [colId]: nextWidth,
          },
        };
        allWidthsRef.current = nextAll;
        setAllWidths(nextAll);
        saveAllPivotColumnWidths(nextAll);
      };

      const finishResize = () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', finishResize);
        window.removeEventListener('pointercancel', finishResize);
        document.body.style.userSelect = prevUserSelect;
        document.body.style.cursor = prevCursor;
        setResizingColId(null);
        saveAllPivotColumnWidths(allWidthsRef.current);
        cleanupDragRef.current = null;
      };

      cleanupDragRef.current = finishResize;
      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', finishResize);
      window.addEventListener('pointercancel', finishResize);
    },
    [sheet]
  );

  return {
    columns,
    widths,
    totalWidth,
    resizingColId,
    isCustomized,
    startResize,
    resetColumn,
    resetSheet,
  };
}

const PivotColGroup: React.FC<{
  columns: PivotColumnDef[];
  widths: Record<string, number>;
}> = ({ columns, widths }) => (
  <colgroup>
    {columns.map((col) => (
      <col key={col.id} style={{ width: `${widths[col.id] ?? col.defaultWidth}px` }} />
    ))}
  </colgroup>
);

const ResizablePivotThead: React.FC<{
  accent: 'lemon' | 'green';
  resize: PivotColumnResizeController;
}> = ({ accent, resize }) => {
  const isGreen = accent === 'green';
  const theadShadow = isGreen
    ? 'shadow-[0_1px_0_0_#2E8B3C]'
    : 'shadow-[0_1px_0_0_#E6C800]';
  const rowBorder = isGreen ? 'border-b-2 border-[#2E8B3C]' : 'border-b-2 border-[#E6C800]';
  const activeBarClass = isGreen ? 'bg-[#46B958]' : 'bg-[#E6C800]';
  const hoverBarClass = isGreen
    ? 'group-hover/resizer:bg-[#46B958]'
    : 'group-hover/resizer:bg-[#E6C800]';
  const badgeBgClass = isGreen
    ? 'bg-[#2E8B3C] text-white'
    : 'bg-[#E6C800] text-[#121417]';

  return (
    <thead className={`sticky top-0 z-20 ${theadShadow}`}>
      <tr className={`bg-[#121417] dark:bg-[#23282F] text-[#F3F5F7] ${rowBorder}`}>
        {resize.columns.map((col, idx) => {
          const isLast = idx === resize.columns.length - 1;
          const isResizing = resize.resizingColId === col.id;
          const currentWidth = resize.widths[col.id] ?? col.defaultWidth;
          return (
            <th
              key={col.id}
              className={`group/th relative px-3 py-2.5 font-semibold select-none align-bottom ${
                col.align === 'left' ? 'text-left' : 'text-right'
              } ${!isLast ? 'border-r border-[#3A414B]' : ''}`}
            >
              <div className="overflow-hidden break-words leading-snug">{col.label}</div>

              {isResizing && (
                <span
                  className={`pointer-events-none absolute top-1 right-2 z-40 px-1 py-0.5 rounded-[2px] text-[10px] font-mono leading-none font-semibold shadow-xs ${badgeBgClass}`}
                >
                  {currentWidth}px
                </span>
              )}

              <div
                role="separator"
                aria-orientation="vertical"
                aria-label={`Изменить ширину столбца «${col.label}»`}
                title="Потяните для изменения ширины (двойной клик — сбросить)"
                onPointerDown={(e) => resize.startResize(e, col.id)}
                onDoubleClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  resize.resetColumn(col.id);
                }}
                onClick={(e) => e.stopPropagation()}
                className={`group/resizer absolute top-0 bottom-0 z-30 cursor-col-resize touch-none flex items-center justify-center ${
                  isLast ? 'right-0 w-2.5' : '-right-[5px] w-[10px]'
                }`}
              >
                <span
                  className={`h-full w-[2px] transition-colors ${
                    isResizing
                      ? activeBarClass
                      : `bg-transparent group-hover/th:bg-white/25 ${hoverBarClass}`
                  }`}
                />
              </div>
            </th>
          );
        })}
      </tr>
    </thead>
  );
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
          ? 'border-white/35 text-[#F3F5F7] hover:bg-white/15'
          : 'border-[#BFC7D1] dark:border-[#3A414B] bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] hover:bg-[#ECEFF2] dark:hover:bg-[#23282F]'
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
  const columnResize = usePivotColumnWidths(sheet);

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
      {/* Compact Excel Pivot Filter & Action Bar in Header */}
      <HeaderPortal>
        <div className="min-w-0 flex items-center gap-2">
          <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7] truncate" title={meta.subtitle}>
            {meta.title}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Excel-like Shift Slicer */}
          <div className="inline-flex items-center gap-2 px-2.5 py-1.5 bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-xs">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
              <Filter className="w-3 h-3 text-[#7A8491] dark:text-[#7B8591]" />
              Смена:
            </span>
            <div className="flex items-center gap-2">
              {ALL_SHIFT_KINDS.map((s) => {
                const checked = selectedShifts.includes(s.kind);
                return (
                  <label
                    key={s.kind}
                    className="inline-flex items-center gap-1 cursor-pointer select-none whitespace-nowrap text-[11px] text-[#121417] dark:text-[#F3F5F7]"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleShift(s.kind)}
                      className="rounded border-[#BFC7D1] dark:border-[#3A414B] accent-[#E6C800] text-[#E6C800] focus:ring-[#E6C800] w-3.5 h-3.5"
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
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-white dark:bg-[#1B1F24] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md hover:bg-[#ECEFF2] dark:hover:bg-[#23282F] transition-colors whitespace-nowrap shrink-0"
            title="Развернуть все месяцы по дням"
          >
            <PlusSquare className="w-3.5 h-3.5 text-[#5B6470] dark:text-[#A7B0BA]" />
            Развернуть
          </button>

          <button
            type="button"
            onClick={collapseAllMonths}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-white dark:bg-[#1B1F24] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md hover:bg-[#ECEFF2] dark:hover:bg-[#23282F] transition-colors whitespace-nowrap shrink-0"
            title="Свернуть все месяцы"
          >
            <MinusSquare className="w-3.5 h-3.5 text-[#5B6470] dark:text-[#A7B0BA]" />
            Свернуть
          </button>

          {columnResize.isCustomized && (
            <button
              type="button"
              onClick={columnResize.resetSheet}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-white dark:bg-[#1B1F24] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md hover:bg-[#ECEFF2] dark:hover:bg-[#23282F] transition-colors whitespace-nowrap shrink-0"
              title="Вернуть стандартную ширину столбцов для текущего листа"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#5B6470] dark:text-[#A7B0BA]" />
              Сбросить ширину
            </button>
          )}

          <button
            type="button"
            onClick={() => onExportSheet(sheet, selectedShifts)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] text-[#121417] rounded-md hover:bg-[#F2D829] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Экспорт листа XLSX
          </button>
        </div>
      </HeaderPortal>

      {/* Pivot Table Container */}
      {tree.years.length === 0 ? (
        <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-10 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA]">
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
          columnResize={columnResize}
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
          columnResize={columnResize}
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
          columnResize={columnResize}
        />
      )}
    </div>
  );
};

/* ============================================================================
 * 1. Лист «Моточасы» (Графитовая шапка, лимонные дни, нейтральные числовые столбцы)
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
  columnResize: PivotColumnResizeController;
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
  columnResize,
}) => {
  const showYearRows = years.length > 1;

  const renderMonthBlock = (month: PivotMonthNode) => {
    const isMonthOpen = Boolean(expandedMonths[month.monthKey]);
    return (
      <React.Fragment key={month.monthKey}>
        <tr
          onClick={() => onToggleMonth(month.monthKey)}
          className="cursor-pointer bg-[#ECEFF2] dark:bg-[#23282F] hover:bg-[#E2E6EC] dark:hover:bg-[#2B313A] border-b border-[#D4DAE1] dark:border-[#3A414B] transition-colors"
        >
          <td className="px-3 py-1.5 text-left font-semibold text-[#121417] dark:text-[#F3F5F7] border-r border-[#D4DAE1] dark:border-[#3A414B] overflow-hidden text-ellipsis whitespace-nowrap">
            <div className="flex items-center gap-2 min-w-0 overflow-hidden">
              <TreeToggle
                expanded={isMonthOpen}
                onClick={() => onToggleMonth(month.monthKey)}
                ariaLabel={`Переключить месяц ${month.monthShort}`}
              />
              <span className="truncate">{month.monthShort}</span>
              {!showYearRows && (
                <span className="text-[10px] font-normal text-[#5B6470] dark:text-[#A7B0BA] shrink-0">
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
                  className="ml-1 text-[10px] font-medium text-[#2E8B3C] dark:text-[#46B958] hover:underline shrink-0"
                  title="Открыть этот месяц в Журнале показателей"
                >
                  в журнал
                </button>
              )}
            </div>
          </td>
          <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] border-r border-[#D4DAE1] dark:border-[#3A414B] overflow-hidden text-ellipsis whitespace-nowrap">
            {fmtDur(month.agg.ku1Min)}
          </td>
          <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] border-r border-[#D4DAE1] dark:border-[#3A414B] overflow-hidden text-ellipsis whitespace-nowrap">
            {fmtDur(month.agg.ku2Min)}
          </td>
          <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] border-r border-[#D4DAE1] dark:border-[#3A414B] overflow-hidden text-ellipsis whitespace-nowrap">
            {fmtDur(month.agg.ku3Min)}
          </td>
          <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] overflow-hidden text-ellipsis whitespace-nowrap">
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
                  className="group cursor-pointer border-b border-[#D4DAE1] dark:border-[#2B313A]"
                >
                  <td className="pl-7 pr-3 py-1 text-left font-semibold text-[#121417] dark:text-[#E6C800] bg-[#FDF8D6] dark:bg-[#2E2B14] group-hover:bg-[#FAF0A8] dark:group-hover:bg-[#3A3516] border-r border-[#D4DAE1] dark:border-[#3A414B] overflow-hidden text-ellipsis whitespace-nowrap transition-colors">
                    <div className="flex items-center gap-2 min-w-0 overflow-hidden">
                      <TreeToggle
                        expanded={isDayOpen}
                        onClick={() => onToggleDay(day.isoDate)}
                        ariaLabel={`Показать смены за ${day.dayLabel}`}
                      />
                      <span className="truncate">{day.dayLabel}</span>
                    </div>
                  </td>
                  <td className="px-3 py-1 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] bg-white dark:bg-[#1B1F24] group-hover:bg-[#F4F5F7] dark:group-hover:bg-[#23282F] border-r border-[#D4DAE1] dark:border-[#2B313A] overflow-hidden text-ellipsis whitespace-nowrap transition-colors">
                    {fmtDur(day.agg.ku1Min)}
                  </td>
                  <td className="px-3 py-1 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] bg-white dark:bg-[#1B1F24] group-hover:bg-[#F4F5F7] dark:group-hover:bg-[#23282F] border-r border-[#D4DAE1] dark:border-[#2B313A] overflow-hidden text-ellipsis whitespace-nowrap transition-colors">
                    {fmtDur(day.agg.ku2Min)}
                  </td>
                  <td className="px-3 py-1 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] bg-white dark:bg-[#1B1F24] group-hover:bg-[#F4F5F7] dark:group-hover:bg-[#23282F] border-r border-[#D4DAE1] dark:border-[#2B313A] overflow-hidden text-ellipsis whitespace-nowrap transition-colors">
                    {fmtDur(day.agg.ku3Min)}
                  </td>
                  <td className="px-3 py-1 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] bg-white dark:bg-[#1B1F24] group-hover:bg-[#F4F5F7] dark:group-hover:bg-[#23282F] overflow-hidden text-ellipsis whitespace-nowrap transition-colors">
                    {formatRuNum(day.agg.avgProductivity, 2)}
                  </td>
                </tr>

                {isDayOpen &&
                  day.shifts.map((sh) => (
                    <tr
                      key={sh.id}
                      className="bg-[#F4F5F7] dark:bg-[#121417] border-b border-[#E5E8ED] dark:border-[#2B313A] text-[11px] text-[#5B6470] dark:text-[#A7B0BA]"
                    >
                      <td className="pl-12 pr-3 py-1 text-left border-r border-[#E5E8ED] dark:border-[#2B313A] overflow-hidden text-ellipsis whitespace-nowrap">
                        <span className="font-medium text-[#121417] dark:text-[#F3F5F7]">{sh.shiftLabel}</span>
                        {sh.machinist && (
                          <span className="ml-2 text-[#5B6470] dark:text-[#A7B0BA]">({sh.machinist})</span>
                        )}
                      </td>
                      <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#E5E8ED] dark:border-[#2B313A] overflow-hidden text-ellipsis whitespace-nowrap">
                        {fmtDur(sh.agg.ku1Min)}
                      </td>
                      <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#E5E8ED] dark:border-[#2B313A] overflow-hidden text-ellipsis whitespace-nowrap">
                        {fmtDur(sh.agg.ku2Min)}
                      </td>
                      <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#E5E8ED] dark:border-[#2B313A] overflow-hidden text-ellipsis whitespace-nowrap">
                        {fmtDur(sh.agg.ku3Min)}
                      </td>
                      <td className="px-3 py-1 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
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
    <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden shadow-xs">
      <div className="overflow-auto max-h-[calc(100vh-124px)]">
        <table
          className="table-fixed border-collapse text-xs"
          style={{ width: `${columnResize.totalWidth}px` }}
        >
          <PivotColGroup columns={columnResize.columns} widths={columnResize.widths} />
          <ResizablePivotThead accent="lemon" resize={columnResize} />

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
                    className="cursor-pointer bg-[#E3E7EC] dark:bg-[#23282F] hover:bg-[#D4DAE1] dark:hover:bg-[#2B313A] font-bold text-[#121417] dark:text-[#F3F5F7] border-b border-[#BFC7D1] dark:border-[#3A414B] transition-colors"
                  >
                    <td className="px-3 py-1.5 text-left border-r border-[#BFC7D1] dark:border-[#3A414B] overflow-hidden text-ellipsis whitespace-nowrap">
                      <div className="flex items-center gap-2 min-w-0 overflow-hidden">
                        <TreeToggle
                          expanded={isYearOpen}
                          onClick={() => onToggleYear(yearNode.year)}
                          ariaLabel={`Переключить год ${yearNode.year}`}
                        />
                        <span className="truncate">{yearNode.year}</span>
                      </div>
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#BFC7D1] dark:border-[#3A414B] overflow-hidden text-ellipsis whitespace-nowrap">
                      {fmtDur(yearNode.agg.ku1Min)}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#BFC7D1] dark:border-[#3A414B] overflow-hidden text-ellipsis whitespace-nowrap">
                      {fmtDur(yearNode.agg.ku2Min)}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#BFC7D1] dark:border-[#3A414B] overflow-hidden text-ellipsis whitespace-nowrap">
                      {fmtDur(yearNode.agg.ku3Min)}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                      {formatRuNum(yearNode.agg.avgProductivity, 2)}
                    </td>
                  </tr>
                  {isYearOpen && yearNode.months.map(renderMonthBlock)}
                </React.Fragment>
              );
            })}
          </tbody>

          <tfoot>
            <tr className="bg-[#121417] dark:bg-[#23282F] text-[#F3F5F7] font-bold border-t-2 border-[#E6C800]">
              <td className="px-3 py-2 text-left border-r border-[#3A414B] overflow-hidden text-ellipsis whitespace-nowrap">
                Общий итог
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums border-r border-[#3A414B] overflow-hidden text-ellipsis whitespace-nowrap">
                {fmtDur(grandTotal.ku1Min)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums border-r border-[#3A414B] overflow-hidden text-ellipsis whitespace-nowrap">
                {fmtDur(grandTotal.ku2Min)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums border-r border-[#3A414B] overflow-hidden text-ellipsis whitespace-nowrap">
                {fmtDur(grandTotal.ku3Min)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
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
 * 2. Лист «КСО» (Графитовая шапка + фирменная зелень #2E8B3C)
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
  columnResize: PivotColumnResizeController;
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
  columnResize,
}) => {
  return (
    <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden shadow-xs">
      {/* Authentic Pivot Filter Strip */}
      <div className="px-3 py-1.5 bg-[#EDF7EF] dark:bg-[#16291A] border-b border-[#2E8B3C]/25 dark:border-[#2E8B3C]/40 flex items-center gap-3 text-[11px]">
        <span className="font-semibold text-[#2E8B3C] dark:text-[#46B958]">Смена</span>
        <span className="text-[#121417] dark:text-[#F3F5F7] font-mono">{shiftFilterSummary}</span>
      </div>

      <div className="overflow-auto max-h-[calc(100vh-154px)]">
        <table
          className="table-fixed border-collapse text-xs"
          style={{ width: `${columnResize.totalWidth}px` }}
        >
          <PivotColGroup columns={columnResize.columns} widths={columnResize.widths} />
          <ResizablePivotThead accent="green" resize={columnResize} />

          <tbody>
            {years.map((yearNode) => {
              const isYearOpen = expandedYears[yearNode.year] ?? true;
              return (
                <React.Fragment key={yearNode.year}>
                  {/* Year Header Row */}
                  <tr
                    onClick={() => onToggleYear(yearNode.year)}
                    className="cursor-pointer bg-[#E3E7EC] dark:bg-[#23282F] hover:bg-[#D4DAE1] dark:hover:bg-[#2B313A] font-bold text-[#121417] dark:text-[#F3F5F7] border-b border-[#BFC7D1] dark:border-[#3A414B] transition-colors"
                  >
                    <td className="px-3 py-1.5 text-left overflow-hidden text-ellipsis whitespace-nowrap">
                      <div className="flex items-center gap-2 min-w-0 overflow-hidden">
                        <TreeToggle
                          expanded={isYearOpen}
                          onClick={() => onToggleYear(yearNode.year)}
                          ariaLabel={`Переключить год ${yearNode.year}`}
                        />
                        <span className="truncate">{yearNode.year}</span>
                      </div>
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                      {!isYearOpen ? formatRuIntSpaced(yearNode.agg.soldM3) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                      {!isYearOpen ? formatRuIntSpaced(yearNode.agg.gasInM3) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                      {!isYearOpen ? formatRuIntSpaced(yearNode.agg.imbalanceM3) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                      {!isYearOpen ? formatRuIntSpaced(yearNode.agg.vehicles) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                      {!isYearOpen ? fmtDur(yearNode.agg.ku1Min) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                      {!isYearOpen ? fmtDur(yearNode.agg.ku2Min) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                      {!isYearOpen ? fmtDur(yearNode.agg.ku3Min) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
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
                            className="cursor-pointer bg-[#EDF7EF] dark:bg-[#16291A] hover:bg-[#DFF1E2] dark:hover:bg-[#1D3622] font-bold text-[#121417] dark:text-[#F3F5F7] border-b border-[#2E8B3C]/25 dark:border-[#2E8B3C]/40 transition-colors"
                          >
                            <td className="pl-6 pr-3 py-1.5 text-left overflow-hidden text-ellipsis whitespace-nowrap">
                              <div className="flex items-center gap-2 min-w-0 overflow-hidden">
                                <TreeToggle
                                  expanded={isMonthOpen}
                                  onClick={() => onToggleMonth(month.monthKey)}
                                  ariaLabel={`Переключить месяц ${month.monthShort}`}
                                />
                                <span className="truncate">{month.monthShort}</span>
                                {onJumpToMonthInJournal && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onJumpToMonthInJournal(month.monthKey);
                                    }}
                                    className="ml-1 text-[10px] font-medium text-[#2E8B3C] dark:text-[#46B958] hover:underline shrink-0"
                                  >
                                    в журнал
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                              {formatRuIntSpaced(month.agg.soldM3)}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                              {formatRuIntSpaced(month.agg.gasInM3)}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                              {formatRuIntSpaced(month.agg.imbalanceM3)}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                              {formatRuIntSpaced(month.agg.vehicles)}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                              {fmtDur(month.agg.ku1Min)}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                              {fmtDur(month.agg.ku2Min)}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                              {fmtDur(month.agg.ku3Min)}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                              {formatRuIntSpaced(month.agg.elecKwh)}
                            </td>
                          </tr>

                          {isMonthOpen &&
                            month.days.map((day, idx) => {
                              const isDayOpen = Boolean(expandedDays[day.isoDate]);
                              const rowBg =
                                idx % 2 === 0
                                  ? 'bg-white dark:bg-[#1B1F24]'
                                  : 'bg-[#F4F5F7] dark:bg-[#1E2329]';
                              return (
                                <React.Fragment key={day.isoDate}>
                                  <tr
                                    onClick={() => onToggleDay(day.isoDate)}
                                    className={`cursor-pointer ${rowBg} hover:bg-[#EDF7EF]/70 dark:hover:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] border-b border-[#D4DAE1] dark:border-[#2B313A] transition-colors`}
                                  >
                                    <td className="pl-10 pr-3 py-1 text-left overflow-hidden text-ellipsis whitespace-nowrap">
                                      <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
                                        {isDayOpen ? (
                                          <ChevronDown className="w-3 h-3 shrink-0 text-[#2E8B3C] dark:text-[#46B958]" />
                                        ) : (
                                          <ChevronRight className="w-3 h-3 shrink-0 text-[#2E8B3C] dark:text-[#46B958]" />
                                        )}
                                        <span className="truncate">{day.dayLabel}</span>
                                      </div>
                                    </td>
                                    <td className="px-3 py-1 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                                      {formatRuIntSpaced(day.agg.soldM3)}
                                    </td>
                                    <td className="px-3 py-1 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                                      {formatRuIntSpaced(day.agg.gasInM3)}
                                    </td>
                                    <td className="px-3 py-1 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                                      {formatRuIntSpaced(day.agg.imbalanceM3)}
                                    </td>
                                    <td className="px-3 py-1 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                                      {formatRuIntSpaced(day.agg.vehicles)}
                                    </td>
                                    <td className="px-3 py-1 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                                      {fmtDur(day.agg.ku1Min)}
                                    </td>
                                    <td className="px-3 py-1 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                                      {fmtDur(day.agg.ku2Min)}
                                    </td>
                                    <td className="px-3 py-1 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                                      {fmtDur(day.agg.ku3Min)}
                                    </td>
                                    <td className="px-3 py-1 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                                      {formatRuIntSpaced(day.agg.elecKwh)}
                                    </td>
                                  </tr>

                                  {isDayOpen &&
                                    day.shifts.map((sh) => (
                                      <tr
                                        key={sh.id}
                                        className="bg-[#F4F5F7]/70 dark:bg-[#121417] text-[11px] text-[#5B6470] dark:text-[#A7B0BA] border-b border-[#E5E8ED] dark:border-[#2B313A]"
                                      >
                                        <td className="pl-14 pr-3 py-1 text-left overflow-hidden text-ellipsis whitespace-nowrap">
                                          <span className="font-medium text-[#121417] dark:text-[#F3F5F7]">
                                            {sh.shiftLabel}
                                          </span>
                                          {sh.machinist && (
                                            <span className="ml-1.5 text-[#5B6470] dark:text-[#A7B0BA]">
                                              · {sh.machinist}
                                            </span>
                                          )}
                                        </td>
                                        <td className="px-3 py-1 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                                          {formatRuIntSpaced(sh.agg.soldM3)}
                                        </td>
                                        <td className="px-3 py-1 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                                          {formatRuIntSpaced(sh.agg.gasInM3)}
                                        </td>
                                        <td className="px-3 py-1 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                                          {formatRuIntSpaced(sh.agg.imbalanceM3)}
                                        </td>
                                        <td className="px-3 py-1 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                                          {formatRuIntSpaced(sh.agg.vehicles)}
                                        </td>
                                        <td className="px-3 py-1 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                                          {fmtDur(sh.agg.ku1Min)}
                                        </td>
                                        <td className="px-3 py-1 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                                          {fmtDur(sh.agg.ku2Min)}
                                        </td>
                                        <td className="px-3 py-1 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                                          {fmtDur(sh.agg.ku3Min)}
                                        </td>
                                        <td className="px-3 py-1 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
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
            <tr className="bg-[#121417] dark:bg-[#23282F] text-[#F3F5F7] font-bold border-t-2 border-[#2E8B3C]">
              <td className="px-3 py-2 text-left overflow-hidden text-ellipsis whitespace-nowrap">
                Общий итог
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                {formatRuIntSpaced(grandTotal.soldM3)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                {formatRuIntSpaced(grandTotal.gasInM3)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                {formatRuIntSpaced(grandTotal.imbalanceM3)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                {formatRuIntSpaced(grandTotal.vehicles)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                {fmtDur(grandTotal.ku1Min)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                {fmtDur(grandTotal.ku2Min)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                {fmtDur(grandTotal.ku3Min)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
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
 * 3. Лист «Баланс газа» (Графитовая шапка + фирменный лимон #E6C800 и итоги)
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
  columnResize: PivotColumnResizeController;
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
  columnResize,
}) => {
  return (
    <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden shadow-xs">
      {/* Brand Lemon Filter Strip */}
      <div className="px-3 py-1.5 bg-[#FDF8D6] dark:bg-[#2E2B14] border-b border-[#E6C800]/50 dark:border-[#E6C800]/30 flex items-center gap-3 text-[11px]">
        <span className="font-semibold text-[#9A7B00] dark:text-[#E6C800]">Смена</span>
        <span className="text-[#121417] dark:text-[#F3F5F7] font-mono">{shiftFilterSummary}</span>
      </div>

      <div className="overflow-auto max-h-[calc(100vh-154px)]">
        <table
          className="table-fixed border-collapse text-xs"
          style={{ width: `${columnResize.totalWidth}px` }}
        >
          <PivotColGroup columns={columnResize.columns} widths={columnResize.widths} />
          <ResizablePivotThead accent="lemon" resize={columnResize} />

          <tbody>
            {years.map((yearNode) => {
              const isYearOpen = expandedYears[yearNode.year] ?? true;
              return (
                <React.Fragment key={yearNode.year}>
                  <tr
                    onClick={() => onToggleYear(yearNode.year)}
                    className="cursor-pointer bg-[#FAF0A8] dark:bg-[#3A3516] hover:bg-[#F5E684] dark:hover:bg-[#46401B] font-bold text-[#121417] dark:text-[#F3F5F7] border-b border-[#E6C800]/50 dark:border-[#E6C800]/35 transition-colors"
                  >
                    <td className="px-3 py-1.5 text-left border-r border-[#E6C800]/40 dark:border-[#E6C800]/25 overflow-hidden text-ellipsis whitespace-nowrap">
                      <div className="flex items-center gap-2 min-w-0 overflow-hidden">
                        <TreeToggle
                          expanded={isYearOpen}
                          onClick={() => onToggleYear(yearNode.year)}
                          ariaLabel={`Переключить год ${yearNode.year}`}
                        />
                        <span className="truncate">{yearNode.year}</span>
                      </div>
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#E6C800]/30 dark:border-[#E6C800]/20 overflow-hidden text-ellipsis whitespace-nowrap">
                      {!isYearOpen ? formatRuIntSpaced(yearNode.agg.soldM3) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#E6C800]/30 dark:border-[#E6C800]/20 overflow-hidden text-ellipsis whitespace-nowrap">
                      {!isYearOpen ? formatRuIntSpaced(yearNode.agg.gasInM3) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#E6C800]/30 dark:border-[#E6C800]/20 overflow-hidden text-ellipsis whitespace-nowrap">
                      {!isYearOpen ? formatRuIntSpaced(yearNode.agg.imbalanceM3) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#E6C800]/30 dark:border-[#E6C800]/20 overflow-hidden text-ellipsis whitespace-nowrap">
                      {!isYearOpen ? formatRuIntSpaced(yearNode.agg.vehicles) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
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
                            className="cursor-pointer bg-[#FDF8D6] dark:bg-[#2E2B14] hover:bg-[#FAF0A8] dark:hover:bg-[#3A3516] font-bold text-[#121417] dark:text-[#F3F5F7] border-b border-[#E6C800]/40 dark:border-[#E6C800]/25 transition-colors"
                          >
                            <td className="pl-6 pr-3 py-1.5 text-left border-r border-[#E6C800]/35 dark:border-[#E6C800]/20 overflow-hidden text-ellipsis whitespace-nowrap">
                              <div className="flex items-center gap-2 min-w-0 overflow-hidden">
                                <TreeToggle
                                  expanded={isMonthOpen}
                                  onClick={() => onToggleMonth(month.monthKey)}
                                  ariaLabel={`Переключить месяц ${month.monthShort}`}
                                />
                                <span className="truncate">{month.monthShort}</span>
                                {onJumpToMonthInJournal && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onJumpToMonthInJournal(month.monthKey);
                                    }}
                                    className="ml-1 text-[10px] font-medium text-[#2E8B3C] dark:text-[#46B958] hover:underline shrink-0"
                                  >
                                    в журнал
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#E6C800]/25 dark:border-[#E6C800]/15 overflow-hidden text-ellipsis whitespace-nowrap">
                              {!isMonthOpen ? formatRuIntSpaced(month.agg.soldM3) : ''}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#E6C800]/25 dark:border-[#E6C800]/15 overflow-hidden text-ellipsis whitespace-nowrap">
                              {!isMonthOpen ? formatRuIntSpaced(month.agg.gasInM3) : ''}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#E6C800]/25 dark:border-[#E6C800]/15 overflow-hidden text-ellipsis whitespace-nowrap">
                              {!isMonthOpen ? formatRuIntSpaced(month.agg.imbalanceM3) : ''}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#E6C800]/25 dark:border-[#E6C800]/15 overflow-hidden text-ellipsis whitespace-nowrap">
                              {!isMonthOpen ? formatRuIntSpaced(month.agg.vehicles) : ''}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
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
                                      className="cursor-pointer bg-white dark:bg-[#1B1F24] hover:bg-[#FDF8D6]/70 dark:hover:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] border-b border-[#D4DAE1] dark:border-[#2B313A] transition-colors"
                                    >
                                      <td className="pl-11 pr-3 py-1 text-left border-r border-[#D4DAE1] dark:border-[#2B313A] overflow-hidden text-ellipsis whitespace-nowrap">
                                        <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
                                          {isDayOpen ? (
                                            <ChevronDown className="w-3 h-3 shrink-0 text-[#9A7B00] dark:text-[#E6C800]" />
                                          ) : (
                                            <ChevronRight className="w-3 h-3 shrink-0 text-[#9A7B00] dark:text-[#E6C800]" />
                                          )}
                                          <span className="truncate">{day.dayLabel}</span>
                                        </div>
                                      </td>
                                      <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#D4DAE1] dark:border-[#2B313A] overflow-hidden text-ellipsis whitespace-nowrap">
                                        {formatRuIntSpaced(day.agg.soldM3)}
                                      </td>
                                      <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#D4DAE1] dark:border-[#2B313A] overflow-hidden text-ellipsis whitespace-nowrap">
                                        {formatRuIntSpaced(day.agg.gasInM3)}
                                      </td>
                                      <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#D4DAE1] dark:border-[#2B313A] overflow-hidden text-ellipsis whitespace-nowrap">
                                        {formatRuIntSpaced(day.agg.imbalanceM3)}
                                      </td>
                                      <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#D4DAE1] dark:border-[#2B313A] overflow-hidden text-ellipsis whitespace-nowrap">
                                        {formatRuIntSpaced(day.agg.vehicles)}
                                      </td>
                                      <td className="px-3 py-1 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                                        {fmtPerVehicle(day.agg.imbalancePerVehicle)}
                                      </td>
                                    </tr>

                                    {isDayOpen &&
                                      day.shifts.map((sh) => (
                                        <tr
                                          key={sh.id}
                                          className="bg-[#F4F5F7] dark:bg-[#121417] text-[11px] text-[#5B6470] dark:text-[#A7B0BA] border-b border-[#E5E8ED] dark:border-[#2B313A]"
                                        >
                                          <td className="pl-16 pr-3 py-1 text-left border-r border-[#E5E8ED] dark:border-[#2B313A] overflow-hidden text-ellipsis whitespace-nowrap">
                                            <span className="font-medium text-[#121417] dark:text-[#F3F5F7]">
                                              {sh.shiftLabel}
                                            </span>
                                            {sh.machinist && (
                                              <span className="ml-1.5 text-[#5B6470] dark:text-[#A7B0BA]">
                                                · {sh.machinist}
                                              </span>
                                            )}
                                          </td>
                                          <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#E5E8ED] dark:border-[#2B313A] overflow-hidden text-ellipsis whitespace-nowrap">
                                            {formatRuIntSpaced(sh.agg.soldM3)}
                                          </td>
                                          <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#E5E8ED] dark:border-[#2B313A] overflow-hidden text-ellipsis whitespace-nowrap">
                                            {formatRuIntSpaced(sh.agg.gasInM3)}
                                          </td>
                                          <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#E5E8ED] dark:border-[#2B313A] overflow-hidden text-ellipsis whitespace-nowrap">
                                            {formatRuIntSpaced(sh.agg.imbalanceM3)}
                                          </td>
                                          <td className="px-3 py-1 text-right font-mono tabular-nums border-r border-[#E5E8ED] dark:border-[#2B313A] overflow-hidden text-ellipsis whitespace-nowrap">
                                            {formatRuIntSpaced(sh.agg.vehicles)}
                                          </td>
                                          <td className="px-3 py-1 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                                            {fmtPerVehicle(sh.agg.imbalancePerVehicle)}
                                          </td>
                                        </tr>
                                      ))}
                                  </React.Fragment>
                                );
                              })}

                              {/* Explicit Excel Month Subtotal Row: "окт Итог" */}
                              <tr className="bg-[#FDF8D6] dark:bg-[#2E2B14] font-semibold text-[#121417] dark:text-[#F3F5F7] border-b border-[#E6C800]/45 dark:border-[#E6C800]/30">
                                <td className="pl-6 pr-3 py-1.5 text-left border-r border-[#E6C800]/35 dark:border-[#E6C800]/20 overflow-hidden text-ellipsis whitespace-nowrap">
                                  {month.monthShort} Итог
                                </td>
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#E6C800]/25 dark:border-[#E6C800]/15 overflow-hidden text-ellipsis whitespace-nowrap">
                                  {formatRuIntSpaced(month.agg.soldM3)}
                                </td>
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#E6C800]/25 dark:border-[#E6C800]/15 overflow-hidden text-ellipsis whitespace-nowrap">
                                  {formatRuIntSpaced(month.agg.gasInM3)}
                                </td>
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#E6C800]/25 dark:border-[#E6C800]/15 overflow-hidden text-ellipsis whitespace-nowrap">
                                  {formatRuIntSpaced(month.agg.imbalanceM3)}
                                </td>
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#E6C800]/25 dark:border-[#E6C800]/15 overflow-hidden text-ellipsis whitespace-nowrap">
                                  {formatRuIntSpaced(month.agg.vehicles)}
                                </td>
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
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
                    <tr className="bg-[#FAF0A8] dark:bg-[#3A3516] font-bold text-[#121417] dark:text-[#F3F5F7] border-b border-[#E6C800]/55 dark:border-[#E6C800]/35">
                      <td className="px-3 py-1.5 text-left border-r border-[#E6C800]/40 dark:border-[#E6C800]/25 overflow-hidden text-ellipsis whitespace-nowrap">
                        {yearNode.year} Итог
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#E6C800]/30 dark:border-[#E6C800]/20 overflow-hidden text-ellipsis whitespace-nowrap">
                        {formatRuIntSpaced(yearNode.agg.soldM3)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#E6C800]/30 dark:border-[#E6C800]/20 overflow-hidden text-ellipsis whitespace-nowrap">
                        {formatRuIntSpaced(yearNode.agg.gasInM3)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#E6C800]/30 dark:border-[#E6C800]/20 overflow-hidden text-ellipsis whitespace-nowrap">
                        {formatRuIntSpaced(yearNode.agg.imbalanceM3)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums border-r border-[#E6C800]/30 dark:border-[#E6C800]/20 overflow-hidden text-ellipsis whitespace-nowrap">
                        {formatRuIntSpaced(yearNode.agg.vehicles)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                        {fmtPerVehicle(yearNode.agg.imbalancePerVehicle)}
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>

          <tfoot>
            <tr className="bg-[#121417] dark:bg-[#23282F] text-[#F3F5F7] font-bold text-[13px] border-t-2 border-[#E6C800]">
              <td className="px-3 py-2 text-left border-r border-[#3A414B] overflow-hidden text-ellipsis whitespace-nowrap">
                Общий итог
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums border-r border-[#3A414B] overflow-hidden text-ellipsis whitespace-nowrap">
                {formatRuIntSpaced(grandTotal.soldM3)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums border-r border-[#3A414B] overflow-hidden text-ellipsis whitespace-nowrap">
                {formatRuIntSpaced(grandTotal.gasInM3)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums border-r border-[#3A414B] overflow-hidden text-ellipsis whitespace-nowrap">
                {formatRuIntSpaced(grandTotal.imbalanceM3)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums border-r border-[#3A414B] overflow-hidden text-ellipsis whitespace-nowrap">
                {formatRuIntSpaced(grandTotal.vehicles)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums overflow-hidden text-ellipsis whitespace-nowrap">
                {fmtPerVehicle(grandTotal.imbalancePerVehicle)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
};
