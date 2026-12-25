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

function getTrafficLightCellClasses(light: DensityTrafficLight): string {
  if (light === 'green') {
    return 'bg-[#EDF7EF] dark:bg-[#16291A] text-[#1F6E2B] dark:text-[#46B958] border-[#2E8B3C]/25 dark:border-[#46B958]/30';
  }
  if (light === 'yellow') {
    return 'bg-[#FEF6DC] dark:bg-[#2F2710] text-[#9A6700] dark:text-[#F5B942] border-[#D97706]/30 dark:border-[#F5B942]/35';
  }
  if (light === 'red') {
    return 'bg-[#FEF2F2] dark:bg-[#2E1619] text-[#B91C1C] dark:text-[#F87171] border-[#DC2626]/30 dark:border-[#F87171]/35';
  }
  return 'bg-[#F4F5F7] dark:bg-[#23282F] text-[#5B6470] dark:text-[#A7B0BA] border-transparent';
}

function getTrafficLightBarColor(light: DensityTrafficLight, isDark: boolean): string {
  if (light === 'green') return isDark ? '#46B958' : '#2E8B3C';
  if (light === 'yellow') return isDark ? '#F5B942' : '#D97706';
  if (light === 'red') return isDark ? '#F87171' : '#DC2626';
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

  const lastMeasurement = measurementRows.length > 0 ? measurementRows[measurementRows.length - 1] : null;
  const lastShiftRow =
    allShiftDensityRows.length > 0 ? allShiftDensityRows[allShiftDensityRows.length - 1] : null;

  // Latest headline metrics (prefer latest operational measurement if it is at least as recent as last shift, otherwise latest shift)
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
  // New Measurement Form State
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
  const [realizationSource, setRealizationSource] = useState<'shelf' | 'journal' | 'manual'>('manual');
  const [shelfBreakdown, setShelfBreakdown] = useState<DensityShelfTotalResult | null>(null);
  const [shelfLoading, setShelfLoading] = useState(false);
  const [applyNewDensityChecked, setApplyNewDensityChecked] = useState(false);
  const [appliedNewDensityStr, setAppliedNewDensityStr] = useState<string>('');
  const [noteStr, setNoteStr] = useState<string>('');
  const [savingMeasurement, setSavingMeasurement] = useState(false);
  const [serverPreviewMetrics, setServerPreviewMetrics] = useState<ComputedDensityMetrics | null>(null);

  const initializedModeRef = useRef(false);

  // Apply interval preset helper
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
    [densityControl.currentDispenserDensity, doc.baseline, doc.entries, doc.settings.shelfConfig, lastMeasurement]
  );

  // Sync initial default start values once journal hydrates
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

  // Keep dispenserDensityStr synced when currentDispenserDensity changes outside form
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

  // For operators (where targetCoeff is redacted on client), fetch live server recommendation via lightweight preview endpoint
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
    async (e: React.FormEvent) => {
      e.preventDefault();
      const { uzgStart, uzgEnd, sold, dens } = parsedDraft;
      if (uzgStart === null || uzgEnd === null || uzgEnd <= uzgStart) {
        onNotify('err', 'Конечное показание УЗГ должно быть больше начального.');
        return;
      }
      if (sold === null || sold <= 0) {
        onNotify('err', 'Введите реализацию по кассе (или нажмите «Подтянуть из Shelf»).');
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
              : 'Замер плотности записан.'
          );
          // Reset end-point fields & prepare smooth chain if user wants another check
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
              Контрольные замеры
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

      {/* 4-Column Operational KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4">
          <div className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
            Плотность на колонке сейчас
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
              {formatDensityRu(densityControl.currentDispenserDensity)}
            </span>
            <span className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">кг/м³</span>
          </div>
          <div className="mt-1.5 text-xs text-[#5B6470] dark:text-[#A7B0BA] truncate">
            {latestDispenserChange
              ? `с ${isoToRuDate(latestDispenserChange.isoDate)} ${latestDispenserChange.timeHHMM}`
              : 'Базовое значение · историю можно задать выше'}
          </div>
        </div>

        <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4">
          <div className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
            Реальная плотность (крайняя)
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
              {formatDensityRu(latestReference?.metrics.realDensity)}
            </span>
            <span className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">кг/м³</span>
          </div>
          <div className="mt-1.5 text-xs text-[#5B6470] dark:text-[#A7B0BA] truncate">
            {latestReference ? latestReference.label : 'Нет данных для расчёта'}
          </div>
        </div>

        <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4">
          <div className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
            % потерь (Светофор)
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span
              className={`text-2xl font-bold font-mono tabular-nums ${
                latestReference?.metrics.trafficLight === 'green'
                  ? 'text-[#1F6E2B] dark:text-[#46B958]'
                  : latestReference?.metrics.trafficLight === 'yellow'
                    ? 'text-[#9A6700] dark:text-[#F5B942]'
                    : latestReference?.metrics.trafficLight === 'red'
                      ? 'text-[#B91C1C] dark:text-[#F87171]'
                      : 'text-[#121417] dark:text-[#F3F5F7]'
              }`}
            >
              {formatLossPctRu(latestReference?.metrics.lossPct)}
            </span>
            <span
              className={`text-xs font-semibold px-2 py-0.5 rounded border ${getTrafficLightCellClasses(
                latestReference?.metrics.trafficLight ?? 'neutral'
              )}`}
            >
              {trafficLightLabelRu(latestReference?.metrics.trafficLight ?? 'neutral')}
            </span>
          </div>
          <div className="mt-1.5 text-xs text-[#5B6470] dark:text-[#A7B0BA] font-mono tabular-nums">
            Разбаланс:{' '}
            {latestReference?.metrics.imbalanceM3 !== null &&
            latestReference?.metrics.imbalanceM3 !== undefined
              ? `${formatRuNum(latestReference.metrics.imbalanceM3, 1)} м³`
              : '—'}
          </div>
        </div>

        <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4">
          <div className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
            На компе реализации (рекомендация)
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-[#9A7B00] dark:text-[#E6C800]">
              {formatDensityRu(latestReference?.metrics.recommendedDensity)}
            </span>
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
                  className="px-2.5 py-1 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] rounded-md whitespace-nowrap shrink-0"
                >
                  Применить
                </button>
              )}
          </div>
          <div className="mt-1.5 text-xs text-[#5B6470] dark:text-[#A7B0BA] font-mono tabular-nums">
            {latestReference?.metrics.recommendedDensity !== null &&
            latestReference?.metrics.recommendedDensity !== undefined
              ? (() => {
                  const diff =
                    latestReference.metrics.recommendedDensity -
                    densityControl.currentDispenserDensity;
                  const sign = diff > 0 ? '+' : '';
                  return Math.abs(diff) < 0.001
                    ? 'Совпадает с текущей настройкой'
                    : `Поправка к текущей: ${sign}${diff.toFixed(3).replace('.', ',')}`;
                })()
              : 'Выполните замер для расчёта'}
          </div>
        </div>
      </div>

      {/* ==================================================================== */}
      {/* TAB 1: Operational Control Measurements                              */}
      {/* ==================================================================== */}
      {subTab === 'measurements' && (
        <div className="space-y-4">
          {/* Quick-Add Measurement Panel */}
          <form
            onSubmit={(e) => void handleSaveMeasurement(e)}
            className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  Новый контрольный замер плотности
                </h2>
                <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  Выберите точку отсчёта, введите текущее показание УЗГ и подтяните полную реализацию из Shelf
                </p>
              </div>

              <div className="inline-flex items-center p-0.5 bg-[#ECEFF2] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg">
                <button
                  type="button"
                  onClick={() => applyIntervalPreset('shift_start')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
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
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                    intervalMode === 'prev_measurement'
                      ? 'bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] font-semibold shadow-xs'
                      : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                  }`}
                >
                  От прошлого замера
                </button>
                <button
                  type="button"
                  onClick={() => applyIntervalPreset('manual')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    intervalMode === 'manual'
                      ? 'bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] font-semibold shadow-xs'
                      : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                  }`}
                >
                  Произвольный
                </button>
              </div>
            </div>

            {intervalMode === 'shift_start' && (
              <div className="text-xs text-[#5B6470] dark:text-[#A7B0BA] flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>
                  Текущая смена:{' '}
                  <strong className="text-[#121417] dark:text-[#F3F5F7]">
                    {activeShiftCtx.shiftLabelRu}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Начальный УЗГ:{' '}
                  <strong className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                    {activeShiftCtx.uzgStartM3 !== null
                      ? formatRuNum(activeShiftCtx.uzgStartM3, 0)
                      : 'не найден в журнале'}
                  </strong>
                  {activeShiftCtx.uzgSourceLabel ? ` (${activeShiftCtx.uzgSourceLabel})` : ''}
                </span>
              </div>
            )}

            {/* Main input grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-3">
              {/* Start Date & Time */}
              <div>
                <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  Начало интервала
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="date"
                    value={startIsoDate}
                    onChange={(e) => setStartIsoDate(e.target.value)}
                    className="min-w-0 flex-1 h-9 px-2 text-xs font-mono bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                    required
                  />
                  <input
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="w-[82px] h-9 px-2 text-xs font-mono bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                    required
                  />
                </div>
              </div>

              {/* End Date & Time */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                    Конец (снятие УЗГ)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const now = getCurrentLocalDateTime();
                      setEndIsoDate(now.isoDate);
                      setEndTime(now.timeHHMM);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#9A7B00] dark:text-[#E6C800] hover:underline"
                  >
                    <Clock className="w-3 h-3" />
                    Сейчас
                  </button>
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="date"
                    value={endIsoDate}
                    onChange={(e) => setEndIsoDate(e.target.value)}
                    className="min-w-0 flex-1 h-9 px-2 text-xs font-mono bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                    required
                  />
                  <input
                    type="time"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="w-[82px] h-9 px-2 text-xs font-mono bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                    required
                  />
                </div>
              </div>

              {/* UZG Start */}
              <div>
                <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  УЗГ начальный, м³
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="22357617"
                  value={uzgStartStr}
                  onChange={(e) => setUzgStartStr(e.target.value)}
                  className="w-full h-9 px-2.5 text-sm font-mono tabular-nums bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                  required
                />
              </div>

              {/* UZG End */}
              <div>
                <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  УЗГ конечный, м³
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="Текущий счётчик"
                  value={uzgEndStr}
                  onChange={(e) => setUzgEndStr(e.target.value)}
                  className="w-full h-9 px-2.5 text-sm font-mono tabular-nums bg-white dark:bg-[#121519] border-2 border-[#E6C800]/70 focus:border-[#E6C800] rounded-md text-[#121417] dark:text-[#F3F5F7] focus:outline-none"
                  required
                />
              </div>

              {/* Dispenser Density */}
              <div>
                <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  Плотность на колонке
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="0,675"
                  value={dispenserDensityStr}
                  onChange={(e) => setDispenserDensityStr(e.target.value)}
                  className="w-full h-9 px-2.5 text-sm font-mono tabular-nums bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                  required
                />
              </div>

              {/* Sold M3 + Pull Shelf */}
              <div>
                <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  Реализация по кассе, м³
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="Все виды оплаты"
                    value={soldStr}
                    onChange={(e) => {
                      setSoldStr(e.target.value);
                      setRealizationSource('manual');
                    }}
                    className="min-w-0 flex-1 h-9 px-2.5 text-sm font-mono tabular-nums bg-white dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                    required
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
                    className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${shelfLoading ? 'animate-spin' : ''}`} />
                    Shelf
                  </button>
                </div>
              </div>
            </div>

            {shelfBreakdown && (
              <div className="text-xs text-[#5B6470] dark:text-[#A7B0BA] flex flex-wrap items-center gap-x-3 gap-y-1 bg-[#F8F9FA] dark:bg-[#121519] border border-[#ECEFF2] dark:border-[#2C323B] rounded-md px-3 py-2">
                <span className="font-medium text-[#121417] dark:text-[#F3F5F7]">
                  Shelf (полная реализация):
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
                    <span className="font-mono tabular-nums text-[#DC2626] dark:text-[#F87171]">
                      Возвраты: −{formatRuNum(shelfBreakdown.returnsM3, 2)} м³
                    </span>
                  </>
                )}
              </div>
            )}

            {/* Live Calculation Preview Bar */}
            {draftMetrics.receivedM3 !== null && draftMetrics.receivedM3 > 0 && (
              <div className="border-t border-[#ECEFF2] dark:border-[#2C323B] pt-3 space-y-2.5">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  <div>
                    <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Поступило м³</div>
                    <div className="text-base font-semibold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                      {formatRuNum(draftMetrics.receivedM3, 1)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Плотность реальная</div>
                    <div className="text-base font-semibold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                      {formatDensityRu(draftMetrics.realDensity)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Разбаланс м³</div>
                    <div className="text-base font-semibold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                      {draftMetrics.imbalanceM3 !== null
                        ? formatRuNum(draftMetrics.imbalanceM3, 1)
                        : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">% потерь</div>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-sm font-bold font-mono tabular-nums rounded border ${getTrafficLightCellClasses(
                          draftMetrics.trafficLight
                        )}`}
                      >
                        {formatLossPctRu(draftMetrics.lossPct)}
                        <span className="font-sans text-[11px] font-semibold">
                          {trafficLightLabelRu(draftMetrics.trafficLight)}
                        </span>
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                      На компе реализации
                    </div>
                    <div className="text-base font-bold font-mono tabular-nums text-[#9A7B00] dark:text-[#E6C800]">
                      {formatDensityRu(draftMetrics.recommendedDensity)}
                    </div>
                  </div>
                </div>

                {draftMetrics.lowVolumeWarning && (
                  <div className="flex items-center gap-2 text-xs text-[#9A6700] dark:text-[#F5B942]">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Малый объём ({formatRuNum(draftMetrics.receivedM3, 0)} м³ &lt;{' '}
                      {densityControl.settings.minReliableVolumeM3} м³) — незакрытые заправки в
                      момент снятия УЗГ могут давать погрешность.
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Post-check adjustment + Note + Submit */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#ECEFF2] dark:border-[#2C323B]">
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
                  Сменили плотность на колонке
                </label>

                {applyNewDensityChecked && (
                  <div className="inline-flex items-center gap-1.5">
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder="0,655"
                      value={appliedNewDensityStr}
                      onChange={(e) => setAppliedNewDensityStr(e.target.value)}
                      className="w-24 h-8 px-2 text-xs font-mono tabular-nums bg-white dark:bg-[#121519] border border-[#E6C800] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                    />
                    {draftMetrics.recommendedDensity !== null && (
                      <button
                        type="button"
                        onClick={() =>
                          setAppliedNewDensityStr(
                            formatInputNum(draftMetrics.recommendedDensity, 3)
                          )
                        }
                        className="text-[11px] font-medium text-[#9A7B00] dark:text-[#E6C800] hover:underline whitespace-nowrap"
                      >
                        = {formatDensityRu(draftMetrics.recommendedDensity)}
                      </button>
                    )}
                  </div>
                )}

                <input
                  type="text"
                  placeholder="Комментарий (необязательно)"
                  value={noteStr}
                  onChange={(e) => setNoteStr(e.target.value)}
                  className="flex-1 min-w-[180px] max-w-xs h-8 px-2.5 text-xs bg-[#F8F9FA] dark:bg-[#121519] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                />
              </div>

              <button
                type="submit"
                disabled={savingMeasurement}
                className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                {savingMeasurement ? 'Сохранение...' : 'Записать замер'}
              </button>
            </div>
          </form>

          {/* Operational Measurements Table */}
          <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#ECEFF2] dark:border-[#2C323B] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  Журнал контрольных замеров плотности
                </h3>
                <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  Записей: {filteredMeasurementRows.length} · Светофор:{' '}
                  <span className="text-[#1F6E2B] dark:text-[#46B958] font-medium">Норма</span> /{' '}
                  <span className="text-[#9A6700] dark:text-[#F5B942] font-medium">Внимание</span> /{' '}
                  <span className="text-[#B91C1C] dark:text-[#F87171] font-medium">Коррекция</span>
                </p>
              </div>
            </div>

            {filteredMeasurementRows.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-2">
                <p className="text-sm font-medium text-[#121417] dark:text-[#F3F5F7]">
                  Контрольных замеров пока нет
                </p>
                <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA] max-w-md mx-auto">
                  Введите текущее показание УЗГ в форме выше и нажмите «Shelf», чтобы автоматически
                  подтянуть полную реализацию с начала смены и рассчитать реальную плотность.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-[#F4F5F7] dark:bg-[#23282F] border-b border-[#D4DAE1] dark:border-[#3A414B] text-[#5B6470] dark:text-[#A7B0BA]">
                      <th className="py-2.5 px-3 text-left font-semibold whitespace-nowrap">№</th>
                      <th className="py-2.5 px-3 text-left font-semibold whitespace-nowrap">
                        Период замера
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">
                        Реализация, м³
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">
                        Плотн. на колонке
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">
                        УЗГ нач
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">
                        УЗГ кон
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap bg-[#FDF8D6]/50 dark:bg-[#2E2B14]/40">
                        Поступило, м³
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap bg-[#FDF8D6]/50 dark:bg-[#2E2B14]/40">
                        Плотн. реальная
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap bg-[#FDF8D6]/50 dark:bg-[#2E2B14]/40">
                        Разбаланс, м³
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap bg-[#FDF8D6]/50 dark:bg-[#2E2B14]/40">
                        % потерь
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">
                        На компе реализации
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">
                        Действия
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECEFF2] dark:divide-[#2C323B]">
                    {filteredMeasurementRows.map(({ entry, metrics }, idx) => {
                      const canEdit = canOperatorEditMeasurement(entry);
                      const sameDay = entry.startIsoDate === entry.endIsoDate;
                      return (
                        <tr
                          key={entry.id}
                          className="hover:bg-[#F8F9FA] dark:hover:bg-[#23282F]/60 transition-colors"
                        >
                          <td className="py-2.5 px-3 font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                              {sameDay
                                ? `${isoToRuDate(entry.startIsoDate)} ${entry.startTime}–${entry.endTime}`
                                : `${isoToRuDate(entry.startIsoDate)} ${entry.startTime} → ${isoToRuDate(entry.endIsoDate)} ${entry.endTime}`}
                            </div>
                            <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] flex items-center gap-1.5">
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
                                  <span>{entry.createdBy}</span>
                                </>
                              )}
                              {entry.note && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="truncate max-w-[160px]" title={entry.note}>
                                    {entry.note}
                                  </span>
                                </>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-[#121417] dark:text-[#F3F5F7]">
                            {formatRuNum(entry.soldM3, 1)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                            {formatDensityRu(entry.dispenserDensity)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                            {formatRuNum(entry.uzgStartM3, 0)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                            {formatRuNum(entry.uzgEndM3, 0)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium bg-[#FDF8D6]/30 dark:bg-[#2E2B14]/20 text-[#121417] dark:text-[#F3F5F7]">
                            <div className="inline-flex items-center gap-1">
                              {metrics.lowVolumeWarning && (
                                <span
                                  title={`Малый объём (< ${densityControl.settings.minReliableVolumeM3} м³)`}
                                >
                                  <AlertTriangle className="w-3 h-3 text-[#D97706] dark:text-[#F5B942]" />
                                </span>
                              )}
                              {formatRuNum(metrics.receivedM3, 1)}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold bg-[#FDF8D6]/30 dark:bg-[#2E2B14]/20 text-[#121417] dark:text-[#F3F5F7]">
                            {formatDensityRu(metrics.realDensity)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium bg-[#FDF8D6]/30 dark:bg-[#2E2B14]/20 text-[#121417] dark:text-[#F3F5F7]">
                            {metrics.imbalanceM3 !== null
                              ? formatRuNum(metrics.imbalanceM3, 1)
                              : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap bg-[#FDF8D6]/30 dark:bg-[#2E2B14]/20">
                            <span
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border font-mono tabular-nums font-semibold ${getTrafficLightCellClasses(
                                metrics.trafficLight
                              )}`}
                            >
                              {formatLossPctRu(metrics.lossPct)}
                              <span className="font-sans text-[10px] font-semibold">
                                {trafficLightLabelRu(metrics.trafficLight)}
                              </span>
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="font-mono tabular-nums font-bold text-[#9A7B00] dark:text-[#E6C800]">
                              {formatDensityRu(metrics.recommendedDensity)}
                            </div>
                            {entry.appliedNewDensity !== null &&
                              entry.appliedNewDensity !== undefined && (
                                <div className="text-[11px] font-mono tabular-nums text-[#1F6E2B] dark:text-[#46B958] inline-flex items-center gap-0.5">
                                  <ArrowRight className="w-3 h-3" />
                                  {formatDensityRu(entry.appliedNewDensity)}
                                </div>
                              )}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => openEditMeasurement(entry)}
                                  title="Редактировать замер"
                                  className="p-1.5 text-[#5B6470] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded hover:bg-[#ECEFF2] dark:hover:bg-[#2C323B]"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {canManageDensity && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteMeasurement(entry.id)}
                                  title="Удалить замер"
                                  className="p-1.5 text-[#5B6470] hover:text-[#DC2626] dark:hover:text-[#F87171] rounded hover:bg-[#FEF2F2] dark:hover:bg-[#2E1619]"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>

                  {measurementsSummary.count > 0 && (
                    <tfoot>
                      <tr className="bg-[#F4F5F7] dark:bg-[#23282F] border-t-2 border-[#D4DAE1] dark:border-[#3A414B] font-semibold">
                        <td colSpan={2} className="py-2.5 px-3 text-left text-[#121417] dark:text-[#F3F5F7]">
                          Итого / средневзвешенно ({measurementsSummary.count})
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                          {formatRuNum(measurementsSummary.totalSoldM3, 1)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                          {formatDensityRu(measurementsSummary.weightedDispenserDensity)}
                        </td>
                        <td colSpan={2} className="py-2.5 px-3 text-right text-[#5B6470] dark:text-[#A7B0BA]">
                          —
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                          {formatRuNum(measurementsSummary.totalReceivedM3, 1)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                          {formatDensityRu(measurementsSummary.weightedRealDensity)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                          {formatRuNum(measurementsSummary.totalImbalanceM3, 1)}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border font-mono tabular-nums font-semibold ${getTrafficLightCellClasses(
                              measurementsSummary.trafficLight
                            )}`}
                          >
                            {formatLossPctRu(measurementsSummary.totalLossPct)}
                            <span className="font-sans text-[10px]">
                              {trafficLightLabelRu(measurementsSummary.trafficLight)}
                            </span>
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#9A7B00] dark:text-[#E6C800]">
                          {formatDensityRu(measurementsSummary.recommendedDensity)}
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 2: Shift-by-Shift Density Control from Journal                   */}
      {/* ==================================================================== */}
      {subTab === 'shifts' && (
        <div className="space-y-4">
          {/* Dispenser Density History Strip */}
          <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  История установленной плотности на колонке
                </h3>
                <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  Каждая смена журнала автоматически берёт плотность, действовавшую на момент её начала · Клик по ячейке плотности в таблице ниже позволяет зафиксировать смену настройки с нужной даты
                </p>
              </div>
              <button
                type="button"
                onClick={() => openDispenserChangeModal()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] rounded-md whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Добавить установку
              </button>
            </div>

            {densityControl.dispenserHistory.length === 0 ? (
              <div className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                История переключений пока пуста — для всех смен применяется текущая плотность{' '}
                <strong className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                  {formatDensityRu(densityControl.currentDispenserDensity)} кг/м³
                </strong>
                .
              </div>
            ) : (
              <div className="divide-y divide-[#ECEFF2] dark:divide-[#2C323B] border-t border-[#ECEFF2] dark:border-[#2C323B]">
                {[...densityControl.dispenserHistory].reverse().slice(0, 8).map((item) => (
                  <div
                    key={item.id}
                    className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                        с {isoToRuDate(item.isoDate)} {item.timeHHMM}
                      </span>
                      <span className="font-mono tabular-nums font-bold text-[#9A7B00] dark:text-[#E6C800]">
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
                      Реальная плотность газа · Установка на колонке · Рекомендация на комп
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
                      <span className="w-3 h-0.5 bg-[#2E8B3C] dark:bg-[#46B958] inline-block" />
                      На компе
                    </span>
                  </div>
                </div>
                <div className="h-[240px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={shiftChartData} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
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
                        stroke={isDark ? '#46B958' : '#2E8B3C'}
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
                <div className="h-[240px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={shiftChartData} margin={{ top: 8, right: 8, left: -16, bottom: 4 }}>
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
                        fill={isDark ? '#46B958' : '#2E8B3C'}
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

          {/* Shift-Level Density Control Table */}
          <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#ECEFF2] dark:border-[#2C323B] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  Сменный контроль плотности по «Журналу показателей»
                </h3>
                <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  Смен с данными УЗГ и реализации: {filteredShiftRows.length} · Показаны последние смены сверху
                </p>
              </div>
            </div>

            {filteredShiftRows.length === 0 ? (
              <div className="px-6 py-12 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                За выбранный период нет смен с одновременно заполненными УЗГ и реализацией.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-[#F4F5F7] dark:bg-[#23282F] border-b border-[#D4DAE1] dark:border-[#3A414B] text-[#5B6470] dark:text-[#A7B0BA]">
                      <th className="py-2.5 px-3 text-left font-semibold whitespace-nowrap">
                        Дата / Смена
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">
                        Реализация, м³
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">
                        Плотн. на колонке
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">
                        УЗГ нач
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">
                        УЗГ кон
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap bg-[#FDF8D6]/50 dark:bg-[#2E2B14]/40">
                        Поступило, м³
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap bg-[#FDF8D6]/50 dark:bg-[#2E2B14]/40">
                        Плотн. реальная
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap bg-[#FDF8D6]/50 dark:bg-[#2E2B14]/40">
                        Разбаланс, м³
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap bg-[#FDF8D6]/50 dark:bg-[#2E2B14]/40">
                        % потерь
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">
                        На компе реализации
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECEFF2] dark:divide-[#2C323B]">
                    {[...filteredShiftRows].reverse().map((sr) => {
                      const canSetForShift =
                        canManageDensity ||
                        sr.isoDate === operatorWindow.todayIso ||
                        sr.isoDate === operatorWindow.yesterdayIso;
                      return (
                        <tr
                          key={sr.shiftId}
                          className="hover:bg-[#F8F9FA] dark:hover:bg-[#23282F]/60 transition-colors"
                        >
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="font-medium text-[#121417] dark:text-[#F3F5F7]">
                              {sr.dateRu} · {sr.shiftLabel}
                            </div>
                            {sr.machinist && (
                              <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                                {sr.machinist}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-[#121417] dark:text-[#F3F5F7]">
                            {formatRuNum(sr.soldM3, 1)}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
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
                                className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] underline decoration-dotted underline-offset-4 hover:text-[#9A7B00] dark:hover:text-[#E6C800]"
                              >
                                {formatDensityRu(sr.dispenserDensity)}
                              </button>
                            ) : (
                              <span className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                                {formatDensityRu(sr.dispenserDensity)}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                            {sr.uzgStartM3 !== null ? formatRuNum(sr.uzgStartM3, 0) : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                            {sr.uzgEndM3 !== null ? formatRuNum(sr.uzgEndM3, 0) : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium bg-[#FDF8D6]/30 dark:bg-[#2E2B14]/20 text-[#121417] dark:text-[#F3F5F7]">
                            {formatRuNum(sr.metrics.receivedM3, 1)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold bg-[#FDF8D6]/30 dark:bg-[#2E2B14]/20 text-[#121417] dark:text-[#F3F5F7]">
                            {formatDensityRu(sr.metrics.realDensity)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium bg-[#FDF8D6]/30 dark:bg-[#2E2B14]/20 text-[#121417] dark:text-[#F3F5F7]">
                            {sr.metrics.imbalanceM3 !== null
                              ? formatRuNum(sr.metrics.imbalanceM3, 1)
                              : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap bg-[#FDF8D6]/30 dark:bg-[#2E2B14]/20">
                            <span
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border font-mono tabular-nums font-semibold ${getTrafficLightCellClasses(
                                sr.metrics.trafficLight
                              )}`}
                            >
                              {formatLossPctRu(sr.metrics.lossPct)}
                              <span className="font-sans text-[10px] font-semibold">
                                {trafficLightLabelRu(sr.metrics.trafficLight)}
                              </span>
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#9A7B00] dark:text-[#E6C800]">
                            {formatDensityRu(sr.metrics.recommendedDensity)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>

                  {shiftsSummary.count > 0 && (
                    <tfoot>
                      <tr className="bg-[#F4F5F7] dark:bg-[#23282F] border-t-2 border-[#D4DAE1] dark:border-[#3A414B] font-semibold">
                        <td className="py-2.5 px-3 text-left text-[#121417] dark:text-[#F3F5F7]">
                          Итого за период ({shiftsSummary.count} смен)
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                          {formatRuNum(shiftsSummary.totalSoldM3, 1)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                          {formatDensityRu(shiftsSummary.weightedDispenserDensity)}
                        </td>
                        <td colSpan={2} className="py-2.5 px-3 text-right text-[#5B6470] dark:text-[#A7B0BA]">
                          —
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                          {formatRuNum(shiftsSummary.totalReceivedM3, 1)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                          {formatDensityRu(shiftsSummary.weightedRealDensity)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                          {formatRuNum(shiftsSummary.totalImbalanceM3, 1)}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border font-mono tabular-nums font-semibold ${getTrafficLightCellClasses(
                              shiftsSummary.trafficLight
                            )}`}
                          >
                            {formatLossPctRu(shiftsSummary.totalLossPct)}
                            <span className="font-sans text-[10px]">
                              {trafficLightLabelRu(shiftsSummary.trafficLight)}
                            </span>
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#9A7B00] dark:text-[#E6C800]">
                          {formatDensityRu(shiftsSummary.recommendedDensity)}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}
          </div>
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
