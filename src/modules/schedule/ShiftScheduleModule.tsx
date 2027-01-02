import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Eye,
  History,
  Palmtree,
  Printer,
  RefreshCw,
  SlidersHorizontal,
  Table2,
  Undo2,
  Wand2,
} from 'lucide-react';
import {
  buildDefaultVacations2026,
  buildJanuary2027Month,
  buildSampleDecember2026Month,
  createDefaultScheduleDocument,
  formatMonthKey,
  formatMonthTitleRu,
  getDayOfWeekRu,
  getDaysInMonth,
  parseMonthKey,
  shiftMonthKey,
} from './defaultData';
import {
  applyManualEdit,
  applyVacationsToShiftMonths,
  areCellsEqual,
  autoFillFullYear,
  autoFillMonth,
  cloneCellsMap,
  computeAnnualMetrics,
  computeMonthMetrics,
  ensureEmployeeRows,
  getCellDisplay,
  isAbsenceCode,
} from './scheduleEngine';
import { loadScheduleDocument, saveScheduleDocument } from './storageClient';
import { syncEquipmentPersonnelFromSchedule } from '../equipment/storageClient';
import { HeaderPortal } from '../../lib/headerPortal';
import { usePrintPageStyle } from '../../lib/printPageStyle';
import { ShiftCellPopover } from './ShiftCellPopover';
import { RosterDrawer } from './RosterDrawer';
import { ScheduleHistoryDrawer } from './ScheduleHistoryDrawer';
import { ShiftSchedulePrintForm } from './ShiftSchedulePrintForm';
import { AnnualSchedulePrintForm, AnnualScheduleView } from './AnnualScheduleView';
import { VacationSchedulePrintForm, VacationScheduleView } from './VacationScheduleView';
import {
  CellTint,
  EmployeeVacationRecord,
  MonthScheduleData,
  ScheduleEmployee,
  ScheduleGroup,
  ScheduleHeaderInfo,
  ScheduleVersionSnapshot,
  ShiftCell,
  ShiftCellCode,
  ShiftScheduleDocument,
  VacationPart,
} from './types';

export type ScheduleSubView = 'editor' | 'year' | 'vacations' | 'print';

const MAX_VERSIONS_PER_MONTH = 25;

interface ShiftScheduleModuleProps {
  activeSubView: ScheduleSubView;
  onSelectSubView: (sub: ScheduleSubView) => void;
  onMetaChange?: (meta: {
    monthTitle: string;
    employeesCount: number;
    deviationDays: number;
    saveState: 'idle' | 'saving' | 'saved_server' | 'saved_browser';
  }) => void;
}

interface ActiveCellTarget {
  employeeId: string;
  day0: number;
  rect: DOMRect;
}

function formatFullNameToShort(fullName: string): string {
  const cleaned = fullName.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  const parts = cleaned.split(' ');
  if (parts.length === 1) return parts[0];
  const surname = parts[0];
  // Already formatted like "Иванов И.И." or "Иванов И."
  if (parts.length === 2 && /^[А-ЯЁA-Z]\.(?:[А-ЯЁA-Z]\.)?$/i.test(parts[1])) {
    return `${surname} ${parts[1].toUpperCase()}`;
  }
  const initials = parts
    .slice(1, 3)
    .map((p) => {
      const ch = p.replace(/[^А-ЯЁA-Zа-яёa-z]/g, '')[0];
      return ch ? `${ch.toUpperCase()}.` : '';
    })
    .join('');
  return initials ? `${surname} ${initials}` : surname;
}

function getEditorTopCellClass(
  cell: ShiftCell | undefined,
  isWeekend: boolean,
  isGroupDeficit: boolean,
  isAnyGroupDeficit: boolean,
  isRowHovered: boolean,
  isColHovered: boolean
): string {
  if (cell?.code === 'OT') {
    if (cell.tint === 'red') {
      return 'bg-[#DC2626] text-white font-semibold';
    }
    if (cell.tint === 'teal') {
      return 'bg-[#16A34A] dark:bg-[#15803D] text-white font-semibold';
    }
    return 'bg-[#84CC16]/85 dark:bg-[#4D7C0F] text-[#121417] dark:text-[#F3F5F7] font-semibold';
  }
  if (cell?.code === 'B') {
    return 'bg-[#DC2626] text-white font-semibold';
  }
  if (cell?.tint === 'red') {
    return 'bg-[#DC2626] text-white font-semibold';
  }
  if (cell?.code === 'D8') {
    return isRowHovered && isColHovered
      ? 'bg-[#BAE6FD] dark:bg-[#1B3E57] text-[#0369A1] dark:text-[#7DD3FC] font-semibold'
      : 'bg-[#E0F2FE] dark:bg-[#142C3E] text-[#0369A1] dark:text-[#7DD3FC] font-semibold';
  }

  const bg = isGroupDeficit
    ? isColHovered
      ? 'bg-[#FECACA] dark:bg-[#4A2026]'
      : 'bg-[#FEE2E2] dark:bg-[#3A1E22]/85'
    : isAnyGroupDeficit
      ? isColHovered
        ? 'bg-[#FEE2E2] dark:bg-[#3A1E22]/70'
        : 'bg-[#FEF2F2]/80 dark:bg-[#2B171A]/45'
      : isRowHovered && isColHovered
        ? 'bg-[#FBF0A8]/90 dark:bg-[#3F3A16]/85'
        : isRowHovered || isColHovered
          ? 'bg-[#FDF8D6]/60 dark:bg-[#2E2B14]/45'
          : isWeekend
            ? 'bg-[#ECEFF2]/80 dark:bg-[#1E232A]'
            : '';

  if (cell?.code === 'V') {
    return `${bg} text-[#7A8491] dark:text-[#6E7785]`;
  }
  if (cell?.code === 'S24' || cell?.code === 'D12') {
    return `${bg} text-[#121417] dark:text-[#F3F5F7] font-semibold`;
  }
  return bg;
}

