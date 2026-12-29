import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Check,
  Clock,
  Download,
  Edit3,
  History,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  ComputedEquipmentRow,
  DensityIntervalMode,
  DensityMeasurementEntry,
  DensityTrafficLight,
  EquipmentJournalDocument,
  OperatorEditWindow,
} from '../types';
import {
  ComputedDensityMetrics,
  computeAggregateDensitySummary,
  computeDensityMetrics,
  computeMeasurementRows,
  computeShiftDensityRows,
  createDefaultDensityControlState,
  detectActiveShiftStartContext,
  formatDensityRu,
  formatLossPctRu,
  trafficLightLabelRu,
} from '../densityEngine';
import {
  addDaysIso,
  formatMonthLabelRu,
  formatRuNum,
  isoToRuDate,
  parseLocalizedNumber,
  shiftKindLabel,
} from '../formulaEngine';
import { addOneMinute } from '../shelfRealization';
import {
  createDensityMeasurementOnServer,
  deleteDensityMeasurementOnServer,
  deleteDispenserDensityChangeOnServer,
  DensityShelfTotalResult,
  fetchDensityPreviewFromServer,
  fetchDensityShelfTotalFromServer,
  isShiftEditableByOperatorClient,
  recordDispenserDensityChangeOnServer,
  updateDensityMeasurementOnServer,
  updateDensitySettingsOnServer,
} from '../storageClient';
import { UserRole } from '../../../lib/authClient';
import { useTheme } from '../../../lib/theme';
import { HeaderPortal } from '../../../lib/headerPortal';
import { InfoTip } from './InfoTip';

export interface EquipmentDensityControlViewProps {
  doc: EquipmentJournalDocument;
  computedRows: ComputedEquipmentRow[];
  selectedMonth: string;
  availableMonths: string[];
  onSelectMonth: (month: string) => void;
  shelfConfigured: boolean;
  userRole: UserRole;
  operatorWindow: OperatorEditWindow;
  onApplyServerDoc: (
    nextDoc: EquipmentJournalDocument,
    updatedAt?: string,
    operatorWindow?: OperatorEditWindow
  ) => void;
  onNotify: (type: 'ok' | 'err', text: string) => void;
  onExportDensityExcel: () => void;
}

type DensitySubTab = 'measurements' | 'shifts';

function getCurrentLocalDateTime(): { isoDate: string; timeHHMM: string } {
  const now = new Date();
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return {
    isoDate: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    timeHHMM: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
  };
}

function formatInputNum(val: number | null | undefined, decimals = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '';
  if (decimals === 0) return String(Math.round(val));
  return val.toFixed(decimals);
}

function getTrafficLightTdClasses(light: DensityTrafficLight): string {
  if (light === 'green') {
    return 'bg-[#E5F6E8] dark:bg-[#16301B] text-[#186024] dark:text-[#5BD46E]';
  }
  if (light === 'yellow') {
    return 'bg-[#FEF3CD] dark:bg-[#352A0E] text-[#8A5A00] dark:text-[#F8C446]';
  }
  if (light === 'red') {
    return 'bg-[#FDE8E8] dark:bg-[#38161A] text-[#B41C1C] dark:text-[#FA7E7E]';
  }
  return 'text-[#8A94A0] dark:text-[#6E7782]';
}

function getTrafficLightTextClasses(light: DensityTrafficLight): string {
  if (light === 'green') return 'text-[#186024] dark:text-[#5BD46E]';
  if (light === 'yellow') return 'text-[#8A5A00] dark:text-[#F8C446]';
  if (light === 'red') return 'text-[#B41C1C] dark:text-[#FA7E7E]';
  return 'text-[#5B6470] dark:text-[#A7B0BA]';
}

function getTrafficLightBarColor(light: DensityTrafficLight, isDark: boolean): string {
  if (light === 'green') return isDark ? '#5BD46E' : '#258035';
  if (light === 'yellow') return isDark ? '#F8C446' : '#D97706';
  if (light === 'red') return isDark ? '#FA7E7E' : '#DC2626';
  return isDark ? '#64748B' : '#94A3B8';
}

