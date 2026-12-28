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
  Check,
  Clock,
  Download,
  Edit3,
  History,
  Info,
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
  recordDispenserDensityChangeOnServer,
  updateDensityMeasurementOnServer,
  updateDensitySettingsOnServer,
} from '../storageClient';
import { UserRole } from '../../../lib/authClient';
import { useTheme } from '../../../lib/theme';
import { HeaderPortal } from '../../../lib/headerPortal';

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

/**
 * Full-cell conditional formatting colors for "% потерь" (refined Excel traffic light).
 */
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
  return 'bg-[#FFFDF0] dark:bg-[#232012] text-[#8A94A0] dark:text-[#6E7782]';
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

  // Latest headline metrics
  const latestReference = useMemo(() => {
    if (lastMeasurement && lastShiftRow) {
      const mKey = `${lastMeasurement.entry.endIsoDate}T${lastMeasurement.entry.endTime}`;
      const sKey = `${lastShiftRow.isoDate}T${lastShiftRow.shiftStartTime}`;
      if (mKey >= sKey) {
        return {
          label: `замер ${isoToRuDate(lastMeasurement.entry.endIsoDate)} ${lastMeasurement.entry.endTime}`,
          metrics: lastMeasurement.metrics,
        };
      }
    }
    if (lastMeasurement) {
      return {
        label: `замер ${isoToRuDate(lastMeasurement.entry.endIsoDate)} ${lastMeasurement.entry.endTime}`,
        metrics: lastMeasurement.metrics,
      };
    }
    if (lastShiftRow) {
      return {
        label: `смена ${lastShiftRow.dateRu} (${lastShiftRow.shiftLabel})`,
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
      } else if (mode === 'prev_measurement' && lastMeasurement) {
        const prev = lastMeasurement.entry;
        const nextStartTime = addOneMinute(prev.endTime, prev.endTime);
        const rolledDay = prev.endTime === '23:59';
        setStartIsoDate(rolledDay ? addDaysIso(prev.endIsoDate, 1) : prev.endIsoDate);
        setStartTime(nextStartTime);
        setUzgStartStr(String(prev.uzgEndM3));
        const nextDens = prev.appliedNewDensity ?? densityControl.currentDispenserDensity;
        setDispenserDensityStr(formatInputNum(nextDens, 3));
      } else {
        setDispenserDensityStr(formatInputNum(densityControl.currentDispenserDensity, 3));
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

  const uzgStartMissing = parsedDraft.uzgStart === null;
  const uzgStartHint = useMemo(() => {
    if (intervalMode === 'prev_measurement' && lastMeasurement) {
      return `= кон. №${measurementRows.length}`;
    }
    if (intervalMode === 'shift_start' && activeShiftCtx.uzgSourceLabel) {
      return activeShiftCtx.uzgSourceLabel;
    }
    if (uzgStartMissing) {
      return 'внести при 1-м замере';
    }
    return '';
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
    if (!startIsoDate || !startTime || !endIsoDate || !endTime) {
      onNotify('err', 'Укажите даты и время начала и конца замера.');
      return;
    }
    setShelfLoading(true);
    try {
      const res = await fetchDensityShelfTotalFromServer({
        dateBegin: startIsoDate,
        timeBegin: startTime,
        dateEnd: endIsoDate,
        timeEnd: endTime,
      });
      setShelfBreakdown(res);
      setSoldStr(res.totalSoldM3 > 0 ? String(res.totalSoldM3) : '');
      setRealizationSource('shelf');
      if (res.totalSoldM3 <= 0) {
        onNotify(
          'err',
          `За интервал ${isoToRuDate(startIsoDate)} ${startTime}–${isoToRuDate(endIsoDate)} ${endTime} в Shelf реализация равна 0 м³.`
        );
      } else {
        onNotify(
          'ok',
          `Реализация из Shelf подтянута: ${formatRuNum(res.totalSoldM3, 2)} м³ (все виды оплаты${
            res.returnsM3 > 0 ? `, за вычетом возвратов ${formatRuNum(res.returnsM3, 2)} м³` : ''
          }).`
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
  }, [endIsoDate, endTime, onNotify, shelfConfigured, startIsoDate, startTime]);

  const handleSaveMeasurement = useCallback(
    async (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      const { uzgStart, uzgEnd, sold, dens } = parsedDraft;
      if (uzgStart === null || uzgEnd === null || uzgEnd <= uzgStart) {
        onNotify('err', 'Конечное показание УЗГ должно быть больше начального.');
        return;
      }
      if (sold === null || sold <= 0) {
        onNotify('err', 'Введите реализацию по кассе или нажмите «Shelf».');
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
          onNotify('err', 'Укажите корректную новую плотность на колонке (0,300–1,500 кг/м³).');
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
              ? `Замер записан. Новая плотность на колонке (${formatDensityRu(appliedNew)}) сохранена.`
              : 'Замер плотности записан в таблицу.'
          );
          setUzgEndStr('');
          setSoldStr('');
          setShelfBreakdown(null);
          setApplyNewDensityChecked(false);
          setAppliedNewDensityStr('');
          setNoteStr('');
          setRealizationSource('manual');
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
  // Inline Edit Measurement Modal State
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
        onNotify('ok', 'Замер плотности обновлён.');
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
      onNotify('ok', 'Замер плотности удалён.');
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
      onNotify('err', 'Нижняя граница зелёного коридора должна быть не больше верхней.');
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
        onNotify('ok', 'Параметры контроля плотности сохранены.');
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
    return (
      entry.endIsoDate === operatorWindow.todayIso ||
      entry.endIsoDate === operatorWindow.yesterdayIso
    );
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

  // Shared spreadsheet border/zone classes for crisp Excel-inspired aesthetic
  const cellBorder = 'border-r border-[#DDE2E8] dark:border-[#2E343E]';
  const calcHeaderBg = 'bg-[#FAF0BE] dark:bg-[#322C13] text-[#5C4900] dark:text-[#F0D55A]';
  const calcCellBg = 'bg-[#FFFDF0] dark:bg-[#232012]';
  const targetSep = 'border-l-[3px] border-l-[#C5CDD8] dark:border-l-[#454E5C]';

  const handleRowKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (draftReady && !savingMeasurement) {
        void handleSaveMeasurement();
      }
    }
  };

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
              Лист замеров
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
              Сменный контроль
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
            onClick={() => openDispenserChangeModal()}
            className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] text-[#121417] dark:text-[#F3F5F7] hover:border-[#E6C800] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <History className="w-3.5 h-3.5 text-[#9A7B00] dark:text-[#E6C800]" />
            Сменить плотность
          </button>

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
                  : 'bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] text-[#121417] dark:text-[#F3F5F7] hover:border-[#E6C800]'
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                Настройки расчёта и светофора плотности
              </h3>
              <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                Доступно только начальнику и администратору · Операторы эти настройки не видят
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSettingsOpen(false)}
              className="p-1.5 text-[#5B6470] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded-md"
              aria-label="Закрыть параметры"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                Целевой коэффициент
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={cfgTargetCoeff}
                onChange={(e) => setCfgTargetCoeff(e.target.value)}
                className="w-full h-9 px-2.5 text-sm font-mono tabular-nums bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
              />
              <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] mt-1">
                Цель по потерям:{' '}
                <span className="font-mono tabular-nums font-medium">
                  {targetCoeffImpliedPct !== null ? formatLossPctRu(targetCoeffImpliedPct) : '—'}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                Норма (зелёный), от %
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
                Норма (зелёный), до %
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
                Жёлтая зона, ±% от нормы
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
                Надёжный объём, м³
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
              Выровнять зелёный коридор ±1,0% вокруг цели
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
                Сохранить параметры
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Compact Single-Strip Operational Status Bar (zero nested cards, zero pills) */}
      <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#E5E9EF] dark:divide-[#2C323B]">
        <div className="px-4 py-3 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
              Плотность на колонке
            </div>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span className="text-lg font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                {formatDensityRu(densityControl.currentDispenserDensity)}
              </span>
              <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">кг/м³</span>
            </div>
            <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] truncate">
              {latestDispenserChange
                ? `с ${isoToRuDate(latestDispenserChange.isoDate)} ${latestDispenserChange.timeHHMM}`
                : 'базовая уставка'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => openDispenserChangeModal()}
            className="text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] underline decoration-dotted underline-offset-4 whitespace-nowrap shrink-0"
          >
            Изм.
          </button>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
            Плотность реальная
          </div>
          <div className="mt-0.5 flex items-baseline gap-1.5">
            <span className="text-lg font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
              {formatDensityRu(latestReference?.metrics.realDensity)}
            </span>
            <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">кг/м³</span>
          </div>
          <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] truncate">
            {latestReference ? latestReference.label : 'нет расчётов'}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
            % потерь · Разбаланс
          </div>
          <div className="mt-0.5 flex items-baseline gap-2">
            <span
              className={`text-lg font-bold font-mono tabular-nums ${getTrafficLightTextClasses(
                latestReference?.metrics.trafficLight ?? 'neutral'
              )}`}
            >
              {formatLossPctRu(latestReference?.metrics.lossPct)}
            </span>
            <span
              className={`text-xs font-semibold ${getTrafficLightTextClasses(
                latestReference?.metrics.trafficLight ?? 'neutral'
              )}`}
            >
              {trafficLightLabelRu(latestReference?.metrics.trafficLight ?? 'neutral')}
            </span>
          </div>
          <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] font-mono tabular-nums">
            {latestReference?.metrics.imbalanceM3 !== null &&
            latestReference?.metrics.imbalanceM3 !== undefined
              ? `${formatRuNum(latestReference.metrics.imbalanceM3, 1)} м³`
              : '—'}
          </div>
        </div>

        <div className="px-4 py-3 flex items-center justify-between gap-2 bg-[#FFFDF2] dark:bg-[#232012]/60 rounded-b-lg lg:rounded-b-none lg:rounded-r-lg">
          <div className="min-w-0">
            <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
              На компе реализации
            </div>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span className="text-lg font-bold font-mono tabular-nums text-[#8A6D00] dark:text-[#E6C800]">
                {formatDensityRu(latestReference?.metrics.recommendedDensity)}
              </span>
              <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">кг/м³</span>
            </div>
            <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] font-mono tabular-nums truncate">
              {latestReference?.metrics.recommendedDensity !== null &&
              latestReference?.metrics.recommendedDensity !== undefined
                ? (() => {
                    const diff =
                      latestReference.metrics.recommendedDensity -
                      densityControl.currentDispenserDensity;
                    const sign = diff > 0 ? '+' : '';
                    return Math.abs(diff) < 0.001
                      ? 'совпадает с колонкой'
                      : `поправка ${sign}${diff.toFixed(3).replace('.', ',')}`;
                  })()
                : 'выполните замер'}
            </div>
          </div>
          {latestReference?.metrics.recommendedDensity !== null &&
            latestReference?.metrics.recommendedDensity !== undefined &&
            Math.abs(
              latestReference.metrics.recommendedDensity -
                densityControl.currentDispenserDensity
            ) >= 0.001 && (
              <button
                type="button"
                onClick={() =>
                  openDispenserChangeModal({
                    density: latestReference.metrics.recommendedDensity!,
                    note: `Применена рекомендация (${latestReference.label})`,
                  })
                }
                className="px-2.5 py-1.5 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] rounded-md whitespace-nowrap shrink-0 transition-colors"
              >
                Применить
              </button>
            )}
        </div>
      </div>

      {/* ==================================================================== */}
      {/* TAB 1: Excel-Style Interactive Density Control Worksheet             */}
      {/* ==================================================================== */}
      {subTab === 'measurements' && (
        <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
          {/* Worksheet Top Control Strip — Mode + Interval + Context */}
          <div className="px-4 py-3 bg-[#F8F9FA] dark:bg-[#161A1F] border-b border-[#D4DAE1] dark:border-[#3A414B] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  Отсчёт нового замера:
                </span>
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
                    Цепочка от прошлого УЗГ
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
                    Произвольный
                  </button>
                </div>
              </div>

              {/* Compact Interval Picker for Shelf Sync */}
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-[#5B6470] dark:text-[#A7B0BA]">Интервал Shelf:</span>
                <input
                  type="date"
                  aria-label="Дата начала замера"
                  value={startIsoDate}
                  onChange={(e) => setStartIsoDate(e.target.value)}
                  className="h-7 px-1.5 text-xs font-mono bg-white dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded text-[#121417] dark:text-[#F3F5F7]"
                />
                <input
                  type="time"
                  aria-label="Время начала замера"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="h-7 px-1.5 text-xs font-mono bg-white dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded text-[#121417] dark:text-[#F3F5F7]"
                />
                <span className="text-[#8A94A0]">→</span>
                <input
                  type="date"
                  aria-label="Дата конца замера"
                  value={endIsoDate}
                  onChange={(e) => setEndIsoDate(e.target.value)}
                  className="h-7 px-1.5 text-xs font-mono bg-white dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded text-[#121417] dark:text-[#F3F5F7]"
                />
                <input
                  type="time"
                  aria-label="Время конца замера"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="h-7 px-1.5 text-xs font-mono bg-white dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded text-[#121417] dark:text-[#F3F5F7]"
                />
                <button
                  type="button"
                  onClick={() => {
                    const now = getCurrentLocalDateTime();
                    setEndIsoDate(now.isoDate);
                    setEndTime(now.timeHHMM);
                  }}
                  title="Установить текущее время снятия УЗГ"
                  className="inline-flex items-center gap-1 h-7 px-2 text-[11px] font-medium text-[#8A6D00] dark:text-[#E6C800] hover:bg-[#FAF0BE]/40 dark:hover:bg-[#322C13]/60 rounded transition-colors whitespace-nowrap shrink-0"
                >
                  <Clock className="w-3 h-3" />
                  Сейчас
                </button>
              </div>
            </div>

            {/* Quiet Guidance Line (replaces Excel's harsh red "ячейку К4 вносить при первом замере") */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                {uzgStartMissing ? (
                  <span className="inline-flex items-center gap-1.5 text-[#B41C1C] dark:text-[#FA7E7E] font-medium">
                    <Info className="w-3.5 h-3.5 shrink-0" />
                    При первом замере внесите начальное показание УЗГ вручную — далее оно подставится автоматически
                  </span>
                ) : intervalMode === 'shift_start' ? (
                  <span>
                    Смена:{' '}
                    <strong className="text-[#121417] dark:text-[#F3F5F7] font-medium">
                      {activeShiftCtx.shiftLabelRu}
                    </strong>{' '}
                    · Начальный УЗГ подтянут из журнала ({activeShiftCtx.uzgSourceLabel || 'журнал'})
                  </span>
                ) : intervalMode === 'prev_measurement' && lastMeasurement ? (
                  <span>
                    Цепочка активна · Начальный УЗГ взят из конечного УЗГ замера №
                    {measurementRows.length} (как формула переноса в Excel)
                  </span>
                ) : (
                  <span>Произвольный интервал · Введите начальный и конечный УЗГ в рабочей строке ниже</span>
                )}
              </div>

              <div className="flex items-center gap-2 whitespace-nowrap">
                <span>Светофор:</span>
                <span className="font-medium text-[#186024] dark:text-[#5BD46E]">Норма</span>
                <span aria-hidden="true">/</span>
                <span className="font-medium text-[#8A5A00] dark:text-[#F8C446]">Внимание</span>
                <span aria-hidden="true">/</span>
                <span className="font-medium text-[#B41C1C] dark:text-[#FA7E7E]">Коррекция</span>
              </div>
            </div>

            {/* Shelf Breakdown Strip (when pulled) */}
            {shelfBreakdown && (
              <div className="text-xs text-[#5B6470] dark:text-[#A7B0BA] flex flex-wrap items-center gap-x-3 gap-y-1 bg-white dark:bg-[#1B1F24] border border-[#DDE2E8] dark:border-[#2E343E] rounded px-3 py-1.5">
                <span className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  Shelf ({formatRuNum(shelfBreakdown.totalSoldM3, 2)} м³):
                </span>
                <span className="font-mono tabular-nums">
                  Нал: {formatRuNum(shelfBreakdown.breakdown.cash, 2)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Банк: {formatRuNum(shelfBreakdown.breakdown.bank, 2)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Топ.карта: {formatRuNum(shelfBreakdown.breakdown.fuelCard, 2)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Ведомость: {formatRuNum(shelfBreakdown.breakdown.statement, 2)}
                </span>
                {shelfBreakdown.breakdown.other > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      Прочее: {formatRuNum(shelfBreakdown.breakdown.other, 2)}
                    </span>
                  </>
                )}
                {shelfBreakdown.returnsM3 > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-[#B41C1C] dark:text-[#FA7E7E]">
                      Возвраты: −{formatRuNum(shelfBreakdown.returnsM3, 2)} м³
                    </span>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Unified Excel-Inspired Spreadsheet Grid */}
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                {/* Row 1: 3-Zone Group Headers mirroring Excel G–L | M–R (yellow) | T (separated) */}
                <tr className="border-b border-[#D4DAE1] dark:border-[#3A414B] text-[11px] font-semibold">
                  <th
                    colSpan={5}
                    className={`py-1.5 px-3 text-left bg-[#F4F5F7] dark:bg-[#21262D] text-[#5B6470] dark:text-[#A7B0BA] ${cellBorder}`}
                  >
                    Входные данные (касса, колонка, счётчик УЗГ)
                  </th>
                  <th
                    colSpan={4}
                    className={`py-1.5 px-3 text-center ${calcHeaderBg}`}
                  >
                    Авторасчёт баланса и реальной плотности
                  </th>
                  <th
                    colSpan={2}
                    className={`py-1.5 px-3 text-center bg-[#ECEFF2] dark:bg-[#1E232A] text-[#121417] dark:text-[#F3F5F7] ${targetSep}`}
                  >
                    Уставка на компьютер
                  </th>
                </tr>

                {/* Row 2: Exact Familiar Excel Column Titles */}
                <tr className="border-b-2 border-[#C5CDD8] dark:border-[#3F4856] text-[11px] leading-tight">
                  <th
                    className={`py-2.5 px-2.5 text-left font-semibold bg-[#F8F9FA] dark:bg-[#1E232A] text-[#3E4652] dark:text-[#C5CDD8] min-w-[144px] ${cellBorder}`}
                  >
                    № · Период
                  </th>
                  <th
                    className={`py-2.5 px-2.5 text-right font-semibold bg-[#F8F9FA] dark:bg-[#1E232A] text-[#121417] dark:text-[#F3F5F7] min-w-[152px] ${cellBorder}`}
                  >
                    Реализация
                    <div className="text-[10px] font-normal text-[#5B6470] dark:text-[#8E98A4]">
                      по кассе, м³
                    </div>
                  </th>
                  <th
                    className={`py-2.5 px-2.5 text-right font-semibold bg-[#F8F9FA] dark:bg-[#1E232A] text-[#121417] dark:text-[#F3F5F7] min-w-[92px] ${cellBorder}`}
                  >
                    Плотность
                    <div className="text-[10px] font-normal text-[#5B6470] dark:text-[#8E98A4]">
                      на колонке
                    </div>
                  </th>
                  <th
                    className={`py-2.5 px-2.5 text-right font-semibold bg-[#F8F9FA] dark:bg-[#1E232A] text-[#121417] dark:text-[#F3F5F7] min-w-[112px] ${cellBorder}`}
                  >
                    УЗГ начало
                    <div className="text-[10px] font-normal text-[#5B6470] dark:text-[#8E98A4]">
                      счётчик, м³
                    </div>
                  </th>
                  <th
                    className={`py-2.5 px-2.5 text-right font-semibold bg-[#F8F9FA] dark:bg-[#1E232A] text-[#121417] dark:text-[#F3F5F7] min-w-[118px] ${cellBorder}`}
                  >
                    УЗГ конец
                    <div className="text-[10px] font-normal text-[#5B6470] dark:text-[#8E98A4]">
                      текущий, м³
                    </div>
                  </th>
                  <th
                    className={`py-2.5 px-2.5 text-right font-semibold ${calcHeaderBg} min-w-[92px] ${cellBorder}`}
                  >
                    Поступило
                    <div className="text-[10px] font-normal opacity-80">м³</div>
                  </th>
                  <th
                    className={`py-2.5 px-2.5 text-right font-semibold ${calcHeaderBg} min-w-[92px] ${cellBorder}`}
                  >
                    Плотность
                    <div className="text-[10px] font-normal opacity-80">реальная</div>
                  </th>
                  <th
                    className={`py-2.5 px-2.5 text-right font-semibold ${calcHeaderBg} min-w-[88px] ${cellBorder}`}
                  >
                    Разбаланс
                    <div className="text-[10px] font-normal opacity-80">м³</div>
                  </th>
                  <th
                    className={`py-2.5 px-2.5 text-right font-semibold ${calcHeaderBg} min-w-[108px]`}
                  >
                    % потерь
                    <div className="text-[10px] font-normal opacity-80">светофор</div>
                  </th>
                  <th
                    className={`py-2.5 px-2.5 text-right font-semibold bg-[#F4F5F7] dark:bg-[#21262D] text-[#121417] dark:text-[#F3F5F7] min-w-[116px] ${targetSep} ${cellBorder}`}
                  >
                    На компе
                    <div className="text-[10px] font-normal text-[#5B6470] dark:text-[#8E98A4]">
                      реализации
                    </div>
                  </th>
                  <th className="py-2.5 px-2 text-center font-semibold bg-[#F4F5F7] dark:bg-[#21262D] text-[#5B6470] dark:text-[#A7B0BA] w-[86px]">
                    Действие
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-[#DDE2E8] dark:divide-[#2E343E]">
                {/* Recorded Measurements (Chronological, top to bottom just like Excel rows 1..N) */}
                {filteredMeasurementRows.map(({ entry, metrics }, idx) => {
                  const canEdit = canOperatorEditMeasurement(entry);
                  const sameDay = entry.startIsoDate === entry.endIsoDate;
                  const prevEntry = idx > 0 ? filteredMeasurementRows[idx - 1].entry : null;
                  const chainedFromPrev =
                    prevEntry !== null && Math.abs(entry.uzgStartM3 - prevEntry.uzgEndM3) < 0.01;

                  return (
                    <tr
                      key={entry.id}
                      className="group hover:bg-[#F7F9FB] dark:hover:bg-[#222830]/70 transition-colors"
                    >
                      {/* № + Period */}
                      <td className={`py-2 px-2.5 whitespace-nowrap ${cellBorder}`}>
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-mono tabular-nums text-[11px] font-semibold text-[#5B6470] dark:text-[#8E98A4]">
                            {idx + 1}
                          </span>
                          <span className="font-mono tabular-nums text-xs text-[#121417] dark:text-[#F3F5F7]">
                            {sameDay
                              ? `${isoToRuDate(entry.startIsoDate).slice(0, 5)} ${entry.startTime}–${entry.endTime}`
                              : `${isoToRuDate(entry.startIsoDate).slice(0, 5)} ${entry.startTime} → ${isoToRuDate(entry.endIsoDate).slice(0, 5)} ${entry.endTime}`}
                          </span>
                        </div>
                        <div className="text-[10px] text-[#5B6470] dark:text-[#8E98A4] flex items-center gap-1 mt-0.5">
                          <span>
                            {entry.realizationSource === 'shelf'
                              ? 'Shelf'
                              : entry.realizationSource === 'journal'
                                ? 'Журнал'
                                : 'Вручную'}
                          </span>
                          {entry.createdBy && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate max-w-[90px]">{entry.createdBy}</span>
                            </>
                          )}
                          {entry.note && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate max-w-[110px]" title={entry.note}>
                                {entry.note}
                              </span>
                            </>
                          )}
                        </div>
                      </td>

                      {/* Реализация по кассе */}
                      <td
                        className={`py-2 px-2.5 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] ${cellBorder}`}
                      >
                        {formatRuNum(entry.soldM3, 1)}
                      </td>

                      {/* Плотность на колонке */}
                      <td
                        className={`py-2 px-2.5 text-right font-mono tabular-nums font-medium text-[#121417] dark:text-[#F3F5F7] ${cellBorder}`}
                      >
                        {formatDensityRu(entry.dispenserDensity)}
                      </td>

                      {/* УЗГ начало (subtle highlight if chained, like K5 in Excel) */}
                      <td
                        className={`py-2 px-2.5 text-right font-mono tabular-nums ${
                          chainedFromPrev
                            ? 'bg-[#FDF7D5]/55 dark:bg-[#2C2711]/40 text-[#47505C] dark:text-[#B9C2CE]'
                            : 'text-[#5B6470] dark:text-[#A7B0BA]'
                        } ${cellBorder}`}
                        title={
                          chainedFromPrev
                            ? `Перенесено из конечного УЗГ замера №${idx}`
                            : undefined
                        }
                      >
                        {formatRuNum(entry.uzgStartM3, 0)}
                      </td>

                      {/* УЗГ конец */}
                      <td
                        className={`py-2 px-2.5 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] ${cellBorder}`}
                      >
                        {formatRuNum(entry.uzgEndM3, 0)}
                      </td>

                      {/* Поступило м³ */}
                      <td
                        className={`py-2 px-2.5 text-right font-mono tabular-nums font-medium text-[#121417] dark:text-[#F3F5F7] ${calcCellBg} ${cellBorder}`}
                      >
                        <div className="inline-flex items-center justify-end gap-1">
                          {metrics.lowVolumeWarning && (
                            <span
                              title={`Малый объём (< ${densityControl.settings.minReliableVolumeM3} м³)`}
                            >
                              <AlertTriangle className="w-3 h-3 text-[#D97706] dark:text-[#F8C446]" />
                            </span>
                          )}
                          {formatRuNum(metrics.receivedM3, 1)}
                        </div>
                      </td>

                      {/* Плотность реальная */}
                      <td
                        className={`py-2 px-2.5 text-right font-mono tabular-nums font-bold text-[#121417] dark:text-[#F3F5F7] ${calcCellBg} ${cellBorder}`}
                      >
                        {formatDensityRu(metrics.realDensity)}
                      </td>

                      {/* Разбаланс */}
                      <td
                        className={`py-2 px-2.5 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] ${calcCellBg} ${cellBorder}`}
                      >
                        {metrics.imbalanceM3 !== null
                          ? formatRuNum(metrics.imbalanceM3, 1)
                          : '—'}
                      </td>

                      {/* % потерь (full-cell traffic light conditional formatting) */}
                      <td
                        className={`py-2 px-2.5 text-right whitespace-nowrap ${getTrafficLightTdClasses(
                          metrics.trafficLight
                        )}`}
                      >
                        <div className="font-mono tabular-nums font-bold text-xs leading-tight">
                          {formatLossPctRu(metrics.lossPct)}
                        </div>
                        <div className="text-[10px] font-medium opacity-90 leading-tight">
                          {trafficLightLabelRu(metrics.trafficLight)}
                        </div>
                      </td>

                      {/* На компе реализации (separated right column like Excel Col T) */}
                      <td
                        className={`py-2 px-2.5 text-right whitespace-nowrap bg-[#FCFCFD] dark:bg-[#191D23] ${targetSep} ${cellBorder}`}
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
                                    note: `По замеру №${idx + 1} (${isoToRuDate(entry.endIsoDate)} ${entry.endTime})`,
                                  })
                                }
                                title="Зафиксировать эту рекомендуемую плотность на колонке"
                                className="p-1 text-[#8A6D00] dark:text-[#E6C800] hover:bg-[#FAF0BE]/50 dark:hover:bg-[#322C13] rounded"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                            )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openEditMeasurement(entry)}
                              title="Редактировать замер"
                              className="p-1 text-[#5B6470] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded hover:bg-[#ECEFF2] dark:hover:bg-[#2C323B]"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canManageDensity && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteMeasurement(entry.id)}
                              title="Удалить замер"
                              className="p-1 text-[#5B6470] hover:text-[#DC2626] dark:hover:text-[#F87171] rounded hover:bg-[#FEF2F2] dark:hover:bg-[#2E1619]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}

                {/* ========================================================== */}
                {/* ACTIVE LIVE WORKSHEET ENTRY ROW (mirrors Excel row N+1!)   */}
                {/* ========================================================== */}
                <tr
                  onKeyDown={handleRowKeyDown}
                  className="bg-[#F8FAFD] dark:bg-[#161B22] border-t-2 border-t-[#E6C800]/80"
                >
                  {/* Row Number + Active Interval */}
                  <td className={`py-2 px-2.5 align-middle whitespace-nowrap ${cellBorder}`}>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono tabular-nums text-[11px] font-bold text-[#8A6D00] dark:text-[#E6C800]">
                        {filteredMeasurementRows.length + 1}
                      </span>
                      <span className="text-[11px] font-semibold text-[#121417] dark:text-[#F3F5F7]">
                        Новый замер
                      </span>
                    </div>
                    <div className="text-[10px] font-mono tabular-nums text-[#5B6470] dark:text-[#8E98A4] mt-0.5">
                      {startIsoDate === endIsoDate
                        ? `${isoToRuDate(startIsoDate).slice(0, 5)} ${startTime}–${endTime}`
                        : `${isoToRuDate(startIsoDate).slice(0, 5)} ${startTime} → ${endTime}`}
                    </div>
                  </td>

                  {/* Реализация по кассе + Inline 1-Click Shelf Button */}
                  <td className={`py-1.5 px-1.5 align-middle ${cellBorder}`}>
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label="Реализация по кассе, м³"
                        placeholder="м³"
                        value={soldStr}
                        onChange={(e) => {
                          setSoldStr(e.target.value);
                          setRealizationSource('manual');
                        }}
                        className="min-w-0 flex-1 h-8 px-2 text-right text-xs font-mono tabular-nums font-medium bg-white dark:bg-[#0F1216] border border-[#CBD3DD] dark:border-[#3A414B] focus:border-[#E6C800] focus:outline-none rounded text-[#121417] dark:text-[#F3F5F7]"
                      />
                      <button
                        type="button"
                        disabled={shelfLoading || !shelfConfigured}
                        onClick={() => void handlePullShelfForMeasurement()}
                        title={
                          shelfConfigured
                            ? 'Подтянуть полную реализацию по всем видам оплаты из Shelf за выбранный интервал'
                            : 'Shelf не настроен в .env'
                        }
                        className="inline-flex items-center gap-1 h-8 px-2 text-[11px] font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] disabled:opacity-45 rounded whitespace-nowrap shrink-0 transition-colors"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${shelfLoading ? 'animate-spin' : ''}`}
                        />
                        Shelf
                      </button>
                    </div>
                  </td>

                  {/* Плотность на колонке */}
                  <td className={`py-1.5 px-1.5 align-middle ${cellBorder}`}>
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label="Плотность на колонке"
                      placeholder="0,675"
                      value={dispenserDensityStr}
                      onChange={(e) => setDispenserDensityStr(e.target.value)}
                      className="w-full h-8 px-2 text-right text-xs font-mono tabular-nums bg-white dark:bg-[#0F1216] border border-[#CBD3DD] dark:border-[#3A414B] focus:border-[#E6C800] focus:outline-none rounded text-[#121417] dark:text-[#F3F5F7]"
                    />
                  </td>

                  {/* УЗГ начало (highlights warmly when auto-filled or warns softly if missing) */}
                  <td
                    className={`py-1.5 px-1.5 align-middle ${
                      uzgStartMissing
                        ? 'bg-[#FEF2F2]/70 dark:bg-[#2F1518]/50'
                        : 'bg-[#FDF7D5]/55 dark:bg-[#2C2711]/40'
                    } ${cellBorder}`}
                  >
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label="УЗГ начальный, м³"
                      placeholder="22357617"
                      value={uzgStartStr}
                      onChange={(e) => setUzgStartStr(e.target.value)}
                      className={`w-full h-8 px-2 text-right text-xs font-mono tabular-nums bg-white dark:bg-[#0F1216] border rounded text-[#121417] dark:text-[#F3F5F7] focus:outline-none ${
                        uzgStartMissing
                          ? 'border-[#DC2626] dark:border-[#F87171]'
                          : 'border-[#CBD3DD] dark:border-[#3A414B] focus:border-[#E6C800]'
                      }`}
                    />
                    {uzgStartHint && (
                      <div
                        className={`text-[9px] text-right truncate mt-0.5 px-0.5 ${
                          uzgStartMissing
                            ? 'text-[#B41C1C] dark:text-[#FA7E7E] font-medium'
                            : 'text-[#6E7782] dark:text-[#8E98A4]'
                        }`}
                        title={uzgStartHint}
                      >
                        {uzgStartHint}
                      </div>
                    )}
                  </td>

                  {/* УЗГ конец — primary active focus cell */}
                  <td className={`py-1.5 px-1.5 align-middle ${cellBorder}`}>
                    <input
                      ref={uzgEndInputRef}
                      type="text"
                      inputMode="decimal"
                      aria-label="УЗГ конечный, м³"
                      placeholder="Счётчик УЗГ"
                      value={uzgEndStr}
                      onChange={(e) => setUzgEndStr(e.target.value)}
                      className="w-full h-8 px-2 text-right text-xs font-mono tabular-nums font-semibold bg-white dark:bg-[#0F1216] border-2 border-[#E6C800]/80 focus:border-[#E6C800] focus:outline-none rounded text-[#121417] dark:text-[#F3F5F7]"
                    />
                  </td>

                  {/* Live Computed: Поступило м³ */}
                  <td
                    className={`py-2 px-2.5 text-right align-middle font-mono tabular-nums font-medium ${calcCellBg} ${cellBorder} ${
                      draftMetrics.receivedM3 !== null && draftMetrics.receivedM3 > 0
                        ? 'text-[#121417] dark:text-[#F3F5F7]'
                        : 'text-[#8A94A0] dark:text-[#6E7782]'
                    }`}
                  >
                    {draftMetrics.receivedM3 !== null && draftMetrics.receivedM3 > 0 ? (
                      <div className="inline-flex items-center justify-end gap-1">
                        {draftMetrics.lowVolumeWarning && (
                          <span
                            title={`Малый объём (< ${densityControl.settings.minReliableVolumeM3} м³)`}
                          >
                            <AlertTriangle className="w-3 h-3 text-[#D97706] dark:text-[#F8C446]" />
                          </span>
                        )}
                        {formatRuNum(draftMetrics.receivedM3, 1)}
                      </div>
                    ) : (
                      '—'
                    )}
                  </td>

                  {/* Live Computed: Плотность реальная */}
                  <td
                    className={`py-2 px-2.5 text-right align-middle font-mono tabular-nums font-bold ${calcCellBg} ${cellBorder} ${
                      draftMetrics.realDensity !== null
                        ? 'text-[#121417] dark:text-[#F3F5F7]'
                        : 'text-[#8A94A0] dark:text-[#6E7782]'
                    }`}
                  >
                    {formatDensityRu(draftMetrics.realDensity)}
                  </td>

                  {/* Live Computed: Разбаланс */}
                  <td
                    className={`py-2 px-2.5 text-right align-middle font-mono tabular-nums font-semibold ${calcCellBg} ${cellBorder} ${
                      draftMetrics.imbalanceM3 !== null && draftMetrics.receivedM3 && draftMetrics.receivedM3 > 0
                        ? 'text-[#121417] dark:text-[#F3F5F7]'
                        : 'text-[#8A94A0] dark:text-[#6E7782]'
                    }`}
                  >
                    {draftMetrics.receivedM3 !== null &&
                    draftMetrics.receivedM3 > 0 &&
                    draftMetrics.imbalanceM3 !== null
                      ? formatRuNum(draftMetrics.imbalanceM3, 1)
                      : '—'}
                  </td>

                  {/* Live Computed: % потерь (Traffic Light) */}
                  <td
                    className={`py-2 px-2.5 text-right align-middle whitespace-nowrap ${getTrafficLightTdClasses(
                      draftMetrics.trafficLight
                    )}`}
                  >
                    {draftMetrics.lossPct !== null ? (
                      <>
                        <div className="font-mono tabular-nums font-bold text-xs leading-tight">
                          {formatLossPctRu(draftMetrics.lossPct)}
                        </div>
                        <div className="text-[10px] font-medium opacity-90 leading-tight">
                          {trafficLightLabelRu(draftMetrics.trafficLight)}
                        </div>
                      </>
                    ) : (
                      <span className="font-mono">—</span>
                    )}
                  </td>

                  {/* Live Computed: На компе реализации */}
                  <td
                    className={`py-2 px-2.5 text-right align-middle whitespace-nowrap bg-[#FFFDF2] dark:bg-[#232012]/80 ${targetSep} ${cellBorder}`}
                  >
                    <span
                      className={`font-mono tabular-nums font-bold text-[13px] ${
                        draftMetrics.recommendedDensity !== null
                          ? 'text-[#8A6D00] dark:text-[#E6C800]'
                          : 'text-[#8A94A0] dark:text-[#6E7782]'
                      }`}
                    >
                      {formatDensityRu(draftMetrics.recommendedDensity)}
                    </span>
                  </td>

                  {/* Inline Submit Button */}
                  <td className="py-1.5 px-1.5 text-center align-middle bg-[#FFFDF2] dark:bg-[#232012]/80">
                    <button
                      type="button"
                      disabled={!draftReady || savingMeasurement}
                      onClick={() => void handleSaveMeasurement()}
                      className="inline-flex items-center justify-center gap-1 h-8 px-2.5 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] disabled:opacity-40 rounded whitespace-nowrap transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {savingMeasurement ? '...' : 'Записать'}
                    </button>
                  </td>
                </tr>
              </tbody>

              {/* Summary Footer Row */}
              {measurementsSummary.count > 0 && (
                <tfoot>
                  <tr className="bg-[#F4F5F7] dark:bg-[#21262D] border-t-2 border-[#C5CDD8] dark:border-[#3F4856] font-semibold text-xs">
                    <td className={`py-2.5 px-2.5 text-left text-[#121417] dark:text-[#F3F5F7] ${cellBorder}`}>
                      Итого ({measurementsSummary.count})
                    </td>
                    <td
                      className={`py-2.5 px-2.5 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] ${cellBorder}`}
                    >
                      {formatRuNum(measurementsSummary.totalSoldM3, 1)}
                    </td>
                    <td
                      className={`py-2.5 px-2.5 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] ${cellBorder}`}
                    >
                      {formatDensityRu(measurementsSummary.weightedDispenserDensity)}
                    </td>
                    <td
                      colSpan={2}
                      className={`py-2.5 px-2.5 text-right text-[#5B6470] dark:text-[#A7B0BA] ${cellBorder}`}
                    >
                      средневзвеш.
                    </td>
                    <td
                      className={`py-2.5 px-2.5 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] ${calcHeaderBg} ${cellBorder}`}
                    >
                      {formatRuNum(measurementsSummary.totalReceivedM3, 1)}
                    </td>
                    <td
                      className={`py-2.5 px-2.5 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] ${calcHeaderBg} ${cellBorder}`}
                    >
                      {formatDensityRu(measurementsSummary.weightedRealDensity)}
                    </td>
                    <td
                      className={`py-2.5 px-2.5 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] ${calcHeaderBg} ${cellBorder}`}
                    >
                      {formatRuNum(measurementsSummary.totalImbalanceM3, 1)}
                    </td>
                    <td
                      className={`py-2.5 px-2.5 text-right whitespace-nowrap ${getTrafficLightTdClasses(
                        measurementsSummary.trafficLight
                      )}`}
                    >
                      <span className="font-mono tabular-nums font-bold">
                        {formatLossPctRu(measurementsSummary.totalLossPct)}
                      </span>{' '}
                      <span className="text-[10px] font-semibold">
                        {trafficLightLabelRu(measurementsSummary.trafficLight)}
                      </span>
                    </td>
                    <td
                      className={`py-2.5 px-2.5 text-right font-mono tabular-nums font-bold text-[#8A6D00] dark:text-[#E6C800] ${targetSep} ${cellBorder}`}
                    >
                      {formatDensityRu(measurementsSummary.recommendedDensity)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          {/* Compact Bottom Action & Options Bar for the Active Entry Row */}
          <div className="px-4 py-2.5 bg-[#F8F9FA] dark:bg-[#161A1F] border-t border-[#DDE2E8] dark:border-[#2E343E] flex flex-wrap items-center justify-between gap-3">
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
                Сменили плотность на колонке после замера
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
                placeholder="Примечание к замеру (необязательно)"
                value={noteStr}
                onChange={(e) => setNoteStr(e.target.value)}
                onKeyDown={handleRowKeyDown}
                className="flex-1 min-w-[180px] max-w-xs h-7 px-2.5 text-xs bg-white dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded text-[#121417] dark:text-[#F3F5F7]"
              />
            </div>

            {draftMetrics.lowVolumeWarning &&
              draftMetrics.receivedM3 !== null &&
              draftMetrics.receivedM3 > 0 && (
                <div className="flex items-center gap-1.5 text-[11px] text-[#8A5A00] dark:text-[#F8C446]">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Малый объём ({formatRuNum(draftMetrics.receivedM3, 0)} м³ &lt;{' '}
                    {densityControl.settings.minReliableVolumeM3} м³) — возможна погрешность
                  </span>
                </div>
              )}
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 2: Shift-by-Shift Density Control from Journal (Same Sheet Grid) */}
      {/* ==================================================================== */}
      {subTab === 'shifts' && (
        <div className="space-y-4">
          {/* Shift-Level Excel-Style Density Control Table */}
          <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
            <div className="px-4 py-3 bg-[#F8F9FA] dark:bg-[#161A1F] border-b border-[#D4DAE1] dark:border-[#3A414B] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  Сменный контроль плотности по «Журналу показателей»
                </h3>
                <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  Смен с УЗГ и реализацией: {filteredShiftRows.length} · Клик по плотности на колонке задаёт уставку начиная с выбранной смены
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryExpanded((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] whitespace-nowrap shrink-0"
              >
                <History className="w-3.5 h-3.5" />
                История установок ({densityControl.dispenserHistory.length})
              </button>
            </div>

            {/* Collapsible Compact Dispenser History Drawer inside Shift Control */}
            {historyExpanded && (
              <div className="px-4 py-3 bg-[#FCFCFD] dark:bg-[#14181D] border-b border-[#DDE2E8] dark:border-[#2E343E] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                    Хронология уставки плотности на колонке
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
                    История переключений пуста — для всех смен применяется базовая плотность{' '}
                    <strong className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                      {formatDensityRu(densityControl.currentDispenserDensity)} кг/м³
                    </strong>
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
              <div className="px-6 py-12 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                За выбранный период нет смен с одновременно заполненными УЗГ и реализацией.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#D4DAE1] dark:border-[#3A414B] text-[11px] font-semibold">
                      <th
                        colSpan={5}
                        className={`py-1.5 px-3 text-left bg-[#F4F5F7] dark:bg-[#21262D] text-[#5B6470] dark:text-[#A7B0BA] ${cellBorder}`}
                      >
                        Данные смены (из журнала показателей)
                      </th>
                      <th colSpan={4} className={`py-1.5 px-3 text-center ${calcHeaderBg}`}>
                        Авторасчёт баланса и реальной плотности
                      </th>
                      <th
                        className={`py-1.5 px-3 text-center bg-[#ECEFF2] dark:bg-[#1E232A] text-[#121417] dark:text-[#F3F5F7] ${targetSep}`}
                      >
                        Уставка
                      </th>
                    </tr>
                    <tr className="border-b-2 border-[#C5CDD8] dark:border-[#3F4856] text-[11px] leading-tight">
                      <th
                        className={`py-2.5 px-2.5 text-left font-semibold bg-[#F8F9FA] dark:bg-[#1E232A] text-[#3E4652] dark:text-[#C5CDD8] whitespace-nowrap ${cellBorder}`}
                      >
                        Дата · Смена
                      </th>
                      <th
                        className={`py-2.5 px-2.5 text-right font-semibold bg-[#F8F9FA] dark:bg-[#1E232A] text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap ${cellBorder}`}
                      >
                        Реализация, м³
                      </th>
                      <th
                        className={`py-2.5 px-2.5 text-right font-semibold bg-[#F8F9FA] dark:bg-[#1E232A] text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap ${cellBorder}`}
                      >
                        Плотн. на колонке
                      </th>
                      <th
                        className={`py-2.5 px-2.5 text-right font-semibold bg-[#F8F9FA] dark:bg-[#1E232A] text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap ${cellBorder}`}
                      >
                        УЗГ начало
                      </th>
                      <th
                        className={`py-2.5 px-2.5 text-right font-semibold bg-[#F8F9FA] dark:bg-[#1E232A] text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap ${cellBorder}`}
                      >
                        УЗГ конец
                      </th>
                      <th
                        className={`py-2.5 px-2.5 text-right font-semibold ${calcHeaderBg} whitespace-nowrap ${cellBorder}`}
                      >
                        Поступило, м³
                      </th>
                      <th
                        className={`py-2.5 px-2.5 text-right font-semibold ${calcHeaderBg} whitespace-nowrap ${cellBorder}`}
                      >
                        Плотн. реальная
                      </th>
                      <th
                        className={`py-2.5 px-2.5 text-right font-semibold ${calcHeaderBg} whitespace-nowrap ${cellBorder}`}
                      >
                        Разбаланс, м³
                      </th>
                      <th
                        className={`py-2.5 px-2.5 text-right font-semibold ${calcHeaderBg} whitespace-nowrap`}
                      >
                        % потерь
                      </th>
                      <th
                        className={`py-2.5 px-2.5 text-right font-semibold bg-[#F4F5F7] dark:bg-[#21262D] text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap ${targetSep}`}
                      >
                        На компе реализации
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-[#DDE2E8] dark:divide-[#2E343E]">
                    {[...filteredShiftRows].reverse().map((sr) => {
                      const canSetForShift =
                        canManageDensity ||
                        sr.isoDate === operatorWindow.todayIso ||
                        sr.isoDate === operatorWindow.yesterdayIso;
                      return (
                        <tr
                          key={sr.shiftId}
                          className="hover:bg-[#F7F9FB] dark:hover:bg-[#222830]/70 transition-colors"
                        >
                          <td className={`py-2 px-2.5 whitespace-nowrap ${cellBorder}`}>
                            <div className="font-mono tabular-nums font-medium text-[#121417] dark:text-[#F3F5F7]">
                              {sr.dateRu} · {sr.shiftLabel}
                            </div>
                            {sr.machinist && (
                              <div className="text-[10px] text-[#5B6470] dark:text-[#8E98A4]">
                                {sr.machinist}
                              </div>
                            )}
                          </td>
                          <td
                            className={`py-2 px-2.5 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] ${cellBorder}`}
                          >
                            {formatRuNum(sr.soldM3, 1)}
                          </td>
                          <td className={`py-2 px-2.5 text-right whitespace-nowrap ${cellBorder}`}>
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
                                title="Задать плотность на колонке начиная с этой смены"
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
                            className={`py-2 px-2.5 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] ${cellBorder}`}
                          >
                            {sr.uzgStartM3 !== null ? formatRuNum(sr.uzgStartM3, 0) : '—'}
                          </td>
                          <td
                            className={`py-2 px-2.5 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] ${cellBorder}`}
                          >
                            {sr.uzgEndM3 !== null ? formatRuNum(sr.uzgEndM3, 0) : '—'}
                          </td>
                          <td
                            className={`py-2 px-2.5 text-right font-mono tabular-nums font-medium text-[#121417] dark:text-[#F3F5F7] ${calcCellBg} ${cellBorder}`}
                          >
                            {formatRuNum(sr.metrics.receivedM3, 1)}
                          </td>
                          <td
                            className={`py-2 px-2.5 text-right font-mono tabular-nums font-bold text-[#121417] dark:text-[#F3F5F7] ${calcCellBg} ${cellBorder}`}
                          >
                            {formatDensityRu(sr.metrics.realDensity)}
                          </td>
                          <td
                            className={`py-2 px-2.5 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] ${calcCellBg} ${cellBorder}`}
                          >
                            {sr.metrics.imbalanceM3 !== null
                              ? formatRuNum(sr.metrics.imbalanceM3, 1)
                              : '—'}
                          </td>
                          <td
                            className={`py-2 px-2.5 text-right whitespace-nowrap ${getTrafficLightTdClasses(
                              sr.metrics.trafficLight
                            )}`}
                          >
                            <div className="font-mono tabular-nums font-bold text-xs leading-tight">
                              {formatLossPctRu(sr.metrics.lossPct)}
                            </div>
                            <div className="text-[10px] font-medium opacity-90 leading-tight">
                              {trafficLightLabelRu(sr.metrics.trafficLight)}
                            </div>
                          </td>
                          <td
                            className={`py-2 px-2.5 text-right font-mono tabular-nums font-bold text-[13px] text-[#8A6D00] dark:text-[#E6C800] bg-[#FCFCFD] dark:bg-[#191D23] ${targetSep}`}
                          >
                            {formatDensityRu(sr.metrics.recommendedDensity)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>

                  {shiftsSummary.count > 0 && (
                    <tfoot>
                      <tr className="bg-[#F4F5F7] dark:bg-[#21262D] border-t-2 border-[#C5CDD8] dark:border-[#3F4856] font-semibold">
                        <td className={`py-2.5 px-2.5 text-left text-[#121417] dark:text-[#F3F5F7] ${cellBorder}`}>
                          Итого ({shiftsSummary.count} смен)
                        </td>
                        <td
                          className={`py-2.5 px-2.5 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] ${cellBorder}`}
                        >
                          {formatRuNum(shiftsSummary.totalSoldM3, 1)}
                        </td>
                        <td
                          className={`py-2.5 px-2.5 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] ${cellBorder}`}
                        >
                          {formatDensityRu(shiftsSummary.weightedDispenserDensity)}
                        </td>
                        <td
                          colSpan={2}
                          className={`py-2.5 px-2.5 text-right text-[#5B6470] dark:text-[#A7B0BA] ${cellBorder}`}
                        >
                          средневзвеш.
                        </td>
                        <td
                          className={`py-2.5 px-2.5 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] ${calcHeaderBg} ${cellBorder}`}
                        >
                          {formatRuNum(shiftsSummary.totalReceivedM3, 1)}
                        </td>
                        <td
                          className={`py-2.5 px-2.5 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] ${calcHeaderBg} ${cellBorder}`}
                        >
                          {formatDensityRu(shiftsSummary.weightedRealDensity)}
                        </td>
                        <td
                          className={`py-2.5 px-2.5 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] ${calcHeaderBg} ${cellBorder}`}
                        >
                          {formatRuNum(shiftsSummary.totalImbalanceM3, 1)}
                        </td>
                        <td
                          className={`py-2.5 px-2.5 text-right whitespace-nowrap ${getTrafficLightTdClasses(
                            shiftsSummary.trafficLight
                          )}`}
                        >
                          <span className="font-mono tabular-nums font-bold">
                            {formatLossPctRu(shiftsSummary.totalLossPct)}
                          </span>{' '}
                          <span className="text-[10px] font-semibold">
                            {trafficLightLabelRu(shiftsSummary.trafficLight)}
                          </span>
                        </td>
                        <td
                          className={`py-2.5 px-2.5 text-right font-mono tabular-nums font-bold text-[#8A6D00] dark:text-[#E6C800] ${targetSep}`}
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

          {/* Dual Recharts Visualization */}
          {shiftChartData.length >= 2 && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              <div className="lg:col-span-2 bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                      Тренд плотности по сменам (кг/м³)
                    </h3>
                    <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                      Реальная плотность · Установка на колонке · Рекомендация на комп
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-0.5 bg-[#E6C800] inline-block" />
                      Реальная
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-0.5 bg-[#3B82F6] inline-block" />
                      На колонке
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-0.5 bg-[#258035] dark:bg-[#5BD46E] inline-block" />
                      На компе
                    </span>
                  </div>
                </div>
                <div className="h-[220px]">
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
                            realDensity: 'Плотность реальная',
                            dispenserDensity: 'На колонке',
                            recommendedDensity: 'На компе реализации',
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
                <div className="mb-3">
                  <h3 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                    Светофор % потерь по сменам
                  </h3>
                  <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                    Коридор нормы выделен зелёной полосой
                  </p>
                </div>
                <div className="h-[220px]">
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
                            '% потерь',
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
                Зафиксировать плотность на колонке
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
                  Дата ввода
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
                  Время ввода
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
                Выставленная плотность (кг/м³)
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
                Комментарий (необязательно)
              </label>
              <input
                type="text"
                value={dcNote}
                onChange={(e) => setDcNote(e.target.value)}
                placeholder="Например: подкрутка после ночного замера"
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
          aria-label="Редактировать замер плотности"
        >
          <form
            onSubmit={(e) => void handleSaveEditMeasurement(e)}
            className="w-full max-w-lg bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                Редактировать замер плотности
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
                  УЗГ начальный, м³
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
                  УЗГ конечный, м³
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
                Комментарий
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
                {savingEdit ? 'Сохранение...' : 'Сохранить изменения'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