function withSnapshotIfDifferent(
  doc: ShiftScheduleDocument,
  monthKey: string,
  cellsToCapture: Record<string, ShiftCell[]>,
  label: string,
  reason: ScheduleVersionSnapshot['reason'],
  forceEvenIfSame = false
): Record<string, ScheduleVersionSnapshot[]> {
  const existingVersions = doc.versions ?? {};
  const list = existingVersions[monthKey] ?? [];
  const { year, monthIndex0 } = parseMonthKey(monthKey);
  const days = getDaysInMonth(year, monthIndex0);

  if (
    !forceEvenIfSame &&
    list.length > 0 &&
    areCellsEqual(list[0].cells, cellsToCapture, doc.employees, days)
  ) {
    return existingVersions;
  }

  const snap: ScheduleVersionSnapshot = {
    id: `ver_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    monthKey,
    createdAt: new Date().toISOString(),
    label,
    reason,
    cells: cloneCellsMap(cellsToCapture),
  };

  return {
    ...existingVersions,
    [monthKey]: [snap, ...list].slice(0, MAX_VERSIONS_PER_MONTH),
  };
}

export function ShiftScheduleModule({
  activeSubView,
  onSelectSubView,
  onMetaChange,
}: ShiftScheduleModuleProps) {
  const [doc, setDoc] = useState<ShiftScheduleDocument>(() =>
    createDefaultScheduleDocument()
  );
  const [monthKey, setMonthKey] = useState<string>('2027-01');
  const [autoRecalculate, setAutoRecalculate] = useState<boolean>(true);
  const [undoStack, setUndoStack] = useState<ShiftScheduleDocument[]>([]);
  const [activeCell, setActiveCell] = useState<ActiveCellTarget | null>(null);
  const [hoveredEmpId, setHoveredEmpId] = useState<string | null>(null);
  const [hoveredDay0, setHoveredDay0] = useState<number | null>(null);
  const [rosterOpen, setRosterOpen] = useState<boolean>(false);
  const [historyOpen, setHistoryOpen] = useState<boolean>(false);
  const [saveState, setSaveState] = useState<
    'idle' | 'saving' | 'saved_server' | 'saved_browser'
  >('idle');
  const [hydrated, setHydrated] = useState<boolean>(false);

  const saveTimerRef = useRef<number | null>(null);
  const skipNextSaveRef = useRef<boolean>(true);

  usePrintPageStyle(
    activeSubView === 'vacations' ? 'portrait' : 'landscape',
    activeSubView === 'vacations' ? '10mm 10mm' : '6mm 7mm'
  );

  // Hydrate from server/local storage on mount
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const loaded = await loadScheduleDocument();
      if (cancelled) return;
      skipNextSaveRef.current = true;
      setDoc(loaded.doc);
      setSaveState(loaded.storageMode === 'server' ? 'saved_server' : 'saved_browser');
      setHydrated(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced auto-save on edits
  useEffect(() => {
    if (!hydrated) return;
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }
    setSaveState('saving');
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void saveScheduleDocument(doc).then((mode) => {
        setSaveState(mode === 'server' ? 'saved_server' : 'saved_browser');
      });
    }, 350);

    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [doc, hydrated]);

  const { year, monthIndex0 } = parseMonthKey(monthKey);

  // Resolve current month data (auto-fill on-the-fly if visiting a new month)
  const prevMonthKey = useMemo(() => shiftMonthKey(monthKey, -1), [monthKey]);
  const prevMonthData = doc.months[prevMonthKey] ?? null;

  const currentMonthData: MonthScheduleData = useMemo(() => {
    const existing = doc.months[monthKey];
    if (existing) return existing;
    return autoFillMonth(monthKey, doc.groups, doc.employees, null, prevMonthData, true);
  }, [doc.months, doc.groups, doc.employees, monthKey, prevMonthData]);

  // Persist newly visited auto-filled month into doc so subsequent months can chain from it
  useEffect(() => {
    if (!hydrated) return;
    if (activeSubView === 'year' || activeSubView === 'vacations') return;
    if (!doc.months[monthKey]) {
      const generated = autoFillMonth(
        monthKey,
        doc.groups,
        doc.employees,
        null,
        prevMonthData,
        true
      );
      setDoc((prev) => ({
        ...prev,
        updatedAt: new Date().toISOString(),
        months: {
          ...prev.months,
          [monthKey]: generated,
        },
      }));
    }
  }, [hydrated, activeSubView, doc.months, doc.groups, doc.employees, monthKey, prevMonthData]);

  const metrics = useMemo(
    () => computeMonthMetrics(currentMonthData, doc.groups, doc.employees),
    [currentMonthData, doc.groups, doc.employees]
  );

  const annualMetrics = useMemo(
    () => computeAnnualMetrics(year, doc),
    [year, doc]
  );

  const yearVacations = useMemo<Record<string, EmployeeVacationRecord>>(() => {
    const stored = doc.vacationsByYear?.[String(year)];
    if (stored) return stored;
    if (year === 2026) return buildDefaultVacations2026();
    return {};
  }, [doc.vacationsByYear, year]);

  const monthTitle = useMemo(() => formatMonthTitleRu(monthKey), [monthKey]);
  const monthVersions = doc.versions?.[monthKey] ?? [];

  useEffect(() => {
    onMetaChange?.({
      monthTitle:
        activeSubView === 'year' || activeSubView === 'vacations'
          ? `${year} год`
          : monthTitle,
      employeesCount: doc.employees.length,
      deviationDays: metrics.totalDeviationDays,
      saveState,
    });
  }, [
    activeSubView,
    year,
    monthTitle,
    doc.employees.length,
    metrics.totalDeviationDays,
    saveState,
    onMetaChange,
  ]);

  const pushUndoAndUpdate = useCallback(
    (updater: (prev: ShiftScheduleDocument) => ShiftScheduleDocument) => {
      setDoc((prev) => {
        setUndoStack((stack) => [...stack.slice(-24), prev]);
        return updater(prev);
      });
    },
    []
  );

  const handleUndo = useCallback(() => {
    setUndoStack((stack) => {
      if (stack.length === 0) return stack;
      const previous = stack[stack.length - 1];
      setDoc(previous);
      setActiveCell(null);
      return stack.slice(0, -1);
    });
  }, []);

  // Global Ctrl+Z undo shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (undoStack.length > 0) {
          e.preventDefault();
          handleUndo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, undoStack.length]);

  const handleAutoFill = useCallback(() => {
    setActiveCell(null);
    pushUndoAndUpdate((prev) => {
      const existing = prev.months[monthKey] ?? null;
      const prevM = prev.months[shiftMonthKey(monthKey, -1)] ?? null;
      const versions = existing
        ? withSnapshotIfDifferent(
            prev,
            monthKey,
            existing.cells,
            'До автозаполнения',
            'auto_before_autofill'
          )
        : prev.versions;

      const filled = autoFillMonth(
        monthKey,
        prev.groups,
        prev.employees,
        existing,
        prevM,
        true
      );
      return {
        ...prev,
        updatedAt: new Date().toISOString(),
        versions,
        months: {
          ...prev.months,
          [monthKey]: filled,
        },
      };
    });
  }, [monthKey, pushUndoAndUpdate]);

  const handleResetSampleDec2026 = useCallback(() => {
    setActiveCell(null);
    pushUndoAndUpdate((prev) => {
      const existing = prev.months['2026-12'];
      const versions = existing
        ? withSnapshotIfDifferent(
            prev,
            '2026-12',
            existing.cells,
            'До сброса к примеру',
            'auto_before_autofill'
          )
        : prev.versions;
      return {
        ...prev,
        updatedAt: new Date().toISOString(),
        versions,
        months: {
          ...prev.months,
          '2026-12': buildSampleDecember2026Month(),
        },
      };
    });
  }, [pushUndoAndUpdate]);

  const handleResetApprovedJan2027 = useCallback(() => {
    setActiveCell(null);
    pushUndoAndUpdate((prev) => {
      const existing = prev.months['2027-01'];
      const versions = existing
        ? withSnapshotIfDifferent(
            prev,
            '2027-01',
            existing.cells,
            'До сброса к утверждённому графику',
            'auto_before_autofill'
          )
        : prev.versions;
      const approved = buildJanuary2027Month();
      return {
        ...prev,
        updatedAt: new Date().toISOString(),
        versions,
        months: {
          ...prev.months,
          '2027-01': {
            ...approved,
            cells: ensureEmployeeRows(approved, prev.employees),
          },
        },
      };
    });
  }, [pushUndoAndUpdate]);

  const handleApplyCellEdit = useCallback(
    (
      code: ShiftCellCode | 'UNPIN',
      endDay1: number,
      tint?: CellTint,
      options?: { weekdaysOnly?: boolean }
    ) => {
      if (!activeCell) return;
      const { employeeId, day0 } = activeCell;
      setActiveCell(null);

      pushUndoAndUpdate((prev) => {
        const prevM = prev.months[shiftMonthKey(monthKey, -1)] ?? null;
        const baseMonth =
          prev.months[monthKey] ??
          autoFillMonth(monthKey, prev.groups, prev.employees, null, prevM, true);

        // Automatically snapshot before sick-leave / vacation edits so original schedule is always safe
        let nextVersions = prev.versions;
        if (code === 'B' || code === 'OT') {
          const emp = prev.employees.find((e) => e.id === employeeId);
          const surname = emp ? emp.fullName.split(/\s+/)[0] : 'сотрудника';
          const rangeText =
            endDay1 > day0 + 1 ? `${day0 + 1}–${endDay1}` : `${day0 + 1}`;
          const reasonText = code === 'B' ? 'больничный' : 'отпуск';
          nextVersions = withSnapshotIfDifferent(
            prev,
            monthKey,
            baseMonth.cells,
            `До правки: ${reasonText} ${surname} (${rangeText} чис.)`,
            'auto_before_edit'
          );
        }

        const nextMonth = applyManualEdit({
          monthData: baseMonth,
          groups: prev.groups,
          employees: prev.employees,
          employeeId,
          startDay0: day0,
          endDay0: endDay1 - 1,
          code,
          tint,
          weekdaysOnly: options?.weekdaysOnly,
          autoRecalculate,
          prevMonth: prevM,
        });

        return {
          ...prev,
          updatedAt: new Date().toISOString(),
          versions: nextVersions,
          months: {
            ...prev.months,
            [monthKey]: nextMonth,
          },
        };
      });
    },
    [activeCell, autoRecalculate, monthKey, pushUndoAndUpdate]
  );

  const handleToggleRedMark = useCallback(() => {
    if (!activeCell) return;
    const { employeeId, day0 } = activeCell;
    setActiveCell(null);

    pushUndoAndUpdate((prev) => {
      const prevM = prev.months[shiftMonthKey(monthKey, -1)] ?? null;
      const baseMonth =
        prev.months[monthKey] ??
        autoFillMonth(monthKey, prev.groups, prev.employees, null, prevM, true);
      const ensuredCells = ensureEmployeeRows(baseMonth, prev.employees);
      const row = [...(ensuredCells[employeeId] ?? [])];
      const existing = row[day0] ?? { code: 'V' as ShiftCellCode };
      const nextTint: CellTint =
        existing.tint === 'red'
          ? isAbsenceCode(existing.code)
            ? 'green'
            : null
          : 'red';
      row[day0] = { ...existing, tint: nextTint };

      return {
        ...prev,
        updatedAt: new Date().toISOString(),
        months: {
          ...prev.months,
          [monthKey]: {
            ...baseMonth,
            cells: {
              ...ensuredCells,
              [employeeId]: row,
            },
            updatedAt: new Date().toISOString(),
          },
        },
      };
    });
  }, [activeCell, monthKey, pushUndoAndUpdate]);

  // Version History actions
  const handleSaveManualSnapshot = useCallback(
    (label: string) => {
      setDoc((prev) => {
        const prevM = prev.months[shiftMonthKey(monthKey, -1)] ?? null;
        const baseMonth =
          prev.months[monthKey] ??
          autoFillMonth(monthKey, prev.groups, prev.employees, null, prevM, true);
        const versions = withSnapshotIfDifferent(
          prev,
          monthKey,
          baseMonth.cells,
          label,
          'manual',
          true
        );
        return {
          ...prev,
          updatedAt: new Date().toISOString(),
          versions,
          months: {
            ...prev.months,
            [monthKey]: baseMonth,
          },
        };
      });
    },
    [monthKey]
  );

  const handleRestoreSnapshot = useCallback(
    (snapshot: ScheduleVersionSnapshot) => {
      pushUndoAndUpdate((prev) => {
        const current = prev.months[monthKey];
        const versions = current
          ? withSnapshotIfDifferent(
              prev,
              monthKey,
              current.cells,
              `До возврата к «${snapshot.label}»`,
              'auto_before_restore'
            )
          : prev.versions;

        return {
          ...prev,
          updatedAt: new Date().toISOString(),
          versions,
          months: {
            ...prev.months,
            [monthKey]: {
              monthKey,
              cells: cloneCellsMap(snapshot.cells),
              updatedAt: new Date().toISOString(),
            },
          },
        };
      });
      setHistoryOpen(false);
    },
    [monthKey, pushUndoAndUpdate]
  );

  const handleDeleteSnapshot = useCallback(
    (snapshotId: string) => {
      setDoc((prev) => {
        const existingVersions = prev.versions ?? {};
        const nextList = (existingVersions[monthKey] ?? []).filter(
          (v) => v.id !== snapshotId
        );
        return {
          ...prev,
          updatedAt: new Date().toISOString(),
          versions: {
            ...existingVersions,
            [monthKey]: nextList,
          },
        };
      });
    },
    [monthKey]
  );

  // Annual View actions
  const handleChangeAnnualNorm = useCallback((targetYear: number, normHours: number) => {
    setDoc((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      annualNormByYear: {
        ...(prev.annualNormByYear ?? {}),
        [String(targetYear)]: normHours,
      },
    }));
  }, []);

  const handleToggleAdjustAbsence = useCallback((enabled: boolean) => {
    setDoc((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      adjustNormForAbsence: enabled,
    }));
  }, []);

  const handleFillFullYear = useCallback(
    (mode: 'missing_only' | 'rebuild_all') => {
      pushUndoAndUpdate((prev) => ({
        ...prev,
        updatedAt: new Date().toISOString(),
        months: autoFillFullYear(year, prev, mode),
      }));
    },
    [year, pushUndoAndUpdate]
  );

  const handleOpenMonthFromAnnual = useCallback(
    (targetMonthKey: string) => {
      setMonthKey(targetMonthKey);
      onSelectSubView('editor');
    },
    [onSelectSubView]
  );

  // Vacation Schedule actions
  const handleUpdateVacation = useCallback(
    (employeeId: string, partKey: 'part1' | 'part2', nextPart: VacationPart) => {
      pushUndoAndUpdate((prev) => {
        const yKey = String(year);
        const existingYear =
          prev.vacationsByYear?.[yKey] ??
          (year === 2026 ? buildDefaultVacations2026() : {});
        const existingEmp: EmployeeVacationRecord = existingYear[employeeId] ?? {
          part1: { startDate: '', days: 0 },
          part2: { startDate: '', days: 0 },
        };
        return {
          ...prev,
          updatedAt: new Date().toISOString(),
          vacationsByYear: {
            ...(prev.vacationsByYear ?? {}),
            [yKey]: {
              ...existingYear,
              [employeeId]: {
                ...existingEmp,
                [partKey]: nextPart,
              },
            },
          },
        };
      });
    },
    [year, pushUndoAndUpdate]
  );

  const handleSyncVacationsToShifts = useCallback((): number => {
    const result = applyVacationsToShiftMonths(year, doc, yearVacations);
    if (result.affectedMonthKeys.length === 0) return 0;

    pushUndoAndUpdate((prev) => {
      let nextVersions = prev.versions ?? {};
      for (const mk of result.affectedMonthKeys) {
        const existingMonth = prev.months[mk];
        if (existingMonth) {
          nextVersions = withSnapshotIfDifferent(
            { ...prev, versions: nextVersions },
            mk,
            existingMonth.cells,
            `До переноса отпусков ${year} г.`,
            'auto_before_edit'
          );
        }
      }
      const applied = applyVacationsToShiftMonths(year, prev, yearVacations);
      return {
        ...prev,
        updatedAt: new Date().toISOString(),
        versions: nextVersions,
        months: applied.months,
      };
    });
    return result.affectedMonthKeys.length;
  }, [year, doc, yearVacations, pushUndoAndUpdate]);

  const handleSaveRoster = useCallback(
    (
      nextHeader: ScheduleHeaderInfo,
      nextGroups: ScheduleGroup[],
      nextEmployees: ScheduleEmployee[],
      shouldRefill: boolean,
      syncToEquipment: boolean
    ) => {
      setRosterOpen(false);

      if (syncToEquipment) {
        const diffGroup = (groupId: string) => {
          const prevList = doc.employees
            .filter((e) => e.groupId === groupId)
            .map((e) => formatFullNameToShort(e.fullName))
            .filter(Boolean);
          const nextList = nextEmployees
            .filter((e) => e.groupId === groupId)
            .map((e) => formatFullNameToShort(e.fullName))
            .filter(Boolean);
          const prevMap = new Map(prevList.map((n) => [n.toLowerCase(), n]));
          const nextMap = new Map(nextList.map((n) => [n.toLowerCase(), n]));
          const added = Array.from(nextMap.entries())
            .filter(([k]) => !prevMap.has(k))
            .map(([, v]) => v);
          const dismissed = Array.from(prevMap.entries())
            .filter(([k]) => !nextMap.has(k))
            .map(([, v]) => v);
          return { added, dismissed };
        };

        const mach = diffGroup('machinists');
        const fill = diffGroup('fillers');
        if (
          mach.added.length > 0 ||
          mach.dismissed.length > 0 ||
          fill.added.length > 0 ||
          fill.dismissed.length > 0
        ) {
          void syncEquipmentPersonnelFromSchedule({
            addMachinists: mach.added,
            dismissMachinists: mach.dismissed,
            addFillers: fill.added,
            dismissFillers: fill.dismissed,
          });
        }
      }

      pushUndoAndUpdate((prev) => {
        const prevM = prev.months[shiftMonthKey(monthKey, -1)] ?? null;
        const baseMonth = prev.months[monthKey] ?? null;
        const nextMonth = shouldRefill
          ? autoFillMonth(monthKey, nextGroups, nextEmployees, baseMonth, prevM, true)
          : baseMonth
            ? {
                ...baseMonth,
                cells: ensureEmployeeRows(baseMonth, nextEmployees),
                updatedAt: new Date().toISOString(),
              }
            : autoFillMonth(monthKey, nextGroups, nextEmployees, null, prevM, true);

        const nextEmpIds = new Set(nextEmployees.map((e) => e.id));
        let nextVacationsByYear = prev.vacationsByYear;
        if (prev.vacationsByYear) {
          const cleanedYears: Record<string, Record<string, EmployeeVacationRecord>> = {};
          for (const [yKey, recs] of Object.entries(prev.vacationsByYear)) {
            const cleanedRecs: Record<string, EmployeeVacationRecord> = {};
            for (const [empId, rec] of Object.entries(recs)) {
              if (nextEmpIds.has(empId)) {
                cleanedRecs[empId] = rec;
              }
            }
            cleanedYears[yKey] = cleanedRecs;
          }
          nextVacationsByYear = cleanedYears;
        }

        return {
          ...prev,
          updatedAt: new Date().toISOString(),
          header: nextHeader,
          groups: nextGroups,
          employees: nextEmployees,
          vacationsByYear: nextVacationsByYear,
          months: {
            ...prev.months,
            [monthKey]: nextMonth,
          },
        };
      });
    },
    [doc.employees, monthKey, pushUndoAndUpdate]
  );

  const handlePrint = useCallback(() => {
    setActiveCell(null);
    window.print();
  }, []);

  const daysMeta = useMemo(() => {
    const redSet = new Set(currentMonthData.highlightedDays?.red ?? []);
    const hasExplicitGray = Array.isArray(currentMonthData.highlightedDays?.gray);
    const graySet = new Set(currentMonthData.highlightedDays?.gray ?? []);
    return Array.from({ length: metrics.daysInMonth }, (_, i) => {
      const day1 = i + 1;
      const dow = getDayOfWeekRu(year, monthIndex0, day1);
      const isRedHoliday = redSet.has(day1);
      const isGrayWeekend = hasExplicitGray ? graySet.has(day1) : dow.isWeekend;
      return {
        day1,
        weekdayShort: dow.weekdayShort,
        isWeekend: isGrayWeekend,
        isRedHoliday,
      };
    });
  }, [metrics.daysInMonth, year, monthIndex0, currentMonthData.highlightedDays]);

  // Days where at least one group's daily total is strictly less than 24 hours
  const deficitDaysAnyGroup = useMemo(
    () =>
      Array.from({ length: metrics.daysInMonth }, (_, idx) =>
        doc.groups.some((g) => {
          const hasMainMembers = doc.employees.some(
            (e) => e.groupId === g.id && !e.isTrainee
          );
          if (!hasMainMembers) return false;
          const total = metrics.groupControls[g.id]?.dailyTotals[idx] ?? 0;
          return total < 24;
        })
      ),
    [metrics.daysInMonth, metrics.groupControls, doc.groups, doc.employees]
  );

  const activeEmployee = activeCell
    ? doc.employees.find((e) => e.id === activeCell.employeeId) ?? null
    : null;
  const activeGroup = activeEmployee
    ? doc.groups.find((g) => g.id === activeEmployee.groupId) ?? null
    : null;
  const activeCellValue: ShiftCell = activeCell
    ? currentMonthData.cells[activeCell.employeeId]?.[activeCell.day0] ?? { code: 'V' }
    : { code: 'V' };

  const bottomGroups = doc.groups.filter((g) => g.controlPlacement === 'bottom');
  let rowSeq = 0;

  return (
    <div className="flex-1 flex flex-col min-w-0 print:block">
      {/* Compact Uncluttered Workspace Toolbar mounted in top header */}
      <HeaderPortal>
        {/* Left: Period Navigator (Month or Year) + Quiet Status Text */}
        <div className="flex items-center gap-3 min-w-0 flex-wrap">
          {activeSubView === 'year' || activeSubView === 'vacations' ? (
            <div className="inline-flex items-center bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => setMonthKey(formatMonthKey(year - 1, monthIndex0))}
                className="p-1.5 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded-md transition-colors"
                aria-label="Предыдущий год"
                title="Предыдущий год"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-3 text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] min-w-[96px] text-center whitespace-nowrap">
                {year} год
              </span>
              <button
                type="button"
                onClick={() => setMonthKey(formatMonthKey(year + 1, monthIndex0))}
                className="p-1.5 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded-md transition-colors"
                aria-label="Следующий год"
                title="Следующий год"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="inline-flex items-center bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => {
                  setActiveCell(null);
                  setMonthKey((k) => shiftMonthKey(k, -1));
                }}
                className="p-1.5 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded-md transition-colors"
                aria-label="Предыдущий месяц"
                title="Предыдущий месяц"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-3 text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] min-w-[116px] text-center whitespace-nowrap">
                {monthTitle}
              </span>
              <button
                type="button"
                onClick={() => {
                  setActiveCell(null);
                  setMonthKey((k) => shiftMonthKey(k, 1));
                }}
                className="p-1.5 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded-md transition-colors"
                aria-label="Следующий месяц"
                title="Следующий месяц"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="flex items-center gap-2 text-xs text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
            <span className="tabular-nums">{doc.employees.length} сотр.</span>
            <span aria-hidden="true">·</span>
            {activeSubView === 'year' ? (
              <span className="tabular-nums">
                Норма {annualMetrics.annualNormHours} ч/год
              </span>
            ) : activeSubView === 'vacations' ? (
              <span>График отпусков</span>
            ) : metrics.totalDeviationDays === 0 ? (
              <span className="text-[#2E8B3C] dark:text-[#46B958] font-medium">
                Все смены по 24 ч
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[#DC2626] dark:text-[#F87171] font-semibold">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                Отклонений: {metrics.totalDeviationDays}
              </span>
            )}
            {activeSubView !== 'year' &&
              activeSubView !== 'vacations' &&
              metrics.totalTrainingHours > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums text-[#0369A1] dark:text-[#7DD3FC] font-medium">
                    Стажировка: +{metrics.totalTrainingHours} ч
                  </span>
                </>
              )}
          </div>
        </div>

        {/* Right: Context-Aware Minimal Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          {activeSubView === 'editor' && (
            <>
              {/* Auto-Recalculate Switch */}
              <label
                title="При изменении ячейки автоматически пересчитывать сменность по группе"
                className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] text-xs font-medium text-[#121417] dark:text-[#F3F5F7] select-none cursor-pointer whitespace-nowrap"
              >
                <input
                  type="checkbox"
                  checked={autoRecalculate}
                  onChange={(e) => setAutoRecalculate(e.target.checked)}
                  className="accent-[#121417] dark:accent-[#E6C800] w-3.5 h-3.5 rounded cursor-pointer"
                />
                Автопересчёт
              </label>

              {/* Undo */}
              <button
                type="button"
                disabled={undoStack.length === 0}
                onClick={handleUndo}
                title="Отменить последнее изменение (Ctrl+Z)"
                aria-label="Отменить последнее изменение"
                className="inline-flex items-center justify-center p-1.5 text-xs font-medium bg-white dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] text-[#121417] dark:text-[#F3F5F7] rounded-lg hover:bg-[#ECEFF2] dark:hover:bg-[#2C333C] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>

              {/* Auto-fill */}
              <button
                type="button"
                onClick={handleAutoFill}
                title="Автоматически заполнить график на месяц с учётом отпусков и больничных"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] text-[#121417] dark:text-[#F3F5F7] rounded-lg hover:bg-[#ECEFF2] dark:hover:bg-[#2C333C] transition-colors whitespace-nowrap"
              >
                <Wand2 className="w-3.5 h-3.5 text-[#B8860B] dark:text-[#E6C800]" />
                Автозаполнение
              </button>
            </>
          )}

          {/* View Switch: Monthly Table | Annual Balance | Vacations | Print Form A4 */}
          <div className="inline-flex p-0.5 bg-[#ECEFF2] dark:bg-[#121417] rounded-lg border border-[#D4DAE1] dark:border-[#3A414B]">
            <button
              type="button"
              onClick={() => onSelectSubView('editor')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                activeSubView === 'editor'
                  ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] shadow-xs'
                  : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              Месяц
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveCell(null);
                onSelectSubView('year');
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                activeSubView === 'year'
                  ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] shadow-xs'
                  : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
              }`}
            >
              <CalendarRange className="w-3.5 h-3.5" />
              Год
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveCell(null);
                onSelectSubView('vacations');
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                activeSubView === 'vacations'
                  ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] shadow-xs'
                  : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
              }`}
            >
              <Palmtree className="w-3.5 h-3.5" />
              Отпуска
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveCell(null);
                onSelectSubView('print');
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                activeSubView === 'print'
                  ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] shadow-xs'
                  : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              Бланк А4
            </button>
          </div>

          {/* Version History Drawer Trigger (monthly views) */}
          {activeSubView !== 'year' && activeSubView !== 'vacations' && (
            <button
              type="button"
              onClick={() => {
                setActiveCell(null);
                setHistoryOpen(true);
              }}
              title="История версий графика за выбранный месяц"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] text-[#121417] dark:text-[#F3F5F7] rounded-lg hover:bg-[#ECEFF2] dark:hover:bg-[#2C333C] transition-colors whitespace-nowrap"
            >
              <History className="w-3.5 h-3.5" />
              Версии
              {monthVersions.length > 0 && (
                <span className="font-mono tabular-nums text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                  ({monthVersions.length})
                </span>
              )}
            </button>
          )}

          {/* Roster & Header Settings Drawer Trigger */}
          <button
            type="button"
            onClick={() => {
              setActiveCell(null);
              setRosterOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] text-[#121417] dark:text-[#F3F5F7] rounded-lg hover:bg-[#ECEFF2] dark:hover:bg-[#2C333C] transition-colors whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Состав
          </button>

          {/* Primary Print Action */}
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-lg transition-colors whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            Печать
          </button>
        </div>
      </HeaderPortal>

      {/* Main Content Area (hidden on print) */}
      <div className="print:hidden flex-1 p-3 sm:p-4 min-w-0">
        {activeSubView === 'year' ? (
          <AnnualScheduleView
            metrics={annualMetrics}
            groups={doc.groups}
            adjustNormForAbsence={doc.adjustNormForAbsence ?? true}
            onChangeAnnualNorm={handleChangeAnnualNorm}
            onToggleAdjustAbsence={handleToggleAdjustAbsence}
            onFillYear={handleFillFullYear}
            onOpenMonth={handleOpenMonthFromAnnual}
          />
        ) : activeSubView === 'vacations' ? (
          <VacationScheduleView
            year={year}
            header={doc.header}
            groups={doc.groups}
            employees={doc.employees}
            vacations={yearVacations}
            onUpdateVacation={handleUpdateVacation}
            onSyncToShifts={handleSyncVacationsToShifts}
          />
        ) : activeSubView === 'print' ? (
          /* On-screen exact A4 Landscape Preview */
          <div className="flex flex-col items-center gap-3">
            <div className="w-full max-w-[1122px] flex items-center justify-between gap-3 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
              <span>Предпросмотр печатного бланка (формат А4, альбомная ориентация)</span>
              <button
                type="button"
                onClick={handlePrint}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-md whitespace-nowrap shrink-0"
              >
                <Printer className="w-3.5 h-3.5" />
                Распечатать бланк
              </button>
            </div>
            <div className="w-full max-w-[1122px] bg-white border border-[#D4DAE1] dark:border-[#3A414B] shadow-md rounded-md p-6 overflow-x-auto">
              <div className="min-w-[1040px]">
                <ShiftSchedulePrintForm
                  header={doc.header}
                  monthData={currentMonthData}
                  groups={doc.groups}
                  employees={doc.employees}
                  metrics={metrics}
                />
              </div>
            </div>
          </div>
        ) : (
          /* Interactive Direct-Click Schedule Grid */
          <div className="space-y-3">
            <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
              <div className="overflow-auto max-h-[calc(100vh-112px)]">
                <table
                  className="w-full border-collapse text-xs select-none min-w-[1260px]"
                  onMouseLeave={() => {
                    setHoveredEmpId(null);
                    setHoveredDay0(null);
                  }}
                >
                  <thead className="sticky top-0 z-20 shadow-[0_1px_0_0_#475569] dark:shadow-[0_1px_0_0_#7A8699]">
                    <tr className="bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7]">
                      <th
                        rowSpan={2}
                        className="border-b-2 border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-2 text-[11px] font-semibold text-center w-8 sticky left-0 z-30 bg-[#F4F5F7] dark:bg-[#23282F]"
                      >
                        №
                      </th>
                      <th
                        rowSpan={2}
                        className="border-b-2 border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-2.5 py-2 text-[11px] font-semibold text-left min-w-[175px] sticky left-8 z-30 bg-[#F4F5F7] dark:bg-[#23282F]"
                      >
                        ФИО
                      </th>
                      <th
                        rowSpan={2}
                        className="border-b-2 border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-2 text-[11px] font-semibold text-center w-10 bg-[#F4F5F7] dark:bg-[#23282F]"
                      >
                        Таб.
                      </th>
                      <th
                        rowSpan={2}
                        className="border-b-2 border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-2 py-2 text-[11px] font-semibold text-left min-w-[130px] bg-[#F4F5F7] dark:bg-[#23282F]"
                      >
                        Должность
                      </th>
                      <th
                        rowSpan={2}
                        className="border-b-2 border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-2 text-[10px] font-semibold text-center w-[66px] bg-[#F4F5F7] dark:bg-[#23282F]"
                      >
                        Строка
                      </th>
                      <th
                        colSpan={metrics.daysInMonth}
                        className="border-b border-r border-[#D4DAE1] dark:border-[#3A414B] px-2 py-1 text-[11px] font-semibold text-center bg-[#F4F5F7] dark:bg-[#23282F]"
                      >
                        Отметки о явках и неявках на работу по числам месяца — {monthTitle}
                      </th>
                      <th
                        colSpan={3}
                        className="border-b border-[#D4DAE1] dark:border-[#3A414B] px-2 py-1 text-[11px] font-semibold text-center bg-[#F4F5F7] dark:bg-[#23282F]"
                      >
                        Итого часов
                      </th>
                    </tr>
                    <tr className="bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7]">
                      {daysMeta.map((dm, idx) => {
                        const isColDeficit = deficitDaysAnyGroup[idx];
                        const isColHovered = hoveredDay0 === idx;
                        return (
                          <th
                            key={dm.day1}
                            title={dm.isRedHoliday ? 'Праздничный / выходной день' : undefined}
                            onMouseEnter={() => {
                              setHoveredDay0(idx);
                              setHoveredEmpId(null);
                            }}
                            className={`border-b-2 border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-0.5 py-1 text-center w-[28px] min-w-[28px] transition-colors ${
                              isColDeficit
                                ? isColHovered
                                  ? 'bg-[#FECACA] dark:bg-[#5E232B] text-[#991B1B] dark:text-[#FECACA] ring-1 ring-inset ring-[#DC2626]'
                                  : 'bg-[#FEE2E2] dark:bg-[#4A2026] text-[#B91C1C] dark:text-[#FCA5A5]'
                                : isColHovered
                                  ? 'bg-[#F7E97C] dark:bg-[#423D17] text-[#121417] dark:text-[#FEF08A]'
                                  : dm.isRedHoliday
                                    ? 'bg-[#FFE4E6] dark:bg-[#431F25] text-[#BE123C] dark:text-[#FDA4AF]'
                                    : dm.isWeekend
                                      ? 'bg-[#E2E6EC] dark:bg-[#2E3540] text-[#121417] dark:text-[#F3F5F7]'
                                      : 'bg-[#F4F5F7] dark:bg-[#23282F]'
                            }`}
                          >
                            <div className="font-mono tabular-nums text-[11px] font-semibold leading-tight">
                              {dm.day1}
                            </div>
                            <div
                              className={`text-[9px] font-normal leading-none mt-0.5 ${
                                isColDeficit
                                  ? 'text-[#B91C1C] dark:text-[#FCA5A5]'
                                  : isColHovered
                                    ? 'text-[#121417] dark:text-[#FEF08A] font-medium'
                                    : dm.isRedHoliday
                                      ? 'text-[#BE123C]/90 dark:text-[#FDA4AF]/90'
                                      : 'text-[#5B6470] dark:text-[#A7B0BA]'
                              }`}
                            >
                              {dm.weekdayShort}
                            </div>
                          </th>
                        );
                      })}
                      <th className="border-b-2 border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 text-[10px] font-semibold text-center w-11 bg-[#F4F5F7] dark:bg-[#23282F]">
                        Всего
                      </th>
                      <th className="border-b-2 border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 text-[10px] font-semibold text-center w-11 bg-[#F4F5F7] dark:bg-[#23282F]">
                        Ночн.
                      </th>
                      <th className="border-b-2 border-b-[#475569] dark:border-b-[#7A8699] px-1.5 py-1 text-[10px] font-semibold text-center w-12 bg-[#F4F5F7] dark:bg-[#23282F]">
                        Итого
                      </th>
                    </tr>
                  </thead>

                  <tbody>
                    {doc.groups.map((group) => {
                      const members = doc.employees.filter((e) => e.groupId === group.id);
                      const ctrl = metrics.groupControls[group.id];

                      return (
                        <Fragment key={group.id}>
                          {members.map((emp) => {
                            rowSeq += 1;
                            const row = currentMonthData.cells[emp.id] ?? [];
                            const totals = metrics.employeeTotals[emp.id] ?? {
                              dayHours: 0,
                              nightHours: 0,
                              totalHours: 0,
                              vacationDays: 0,
                              sickDays: 0,
                              trainingDays: 0,
                            };
                            const isRowHovered = hoveredEmpId === emp.id;
                            const empBorderBottom =
                              'border-b-[2px] border-b-[#475569] dark:border-b-[#7A8699]';
                            const empBorderTop =
                              'border-t-[2px] border-t-[#475569] dark:border-t-[#7A8699]';
                            const stickyBg = isRowHovered
                              ? 'bg-[#FDF8D6] dark:bg-[#2E2B14]'
                              : 'bg-white dark:bg-[#1B1F24]';

                            return (
                              <Fragment key={emp.id}>
                                {/* Top sub-row */}
                                <tr
                                  onMouseEnter={() => setHoveredEmpId(emp.id)}
                                >
                                  <td
                                    rowSpan={2}
                                    onMouseEnter={() => setHoveredDay0(null)}
                                    className={`${empBorderTop} ${empBorderBottom} border-r border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 text-center font-mono tabular-nums text-[11px] text-[#5B6470] dark:text-[#A7B0BA] sticky left-0 z-10 transition-colors ${stickyBg}`}
                                  >
                                    {rowSeq}
                                  </td>
                                  <td
                                    rowSpan={2}
                                    onMouseEnter={() => setHoveredDay0(null)}
                                    className={`${empBorderTop} ${empBorderBottom} border-r border-[#D4DAE1] dark:border-[#3A414B] px-2.5 py-1.5 font-semibold text-[11.5px] leading-snug text-[#121417] dark:text-[#F3F5F7] sticky left-8 z-10 transition-colors ${stickyBg}`}
                                  >
                                    {emp.fullName}
                                  </td>
                                  <td
                                    rowSpan={2}
                                    onMouseEnter={() => setHoveredDay0(null)}
                                    className={`${empBorderTop} ${empBorderBottom} border-r border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 text-center font-mono tabular-nums text-[11px] text-[#121417] dark:text-[#F3F5F7] transition-colors ${
                                      isRowHovered ? 'bg-[#FDF8D6]/55 dark:bg-[#2E2B14]/45' : ''
                                    }`}
                                  >
                                    {emp.tabNumber}
                                  </td>
                                  <td
                                    rowSpan={2}
                                    onMouseEnter={() => setHoveredDay0(null)}
                                    className={`${empBorderTop} ${empBorderBottom} border-r border-[#D4DAE1] dark:border-[#3A414B] px-2 py-1 text-[11px] leading-tight text-[#5B6470] dark:text-[#A7B0BA] transition-colors ${
                                      isRowHovered ? 'bg-[#FDF8D6]/55 dark:bg-[#2E2B14]/45' : ''
                                    }`}
                                  >
                                    <div>{emp.position}</div>
                                    {emp.isTrainee && (
                                      <div className="text-[9.5px] font-semibold text-[#0369A1] dark:text-[#7DD3FC] mt-0.5">
                                        Стажёр (8 ч)
                                      </div>
                                    )}
                                  </td>
                                  <td
                                    onMouseEnter={() => setHoveredDay0(null)}
                                    className={`${empBorderTop} border-b border-r border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-0.5 text-[10px] font-semibold text-center text-[#121417] dark:text-[#F3F5F7] ${
                                      isRowHovered
                                        ? 'bg-[#FDF8D6]/70 dark:bg-[#2E2B14]/55'
                                        : 'bg-[#FAFBFD] dark:bg-[#1E232A]'
                                    }`}
                                  >
                                    {emp.topRowLabel || 'Всего'}
                                  </td>

                                  {daysMeta.map((dm, idx) => {
                                    const cell = row[idx];
                                    const disp = getCellDisplay(cell);
                                    const isSelected =
                                      activeCell?.employeeId === emp.id &&
                                      activeCell?.day0 === idx;
                                    const isGroupDeficit = (ctrl?.dailyTotals[idx] ?? 24) < 24;
                                    const isAnyDeficit = deficitDaysAnyGroup[idx];
                                    const isColHovered = hoveredDay0 === idx;

                                    return (
                                      <td
                                        key={dm.day1}
                                        onMouseEnter={() => setHoveredDay0(idx)}
                                        onClick={(e) => {
                                          const rect = (
                                            e.currentTarget as HTMLElement
                                          ).getBoundingClientRect();
                                          setActiveCell({
                                            employeeId: emp.id,
                                            day0: idx,
                                            rect,
                                          });
                                        }}
                                        className={`relative ${empBorderTop} border-b border-r border-[#D4DAE1] dark:border-[#3A414B] p-0 h-[23px] text-center font-mono tabular-nums text-[11px] cursor-pointer transition-colors hover:ring-1 hover:ring-inset hover:ring-[#121417] dark:hover:ring-[#E6C800] ${getEditorTopCellClass(
                                          cell,
                                          dm.isWeekend,
                                          isGroupDeficit,
                                          isAnyDeficit,
                                          isRowHovered,
                                          isColHovered
                                        )} ${
                                          isSelected
                                            ? 'ring-2 ring-inset ring-[#E6C800] z-10'
                                            : ''
                                        }`}
                                      >
                                        {disp.top}
                                        {cell?.pinned && (
                                          <span
                                            title="Ручная корректировка"
                                            className="absolute top-0 right-0 w-1.5 h-1.5 bg-[#E6C800] border-l border-b border-[#121417]/30"
                                          />
                                        )}
                                      </td>
                                    );
                                  })}

                                  <td
                                    rowSpan={2}
                                    onMouseEnter={() => setHoveredDay0(null)}
                                    className={`${empBorderTop} ${empBorderBottom} border-r border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 text-center font-mono tabular-nums text-[11.5px] font-semibold text-[#121417] dark:text-[#F3F5F7] ${
                                      isRowHovered ? 'bg-[#FDF8D6]/55 dark:bg-[#2E2B14]/45' : ''
                                    }`}
                                  >
                                    {totals.dayHours}
                                  </td>
                                  <td
                                    rowSpan={2}
                                    onMouseEnter={() => setHoveredDay0(null)}
                                    className={`${empBorderTop} ${empBorderBottom} border-r border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1 text-center font-mono tabular-nums text-[11.5px] font-semibold text-[#121417] dark:text-[#F3F5F7] ${
                                      isRowHovered ? 'bg-[#FDF8D6]/55 dark:bg-[#2E2B14]/45' : ''
                                    }`}
                                  >
                                    {totals.nightHours}
                                  </td>
                                  <td
                                    rowSpan={2}
                                    onMouseEnter={() => setHoveredDay0(null)}
                                    className={`${empBorderTop} ${empBorderBottom} px-1.5 py-1 text-center font-mono tabular-nums text-[12px] font-bold text-[#121417] dark:text-[#E6C800] ${
                                      isRowHovered
                                        ? 'bg-[#FDF8D6] dark:bg-[#2E2B14]'
                                        : 'bg-[#FAFBFD] dark:bg-[#1E232A]'
                                    }`}
                                  >
                                    {totals.totalHours}
                                  </td>
                                </tr>

                                {/* Bottom sub-row ("В том числе" / night hours) */}
                                <tr
                                  onMouseEnter={() => setHoveredEmpId(emp.id)}
                                >
                                  <td
                                    onMouseEnter={() => setHoveredDay0(null)}
                                    className={`${empBorderBottom} border-r border-[#D4DAE1] dark:border-[#3A414B] px-1 py-0.5 text-[9.5px] text-center text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap ${
                                      isRowHovered
                                        ? 'bg-[#FDF8D6]/70 dark:bg-[#2E2B14]/55'
                                        : 'bg-[#FAFBFD] dark:bg-[#1E232A]'
                                    }`}
                                  >
                                    В том числе
                                  </td>

                                  {daysMeta.map((dm, idx) => {
                                    const cell = row[idx];
                                    const disp = getCellDisplay(cell);
                                    const isSelected =
                                      activeCell?.employeeId === emp.id &&
                                      activeCell?.day0 === idx;
                                    const isGroupDeficit = (ctrl?.dailyTotals[idx] ?? 24) < 24;
                                    const isAnyDeficit = deficitDaysAnyGroup[idx];
                                    const isColHovered = hoveredDay0 === idx;
                                    const bottomBg = isGroupDeficit
                                      ? isColHovered
                                        ? 'bg-[#FECACA] dark:bg-[#4A2026]'
                                        : 'bg-[#FEE2E2] dark:bg-[#3A1E22]/85'
                                      : isAnyDeficit
                                        ? isColHovered
                                          ? 'bg-[#FEE2E2] dark:bg-[#3A1E22]/70'
                                          : 'bg-[#FEF2F2]/80 dark:bg-[#2B171A]/45'
                                        : isRowHovered && isColHovered
                                          ? 'bg-[#FBF0A8]/90 dark:bg-[#3F3A16]/85'
                                          : isRowHovered || isColHovered
                                            ? 'bg-[#FDF8D6]/60 dark:bg-[#2E2B14]/45'
                                            : dm.isWeekend
                                              ? 'bg-[#ECEFF2]/80 dark:bg-[#1E232A]'
                                              : '';
                                    return (
                                      <td
                                        key={dm.day1}
                                        onMouseEnter={() => setHoveredDay0(idx)}
                                        onClick={(e) => {
                                          const rect = (
                                            e.currentTarget as HTMLElement
                                          ).getBoundingClientRect();
                                          setActiveCell({
                                            employeeId: emp.id,
                                            day0: idx,
                                            rect,
                                          });
                                        }}
                                        className={`${empBorderBottom} border-r border-[#D4DAE1] dark:border-[#3A414B] p-0 h-[21px] text-center font-mono tabular-nums text-[11px] cursor-pointer transition-colors hover:ring-1 hover:ring-inset hover:ring-[#121417] dark:hover:ring-[#E6C800] ${bottomBg} ${
                                          disp.bottom
                                            ? 'text-[#121417] dark:text-[#D5DCE4] font-medium'
                                            : ''
                                        } ${
                                          isSelected
                                            ? 'ring-2 ring-inset ring-[#E6C800] z-10'
                                            : ''
                                        }`}
                                      >
                                        {disp.bottom}
                                      </td>
                                    );
                                  })}
                                </tr>
                              </Fragment>
                            );
                          })}

                          {/* Inline Control Row (Machinists "ВСЕГО") */}
                          {group.controlPlacement === 'inline' && ctrl && (
                            <tr
                              className="bg-[#F4F5F7] dark:bg-[#23282F]"
                              onMouseEnter={() => setHoveredEmpId(null)}
                            >
                              <td
                                colSpan={4}
                                onMouseEnter={() => setHoveredDay0(null)}
                                className="border-b-[2px] border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-2.5 py-1 text-[10.5px] font-medium text-[#5B6470] dark:text-[#A7B0BA] sticky left-0 z-10 bg-[#F4F5F7] dark:bg-[#23282F]"
                              >
                                Контроль: {group.name}
                              </td>
                              <td
                                onMouseEnter={() => setHoveredDay0(null)}
                                className="border-b-[2px] border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-1 py-1 text-center text-[10px] font-bold text-[#121417] dark:text-[#F3F5F7]"
                              >
                                {group.controlLabel}
                              </td>
                              {daysMeta.map((dm, idx) => {
                                const val = ctrl.dailyTotals[idx] ?? 0;
                                const trainVal = ctrl.trainingDailyTotals[idx] ?? 0;
                                const hasMainMembers = members.some((e) => !e.isTrainee);
                                const isDeficit = hasMainMembers && val < 24;
                                const isOver = hasMainMembers && val > 24;
                                const isAnyDeficit = deficitDaysAnyGroup[idx];
                                const isColHovered = hoveredDay0 === idx;
                                return (
                                  <td
                                    key={dm.day1}
                                    onMouseEnter={() => setHoveredDay0(idx)}
                                    title={
                                      trainVal > 0
                                        ? `Основные смены: ${val} ч · Стажировка: +${trainVal} ч`
                                        : undefined
                                    }
                                    className={`border-b-[2px] border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] py-1 text-center font-mono tabular-nums text-[11px] font-semibold leading-tight transition-colors ${
                                      isDeficit
                                        ? 'bg-[#FECACA] dark:bg-[#4A2026] text-[#B91C1C] dark:text-[#FCA5A5] font-bold'
                                        : isOver
                                          ? 'bg-[#FEF3C7] dark:bg-[#3A2E14] text-[#B45309] dark:text-[#FCD34D] font-bold'
                                          : isAnyDeficit
                                            ? 'bg-[#FEF2F2]/80 dark:bg-[#2B171A]/45 text-[#C00000] dark:text-[#F87171]'
                                            : isColHovered
                                              ? 'bg-[#F7E97C]/70 dark:bg-[#3F3A16] text-[#C00000] dark:text-[#FCA5A5]'
                                              : 'text-[#C00000] dark:text-[#F87171]'
                                    }`}
                                  >
                                    <div>{val}</div>
                                    {trainVal > 0 && (
                                      <div className="text-[9px] leading-none font-medium text-[#0369A1] dark:text-[#7DD3FC]">
                                        +{trainVal}
                                      </div>
                                    )}
                                  </td>
                                );
                              })}
                              <td
                                colSpan={3}
                                onMouseEnter={() => setHoveredDay0(null)}
                                className="border-b-[2px] border-b-[#475569] dark:border-b-[#7A8699] px-2 py-1 text-center font-mono tabular-nums text-[10.5px] text-[#5B6470] dark:text-[#A7B0BA]"
                              >
                                {ctrl.deviationDays.length === 0
                                  ? 'ОК (24ч)'
                                  : `Ошиб.: ${ctrl.deviationDays.length}`}
                                {ctrl.totalTrainingHours > 0 && (
                                  <div className="text-[9.5px] text-[#0369A1] dark:text-[#7DD3FC]">
                                    +{ctrl.totalTrainingHours}ч ст.
                                  </div>
                                )}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}

                    {/* Bottom Control Rows (Fillers & Refuelers) */}
                    {bottomGroups.map((group) => {
                      const ctrl = metrics.groupControls[group.id];
                      if (!ctrl) return null;
                      const hasMainMembers = doc.employees.some(
                        (e) => e.groupId === group.id && !e.isTrainee
                      );
                      return (
                        <tr
                          key={`ctrl_bottom_${group.id}`}
                          className="bg-[#F4F5F7] dark:bg-[#23282F]"
                          onMouseEnter={() => setHoveredEmpId(null)}
                        >
                          <td
                            colSpan={5}
                            onMouseEnter={() => setHoveredDay0(null)}
                            className="border-b border-r border-[#D4DAE1] dark:border-[#3A414B] px-2.5 py-1 text-right text-[11px] font-semibold text-[#121417] dark:text-[#F3F5F7] sticky left-0 z-10 bg-[#F4F5F7] dark:bg-[#23282F]"
                          >
                            {group.controlLabel}
                          </td>
                          {daysMeta.map((dm, idx) => {
                            const val = ctrl.dailyTotals[idx] ?? 0;
                            const trainVal = ctrl.trainingDailyTotals[idx] ?? 0;
                            const isDeficit = hasMainMembers && val < 24;
                            const isOver = hasMainMembers && val > 24;
                            const isAnyDeficit = deficitDaysAnyGroup[idx];
                            const isColHovered = hoveredDay0 === idx;
                            return (
                              <td
                                key={dm.day1}
                                onMouseEnter={() => setHoveredDay0(idx)}
                                title={
                                  trainVal > 0
                                    ? `Основные смены: ${val} ч · Стажировка: +${trainVal} ч`
                                    : undefined
                                }
                                className={`border-b border-r border-[#D4DAE1] dark:border-[#3A414B] py-1 text-center font-mono tabular-nums text-[11px] font-semibold leading-tight transition-colors ${
                                  isDeficit
                                    ? 'bg-[#FECACA] dark:bg-[#4A2026] text-[#B91C1C] dark:text-[#FCA5A5] font-bold'
                                    : isOver
                                      ? 'bg-[#FEF3C7] dark:bg-[#3A2E14] text-[#B45309] dark:text-[#FCD34D] font-bold'
                                      : isAnyDeficit
                                        ? 'bg-[#FEF2F2]/80 dark:bg-[#2B171A]/45 text-[#121417] dark:text-[#D5DCE4]'
                                        : isColHovered
                                          ? 'bg-[#F7E97C]/70 dark:bg-[#3F3A16] text-[#121417] dark:text-[#FEF08A]'
                                          : 'text-[#121417] dark:text-[#D5DCE4]'
                                }`}
                              >
                                <div>{val}</div>
                                {trainVal > 0 && (
                                  <div className="text-[9px] leading-none font-medium text-[#0369A1] dark:text-[#7DD3FC]">
                                    +{trainVal}
                                  </div>
                                )}
                              </td>
                            );
                          })}
                          <td
                            colSpan={3}
                            onMouseEnter={() => setHoveredDay0(null)}
                            className="border-b border-[#D4DAE1] dark:border-[#3A414B] px-2 py-1 text-center font-mono tabular-nums text-[10.5px] text-[#5B6470] dark:text-[#A7B0BA]"
                          >
                            {ctrl.deviationDays.length === 0
                              ? 'ОК (24ч)'
                              : `Ошиб.: ${ctrl.deviationDays.length}`}
                            {ctrl.totalTrainingHours > 0 && (
                              <div className="text-[9.5px] text-[#0369A1] dark:text-[#7DD3FC]">
                                +{ctrl.totalTrainingHours}ч ст.
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Single quiet 1-line guidance footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#5B6470] dark:text-[#A7B0BA] px-1">
              <span>
                Нажмите на любую ячейку дня, чтобы поменять смену, поставить стажировку (8 ч), отпуск (ОТ) или больничный (Б) — предыдущая версия сохранится автоматически в «Версиях».
              </span>
              {monthKey === '2026-12' && (
                <button
                  type="button"
                  onClick={handleResetSampleDec2026}
                  className="inline-flex items-center gap-1 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] underline-offset-2 hover:underline whitespace-nowrap"
                >
                  <RefreshCw className="w-3 h-3" />
                  Вернуть пример декабря 2026
                </button>
              )}
              {monthKey === '2027-01' && (
                <button
                  type="button"
                  onClick={handleResetApprovedJan2027}
                  className="inline-flex items-center gap-1 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] underline-offset-2 hover:underline whitespace-nowrap"
                >
                  <RefreshCw className="w-3 h-3" />
                  Вернуть утверждённый график января 2027
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Cell Edit Popover */}
      {activeCell && activeEmployee && activeGroup && (
        <ShiftCellPopover
          employee={activeEmployee}
          group={activeGroup}
          year={year}
          monthIndex0={monthIndex0}
          day1={activeCell.day0 + 1}
          daysInMonth={metrics.daysInMonth}
          cell={activeCellValue}
          anchorRect={activeCell.rect}
          autoRecalculate={autoRecalculate}
          onApply={handleApplyCellEdit}
          onToggleRedMark={handleToggleRedMark}
          onClose={() => setActiveCell(null)}
        />
      )}

      {/* Version History Drawer */}
      {historyOpen && (
        <ScheduleHistoryDrawer
          monthKey={monthKey}
          currentMonth={currentMonthData}
          employees={doc.employees}
          versions={monthVersions}
          onSaveSnapshot={handleSaveManualSnapshot}
          onRestoreSnapshot={handleRestoreSnapshot}
          onDeleteSnapshot={handleDeleteSnapshot}
          onClose={() => setHistoryOpen(false)}
        />
      )}

      {/* Roster & Document Header Drawer */}
      {rosterOpen && (
        <RosterDrawer
          header={doc.header}
          groups={doc.groups}
          employees={doc.employees}
          onSave={handleSaveRoster}
          onClose={() => setRosterOpen(false)}
        />
      )}

      {/* Dedicated Print-Only Output (monthly shift form, annual balance, or vacation schedule form) */}
      <div className="hidden print:block">
        {activeSubView === 'year' ? (
          <AnnualSchedulePrintForm
            header={doc.header}
            groups={doc.groups}
            metrics={annualMetrics}
          />
        ) : activeSubView === 'vacations' ? (
          <VacationSchedulePrintForm
            year={year}
            header={doc.header}
            groups={doc.groups}
            employees={doc.employees}
            vacations={yearVacations}
          />
        ) : (
          <ShiftSchedulePrintForm
            header={doc.header}
            monthData={currentMonthData}
            groups={doc.groups}
            employees={doc.employees}
            metrics={metrics}
          />
        )}
      </div>
    </div>
  );
}