export const EquipmentDensityControlView: React.FC<EquipmentDensityControlViewProps> = ({
  doc,
  computedRows,
  selectedMonth,
  availableMonths,
  onSelectMonth,
  shelfConfigured,
  userRole,
  operatorWindow,
  onApplyServerDoc,
  onNotify,
  onExportDensityExcel,
}) => {
  const { isDark } = useTheme();
  const canManageDensity = userRole === 'admin' || userRole === 'manager';

  const densityControl = useMemo(
    () => doc.densityControl || createDefaultDensityControlState(),
    [doc.densityControl]
  );

  const [subTab, setSubTab] = useState<DensitySubTab>('measurements');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dispenserModalOpen, setDispenserModalOpen] = useState(false);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [periodEditorOpen, setPeriodEditorOpen] = useState(false);
  const [manualPeriodTouched, setManualPeriodTouched] = useState(false);

  // Computed measurement rows & shift rows
  const measurementRows = useMemo(
    () => computeMeasurementRows(densityControl),
    [densityControl]
  );

  const allShiftDensityRows = useMemo(
    () =>
      computeShiftDensityRows(
        computedRows,
        doc.baseline,
        densityControl,
        doc.settings.shelfConfig
      ),
    [computedRows, doc.baseline, densityControl, doc.settings.shelfConfig]
  );

  const filteredShiftRows = useMemo(() => {
    if (selectedMonth === 'ALL') return allShiftDensityRows;
    return allShiftDensityRows.filter((r) => r.monthKey === selectedMonth);
  }, [allShiftDensityRows, selectedMonth]);

  const filteredMeasurementRows = useMemo(() => {
    if (selectedMonth === 'ALL') return measurementRows;
    return measurementRows.filter((r) => r.entry.endIsoDate.slice(0, 7) === selectedMonth);
  }, [measurementRows, selectedMonth]);

  const activeShiftCtx = useMemo(
    () =>
      detectActiveShiftStartContext(
        doc.entries,
        doc.baseline,
        doc.settings.shelfConfig
      ),
    [doc.entries, doc.baseline, doc.settings.shelfConfig]
  );

  const lastMeasurement =
    measurementRows.length > 0 ? measurementRows[measurementRows.length - 1] : null;
  const lastShiftRow =
    allShiftDensityRows.length > 0 ? allShiftDensityRows[allShiftDensityRows.length - 1] : null;

  // Latest saved headline metrics (fallback when active input row is empty)
  const latestReference = useMemo(() => {
    if (lastMeasurement && lastShiftRow) {
      const mKey = `${lastMeasurement.entry.endIsoDate}T${lastMeasurement.entry.endTime}`;
      const sKey = `${lastShiftRow.isoDate}T${lastShiftRow.shiftStartTime}`;
      if (mKey >= sKey) {
        return {
          label: `Замер ${isoToRuDate(lastMeasurement.entry.endIsoDate)} ${lastMeasurement.entry.endTime}`,
          metrics: lastMeasurement.metrics,
        };
      }
    }
    if (lastMeasurement) {
      return {
        label: `Замер ${isoToRuDate(lastMeasurement.entry.endIsoDate)} ${lastMeasurement.entry.endTime}`,
        metrics: lastMeasurement.metrics,
      };
    }
    if (lastShiftRow) {
      return {
        label: `Смена ${lastShiftRow.dateRu} (${lastShiftRow.shiftLabel})`,
        metrics: lastShiftRow.metrics,
      };
    }
    return null;
  }, [lastMeasurement, lastShiftRow]);

  // ============================================================================
  // Inline Active Worksheet Row State
  // ============================================================================
  const [intervalMode, setIntervalMode] = useState<DensityIntervalMode>('shift_start');
  const [startIsoDate, setStartIsoDate] = useState<string>(activeShiftCtx.startIsoDate);
  const [startTime, setStartTime] = useState<string>(activeShiftCtx.startTime);
  const [endIsoDate, setEndIsoDate] = useState<string>(activeShiftCtx.endIsoDate);
  const [endTime, setEndTime] = useState<string>(activeShiftCtx.endTime);
  const [uzgStartStr, setUzgStartStr] = useState<string>(
    activeShiftCtx.uzgStartM3 !== null ? String(activeShiftCtx.uzgStartM3) : ''
  );
  const [uzgEndStr, setUzgEndStr] = useState<string>('');
  const [soldStr, setSoldStr] = useState<string>('');
  const [dispenserDensityStr, setDispenserDensityStr] = useState<string>(
    formatInputNum(densityControl.currentDispenserDensity, 3)
  );
  const [realizationSource, setRealizationSource] = useState<'shelf' | 'journal' | 'manual'>(
    'manual'
  );
  const [shelfBreakdown, setShelfBreakdown] = useState<DensityShelfTotalResult | null>(null);
  const [shelfLoading, setShelfLoading] = useState(false);
  const [applyNewDensityChecked, setApplyNewDensityChecked] = useState(false);
  const [appliedNewDensityStr, setAppliedNewDensityStr] = useState<string>('');
  const [noteStr, setNoteStr] = useState<string>('');
  const [savingMeasurement, setSavingMeasurement] = useState(false);
  const [serverPreviewMetrics, setServerPreviewMetrics] = useState<ComputedDensityMetrics | null>(
    null
  );

  const initializedModeRef = useRef(false);
  const uzgEndInputRef = useRef<HTMLInputElement | null>(null);

  const applyIntervalPreset = useCallback(
    (mode: DensityIntervalMode) => {
      setIntervalMode(mode);
      setManualPeriodTouched(false);
      const now = getCurrentLocalDateTime();
      setEndIsoDate(now.isoDate);
      setEndTime(now.timeHHMM);
      setShelfBreakdown(null);

      if (mode === 'shift_start') {
        const ctx = detectActiveShiftStartContext(
          doc.entries,
          doc.baseline,
          doc.settings.shelfConfig
        );
        setStartIsoDate(ctx.startIsoDate);
        setStartTime(ctx.startTime);
        setUzgStartStr(ctx.uzgStartM3 !== null ? String(ctx.uzgStartM3) : '');
        setDispenserDensityStr(formatInputNum(densityControl.currentDispenserDensity, 3));
        setPeriodEditorOpen(false);
      } else if (mode === 'prev_measurement' && lastMeasurement) {
        const prev = lastMeasurement.entry;
        const nextStartTime = addOneMinute(prev.endTime, prev.endTime);
        const rolledDay = prev.endTime === '23:59';
        setStartIsoDate(rolledDay ? addDaysIso(prev.endIsoDate, 1) : prev.endIsoDate);
        setStartTime(nextStartTime);
        setUzgStartStr(String(prev.uzgEndM3));
        const nextDens = prev.appliedNewDensity ?? densityControl.currentDispenserDensity;
        setDispenserDensityStr(formatInputNum(nextDens, 3));
        setPeriodEditorOpen(false);
      } else {
        setDispenserDensityStr(formatInputNum(densityControl.currentDispenserDensity, 3));
        setPeriodEditorOpen(true);
      }
    },
    [
      densityControl.currentDispenserDensity,
      doc.baseline,
      doc.entries,
      doc.settings.shelfConfig,
      lastMeasurement,
    ]
  );

  useEffect(() => {
    if (initializedModeRef.current) return;
    if (activeShiftCtx.uzgStartM3 !== null || doc.entries.length > 0) {
      initializedModeRef.current = true;
      setStartIsoDate(activeShiftCtx.startIsoDate);
      setStartTime(activeShiftCtx.startTime);
      setEndIsoDate(activeShiftCtx.endIsoDate);
      setEndTime(activeShiftCtx.endTime);
      if (activeShiftCtx.uzgStartM3 !== null) {
        setUzgStartStr(String(activeShiftCtx.uzgStartM3));
      }
      setDispenserDensityStr(formatInputNum(densityControl.currentDispenserDensity, 3));
    }
  }, [activeShiftCtx, densityControl.currentDispenserDensity, doc.entries.length]);

  useEffect(() => {
    setDispenserDensityStr(formatInputNum(densityControl.currentDispenserDensity, 3));
  }, [densityControl.currentDispenserDensity]);

  const parsedDraft = useMemo(() => {
    const uzgStart = parseLocalizedNumber(uzgStartStr);
    const uzgEnd = parseLocalizedNumber(uzgEndStr);
    const sold = parseLocalizedNumber(soldStr);
    const dens = parseLocalizedNumber(dispenserDensityStr);
    return { uzgStart, uzgEnd, sold, dens };
  }, [dispenserDensityStr, soldStr, uzgEndStr, uzgStartStr]);

  const localDraftMetrics = useMemo(
    () =>
      computeDensityMetrics(
        {
          uzgStartM3: parsedDraft.uzgStart,
          uzgEndM3: parsedDraft.uzgEnd,
          soldM3: parsedDraft.sold,
          dispenserDensity: parsedDraft.dens,
        },
        densityControl.settings
      ),
    [densityControl.settings, parsedDraft]
  );

  // For operators (where targetCoeff is redacted on client), fetch live server preview
  useEffect(() => {
    if (typeof densityControl.settings.targetCoeff === 'number') {
      setServerPreviewMetrics(null);
      return;
    }
    const { uzgStart, uzgEnd, sold, dens } = parsedDraft;
    if (
      uzgStart === null ||
      uzgEnd === null ||
      uzgEnd <= uzgStart ||
      sold === null ||
      sold <= 0 ||
      dens === null ||
      dens <= 0
    ) {
      setServerPreviewMetrics(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void fetchDensityPreviewFromServer({
        uzgStartM3: uzgStart,
        uzgEndM3: uzgEnd,
        soldM3: sold,
        dispenserDensity: dens,
      }).then((m) => {
        if (!cancelled) setServerPreviewMetrics(m);
      });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [densityControl.settings.targetCoeff, parsedDraft]);

  const draftMetrics: ComputedDensityMetrics = useMemo(() => {
    if (typeof densityControl.settings.targetCoeff === 'number') {
      return localDraftMetrics;
    }
    if (serverPreviewMetrics) {
      return {
        ...localDraftMetrics,
        recommendedDensity: serverPreviewMetrics.recommendedDensity,
        trafficLight: serverPreviewMetrics.trafficLight,
      };
    }
    return localDraftMetrics;
  }, [densityControl.settings.targetCoeff, localDraftMetrics, serverPreviewMetrics]);

  const draftReady =
    parsedDraft.uzgStart !== null &&
    parsedDraft.uzgEnd !== null &&
    parsedDraft.uzgEnd > parsedDraft.uzgStart &&
    parsedDraft.sold !== null &&
    parsedDraft.sold > 0 &&
    parsedDraft.dens !== null &&
    parsedDraft.dens >= 0.3 &&
    parsedDraft.dens <= 1.5;

  // Live headline binds to active input immediately when computed, else latest saved measurement/shift
  const activeHeadline = useMemo(() => {
    if (draftReady && draftMetrics.lossPct !== null) {
      return {
        isLive: true,
        label: 'Текущий расчёт (не записан)',
        metrics: draftMetrics,
      };
    }
    if (latestReference) {
      return {
        isLive: false,
        label: latestReference.label,
        metrics: latestReference.metrics,
      };
    }
    return null;
  }, [draftMetrics, draftReady, latestReference]);

  const uzgStartMissing = parsedDraft.uzgStart === null;
  const uzgStartSourceNote = useMemo(() => {
    if (intervalMode === 'prev_measurement' && lastMeasurement) {
      return `Автоматически из конечного УЗГ замера №${measurementRows.length}.`;
    }
    if (intervalMode === 'shift_start' && activeShiftCtx.uzgSourceLabel) {
      return `Автоматически из журнала (${activeShiftCtx.uzgSourceLabel}).`;
    }
    if (uzgStartMissing) {
      return 'Начальный УЗГ не найден в журнале — введите один раз вручную.';
    }
    return 'Задано вручную.';
  }, [
    activeShiftCtx.uzgSourceLabel,
    intervalMode,
    lastMeasurement,
    measurementRows.length,
    uzgStartMissing,
  ]);

  // Pull FULL realization across ALL payment types from Shelf
  const handlePullShelfForMeasurement = useCallback(async () => {
    if (!shelfConfigured) {
      onNotify('err', 'Подключение к Shelf GasStation не настроено в файле .env.');
      return;
    }
    let effectiveEndDate = endIsoDate;
    let effectiveEndTime = endTime;
    if (intervalMode !== 'manual' && !manualPeriodTouched) {
      const now = getCurrentLocalDateTime();
      effectiveEndDate = now.isoDate;
      effectiveEndTime = now.timeHHMM;
      setEndIsoDate(effectiveEndDate);
      setEndTime(effectiveEndTime);
    }
    if (!startIsoDate || !startTime || !effectiveEndDate || !effectiveEndTime) {
      onNotify('err', 'Укажите даты и время начала и конца замера.');
      return;
    }
    setShelfLoading(true);
    try {
      const res = await fetchDensityShelfTotalFromServer({
        dateBegin: startIsoDate,
        timeBegin: startTime,
        dateEnd: effectiveEndDate,
        timeEnd: effectiveEndTime,
      });
      setShelfBreakdown(res);
      setSoldStr(res.totalSoldM3 > 0 ? String(res.totalSoldM3) : '');
      setRealizationSource('shelf');
      if (res.totalSoldM3 <= 0) {
        onNotify(
          'err',
          `За период ${isoToRuDate(startIsoDate)} ${startTime}–${isoToRuDate(effectiveEndDate)} ${effectiveEndTime} в Shelf реализация равна 0 м³.`
        );
      } else {
        onNotify(
          'ok',
          `Реализация из Shelf подтянута: ${formatRuNum(res.totalSoldM3, 2)} м³.`
        );
      }
    } catch (err) {
      onNotify(
        'err',
        err instanceof Error ? err.message : 'Не удалось загрузить реализацию из Shelf.'
      );
    } finally {
      setShelfLoading(false);
    }
  }, [
    endIsoDate,
    endTime,
    intervalMode,
    manualPeriodTouched,
    onNotify,
    shelfConfigured,
    startIsoDate,
    startTime,
  ]);

  const handleSaveMeasurement = useCallback(
    async (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      const { uzgStart, uzgEnd, sold, dens } = parsedDraft;
      if (uzgStart === null || uzgEnd === null || uzgEnd <= uzgStart) {
        onNotify('err', 'Текущее показание УЗГ должно быть больше начального.');
        return;
      }
      if (sold === null || sold <= 0) {
        onNotify('err', 'Введите реализацию или нажмите «Shelf».');
        return;
      }
      if (dens === null || dens < 0.3 || dens > 1.5) {
        onNotify('err', 'Укажите корректную плотность на колонке (0,300–1,500 кг/м³).');
        return;
      }
      let appliedNew: number | null = null;
      if (applyNewDensityChecked) {
        const parsedNew = parseLocalizedNumber(appliedNewDensityStr);
        if (parsedNew === null || parsedNew < 0.3 || parsedNew > 1.5) {
          onNotify('err', 'Укажите корректную новую плотность (0,300–1,500 кг/м³).');
          return;
        }
        appliedNew = parsedNew;
      }

      setSavingMeasurement(true);
      try {
        const res = await createDensityMeasurementOnServer({
          startIsoDate,
          startTime,
          endIsoDate,
          endTime,
          intervalMode,
          shiftRefId: intervalMode === 'shift_start' ? activeShiftCtx.shiftRefId : undefined,
          uzgStartM3: uzgStart,
          uzgEndM3: uzgEnd,
          soldM3: sold,
          dispenserDensity: dens,
          appliedNewDensity: appliedNew,
          realizationSource,
          returnsM3: shelfBreakdown?.returnsM3,
          note: noteStr.trim() || undefined,
        });

        if (res.ok && res.doc) {
          onApplyServerDoc(res.doc, res.updatedAt, res.operatorWindow);
          onNotify(
            'ok',
            appliedNew !== null
              ? `Замер записан. Плотность на колонке обновлена (${formatDensityRu(appliedNew)}).`
              : 'Замер записан.'
          );
          setUzgEndStr('');
          setSoldStr('');
          setShelfBreakdown(null);
          setApplyNewDensityChecked(false);
          setAppliedNewDensityStr('');
          setNoteStr('');
          setRealizationSource('manual');
          setManualPeriodTouched(false);
          if (intervalMode === 'prev_measurement') {
            const nextStart = addOneMinute(endTime, endTime);
            setStartIsoDate(endTime === '23:59' ? addDaysIso(endIsoDate, 1) : endIsoDate);
            setStartTime(nextStart);
            setUzgStartStr(String(uzgEnd));
          }
          const now = getCurrentLocalDateTime();
          setEndIsoDate(now.isoDate);
          setEndTime(now.timeHHMM);
        } else {
          onNotify('err', res.error || 'Не удалось сохранить замер.');
        }
      } finally {
        setSavingMeasurement(false);
      }
    },
    [
      activeShiftCtx.shiftRefId,
      appliedNewDensityStr,
      applyNewDensityChecked,
      endIsoDate,
      endTime,
      intervalMode,
      noteStr,
      onApplyServerDoc,
      onNotify,
      parsedDraft,
      realizationSource,
      shelfBreakdown?.returnsM3,
      startIsoDate,
      startTime,
    ]
  );

  // ============================================================================
  // Edit Measurement Modal State
  // ============================================================================
  const [editingEntry, setEditingEntry] = useState<DensityMeasurementEntry | null>(null);
  const [editStartDate, setEditStartDate] = useState('');
  const [editStartTime, setEditStartTime] = useState('');
  const [editEndDate, setEditEndDate] = useState('');
  const [editEndTime, setEditEndTime] = useState('');
  const [editUzgStart, setEditUzgStart] = useState('');
  const [editUzgEnd, setEditUzgEnd] = useState('');
  const [editSold, setEditSold] = useState('');
  const [editDispenserDens, setEditDispenserDens] = useState('');
  const [editAppliedNew, setEditAppliedNew] = useState('');
  const [editNote, setEditNote] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const openEditMeasurement = (entry: DensityMeasurementEntry) => {
    setEditingEntry(entry);
    setEditStartDate(entry.startIsoDate);
    setEditStartTime(entry.startTime);
    setEditEndDate(entry.endIsoDate);
    setEditEndTime(entry.endTime);
    setEditUzgStart(String(entry.uzgStartM3));
    setEditUzgEnd(String(entry.uzgEndM3));
    setEditSold(String(entry.soldM3));
    setEditDispenserDens(formatInputNum(entry.dispenserDensity, 3));
    setEditAppliedNew(
      entry.appliedNewDensity ? formatInputNum(entry.appliedNewDensity, 3) : ''
    );
    setEditNote(entry.note || '');
  };

  const handleSaveEditMeasurement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEntry) return;
    const uzgStart = parseLocalizedNumber(editUzgStart);
    const uzgEnd = parseLocalizedNumber(editUzgEnd);
    const sold = parseLocalizedNumber(editSold);
    const dens = parseLocalizedNumber(editDispenserDens);
    const appNew = editAppliedNew.trim() ? parseLocalizedNumber(editAppliedNew) : null;
    if (uzgStart === null || uzgEnd === null || uzgEnd <= uzgStart) {
      onNotify('err', 'Конечный УЗГ должен быть больше начального.');
      return;
    }
    if (sold === null || sold <= 0) {
      onNotify('err', 'Укажите корректную реализацию.');
      return;
    }
    if (dens === null || dens < 0.3 || dens > 1.5) {
      onNotify('err', 'Укажите корректную плотность на колонке.');
      return;
    }
    setSavingEdit(true);
    try {
      const res = await updateDensityMeasurementOnServer(editingEntry.id, {
        startIsoDate: editStartDate,
        startTime: editStartTime,
        endIsoDate: editEndDate,
        endTime: editEndTime,
        uzgStartM3: uzgStart,
        uzgEndM3: uzgEnd,
        soldM3: sold,
        dispenserDensity: dens,
        appliedNewDensity: appNew,
        note: editNote.trim(),
      });
      if (res.ok && res.doc) {
        onApplyServerDoc(res.doc, res.updatedAt, res.operatorWindow);
        setEditingEntry(null);
        onNotify('ok', 'Замер обновлён.');
      } else {
        onNotify('err', res.error || 'Не удалось обновить замер.');
      }
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteMeasurement = async (id: string) => {
    if (!canManageDensity) return;
    const res = await deleteDensityMeasurementOnServer(id);
    if (res.ok && res.doc) {
      onApplyServerDoc(res.doc, res.updatedAt, res.operatorWindow);
      onNotify('ok', 'Замер удалён.');
    } else {
      onNotify('err', res.error || 'Не удалось удалить замер.');
    }
  };

  // ============================================================================
  // Dispenser Density Change Modal State
  // ============================================================================
  const [dcDate, setDcDate] = useState<string>(getCurrentLocalDateTime().isoDate);
  const [dcTime, setDcTime] = useState<string>(getCurrentLocalDateTime().timeHHMM);
  const [dcDensityStr, setDcDensityStr] = useState<string>(
    formatInputNum(densityControl.currentDispenserDensity, 3)
  );
  const [dcNote, setDcNote] = useState<string>('');
  const [savingDc, setSavingDc] = useState(false);

  const openDispenserChangeModal = (preset?: {
    isoDate?: string;
    timeHHMM?: string;
    density?: number;
    note?: string;
  }) => {
    const now = getCurrentLocalDateTime();
    setDcDate(preset?.isoDate || now.isoDate);
    setDcTime(preset?.timeHHMM || now.timeHHMM);
    setDcDensityStr(
      formatInputNum(preset?.density ?? densityControl.currentDispenserDensity, 3)
    );
    setDcNote(preset?.note || '');
    setDispenserModalOpen(true);
  };

  const handleSaveDispenserChange = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = parseLocalizedNumber(dcDensityStr);
    if (val === null || val < 0.3 || val > 1.5) {
      onNotify('err', 'Плотность должна быть в диапазоне 0,300–1,500 кг/м³.');
      return;
    }
    setSavingDc(true);
    try {
      const res = await recordDispenserDensityChangeOnServer({
        isoDate: dcDate,
        timeHHMM: dcTime,
        density: val,
        note: dcNote.trim() || undefined,
      });
      if (res.ok && res.doc) {
        onApplyServerDoc(res.doc, res.updatedAt, res.operatorWindow);
        setDispenserModalOpen(false);
        onNotify('ok', `Установлена плотность на колонке ${formatDensityRu(val)} кг/м³.`);
      } else {
        onNotify('err', res.error || 'Не удалось сохранить изменение плотности.');
      }
    } finally {
      setSavingDc(false);
    }
  };

  const handleDeleteDispenserChange = async (id: string) => {
    if (!canManageDensity) return;
    const res = await deleteDispenserDensityChangeOnServer(id);
    if (res.ok && res.doc) {
      onApplyServerDoc(res.doc, res.updatedAt, res.operatorWindow);
      onNotify('ok', 'Запись истории плотности удалена.');
    } else {
      onNotify('err', res.error || 'Не удалось удалить запись.');
    }
  };

  // ============================================================================
  // Manager-Only Settings State (NEVER rendered for operators)
  // ============================================================================
  const [cfgTargetCoeff, setCfgTargetCoeff] = useState<string>(
    String(densityControl.settings.targetCoeff ?? 0.95)
  );
  const [cfgGreenMin, setCfgGreenMin] = useState<string>(
    String(densityControl.settings.greenMinPct)
  );
  const [cfgGreenMax, setCfgGreenMax] = useState<string>(
    String(densityControl.settings.greenMaxPct)
  );
  const [cfgYellowMargin, setCfgYellowMargin] = useState<string>(
    String(densityControl.settings.yellowMarginPct)
  );
  const [cfgMinVol, setCfgMinVol] = useState<string>(
    String(densityControl.settings.minReliableVolumeM3)
  );
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    if (!canManageDensity) return;
    setCfgTargetCoeff(String(densityControl.settings.targetCoeff ?? 0.95));
    setCfgGreenMin(String(densityControl.settings.greenMinPct));
    setCfgGreenMax(String(densityControl.settings.greenMaxPct));
    setCfgYellowMargin(String(densityControl.settings.yellowMarginPct));
    setCfgMinVol(String(densityControl.settings.minReliableVolumeM3));
  }, [canManageDensity, densityControl.settings]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageDensity) return;
    const tc = parseLocalizedNumber(cfgTargetCoeff);
    const gMin = parseLocalizedNumber(cfgGreenMin);
    const gMax = parseLocalizedNumber(cfgGreenMax);
    const yMar = parseLocalizedNumber(cfgYellowMargin);
    const minVol = parseLocalizedNumber(cfgMinVol);

    if (tc === null || tc < 0.5 || tc > 1.2) {
      onNotify('err', 'Целевой коэффициент должен быть от 0,50 до 1,20.');
      return;
    }
    if (gMin === null || gMax === null || gMin > gMax) {
      onNotify('err', 'Нижняя граница нормы должна быть не больше верхней.');
      return;
    }
    if (yMar === null || yMar < 0.1 || yMar > 15) {
      onNotify('err', 'Допуск жёлтой зоны должен быть от 0,1 до 15%.');
      return;
    }
    if (minVol === null || minVol < 0) {
      onNotify('err', 'Минимальный объём должен быть >= 0.');
      return;
    }

    setSavingSettings(true);
    try {
      const res = await updateDensitySettingsOnServer({
        targetCoeff: tc,
        greenMinPct: gMin,
        greenMaxPct: gMax,
        yellowMarginPct: yMar,
        minReliableVolumeM3: Math.round(minVol),
      });
      if (res.ok && res.doc) {
        onApplyServerDoc(res.doc, res.updatedAt, res.operatorWindow);
        setSettingsOpen(false);
        onNotify('ok', 'Параметры сохранены.');
      } else {
        onNotify('err', res.error || 'Не удалось сохранить параметры.');
      }
    } finally {
      setSavingSettings(false);
    }
  };

  // ============================================================================
  // Aggregates & Chart Data
  // ============================================================================
  const measurementsSummary = useMemo(
    () =>
      computeAggregateDensitySummary(
        filteredMeasurementRows.map((r) => ({
          soldM3: r.entry.soldM3,
          receivedM3: r.metrics.receivedM3,
          dispenserDensity: r.entry.dispenserDensity,
          recommendedDensity: r.metrics.recommendedDensity,
        })),
        densityControl.settings
      ),
    [densityControl.settings, filteredMeasurementRows]
  );

  const shiftsSummary = useMemo(
    () =>
      computeAggregateDensitySummary(
        filteredShiftRows.map((r) => ({
          soldM3: r.soldM3,
          receivedM3: r.metrics.receivedM3,
          dispenserDensity: r.dispenserDensity,
          recommendedDensity: r.metrics.recommendedDensity,
        })),
        densityControl.settings
      ),
    [densityControl.settings, filteredShiftRows]
  );

  const shiftChartData = useMemo(() => {
    const slice = filteredShiftRows.slice(-40);
    return slice.map((r) => ({
      key: r.shiftId,
      label: `${r.dateRu.slice(0, 5)} ${r.shiftKind === 'day' ? 'Д' : r.shiftKind === 'night' ? 'Н' : '00'}`,
      fullLabel: `${r.dateRu} (${r.shiftLabel})`,
      realDensity: r.metrics.realDensity,
      dispenserDensity: r.dispenserDensity,
      recommendedDensity: r.metrics.recommendedDensity,
      lossPct: r.metrics.lossPct,
      trafficLight: r.metrics.trafficLight,
      receivedM3: r.metrics.receivedM3,
      soldM3: r.soldM3,
    }));
  }, [filteredShiftRows]);

  const canOperatorEditMeasurement = (entry: DensityMeasurementEntry): boolean => {
    if (canManageDensity) return true;
    return isShiftEditableByOperatorClient(entry.endIsoDate, 'day', operatorWindow);
  };

  const latestDispenserChange =
    densityControl.dispenserHistory.length > 0
      ? densityControl.dispenserHistory[densityControl.dispenserHistory.length - 1]
      : null;

  const targetCoeffImpliedPct = useMemo(() => {
    const tc = parseLocalizedNumber(cfgTargetCoeff);
    if (tc === null || tc <= 0) return null;
    return Math.round((tc - 1) * 1000) / 10;
  }, [cfgTargetCoeff]);

  // Role-safe explanatory copy for the recommended density tooltip
  const recommendedDensityTooltip = canManageDensity
    ? `Плотность на компьютер реализации (колонку), чтобы выйти на целевой разбаланс (${
        targetCoeffImpliedPct !== null ? formatLossPctRu(targetCoeffImpliedPct) : '−5%'
      }) к концу смены.`
    : 'Плотность, которую нужно выставить на компьютере реализации (колонке), чтобы выйти в плановый разбаланс к концу смены.';

  const cellBorder = 'border-r border-[#E4E8EE] dark:border-[#2C323B]';
  const targetSep = 'border-l-2 border-l-[#D4DAE1] dark:border-l-[#3E4754]';

  const handleRowKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (draftReady && !savingMeasurement) {
        void handleSaveMeasurement();
      }
    }
  };

  // Display newest saved measurements right under the active input row
  const reversedMeasurementRows = useMemo(
    () =>
      filteredMeasurementRows
        .map((row, idx) => ({ row, num: idx + 1 }))
        .reverse(),
    [filteredMeasurementRows]
  );

  const periodLabelShort =
    startIsoDate === endIsoDate
      ? `${startTime}–${endTime}`
      : `${isoToRuDate(startIsoDate).slice(0, 5)} ${startTime} → ${isoToRuDate(endIsoDate).slice(0, 5)} ${endTime}`;

  const headlineRecDiff =
    activeHeadline?.metrics.recommendedDensity !== null &&
    activeHeadline?.metrics.recommendedDensity !== undefined
      ? activeHeadline.metrics.recommendedDensity - densityControl.currentDispenserDensity
      : null;

  return (
    <div className="space-y-4">
      {/* Contextual Top Header Toolbar */}
      <HeaderPortal>
        <div className="flex items-center gap-2 min-w-0">
          <div className="inline-flex items-center p-0.5 bg-[#ECEFF2] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg shrink-0">
            <button
              type="button"
              onClick={() => setSubTab('measurements')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'measurements'
                  ? 'bg-[#E6C800] text-[#121417] font-semibold'
                  : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
              }`}
            >
              Замеры
            </button>
            <button
              type="button"
              onClick={() => setSubTab('shifts')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'shifts'
                  ? 'bg-[#E6C800] text-[#121417] font-semibold'
                  : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
              }`}
            >
              По сменам
            </button>
          </div>

          <select
            aria-label="Фильтр по месяцу"
            value={selectedMonth}
            onChange={(e) => onSelectMonth(e.target.value)}
            className="h-8 px-2.5 text-xs bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] focus:outline-none focus:border-[#E6C800]"
          >
            <option value="ALL">Все месяцы</option>
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {formatMonthLabelRu(m)}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onExportDensityExcel}
            className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] text-[#121417] dark:text-[#F3F5F7] hover:border-[#E6C800] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Экспорт XLSX
          </button>

          {canManageDensity && (
            <button
              type="button"
              onClick={() => setSettingsOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium border rounded-md transition-colors whitespace-nowrap shrink-0 ${
                settingsOpen
                  ? 'bg-[#E6C800] text-[#121417] border-[#E6C800] font-semibold'
                  : 'bg-white dark:bg-[#1B1F24] border-[#D4DAE1] dark:border-[#3A414B] text-[#121417] dark:text-[#F3F5F7] hover:border-[#E6C800]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Параметры
            </button>
          )}
        </div>
      </HeaderPortal>

      {/* Manager/Admin ONLY Settings Panel — strictly never mounted for operators */}
      {canManageDensity && settingsOpen && (
        <form
          onSubmit={(e) => void handleSaveSettings(e)}
          className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <h3 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                Параметры расчёта
              </h3>
              <InfoTip content="Настройки доступны только начальнику и администратору. Операторы видят итоговую рекомендацию без раскрытия коэффициента." />
            </div>
            <button
              type="button"
              onClick={() => setSettingsOpen(false)}
              className="p-1 text-[#5B6470] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded-md"
              aria-label="Закрыть параметры"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="flex items-center gap-1 text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                <span>Целевой коэффициент</span>
                <InfoTip
                  size="xs"
                  content={`Цель по разбалансу: ${
                    targetCoeffImpliedPct !== null ? formatLossPctRu(targetCoeffImpliedPct) : '—'
                  }`}
                />
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={cfgTargetCoeff}
                onChange={(e) => setCfgTargetCoeff(e.target.value)}
                className="w-full h-9 px-2.5 text-sm font-mono tabular-nums bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                Норма, от %
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={cfgGreenMin}
                onChange={(e) => setCfgGreenMin(e.target.value)}
                className="w-full h-9 px-2.5 text-sm font-mono tabular-nums bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                Норма, до %
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={cfgGreenMax}
                onChange={(e) => setCfgGreenMax(e.target.value)}
                className="w-full h-9 px-2.5 text-sm font-mono tabular-nums bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                Жёлтая зона, ±%
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={cfgYellowMargin}
                onChange={(e) => setCfgYellowMargin(e.target.value)}
                className="w-full h-9 px-2.5 text-sm font-mono tabular-nums bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                Мин. объём, м³
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={cfgMinVol}
                onChange={(e) => setCfgMinVol(e.target.value)}
                className="w-full h-9 px-2.5 text-sm font-mono tabular-nums bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#ECEFF2] dark:border-[#2C323B]">
            <button
              type="button"
              onClick={() => {
                if (targetCoeffImpliedPct === null) return;
                setCfgGreenMin(String(Math.round((targetCoeffImpliedPct - 1.0) * 10) / 10));
                setCfgGreenMax(String(Math.round((targetCoeffImpliedPct + 1.0) * 10) / 10));
              }}
              className="text-xs text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] underline underline-offset-2"
            >
              Выровнять норму ±1,0% вокруг цели
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="px-3 py-1.5 text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={savingSettings}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] disabled:opacity-60 rounded-md"
              >
                <Check className="w-3.5 h-3.5" />
                Сохранить
              </button>
            </div>
          </div>
        </form>
      )}

      {/* ==================================================================== */}
      {/* FOCUSED 2-RESULT LIVE SUMMARY STRIP                                  */}
      {/* Shows ONLY the two key numbers: Real Imbalance & Density to Set      */}
      {/* ==================================================================== */}
      <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#E5E9EF] dark:divide-[#2C323B]">
        {/* Result 1: Реальный разбаланс */}
        <div className="px-5 py-3.5 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-1 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
              <span>Реальный разбаланс</span>
              <InfoTip
                content={
                  <div className="space-y-1">
                    <div>
                      Фактическая разница между поступившим по УЗГ газом и реализацией по кассе.
                    </div>
                    {activeHeadline && (
                      <div className="pt-1 border-t border-[#2F3640] text-[#CBD3DD] space-y-0.5 font-mono tabular-nums">
                        <div>Источник: {activeHeadline.label}</div>
                        {activeHeadline.metrics.receivedM3 !== null && (
                          <div>Поступило: {formatRuNum(activeHeadline.metrics.receivedM3, 1)} м³</div>
                        )}
                        {activeHeadline.metrics.realDensity !== null && (
                          <div>
                            Реальная плотность: {formatDensityRu(activeHeadline.metrics.realDensity)} кг/м³
                          </div>
                        )}
                      </div>
                    )}
                    <div className="pt-1 border-t border-[#2F3640] text-[#CBD3DD]">
                      Зелёный — норма · Жёлтый — внимание · Красный — коррекция
                    </div>
                  </div>
                }
              />
            </div>

            <div className="mt-1 flex items-baseline gap-2.5 flex-wrap">
              <span
                className={`text-2xl font-bold font-mono tabular-nums tracking-tight ${getTrafficLightTextClasses(
                  activeHeadline?.metrics.trafficLight ?? 'neutral'
                )}`}
              >
                {formatLossPctRu(activeHeadline?.metrics.lossPct)}
              </span>
              {activeHeadline && activeHeadline.metrics.trafficLight !== 'neutral' && (
                <span
                  className={`text-xs font-semibold ${getTrafficLightTextClasses(
                    activeHeadline.metrics.trafficLight
                  )}`}
                >
                  {trafficLightLabelRu(activeHeadline.metrics.trafficLight)}
                </span>
              )}
              {activeHeadline?.metrics.imbalanceM3 !== null &&
                activeHeadline?.metrics.imbalanceM3 !== undefined && (
                  <span className="text-xs font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                    {activeHeadline.metrics.imbalanceM3 > 0 ? '+' : ''}
                    {formatRuNum(activeHeadline.metrics.imbalanceM3, 1)} м³
                  </span>
                )}
              {activeHeadline?.metrics.lowVolumeWarning && (
                <InfoTip
                  size="xs"
                  content={`Малый объём (< ${densityControl.settings.minReliableVolumeM3} м³) — возможна погрешность расчёта.`}
                  className="text-[#D97706] dark:text-[#F8C446]"
                />
              )}
            </div>
          </div>
        </div>

        {/* Result 2: Поставить плотность */}
        <div className="px-5 py-3.5 flex items-center justify-between gap-4 bg-[#FFFDF2] dark:bg-[#232012]/55 rounded-b-lg md:rounded-b-none md:rounded-r-lg">
          <div className="min-w-0">
            <div className="flex items-center gap-1 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
              <span>Поставить плотность</span>
              <InfoTip
                content={
                  <div className="space-y-1">
                    <div>{recommendedDensityTooltip}</div>
                    <div className="pt-1 border-t border-[#2F3640] text-[#CBD3DD] font-mono tabular-nums space-y-0.5">
                      <div>
                        Сейчас на колонке: {formatDensityRu(densityControl.currentDispenserDensity)} кг/м³
                      </div>
                      {headlineRecDiff !== null && (
                        <div>
                          Поправка:{' '}
                          {Math.abs(headlineRecDiff) < 0.001
                            ? 'не требуется'
                            : `${headlineRecDiff > 0 ? '+' : ''}${headlineRecDiff
                                .toFixed(3)
                                .replace('.', ',')} кг/м³`}
                        </div>
                      )}
                    </div>
                  </div>
                }
              />
            </div>

            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-bold font-mono tabular-nums tracking-tight text-[#8A6D00] dark:text-[#E6C800]">
                {formatDensityRu(activeHeadline?.metrics.recommendedDensity)}
              </span>
              <span className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">кг/м³</span>
            </div>
          </div>

          {activeHeadline?.metrics.recommendedDensity !== null &&
            activeHeadline?.metrics.recommendedDensity !== undefined &&
            headlineRecDiff !== null &&
            (Math.abs(headlineRecDiff) >= 0.001 ? (
              <button
                type="button"
                onClick={() =>
                  openDispenserChangeModal({
                    density: activeHeadline.metrics.recommendedDensity!,
                    note: `Применена рекомендация (${activeHeadline.label})`,
                  })
                }
                className="px-3.5 py-2 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] rounded-md whitespace-nowrap shrink-0 transition-colors"
              >
                Применить
              </button>
            ) : (
              <span className="text-xs font-medium text-[#186024] dark:text-[#5BD46E] whitespace-nowrap shrink-0">
                Установлена
              </span>
            ))}
        </div>
      </div>

      {/* ==================================================================== */}
      {/* TAB 1: Minimal Tabular Measurement Sheet                             */}
      {/* ==================================================================== */}
      {subTab === 'measurements' && (
        <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
          {/* Single Quiet Auto-Context Toolbar */}
          <div className="px-4 py-2.5 bg-[#F8F9FA] dark:bg-[#161A1F] border-b border-[#D4DAE1] dark:border-[#3A414B] flex flex-wrap items-center justify-between gap-3">
            {/* Interval Mode Segmented Switch */}
            <div className="flex items-center gap-1.5">
              <div className="inline-flex items-center p-0.5 bg-[#ECEFF2] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md">
                <button
                  type="button"
                  onClick={() => applyIntervalPreset('shift_start')}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    intervalMode === 'shift_start'
                      ? 'bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] font-semibold shadow-xs'
                      : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                  }`}
                >
                  С начала смены
                </button>
                <button
                  type="button"
                  disabled={!lastMeasurement}
                  onClick={() => applyIntervalPreset('prev_measurement')}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                    intervalMode === 'prev_measurement'
                      ? 'bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] font-semibold shadow-xs'
                      : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                  }`}
                >
                  От прошлого
                </button>
                <button
                  type="button"
                  onClick={() => applyIntervalPreset('manual')}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    intervalMode === 'manual'
                      ? 'bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] font-semibold shadow-xs'
                      : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                  }`}
                >
                  Свой период
                </button>
              </div>
              <InfoTip
                content={
                  <div className="space-y-1">
                    <div>
                      <strong>С начала смены</strong> — начальный УЗГ и время старта смены подтягиваются автоматически ({activeShiftCtx.shiftLabelRu}).
                    </div>
                    <div>
                      <strong>От прошлого</strong> — отсчёт от конечного УЗГ последнего записанного замера.
                    </div>
                    <div>
                      <strong>Свой период</strong> — ручной выбор даты, времени и начального УЗГ.
                    </div>
                  </div>
                }
              />
            </div>

            {/* Quiet Auto-Pulled Values (inline text, clickable to edit) */}
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <span>Колонка:</span>
                <button
                  type="button"
                  onClick={() => openDispenserChangeModal()}
                  className="font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] hover:text-[#8A6D00] dark:hover:text-[#E6C800] underline decoration-dotted underline-offset-4"
                >
                  {formatDensityRu(densityControl.currentDispenserDensity)}
                </button>
                <InfoTip
                  size="xs"
                  content={
                    latestDispenserChange
                      ? `Текущая плотность на колонке (с ${isoToRuDate(latestDispenserChange.isoDate)} ${latestDispenserChange.timeHHMM}). Нажмите на значение, чтобы зафиксировать смену плотности.`
                      : 'Базовая плотность на колонке. Нажмите на значение, чтобы изменить.'
                  }
                />
              </span>

              <span aria-hidden="true" className="text-[#CBD3DD] dark:text-[#3E4754]">
                ·
              </span>

              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <span>УЗГ старт:</span>
                <button
                  type="button"
                  onClick={() => setPeriodEditorOpen((v) => !v)}
                  className={`font-mono tabular-nums font-semibold underline decoration-dotted underline-offset-4 ${
                    uzgStartMissing
                      ? 'text-[#B41C1C] dark:text-[#FA7E7E]'
                      : 'text-[#121417] dark:text-[#F3F5F7] hover:text-[#8A6D00] dark:hover:text-[#E6C800]'
                  }`}
                >
                  {parsedDraft.uzgStart !== null ? formatRuNum(parsedDraft.uzgStart, 0) : 'указать'}
                </button>
                <InfoTip size="xs" content={uzgStartSourceNote} />
              </span>

              <span aria-hidden="true" className="text-[#CBD3DD] dark:text-[#3E4754]">
                ·
              </span>

              <button
                type="button"
                onClick={() => setPeriodEditorOpen((v) => !v)}
                className="inline-flex items-center gap-1 font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] hover:text-[#8A6D00] dark:hover:text-[#E6C800] whitespace-nowrap"
              >
                <Calendar className="w-3 h-3 text-[#8A94A0]" />
                <span>{periodLabelShort}</span>
              </button>
            </div>
          </div>

          {/* Expandable Override Drawer (hidden by default unless user clicks Period/Start or Start UZG is missing) */}
          {(periodEditorOpen || uzgStartMissing) && (
            <div className="px-4 py-2.5 bg-[#FCFCFD] dark:bg-[#14181D] border-b border-[#DDE2E8] dark:border-[#2E343E] flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1">
                  <input
                    type="date"
                    aria-label="Дата начала замера"
                    value={startIsoDate}
                    onChange={(e) => {
                      setStartIsoDate(e.target.value);
                      setManualPeriodTouched(true);
                    }}
                    className="h-7 px-1.5 text-xs font-mono bg-white dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded text-[#121417] dark:text-[#F3F5F7]"
                  />
                  <input
                    type="time"
                    aria-label="Время начала замера"
                    value={startTime}
                    onChange={(e) => {
                      setStartTime(e.target.value);
                      setManualPeriodTouched(true);
                    }}
                    className="h-7 px-1.5 text-xs font-mono bg-white dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded text-[#121417] dark:text-[#F3F5F7]"
                  />
                  <span className="text-[#8A94A0] px-0.5">→</span>
                  <input
                    type="date"
                    aria-label="Дата конца замера"
                    value={endIsoDate}
                    onChange={(e) => {
                      setEndIsoDate(e.target.value);
                      setManualPeriodTouched(true);
                    }}
                    className="h-7 px-1.5 text-xs font-mono bg-white dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded text-[#121417] dark:text-[#F3F5F7]"
                  />
                  <input
                    type="time"
                    aria-label="Время конца замера"
                    value={endTime}
                    onChange={(e) => {
                      setEndTime(e.target.value);
                      setManualPeriodTouched(true);
                    }}
                    className="h-7 px-1.5 text-xs font-mono bg-white dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded text-[#121417] dark:text-[#F3F5F7]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const now = getCurrentLocalDateTime();
                      setEndIsoDate(now.isoDate);
                      setEndTime(now.timeHHMM);
                      setManualPeriodTouched(false);
                    }}
                    className="inline-flex items-center gap-1 h-7 px-2 text-[11px] font-medium text-[#8A6D00] dark:text-[#E6C800] hover:bg-[#FAF0BE]/40 dark:hover:bg-[#322C13]/60 rounded whitespace-nowrap shrink-0"
                  >
                    <Clock className="w-3 h-3" />
                    Сейчас
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <label className="text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                    УЗГ старт:
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    aria-label="УЗГ начальный, м³"
                    placeholder="22357617"
                    value={uzgStartStr}
                    onChange={(e) => setUzgStartStr(e.target.value)}
                    className={`w-28 h-7 px-2 text-right font-mono tabular-nums bg-white dark:bg-[#121519] border rounded text-[#121417] dark:text-[#F3F5F7] focus:outline-none ${
                      uzgStartMissing
                        ? 'border-[#DC2626] dark:border-[#F87171]'
                        : 'border-[#D4DAE1] dark:border-[#3A414B] focus:border-[#E6C800]'
                    }`}
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <label className="text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                    Колонка:
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    aria-label="Плотность на колонке для замера"
                    placeholder="0,675"
                    value={dispenserDensityStr}
                    onChange={(e) => setDispenserDensityStr(e.target.value)}
                    className="w-20 h-7 px-2 text-right font-mono tabular-nums bg-white dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] focus:border-[#E6C800] focus:outline-none rounded text-[#121417] dark:text-[#F3F5F7]"
                  />
                </div>
              </div>

              {!uzgStartMissing && (
                <button
                  type="button"
                  onClick={() => setPeriodEditorOpen(false)}
                  className="text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] whitespace-nowrap shrink-0"
                >
                  Скрыть
                </button>
              )}
            </div>
          )}

          {/* Clean 6-Column Single-Header Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#D4DAE1] dark:border-[#3A414B] bg-[#F4F5F7] dark:bg-[#20252C] text-[11px] font-semibold text-[#3E4652] dark:text-[#C5CDD8]">
                  <th className={`py-2.5 px-3 text-left min-w-[148px] ${cellBorder}`}>
                    <span className="inline-flex items-center gap-1">
                      <span>Период</span>
                      <InfoTip
                        size="xs"
                        content="Интервал замера. Наведите на значок информации в строке, чтобы увидеть УЗГ старт, поступивший объём и реальную плотность."
                      />
                    </span>
                  </th>
                  <th className={`py-2.5 px-3 text-right min-w-[155px] ${cellBorder}`}>
                    <span className="inline-flex items-center justify-end gap-1">
                      <span>УЗГ сейчас, м³</span>
                      <InfoTip
                        size="xs"
                        content="Текущее показание счётчика УЗГ (вносится вручную). Начальный УЗГ подтягивается автоматически."
                      />
                    </span>
                  </th>
                  <th className={`py-2.5 px-3 text-right min-w-[185px] ${cellBorder}`}>
                    <span className="inline-flex items-center justify-end gap-1">
                      <span>Реализация, м³</span>
                      <InfoTip
                        size="xs"
                        content="Продано газа по кассе за период. Нажмите «Shelf» для автозагрузки по всем видам оплаты или введите вручную."
                      />
                    </span>
                  </th>
                  <th className={`py-2.5 px-3 text-right min-w-[148px] ${cellBorder}`}>
                    <span className="inline-flex items-center justify-end gap-1">
                      <span>Разбаланс</span>
                      <InfoTip
                        size="xs"
                        content="Фактический разбаланс в % и м³. Зелёный — норма, жёлтый — внимание, красный — требуется коррекция плотности."
                      />
                    </span>
                  </th>
                  <th
                    className={`py-2.5 px-3 text-right min-w-[145px] bg-[#FAF6DD] dark:bg-[#2A2613] text-[#6B5400] dark:text-[#F0D55A] ${targetSep} ${cellBorder}`}
                  >
                    <span className="inline-flex items-center justify-end gap-1">
                      <span>Поставить плотность</span>
                      <InfoTip size="xs" content={recommendedDensityTooltip} />
                    </span>
                  </th>
                  <th className="py-2.5 px-2 text-center w-[106px]" aria-label="Действие" />
                </tr>
              </thead>

              <tbody className="divide-y divide-[#E4E8EE] dark:divide-[#2C323B]">
                {/* ========================================================== */}
                {/* ACTIVE LIVE INPUT ROW (pinned at top for instant access)   */}
                {/* ========================================================== */}
                <tr
                  onKeyDown={handleRowKeyDown}
                  className="bg-[#F9FBFE] dark:bg-[#171C23] border-b-2 border-b-[#E6C800]/70"
                >
                  {/* Период */}
                  <td className={`py-2.5 px-3 align-middle whitespace-nowrap ${cellBorder}`}>
                    <div className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                      Новый замер
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#8E98A4]">
                      {periodLabelShort}
                    </div>
                  </td>

                  {/* УЗГ сейчас, м³ (primary manual input) */}
                  <td className={`py-2 px-2.5 align-middle ${cellBorder}`}>
                    <input
                      ref={uzgEndInputRef}
                      type="text"
                      inputMode="decimal"
                      aria-label="УЗГ сейчас, м³"
                      placeholder="Счётчик УЗГ"
                      value={uzgEndStr}
                      onChange={(e) => setUzgEndStr(e.target.value)}
                      className="w-full h-9 px-2.5 text-right text-sm font-mono tabular-nums font-semibold bg-white dark:bg-[#0F1216] border-2 border-[#E6C800]/85 focus:border-[#E6C800] focus:outline-none rounded-md text-[#121417] dark:text-[#F3F5F7]"
                    />
                  </td>

                  {/* Реализация, м³ + 1-click Shelf button */}
                  <td className={`py-2 px-2.5 align-middle ${cellBorder}`}>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label="Реализация, м³"
                        placeholder="м³"
                        value={soldStr}
                        onChange={(e) => {
                          setSoldStr(e.target.value);
                          setRealizationSource('manual');
                          setShelfBreakdown(null);
                        }}
                        className="min-w-0 flex-1 h-9 px-2.5 text-right text-sm font-mono tabular-nums font-medium bg-white dark:bg-[#0F1216] border border-[#CBD3DD] dark:border-[#3A414B] focus:border-[#E6C800] focus:outline-none rounded-md text-[#121417] dark:text-[#F3F5F7]"
                      />
                      <button
                        type="button"
                        disabled={shelfLoading || !shelfConfigured}
                        onClick={() => void handlePullShelfForMeasurement()}
                        title={
                          shelfConfigured
                            ? 'Подтянуть реализацию из Shelf'
                            : 'Shelf не настроен в .env'
                        }
                        className="inline-flex items-center gap-1 h-9 px-2.5 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] disabled:opacity-45 rounded-md whitespace-nowrap shrink-0 transition-colors"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${shelfLoading ? 'animate-spin' : ''}`}
                        />
                        Shelf
                      </button>
                      {shelfBreakdown && (
                        <InfoTip
                          size="xs"
                          content={
                            <div className="font-mono tabular-nums space-y-0.5">
                              <div className="font-sans font-semibold text-white mb-1">
                                Детализация Shelf ({formatRuNum(shelfBreakdown.totalSoldM3, 2)} м³)
                              </div>
                              <div>Наличные: {formatRuNum(shelfBreakdown.breakdown.cash, 2)} м³</div>
                              <div>Банк: {formatRuNum(shelfBreakdown.breakdown.bank, 2)} м³</div>
                              <div>
                                Топ. карта: {formatRuNum(shelfBreakdown.breakdown.fuelCard, 2)} м³
                              </div>
                              <div>
                                Ведомость: {formatRuNum(shelfBreakdown.breakdown.statement, 2)} м³
                              </div>
                              {shelfBreakdown.breakdown.other > 0 && (
                                <div>
                                  Прочее: {formatRuNum(shelfBreakdown.breakdown.other, 2)} м³
                                </div>
                              )}
                              {shelfBreakdown.returnsM3 > 0 && (
                                <div className="text-[#FA7E7E]">
                                  Возвраты: −{formatRuNum(shelfBreakdown.returnsM3, 2)} м³
                                </div>
                              )}
                            </div>
                          }
                        />
                      )}
                    </div>
                  </td>

                  {/* Live Computed: Разбаланс */}
                  <td
                    className={`py-2 px-3 text-right align-middle whitespace-nowrap ${getTrafficLightTdClasses(
                      draftMetrics.trafficLight
                    )} ${cellBorder}`}
                  >
                    {draftMetrics.lossPct !== null ? (
                      <div className="inline-flex flex-col items-end">
                        <div className="inline-flex items-center gap-1.5">
                          {draftMetrics.lowVolumeWarning && (
                            <InfoTip
                              size="xs"
                              content={`Малый объём (${formatRuNum(draftMetrics.receivedM3, 0)} м³ < ${densityControl.settings.minReliableVolumeM3} м³) — возможна погрешность.`}
                              className="text-[#D97706] dark:text-[#F8C446]"
                            />
                          )}
                          <span className="font-mono tabular-nums font-bold text-sm leading-tight">
                            {formatLossPctRu(draftMetrics.lossPct)}
                          </span>
                          <span className="text-[11px] font-semibold">
                            {trafficLightLabelRu(draftMetrics.trafficLight)}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono tabular-nums opacity-80 leading-tight mt-0.5">
                          {draftMetrics.imbalanceM3 !== null
                            ? `${draftMetrics.imbalanceM3 > 0 ? '+' : ''}${formatRuNum(
                                draftMetrics.imbalanceM3,
                                1
                              )} м³`
                            : '—'}
                        </div>
                      </div>
                    ) : (
                      <span className="font-mono text-[#8A94A0] dark:text-[#6E7782]">—</span>
                    )}
                  </td>

                  {/* Live Computed: Поставить плотность */}
                  <td
                    className={`py-2 px-3 text-right align-middle whitespace-nowrap bg-[#FFFDF2] dark:bg-[#232012]/70 ${targetSep} ${cellBorder}`}
                  >
                    <div className="inline-flex items-center justify-end gap-1">
                      <span
                        className={`font-mono tabular-nums font-bold text-sm ${
                          draftMetrics.recommendedDensity !== null
                            ? 'text-[#8A6D00] dark:text-[#E6C800]'
                            : 'text-[#8A94A0] dark:text-[#6E7782]'
                        }`}
                      >
                        {formatDensityRu(draftMetrics.recommendedDensity)}
                      </span>
                      {draftMetrics.receivedM3 !== null && draftMetrics.receivedM3 > 0 && (
                        <InfoTip
                          size="xs"
                          content={
                            <div className="font-mono tabular-nums space-y-0.5">
                              <div>Поступило: {formatRuNum(draftMetrics.receivedM3, 1)} м³</div>
                              <div>
                                Реальная плотность: {formatDensityRu(draftMetrics.realDensity)} кг/м³
                              </div>
                            </div>
                          }
                        />
                      )}
                    </div>
                  </td>

                  {/* Submit Action */}
                  <td className="py-2 px-2 text-center align-middle bg-[#FFFDF2] dark:bg-[#232012]/70">
                    <button
                      type="button"
                      disabled={!draftReady || savingMeasurement}
                      onClick={() => void handleSaveMeasurement()}
                      className="inline-flex items-center justify-center gap-1 h-9 px-3 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] disabled:opacity-40 rounded-md whitespace-nowrap transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {savingMeasurement ? '...' : 'Записать'}
                    </button>
                  </td>
                </tr>

                {/* ========================================================== */}
                {/* SAVED MEASUREMENTS (newest first, clean single-line rows)  */}
                {/* ========================================================== */}
                {reversedMeasurementRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="py-8 px-4 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA]"
                    >
                      Введите текущее показание УЗГ и реализацию в строке выше — расчёт появится сразу.
                    </td>
                  </tr>
                ) : (
                  reversedMeasurementRows.map(({ row: { entry, metrics }, num }) => {
                    const canEdit = canOperatorEditMeasurement(entry);
                    const sameDay = entry.startIsoDate === entry.endIsoDate;
                    const rowPeriodText = sameDay
                      ? `${isoToRuDate(entry.startIsoDate).slice(0, 5)} ${entry.startTime}–${entry.endTime}`
                      : `${isoToRuDate(entry.startIsoDate).slice(0, 5)} ${entry.startTime} → ${isoToRuDate(entry.endIsoDate).slice(0, 5)} ${entry.endTime}`;

                    return (
                      <tr
                        key={entry.id}
                        className="group hover:bg-[#F7F9FB] dark:hover:bg-[#222830]/70 transition-colors"
                      >
                        {/* Период + subtle hover tooltip with full technical breakdown */}
                        <td className={`py-2.5 px-3 whitespace-nowrap ${cellBorder}`}>
                          <div className="inline-flex items-center gap-1.5">
                            <span className="font-mono tabular-nums text-[11px] text-[#8A94A0] dark:text-[#6E7782] w-5">
                              {num}
                            </span>
                            <span className="font-mono tabular-nums text-xs text-[#121417] dark:text-[#F3F5F7]">
                              {rowPeriodText}
                            </span>
                            <InfoTip
                              size="xs"
                              ariaLabel={`Подробности замера ${num}`}
                              content={
                                <div className="space-y-1">
                                  <div className="font-mono tabular-nums space-y-0.5">
                                    <div>УЗГ старт: {formatRuNum(entry.uzgStartM3, 0)} м³</div>
                                    <div>Поступило: {formatRuNum(metrics.receivedM3, 1)} м³</div>
                                    <div>На колонке: {formatDensityRu(entry.dispenserDensity)} кг/м³</div>
                                    <div>Реальная плотность: {formatDensityRu(metrics.realDensity)} кг/м³</div>
                                    {entry.appliedNewDensity !== null &&
                                      entry.appliedNewDensity !== undefined && (
                                        <div className="text-[#5BD46E]">
                                          Выставили после: {formatDensityRu(entry.appliedNewDensity)} кг/м³
                                        </div>
                                      )}
                                  </div>
                                  <div className="pt-1 border-t border-[#2F3640] text-[#CBD3DD]">
                                    Источник:{' '}
                                    {entry.realizationSource === 'shelf'
                                      ? 'Shelf'
                                      : entry.realizationSource === 'journal'
                                        ? 'Журнал'
                                        : 'Вручную'}
                                    {entry.createdBy ? ` · ${entry.createdBy}` : ''}
                                  </div>
                                  {entry.note && (
                                    <div className="text-[#CBD3DD]">Примечание: {entry.note}</div>
                                  )}
                                </div>
                              }
                            />
                          </div>
                        </td>

                        {/* УЗГ сейчас */}
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] ${cellBorder}`}
                        >
                          {formatRuNum(entry.uzgEndM3, 0)}
                        </td>

                        {/* Реализация */}
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums font-medium text-[#121417] dark:text-[#F3F5F7] ${cellBorder}`}
                        >
                          {formatRuNum(entry.soldM3, 1)}
                        </td>

                        {/* Разбаланс (% + status + м³) */}
                        <td
                          className={`py-2 px-3 text-right whitespace-nowrap ${getTrafficLightTdClasses(
                            metrics.trafficLight
                          )} ${cellBorder}`}
                        >
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {metrics.lowVolumeWarning && (
                              <span
                                title={`Малый объём (< ${densityControl.settings.minReliableVolumeM3} м³)`}
                              >
                                <AlertTriangle className="w-3 h-3 text-[#D97706] dark:text-[#F8C446]" />
                              </span>
                            )}
                            <span className="font-mono tabular-nums font-bold text-xs">
                              {formatLossPctRu(metrics.lossPct)}
                            </span>
                            <span className="text-[10px] font-medium opacity-90">
                              {trafficLightLabelRu(metrics.trafficLight)}
                            </span>
                          </div>
                          {metrics.imbalanceM3 !== null && (
                            <div className="text-[10px] font-mono tabular-nums opacity-80 leading-tight">
                              {metrics.imbalanceM3 > 0 ? '+' : ''}
                              {formatRuNum(metrics.imbalanceM3, 1)} м³
                            </div>
                          )}
                        </td>

                        {/* Поставить плотность */}
                        <td
                          className={`py-2 px-3 text-right whitespace-nowrap bg-[#FCFCFD] dark:bg-[#191D23] ${targetSep} ${cellBorder}`}
                        >
                          <div className="font-mono tabular-nums font-bold text-[13px] text-[#8A6D00] dark:text-[#E6C800] leading-tight">
                            {formatDensityRu(metrics.recommendedDensity)}
                          </div>
                          {entry.appliedNewDensity !== null &&
                            entry.appliedNewDensity !== undefined && (
                              <div className="text-[10px] font-mono tabular-nums text-[#186024] dark:text-[#5BD46E] inline-flex items-center gap-0.5 mt-0.5">
                                <ArrowRight className="w-2.5 h-2.5" />
                                {formatDensityRu(entry.appliedNewDensity)}
                              </div>
                            )}
                        </td>

                        {/* Actions */}
                        <td className="py-2 px-2 text-center whitespace-nowrap bg-[#FCFCFD] dark:bg-[#191D23]">
                          <div className="inline-flex items-center justify-center gap-0.5">
                            {metrics.recommendedDensity !== null &&
                              Math.abs(
                                metrics.recommendedDensity -
                                  densityControl.currentDispenserDensity
                              ) >= 0.001 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openDispenserChangeModal({
                                      density: metrics.recommendedDensity!,
                                      note: `По замеру №${num} (${isoToRuDate(entry.endIsoDate)} ${entry.endTime})`,
                                    })
                                  }
                                  title="Установить эту плотность на колонке"
                                  className="p-1.5 text-[#8A6D00] dark:text-[#E6C800] hover:bg-[#FAF0BE]/50 dark:hover:bg-[#322C13] rounded"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                              )}
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => openEditMeasurement(entry)}
                                title="Редактировать"
                                className="p-1.5 text-[#5B6470] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded hover:bg-[#ECEFF2] dark:hover:bg-[#2C323B]"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canManageDensity && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteMeasurement(entry.id)}
                                title="Удалить"
                                className="p-1.5 text-[#5B6470] hover:text-[#DC2626] dark:hover:text-[#F87171] rounded hover:bg-[#FEF2F2] dark:hover:bg-[#2E1619]"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>

              {/* Clean Summary Footer Row */}
              {measurementsSummary.count > 0 && (
                <tfoot>
                  <tr className="bg-[#F4F5F7] dark:bg-[#20252C] border-t-2 border-[#D4DAE1] dark:border-[#3A414B] font-semibold text-xs">
                    <td className={`py-2.5 px-3 text-left text-[#121417] dark:text-[#F3F5F7] ${cellBorder}`}>
                      <span className="inline-flex items-center gap-1">
                        <span>Итого ({measurementsSummary.count})</span>
                        <InfoTip
                          size="xs"
                          content={
                            <div className="font-mono tabular-nums space-y-0.5">
                              <div>
                                Поступило всего: {formatRuNum(measurementsSummary.totalReceivedM3, 1)} м³
                              </div>
                              <div>
                                Средняя на колонке:{' '}
                                {formatDensityRu(measurementsSummary.weightedDispenserDensity)} кг/м³
                              </div>
                              <div>
                                Средняя реальная:{' '}
                                {formatDensityRu(measurementsSummary.weightedRealDensity)} кг/м³
                              </div>
                            </div>
                          }
                        />
                      </span>
                    </td>
                    <td className={`py-2.5 px-3 text-right text-[#8A94A0] ${cellBorder}`}>—</td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] ${cellBorder}`}
                    >
                      {formatRuNum(measurementsSummary.totalSoldM3, 1)}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right whitespace-nowrap ${getTrafficLightTdClasses(
                        measurementsSummary.trafficLight
                      )} ${cellBorder}`}
                    >
                      <span className="font-mono tabular-nums font-bold">
                        {formatLossPctRu(measurementsSummary.totalLossPct)}
                      </span>{' '}
                      <span className="text-[10px] font-semibold">
                        {trafficLightLabelRu(measurementsSummary.trafficLight)}
                      </span>
                      <span className="ml-1.5 text-[10px] font-mono tabular-nums opacity-80">
                        ({measurementsSummary.totalImbalanceM3 > 0 ? '+' : ''}
                        {formatRuNum(measurementsSummary.totalImbalanceM3, 1)} м³)
                      </span>
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#8A6D00] dark:text-[#E6C800] ${targetSep} ${cellBorder}`}
                    >
                      {formatDensityRu(measurementsSummary.recommendedDensity)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          {/* Quiet Contextual Save Footer — only appears when user has filled in a draft */}
          {draftReady && (
            <div className="px-4 py-2.5 bg-[#F8F9FA] dark:bg-[#161A1F] border-t border-[#E4E8EE] dark:border-[#2C323B] flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
                <label className="inline-flex items-center gap-2 text-xs text-[#121417] dark:text-[#F3F5F7] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={applyNewDensityChecked}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setApplyNewDensityChecked(next);
                      if (
                        next &&
                        !appliedNewDensityStr &&
                        draftMetrics.recommendedDensity !== null
                      ) {
                        setAppliedNewDensityStr(
                          formatInputNum(draftMetrics.recommendedDensity, 3)
                        );
                      }
                    }}
                    className="rounded border-[#D4DAE1] dark:border-[#3A414B] accent-[#E6C800]"
                  />
                  Сразу обновить плотность на колонке
                </label>

                {applyNewDensityChecked && (
                  <div className="inline-flex items-center gap-1.5">
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder="0,655"
                      value={appliedNewDensityStr}
                      onChange={(e) => setAppliedNewDensityStr(e.target.value)}
                      className="w-24 h-7 px-2 text-xs font-mono tabular-nums bg-white dark:bg-[#121519] border border-[#E6C800] rounded text-[#121417] dark:text-[#F3F5F7]"
                    />
                    {draftMetrics.recommendedDensity !== null && (
                      <button
                        type="button"
                        onClick={() =>
                          setAppliedNewDensityStr(
                            formatInputNum(draftMetrics.recommendedDensity, 3)
                          )
                        }
                        className="text-[11px] font-medium text-[#8A6D00] dark:text-[#E6C800] hover:underline whitespace-nowrap"
                      >
                        = {formatDensityRu(draftMetrics.recommendedDensity)}
                      </button>
                    )}
                  </div>
                )}

                <input
                  type="text"
                  placeholder="Примечание (необязательно)"
                  value={noteStr}
                  onChange={(e) => setNoteStr(e.target.value)}
                  onKeyDown={handleRowKeyDown}
                  className="flex-1 min-w-[160px] max-w-xs h-7 px-2.5 text-xs bg-white dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded text-[#121417] dark:text-[#F3F5F7]"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 2: Clean Shift-by-Shift Table from Journal                       */}
      {/* ==================================================================== */}
      {subTab === 'shifts' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 bg-[#F8F9FA] dark:bg-[#161A1F] border-b border-[#D4DAE1] dark:border-[#3A414B] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  Смены из журнала ({filteredShiftRows.length})
                </span>
                <InfoTip content="Автоматический расчёт по закрытым сменам. Нажмите на значение в столбце «На колонке», чтобы задать плотность с выбранной смены." />
              </div>

              <button
                type="button"
                onClick={() => setHistoryExpanded((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] whitespace-nowrap shrink-0"
              >
                <History className="w-3.5 h-3.5" />
                История плотности ({densityControl.dispenserHistory.length})
              </button>
            </div>

            {historyExpanded && (
              <div className="px-4 py-3 bg-[#FCFCFD] dark:bg-[#14181D] border-b border-[#DDE2E8] dark:border-[#2E343E] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                    Смены уставки на колонке
                  </span>
                  <button
                    type="button"
                    onClick={() => openDispenserChangeModal()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] rounded whitespace-nowrap"
                  >
                    <Plus className="w-3 h-3" />
                    Добавить
                  </button>
                </div>
                {densityControl.dispenserHistory.length === 0 ? (
                  <div className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                    Переключений не было — действует базовая плотность{' '}
                    <span className="font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7]">
                      {formatDensityRu(densityControl.currentDispenserDensity)} кг/м³
                    </span>
                    .
                  </div>
                ) : (
                  <div className="divide-y divide-[#ECEFF2] dark:divide-[#262C34]">
                    {[...densityControl.dispenserHistory].reverse().slice(0, 10).map((item) => (
                      <div
                        key={item.id}
                        className="py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                          <span className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                            с {isoToRuDate(item.isoDate)} {item.timeHHMM}
                          </span>
                          <span className="font-mono tabular-nums font-bold text-[#8A6D00] dark:text-[#E6C800]">
                            {formatDensityRu(item.density)} кг/м³
                          </span>
                          {item.note && (
                            <span className="text-[#5B6470] dark:text-[#A7B0BA]">{item.note}</span>
                          )}
                          {item.createdBy && (
                            <span className="text-[#5B6470] dark:text-[#A7B0BA]">
                              · {item.createdBy}
                            </span>
                          )}
                        </div>
                        {canManageDensity && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteDispenserChange(item.id)}
                            className="p-1 text-[#5B6470] hover:text-[#DC2626] dark:hover:text-[#F87171] rounded"
                            title="Удалить запись"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {filteredShiftRows.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                За выбранный период нет смен с заполненными УЗГ и реализацией.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#D4DAE1] dark:border-[#3A414B] bg-[#F4F5F7] dark:bg-[#20252C] text-[11px] font-semibold text-[#3E4652] dark:text-[#C5CDD8]">
                      <th className={`py-2.5 px-3 text-left whitespace-nowrap ${cellBorder}`}>
                        Смена
                      </th>
                      <th className={`py-2.5 px-3 text-right whitespace-nowrap ${cellBorder}`}>
                        <span className="inline-flex items-center justify-end gap-1">
                          <span>Поступило, м³</span>
                          <InfoTip
                            size="xs"
                            content="Объём газа по счётчику УЗГ за смену."
                          />
                        </span>
                      </th>
                      <th className={`py-2.5 px-3 text-right whitespace-nowrap ${cellBorder}`}>
                        Реализация, м³
                      </th>
                      <th className={`py-2.5 px-3 text-right whitespace-nowrap ${cellBorder}`}>
                        <span className="inline-flex items-center justify-end gap-1">
                          <span>На колонке</span>
                          <InfoTip
                            size="xs"
                            content="Установленная плотность на колонке. Нажмите на значение в строке, чтобы зафиксировать изменение начиная с этой смены."
                          />
                        </span>
                      </th>
                      <th className={`py-2.5 px-3 text-right whitespace-nowrap ${cellBorder}`}>
                        Разбаланс
                      </th>
                      <th
                        className={`py-2.5 px-3 text-right whitespace-nowrap bg-[#FAF6DD] dark:bg-[#2A2613] text-[#6B5400] dark:text-[#F0D55A] ${targetSep}`}
                      >
                        <span className="inline-flex items-center justify-end gap-1">
                          <span>Поставить плотность</span>
                          <InfoTip size="xs" content={recommendedDensityTooltip} />
                        </span>
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-[#E4E8EE] dark:divide-[#2C323B]">
                    {[...filteredShiftRows].reverse().map((sr) => {
                      const canSetForShift =
                        canManageDensity ||
                        isShiftEditableByOperatorClient(sr.isoDate, 'day', operatorWindow);
                      return (
                        <tr
                          key={sr.shiftId}
                          className="hover:bg-[#F7F9FB] dark:hover:bg-[#222830]/70 transition-colors"
                        >
                          <td className={`py-2.5 px-3 whitespace-nowrap ${cellBorder}`}>
                            <div className="inline-flex items-center gap-1.5">
                              <span className="font-mono tabular-nums font-medium text-[#121417] dark:text-[#F3F5F7]">
                                {sr.dateRu} · {sr.shiftLabel}
                              </span>
                              <InfoTip
                                size="xs"
                                content={
                                  <div className="font-mono tabular-nums space-y-0.5">
                                    {sr.machinist && (
                                      <div className="font-sans text-[#CBD3DD]">
                                        Машинист: {sr.machinist}
                                      </div>
                                    )}
                                    <div>
                                      УЗГ:{' '}
                                      {sr.uzgStartM3 !== null
                                        ? formatRuNum(sr.uzgStartM3, 0)
                                        : '—'}{' '}
                                      →{' '}
                                      {sr.uzgEndM3 !== null ? formatRuNum(sr.uzgEndM3, 0) : '—'}
                                    </div>
                                    <div>
                                      Реальная плотность: {formatDensityRu(sr.metrics.realDensity)}{' '}
                                      кг/м³
                                    </div>
                                  </div>
                                }
                              />
                            </div>
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] ${cellBorder}`}
                          >
                            {formatRuNum(sr.metrics.receivedM3, 1)}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono tabular-nums font-medium text-[#121417] dark:text-[#F3F5F7] ${cellBorder}`}
                          >
                            {formatRuNum(sr.soldM3, 1)}
                          </td>
                          <td className={`py-2.5 px-3 text-right whitespace-nowrap ${cellBorder}`}>
                            {canSetForShift ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openDispenserChangeModal({
                                    isoDate: sr.isoDate,
                                    timeHHMM: sr.shiftStartTime,
                                    density: sr.dispenserDensity,
                                    note: `Смена ${sr.dateRu} (${shiftKindLabel(sr.shiftKind)})`,
                                  })
                                }
                                title="Задать плотность на колонке с этой смены"
                                className="font-mono tabular-nums font-medium text-[#121417] dark:text-[#F3F5F7] underline decoration-dotted underline-offset-4 hover:text-[#8A6D00] dark:hover:text-[#E6C800]"
                              >
                                {formatDensityRu(sr.dispenserDensity)}
                              </button>
                            ) : (
                              <span className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                                {formatDensityRu(sr.dispenserDensity)}
                              </span>
                            )}
                          </td>
                          <td
                            className={`py-2 px-3 text-right whitespace-nowrap ${getTrafficLightTdClasses(
                              sr.metrics.trafficLight
                            )} ${cellBorder}`}
                          >
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <span className="font-mono tabular-nums font-bold text-xs">
                                {formatLossPctRu(sr.metrics.lossPct)}
                              </span>
                              <span className="text-[10px] font-medium opacity-90">
                                {trafficLightLabelRu(sr.metrics.trafficLight)}
                              </span>
                            </div>
                            {sr.metrics.imbalanceM3 !== null && (
                              <div className="text-[10px] font-mono tabular-nums opacity-80 leading-tight">
                                {sr.metrics.imbalanceM3 > 0 ? '+' : ''}
                                {formatRuNum(sr.metrics.imbalanceM3, 1)} м³
                              </div>
                            )}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[13px] text-[#8A6D00] dark:text-[#E6C800] bg-[#FCFCFD] dark:bg-[#191D23] ${targetSep}`}
                          >
                            {formatDensityRu(sr.metrics.recommendedDensity)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>

                  {shiftsSummary.count > 0 && (
                    <tfoot>
                      <tr className="bg-[#F4F5F7] dark:bg-[#20252C] border-t-2 border-[#D4DAE1] dark:border-[#3A414B] font-semibold">
                        <td className={`py-2.5 px-3 text-left text-[#121417] dark:text-[#F3F5F7] ${cellBorder}`}>
                          <span className="inline-flex items-center gap-1">
                            <span>Итого ({shiftsSummary.count})</span>
                            <InfoTip
                              size="xs"
                              content={`Средняя реальная плотность: ${formatDensityRu(
                                shiftsSummary.weightedRealDensity
                              )} кг/м³`}
                            />
                          </span>
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] ${cellBorder}`}
                        >
                          {formatRuNum(shiftsSummary.totalReceivedM3, 1)}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] ${cellBorder}`}
                        >
                          {formatRuNum(shiftsSummary.totalSoldM3, 1)}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] ${cellBorder}`}
                        >
                          {formatDensityRu(shiftsSummary.weightedDispenserDensity)}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right whitespace-nowrap ${getTrafficLightTdClasses(
                            shiftsSummary.trafficLight
                          )} ${cellBorder}`}
                        >
                          <span className="font-mono tabular-nums font-bold">
                            {formatLossPctRu(shiftsSummary.totalLossPct)}
                          </span>{' '}
                          <span className="text-[10px] font-semibold">
                            {trafficLightLabelRu(shiftsSummary.trafficLight)}
                          </span>
                          <span className="ml-1.5 text-[10px] font-mono tabular-nums opacity-80">
                            ({shiftsSummary.totalImbalanceM3 > 0 ? '+' : ''}
                            {formatRuNum(shiftsSummary.totalImbalanceM3, 1)} м³)
                          </span>
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#8A6D00] dark:text-[#E6C800] ${targetSep}`}
                        >
                          {formatDensityRu(shiftsSummary.recommendedDensity)}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}
          </div>

          {/* Compact Dual Recharts Visualization */}
          {shiftChartData.length >= 2 && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              <div className="lg:col-span-2 bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                      Динамика плотности (кг/м³)
                    </h3>
                    <InfoTip
                      size="xs"
                      content="Сравнение реальной плотности, уставки на колонке и рекомендуемой плотности по сменам."
                    />
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-0.5 bg-[#E6C800] inline-block" />
                      Реальная
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-0.5 bg-[#3B82F6] inline-block" />
                      Колонка
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-0.5 bg-[#258035] dark:bg-[#5BD46E] inline-block" />
                      Поставить
                    </span>
                  </div>
                </div>
                <div className="h-[210px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={shiftChartData}
                      margin={{ top: 8, right: 12, left: -12, bottom: 4 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke={isDark ? '#2C323B' : '#ECEFF2'}
                      />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: isDark ? '#A7B0BA' : '#5B6470' }}
                        interval="preserveStartEnd"
                      />
                      <YAxis
                        domain={['auto', 'auto']}
                        tick={{ fontSize: 11, fill: isDark ? '#A7B0BA' : '#5B6470' }}
                        tickFormatter={(v: number) => v.toFixed(3).replace('.', ',')}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: isDark ? '#1B1F24' : '#FFFFFF',
                          borderColor: isDark ? '#3A414B' : '#D4DAE1',
                          borderRadius: '8px',
                          fontSize: '12px',
                        }}
                        labelFormatter={(_label, payload) =>
                          payload?.[0]?.payload?.fullLabel || _label
                        }
                        formatter={(val: unknown, name?: string | number) => {
                          const num = typeof val === 'number' ? val : Number(val);
                          const key = name !== undefined ? String(name) : '';
                          const labelMap: Record<string, string> = {
                            realDensity: 'Реальная',
                            dispenserDensity: 'На колонке',
                            recommendedDensity: 'Поставить',
                          };
                          return [
                            Number.isFinite(num) ? `${formatDensityRu(num)} кг/м³` : '—',
                            labelMap[key] || key,
                          ];
                        }}
                      />
                      <Line
                        type="monotone"
                        dataKey="realDensity"
                        stroke="#E6C800"
                        strokeWidth={2.5}
                        dot={{ r: 2.5 }}
                        connectNulls
                      />
                      <Line
                        type="stepAfter"
                        dataKey="dispenserDensity"
                        stroke="#3B82F6"
                        strokeWidth={2}
                        dot={false}
                        connectNulls
                      />
                      <Line
                        type="monotone"
                        dataKey="recommendedDensity"
                        stroke={isDark ? '#5BD46E' : '#258035'}
                        strokeWidth={1.75}
                        strokeDasharray="4 3"
                        dot={false}
                        connectNulls
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4">
                <div className="flex items-center gap-1.5 mb-3">
                  <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                    Разбаланс по сменам (%)
                  </h3>
                  <InfoTip
                    size="xs"
                    content="Зелёная полоса обозначает целевой коридор нормы разбаланса."
                  />
                </div>
                <div className="h-[210px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={shiftChartData}
                      margin={{ top: 8, right: 8, left: -16, bottom: 4 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke={isDark ? '#2C323B' : '#ECEFF2'}
                      />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 10, fill: isDark ? '#A7B0BA' : '#5B6470' }}
                        interval="preserveStartEnd"
                      />
                      <YAxis
                        tick={{ fontSize: 11, fill: isDark ? '#A7B0BA' : '#5B6470' }}
                        tickFormatter={(v: number) => `${v}%`}
                      />
                      <ReferenceArea
                        y1={Math.min(
                          densityControl.settings.greenMinPct,
                          densityControl.settings.greenMaxPct
                        )}
                        y2={Math.max(
                          densityControl.settings.greenMinPct,
                          densityControl.settings.greenMaxPct
                        )}
                        fill={isDark ? '#5BD46E' : '#258035'}
                        fillOpacity={0.14}
                      />
                      <ReferenceLine y={0} stroke={isDark ? '#4B5563' : '#94A3B8'} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: isDark ? '#1B1F24' : '#FFFFFF',
                          borderColor: isDark ? '#3A414B' : '#D4DAE1',
                          borderRadius: '8px',
                          fontSize: '12px',
                        }}
                        labelFormatter={(_label, payload) =>
                          payload?.[0]?.payload?.fullLabel || _label
                        }
                        formatter={(val: unknown) => {
                          const num = typeof val === 'number' ? val : Number(val);
                          return [
                            Number.isFinite(num) ? formatLossPctRu(num) : '—',
                            'Разбаланс',
                          ];
                        }}
                      />
                      <Bar dataKey="lossPct" radius={[3, 3, 0, 0]}>
                        {shiftChartData.map((item) => (
                          <Cell
                            key={item.key}
                            fill={getTrafficLightBarColor(item.trafficLight, isDark)}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal: Record Dispenser Density Change */}
      {dispenserModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Смена плотности на колонке"
        >
          <form
            onSubmit={(e) => void handleSaveDispenserChange(e)}
            className="w-full max-w-md bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                Плотность на колонке
              </h3>
              <button
                type="button"
                onClick={() => setDispenserModalOpen(false)}
                className="p-1 text-[#5B6470] hover:text-[#121417] dark:hover:text-[#F3F5F7]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  Дата
                </label>
                <input
                  type="date"
                  value={dcDate}
                  onChange={(e) => setDcDate(e.target.value)}
                  className="w-full h-9 px-2.5 text-xs font-mono bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  Время
                </label>
                <input
                  type="time"
                  value={dcTime}
                  onChange={(e) => setDcTime(e.target.value)}
                  className="w-full h-9 px-2.5 text-xs font-mono bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                Новая плотность, кг/м³
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={dcDensityStr}
                onChange={(e) => setDcDensityStr(e.target.value)}
                placeholder="0,675"
                className="w-full h-9 px-2.5 text-sm font-mono tabular-nums bg-white dark:bg-[#121519] border-2 border-[#E6C800]/70 rounded-md text-[#121417] dark:text-[#F3F5F7]"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                Примечание (необязательно)
              </label>
              <input
                type="text"
                value={dcNote}
                onChange={(e) => setDcNote(e.target.value)}
                placeholder="Комментарий"
                className="w-full h-9 px-2.5 text-xs bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#ECEFF2] dark:border-[#2C323B]">
              <button
                type="button"
                onClick={() => setDispenserModalOpen(false)}
                className="px-3 py-1.5 text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA]"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={savingDc}
                className="px-4 py-1.5 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] disabled:opacity-50 rounded-md"
              >
                {savingDc ? 'Сохранение...' : 'Сохранить'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Edit Existing Measurement */}
      {editingEntry && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Редактировать замер"
        >
          <form
            onSubmit={(e) => void handleSaveEditMeasurement(e)}
            className="w-full max-w-lg bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                Редактировать замер
              </h3>
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="p-1 text-[#5B6470] hover:text-[#121417] dark:hover:text-[#F3F5F7]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  Начало
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="date"
                    value={editStartDate}
                    onChange={(e) => setEditStartDate(e.target.value)}
                    className="min-w-0 flex-1 h-9 px-2 text-xs font-mono bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                    required
                  />
                  <input
                    type="time"
                    value={editStartTime}
                    onChange={(e) => setEditStartTime(e.target.value)}
                    className="w-[82px] h-9 px-2 text-xs font-mono bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                    required
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  Конец
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="date"
                    value={editEndDate}
                    onChange={(e) => setEditEndDate(e.target.value)}
                    className="min-w-0 flex-1 h-9 px-2 text-xs font-mono bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                    required
                  />
                  <input
                    type="time"
                    value={editEndTime}
                    onChange={(e) => setEditEndTime(e.target.value)}
                    className="w-[82px] h-9 px-2 text-xs font-mono bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                    required
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  УЗГ старт, м³
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={editUzgStart}
                  onChange={(e) => setEditUzgStart(e.target.value)}
                  className="w-full h-9 px-2.5 text-sm font-mono tabular-nums bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  УЗГ конец, м³
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={editUzgEnd}
                  onChange={(e) => setEditUzgEnd(e.target.value)}
                  className="w-full h-9 px-2.5 text-sm font-mono tabular-nums bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  Реализация, м³
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={editSold}
                  onChange={(e) => setEditSold(e.target.value)}
                  className="w-full h-9 px-2.5 text-sm font-mono tabular-nums bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  На колонке
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={editDispenserDens}
                  onChange={(e) => setEditDispenserDens(e.target.value)}
                  className="w-full h-9 px-2.5 text-sm font-mono tabular-nums bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  Выставили после
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="—"
                  value={editAppliedNew}
                  onChange={(e) => setEditAppliedNew(e.target.value)}
                  className="w-full h-9 px-2.5 text-sm font-mono tabular-nums bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                Примечание
              </label>
              <input
                type="text"
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                className="w-full h-9 px-2.5 text-xs bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#ECEFF2] dark:border-[#2C323B]">
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="px-3 py-1.5 text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA]"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="px-4 py-1.5 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] disabled:opacity-50 rounded-md"
              >
                {savingEdit ? 'Сохранение...' : 'Сохранить'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
