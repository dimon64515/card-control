import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  FileSpreadsheet,
  History,
  Lock,
  RefreshCw,
  Terminal,
  Upload,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  EquipmentJournalDocument,
  EquipmentShiftEntry,
  EquipmentShiftKind,
  OperatorEditWindow,
  SkuParsedShiftImport,
  SkuServerStatusResponse,
  SkuTelemetrySnapshot,
  SkuUnitId,
} from '../types';
import {
  formatDurationHMS,
  formatMeterHM,
  formatRuNum,
  isoToRuDate,
  shiftKindLabel,
  sortEntries,
} from '../formulaEngine';
import { SKU_CHANNELS } from '../skuEngine';
import {
  applySkuShiftUpdatesOnServer,
  fetchSkuHistoryOnServer,
  fetchSkuStatus,
  getOperatorEditRangeClient,
  importSkuCsvOnServer,
  isShiftEditableByOperatorClient,
  pollSkuCompressorsOnServer,
} from '../storageClient';
import { UserRole } from '../../../lib/authClient';

export interface SkuImportModalProps {
  isOpen: boolean;
  userRole: UserRole;
  todayIso: string;
  operatorWindow: OperatorEditWindow;
  entries: EquipmentShiftEntry[];
  preset?: { isoDate: string; shiftKind?: EquipmentShiftKind } | null;
  onClose: () => void;
  onApplyServerDoc: (
    nextDoc: EquipmentJournalDocument,
    updatedAt?: string,
    nextWin?: OperatorEditWindow
  ) => void;
  onNotify: (type: 'ok' | 'err', text: string) => void;
}

type ModalTab = 'live' | 'csv' | 'history';

function getDefaultShiftTarget(
  win: OperatorEditWindow,
  preset?: { isoDate: string; shiftKind?: EquipmentShiftKind } | null
): { isoDate: string; shiftKind: EquipmentShiftKind } {
  if (preset?.isoDate) {
    return {
      isoDate: preset.isoDate,
      shiftKind: preset.shiftKind || (win.allowPrevNight ? 'night' : 'day'),
    };
  }
  if (win.allowPrevNight) {
    return { isoDate: win.yesterdayIso, shiftKind: 'night' };
  }
  if (win.serverHour >= 21) {
    return { isoDate: win.todayIso, shiftKind: 'night' };
  }
  return { isoDate: win.todayIso, shiftKind: 'day' };
}

function formatCapturedAtRu(iso: string | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatShiftKey(isoDate: string, shiftKind: EquipmentShiftKind): string {
  return `${isoDate}__${shiftKind}`;
}

export const SkuImportModal: React.FC<SkuImportModalProps> = ({
  isOpen,
  userRole,
  operatorWindow,
  entries,
  preset,
  onClose,
  onApplyServerDoc,
  onNotify,
}) => {
  const isOperator = userRole === 'operator';
  const operatorRange = useMemo(
    () => getOperatorEditRangeClient(operatorWindow),
    [operatorWindow]
  );

  const initialTarget = useMemo(
    () => getDefaultShiftTarget(operatorWindow, preset),
    [operatorWindow, preset]
  );

  const [tab, setTab] = useState<ModalTab>('live');
  const [status, setStatus] = useState<SkuServerStatusResponse | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState(false);
  const [isPolling, setIsPolling] = useState(false);
  const [pollingUnitId, setPollingUnitId] = useState<SkuUnitId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // Target shift for live apply
  const [targetIsoDate, setTargetIsoDate] = useState(initialTarget.isoDate);
  const [targetShiftKind, setTargetShiftKind] = useState<EquipmentShiftKind>(
    initialTarget.shiftKind
  );
  const [selectedUnits, setSelectedUnits] = useState<Record<SkuUnitId, boolean>>({
    ku1: true,
    ku2: true,
    ku3: true,
  });
  const [expandedUnit, setExpandedUnit] = useState<SkuUnitId | null>(null);
  const [isApplying, setIsApplying] = useState(false);

  // CSV / console import state
  const [csvShifts, setCsvShifts] = useState<SkuParsedShiftImport[]>([]);
  const [csvMeta, setCsvMeta] = useState<{
    fileName: string;
    totalRows: number;
    skippedRows: number;
    warnings: string[];
  } | null>(null);
  const [selectedCsvShiftKeys, setSelectedCsvShiftKeys] = useState<Record<string, boolean>>({});
  const [isImportingCsv, setIsImportingCsv] = useState(false);
  const [showConsolePaste, setShowConsolePaste] = useState(false);
  const [consoleText, setConsoleText] = useState('');
  const csvFileInputRef = useRef<HTMLInputElement>(null);

  // History tab state
  const [historySnapshots, setHistorySnapshots] = useState<SkuTelemetrySnapshot[]>([]);
  const [historyShifts, setHistoryShifts] = useState<SkuParsedShiftImport[]>([]);
  const [selectedHistoryKeys, setSelectedHistoryKeys] = useState<Record<string, boolean>>({});
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  const sortedEntries = useMemo(() => sortEntries(entries), [entries]);

  const entryMap = useMemo(() => {
    const map = new Map<string, EquipmentShiftEntry>();
    for (const e of sortedEntries) {
      map.set(formatShiftKey(e.isoDate, e.shiftKind), e);
    }
    return map;
  }, [sortedEntries]);

  const existingTargetEntry = useMemo(
    () => entryMap.get(formatShiftKey(targetIsoDate, targetShiftKind)) || null,
    [entryMap, targetIsoDate, targetShiftKind]
  );

  // Previous readings right before target shift so we can show shift delta preview
  const prevMetersForTarget = useMemo(() => {
    const order: Record<EquipmentShiftKind, number> = {
      '00:00 - 08:00': 0,
      day: 1,
      night: 2,
    };
    let ku1: number | null = null;
    let ku2: number | null = null;
    let ku3: number | null = null;
    for (const e of sortedEntries) {
      const before =
        e.isoDate < targetIsoDate ||
        (e.isoDate === targetIsoDate && order[e.shiftKind] < order[targetShiftKind]);
      if (!before) break;
      if (e.ku1ReadingMin !== null && e.ku1ReadingMin > 0) ku1 = e.ku1ReadingMin;
      if (e.ku2ReadingMin !== null && e.ku2ReadingMin > 0) ku2 = e.ku2ReadingMin;
      if (e.ku3ReadingMin !== null && e.ku3ReadingMin > 0) ku3 = e.ku3ReadingMin;
    }
    return { ku1, ku2, ku3 };
  }, [sortedEntries, targetIsoDate, targetShiftKind]);

  const loadStatus = useCallback(async () => {
    setIsLoadingStatus(true);
    setError(null);
    try {
      const st = await fetchSkuStatus();
      setStatus(st);
      setSelectedUnits({
        ku1: Boolean(st.latestByUnit.ku1?.online && st.latestByUnit.ku1?.readingMin !== null),
        ku2: Boolean(st.latestByUnit.ku2?.online && st.latestByUnit.ku2?.readingMin !== null),
        ku3: Boolean(st.latestByUnit.ku3?.online && st.latestByUnit.ku3?.readingMin !== null),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить статус СКУ.');
    } finally {
      setIsLoadingStatus(false);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    setIsLoadingHistory(true);
    try {
      const res = await fetchSkuHistoryOnServer({ limit: 100 });
      setHistorySnapshots(res.snapshots);
      setHistoryShifts(res.shifts);
      const sel: Record<string, boolean> = {};
      for (const s of res.shifts.slice(0, 4)) {
        const editable =
          !isOperator ||
          isShiftEditableByOperatorClient(s.isoDate, s.shiftKind, operatorWindow);
        if (editable) {
          sel[formatShiftKey(s.isoDate, s.shiftKind)] = true;
        }
      }
      setSelectedHistoryKeys(sel);
    } catch {
      // non-fatal
    } finally {
      setIsLoadingHistory(false);
    }
  }, [isOperator, operatorWindow]);

  useEffect(() => {
    if (!isOpen) return;
    void loadStatus();
  }, [isOpen, loadStatus]);

  useEffect(() => {
    if (!isOpen || tab !== 'history') return;
    void loadHistory();
  }, [isOpen, tab, loadHistory]);

  if (!isOpen) return null;

  const handlePollUnits = async (unitIds?: SkuUnitId[]) => {
    setIsPolling(true);
    setPollingUnitId(unitIds && unitIds.length === 1 ? unitIds[0] : null);
    setError(null);
    setInfoMsg(null);
    try {
      const res = await pollSkuCompressorsOnServer(unitIds ? { unitIds } : undefined);
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              lastPollAt: res.polledAt,
              latestByUnit: res.latestByUnit,
              calibration: res.calibration,
            }
          : prev
      );
      setSelectedUnits((prev) => {
        const next = { ...prev };
        for (const r of res.results) {
          next[r.unitId] = Boolean(r.online && r.readingMin !== null);
        }
        return next;
      });
      const onlineCount = res.results.filter((r) => r.online).length;
      if (onlineCount > 0) {
        setInfoMsg(
          `Опрос завершён: на связи ${onlineCount} из ${res.results.length} установок. Проверьте смену и нажмите «Записать в журнал».`
        );
      } else {
        setError(
          'Ни одна из установок СКУ не ответила по TCP :1966. Проверьте сеть 192.168.3.0/24 (Tailscale / LAN) или импортируйте kompressor_watch.csv.'
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка опроса СКУ.');
    } finally {
      setIsPolling(false);
      setPollingUnitId(null);
    }
  };

  const canWriteTargetShift =
    !isOperator || isShiftEditableByOperatorClient(targetIsoDate, targetShiftKind, operatorWindow);

  const selectedLiveUnits = (['ku1', 'ku2', 'ku3'] as SkuUnitId[]).filter((uid) => {
    const snap = status?.latestByUnit[uid];
    return Boolean(selectedUnits[uid] && snap && snap.readingMin !== null && snap.readingMin > 0);
  });

  const handleApplyLive = async () => {
    if (!canWriteTargetShift) {
      setError(
        `Оператор может записывать показания только в пределах ±${operatorRange.windowDays} дня.`
      );
      return;
    }
    if (selectedLiveUnits.length === 0) {
      setError('Выберите хотя бы одну установку КУ с распознанными моточасами.');
      return;
    }
    setIsApplying(true);
    setError(null);
    try {
      const update: {
        isoDate: string;
        shiftKind: EquipmentShiftKind;
        ku1ReadingMin?: number | null;
        ku2ReadingMin?: number | null;
        ku3ReadingMin?: number | null;
      } = {
        isoDate: targetIsoDate,
        shiftKind: targetShiftKind,
      };
      if (selectedLiveUnits.includes('ku1')) {
        update.ku1ReadingMin = status?.latestByUnit.ku1?.readingMin ?? null;
      }
      if (selectedLiveUnits.includes('ku2')) {
        update.ku2ReadingMin = status?.latestByUnit.ku2?.readingMin ?? null;
      }
      if (selectedLiveUnits.includes('ku3')) {
        update.ku3ReadingMin = status?.latestByUnit.ku3?.readingMin ?? null;
      }

      const res = await applySkuShiftUpdatesOnServer({
        source: 'sku_live',
        updates: [update],
      });
      if (!res.ok || !res.doc) {
        setError(res.error || 'Не удалось сохранить показания КУ в журнал.');
        return;
      }
      onApplyServerDoc(res.doc, res.updatedAt, res.operatorWindow);
      onNotify(
        'ok',
        `Показания ${selectedLiveUnits.map((u) => u.toUpperCase()).join(', ')} записаны в смену ${isoToRuDate(targetIsoDate)} (${shiftKindLabel(targetShiftKind)}).`
      );
      onClose();
    } finally {
      setIsApplying(false);
    }
  };

  const handleProcessCsvResult = (res: {
    fileName: string;
    totalRows: number;
    skippedRows: number;
    warnings: string[];
    shifts: SkuParsedShiftImport[];
    latestByUnit: Partial<Record<SkuUnitId, SkuTelemetrySnapshot>>;
    historyCount: number;
  }) => {
    setCsvShifts(res.shifts);
    setCsvMeta({
      fileName: res.fileName,
      totalRows: res.totalRows,
      skippedRows: res.skippedRows,
      warnings: res.warnings,
    });
    setStatus((prev) =>
      prev
        ? { ...prev, latestByUnit: res.latestByUnit, historyCount: res.historyCount }
        : prev
    );
    const nextSel: Record<string, boolean> = {};
    for (const s of res.shifts) {
      const editable =
        !isOperator || isShiftEditableByOperatorClient(s.isoDate, s.shiftKind, operatorWindow);
      if (editable) {
        nextSel[formatShiftKey(s.isoDate, s.shiftKind)] = true;
      }
    }
    setSelectedCsvShiftKeys(nextSel);
  };

  const handleUploadCsvFile = async (file: File) => {
    setIsImportingCsv(true);
    setError(null);
    setInfoMsg(null);
    try {
      const text = await file.text();
      const res = await importSkuCsvOnServer({
        source: 'upload',
        text,
        fileName: file.name,
      });
      handleProcessCsvResult(res);
      setInfoMsg(
        `Обработано строк: ${res.totalRows}. Найдено смен с показаниями КУ: ${res.shifts.length}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка разбора файла kompressor_watch.csv.');
    } finally {
      setIsImportingCsv(false);
    }
  };

  const handleReadServerWatchCsv = async () => {
    setIsImportingCsv(true);
    setError(null);
    setInfoMsg(null);
    try {
      const res = await importSkuCsvOnServer({ source: 'server_file' });
      handleProcessCsvResult(res);
      setInfoMsg(
        `Прочитан файл «${res.fileName}» (${res.totalRows} строк). Найдено смен: ${res.shifts.length}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось прочитать kompressor_watch.csv с сервера.');
    } finally {
      setIsImportingCsv(false);
    }
  };

  const handleParseConsolePaste = async () => {
    if (!consoleText.trim()) {
      setError('Вставьте строки вывода kompressor_watch.py.');
      return;
    }
    setIsImportingCsv(true);
    setError(null);
    setInfoMsg(null);
    try {
      const res = await importSkuCsvOnServer({
        source: 'console',
        text: consoleText,
      });
      handleProcessCsvResult(res);
      setShowConsolePaste(false);
      setConsoleText('');
      setInfoMsg(`Распознано ${res.totalRows} замеров из текста. Смен: ${res.shifts.length}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось разобрать текст вывода.');
    } finally {
      setIsImportingCsv(false);
    }
  };

  const handleApplyBatchShifts = async (
    list: SkuParsedShiftImport[],
    selectedMap: Record<string, boolean>,
    source: 'sku_csv' | 'sku_live'
  ) => {
    const chosen = list.filter((s) => {
      const key = formatShiftKey(s.isoDate, s.shiftKind);
      if (!selectedMap[key]) return false;
      if (isOperator && !isShiftEditableByOperatorClient(s.isoDate, s.shiftKind, operatorWindow)) {
        return false;
      }
      return (
        s.ku1ReadingMin !== null || s.ku2ReadingMin !== null || s.ku3ReadingMin !== null
      );
    });

    if (chosen.length === 0) {
      setError('Выберите хотя бы одну доступную смену для записи.');
      return;
    }

    setIsApplying(true);
    setError(null);
    try {
      const res = await applySkuShiftUpdatesOnServer({
        source,
        updates: chosen.map((s) => ({
          isoDate: s.isoDate,
          shiftKind: s.shiftKind,
          ...(s.ku1ReadingMin !== null ? { ku1ReadingMin: s.ku1ReadingMin } : {}),
          ...(s.ku2ReadingMin !== null ? { ku2ReadingMin: s.ku2ReadingMin } : {}),
          ...(s.ku3ReadingMin !== null ? { ku3ReadingMin: s.ku3ReadingMin } : {}),
        })),
      });
      if (!res.ok || !res.doc) {
        setError(res.error || 'Не удалось записать показания КУ в журнал.');
        return;
      }
      onApplyServerDoc(res.doc, res.updatedAt, res.operatorWindow);
      onNotify(
        'ok',
        `Показания КУ записаны в журнал по ${res.appliedCount ?? chosen.length} сменам.`
      );
      onClose();
    } finally {
      setIsApplying(false);
    }
  };

  const renderShiftImportTable = (
    shiftsList: SkuParsedShiftImport[],
    selectedMap: Record<string, boolean>,
    setSelectedMap: React.Dispatch<React.SetStateAction<Record<string, boolean>>>,
    source: 'sku_csv' | 'sku_live'
  ) => {
    const selectedCount = shiftsList.filter((s) => {
      const key = formatShiftKey(s.isoDate, s.shiftKind);
      return (
        selectedMap[key] &&
        (!isOperator || isShiftEditableByOperatorClient(s.isoDate, s.shiftKind, operatorWindow))
      );
    }).length;

    return (
      <div className="space-y-3">
        <div className="border border-[#D4DAE1] dark:border-[#3A414B] rounded-xl overflow-x-auto max-h-[340px] overflow-y-auto">
          <table className="w-full text-xs border-collapse">
            <thead className="sticky top-0 bg-[#ECEFF2] dark:bg-[#23282F] border-b border-[#D4DAE1] dark:border-[#3A414B] text-[#5B6470] dark:text-[#A7B0BA]">
              <tr>
                <th className="w-9 px-2.5 py-2 text-center">
                  <input
                    type="checkbox"
                    aria-label="Выбрать все смены"
                    checked={selectedCount > 0 && selectedCount === shiftsList.length}
                    onChange={(e) => {
                      const next: Record<string, boolean> = {};
                      if (e.target.checked) {
                        for (const s of shiftsList) {
                          if (
                            !isOperator ||
                            isShiftEditableByOperatorClient(s.isoDate, s.shiftKind, operatorWindow)
                          ) {
                            next[formatShiftKey(s.isoDate, s.shiftKind)] = true;
                          }
                        }
                      }
                      setSelectedMap(next);
                    }}
                    className="rounded border-[#BFC7D1] accent-[#E6C800]"
                  />
                </th>
                <th className="px-2.5 py-2 text-left font-semibold">Смена</th>
                <th className="px-2.5 py-2 text-left font-semibold">Снимок</th>
                <th className="px-2.5 py-2 text-right font-semibold">КУ 1 (ч:мм)</th>
                <th className="px-2.5 py-2 text-right font-semibold">КУ 2 (ч:мм)</th>
                <th className="px-2.5 py-2 text-right font-semibold">КУ 3 (ч:мм)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#D4DAE1] dark:divide-[#2B313A]">
              {shiftsList.map((s) => {
                const key = formatShiftKey(s.isoDate, s.shiftKind);
                const editable =
                  !isOperator ||
                  isShiftEditableByOperatorClient(s.isoDate, s.shiftKind, operatorWindow);
                const existing = entryMap.get(key);

                const renderCell = (
                  incoming: number | null,
                  current: number | null | undefined
                ) => {
                  if (incoming === null) {
                    return <span className="text-[#94A3B8]">—</span>;
                  }
                  const hasPrev = current !== null && current !== undefined && current !== incoming;
                  return (
                    <span className="font-mono tabular-nums">
                      {hasPrev && (
                        <span className="text-[#7A8491] line-through mr-1.5 text-[11px]">
                          {formatMeterHM(current)}
                        </span>
                      )}
                      <span className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                        {formatMeterHM(incoming)}
                      </span>
                    </span>
                  );
                };

                return (
                  <tr
                    key={key}
                    className={
                      editable
                        ? 'hover:bg-[#F4F5F7] dark:hover:bg-[#23282F]'
                        : 'opacity-55 bg-[#F8FAFC] dark:bg-[#171A1F]'
                    }
                  >
                    <td className="px-2.5 py-2 text-center">
                      {editable ? (
                        <input
                          type="checkbox"
                          checked={Boolean(selectedMap[key])}
                          onChange={(e) =>
                            setSelectedMap((prev) => ({ ...prev, [key]: e.target.checked }))
                          }
                          className="rounded border-[#BFC7D1] accent-[#E6C800]"
                        />
                      ) : (
                        <Lock
                          className="w-3.5 h-3.5 mx-auto text-[#7A8491]"
                          aria-label="Вне окна редактирования оператора"
                        />
                      )}
                    </td>
                    <td className="px-2.5 py-2 whitespace-nowrap">
                      <span className="font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7]">
                        {isoToRuDate(s.isoDate)}
                      </span>
                      <span className="mx-1.5 text-[#94A3B8]">·</span>
                      <span className="text-[#5B6470] dark:text-[#A7B0BA]">
                        {shiftKindLabel(s.shiftKind)}
                      </span>
                    </td>
                    <td className="px-2.5 py-2 font-mono tabular-nums text-[11px] text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                      {s.capturedTimeLabel || '—'}
                    </td>
                    <td className="px-2.5 py-2 text-right whitespace-nowrap">
                      {renderCell(s.ku1ReadingMin, existing?.ku1ReadingMin)}
                    </td>
                    <td className="px-2.5 py-2 text-right whitespace-nowrap">
                      {renderCell(s.ku2ReadingMin, existing?.ku2ReadingMin)}
                    </td>
                    <td className="px-2.5 py-2 text-right whitespace-nowrap">
                      {renderCell(s.ku3ReadingMin, existing?.ku3ReadingMin)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
            Выбрано смен: <strong className="font-mono text-[#121417] dark:text-[#F3F5F7]">{selectedCount}</strong>
            {isOperator && (
              <span className="ml-2">
                · Окно оператора: ±{operatorRange.windowDays} дня
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={isApplying || selectedCount === 0}
            onClick={() => void handleApplyBatchShifts(shiftsList, selectedMap, source)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] rounded-lg disabled:opacity-45 transition-colors whitespace-nowrap"
          >
            <Check className="w-4 h-4" />
            {isApplying ? 'Сохранение...' : `Записать выбранные (${selectedCount})`}
          </button>
        </div>
      </div>
    );
  };

  const units = status?.config.units || [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/50 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Импорт показаний компрессоров КУ (СКУ)"
    >
      <div className="w-full max-w-5xl max-h-[92vh] flex flex-col bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#D4DAE1] dark:border-[#2B313A] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#0284C7] dark:text-[#38BDF8] shrink-0" />
              <h2 className="text-sm font-bold text-[#121417] dark:text-[#F3F5F7] truncate">
                Импорт показаний КУ — компрессоры СКУ
              </h2>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
              <span>Протокол Qt_Kompressor TCP :{status?.config.port ?? 1966}</span>
              <span aria-hidden="true">·</span>
              <span>
                {status?.calibration.active
                  ? `Калибровка: ${status.calibration.fileName}`
                  : 'Сырые float (моточасы и ПУСК точны)'}
              </span>
              {status?.lastPollAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    Опрос: {formatCapturedAtRu(status.lastPollAt)}
                  </span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно"
            className="p-1.5 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded-lg hover:bg-[#F4F5F7] dark:hover:bg-[#23282F] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Segmented Mode Tabs */}
        <div className="px-5 py-2.5 bg-[#F8FAFC] dark:bg-[#16191D] border-b border-[#D4DAE1] dark:border-[#2B313A] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="inline-flex items-center gap-1 p-1 bg-[#ECEFF2] dark:bg-[#23282F] rounded-lg">
            {(
              [
                { id: 'live' as const, label: 'Прямой опрос (TCP :1966)', icon: Wifi },
                { id: 'csv' as const, label: 'Импорт CSV / лога', icon: FileSpreadsheet },
                {
                  id: 'history' as const,
                  label: `История снимков${status?.historyCount ? ` (${status.historyCount})` : ''}`,
                  icon: History,
                },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setTab(t.id);
                    setError(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] shadow-xs font-semibold'
                      : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>

          {tab === 'live' && (
            <button
              type="button"
              disabled={isPolling || isLoadingStatus}
              onClick={() => void handlePollUnits()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0284C7] hover:bg-[#0369A1] rounded-lg disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isPolling ? 'animate-spin' : ''}`} />
              {isPolling ? 'Опрос СКУ...' : 'Опросить все СКУ'}
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="rounded-xl px-3.5 py-2.5 text-xs bg-[#FEF2F2] dark:bg-[#2A1519] border border-[#DC2626]/40 text-[#B91C1C] dark:text-[#FCA5A5] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {infoMsg && (
            <div className="rounded-xl px-3.5 py-2.5 text-xs bg-[#EDF7EF] dark:bg-[#16291A] border border-[#2E8B3C]/40 text-[#256D30] dark:text-[#46B958]">
              {infoMsg}
            </div>
          )}

          {/* TAB 1: LIVE TCP POLL */}
          {tab === 'live' && (
            <div className="space-y-4">
              {isLoadingStatus && !status ? (
                <div className="py-10 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  Загрузка конфигурации СКУ...
                </div>
              ) : (
                <>
                  {/* 3 Compressor Units Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                    {units.map((u) => {
                      const snap = status?.latestByUnit[u.unitId];
                      const prevMin = prevMetersForTarget[u.unitId];
                      const deltaMin =
                        snap?.readingMin !== null &&
                        snap?.readingMin !== undefined &&
                        prevMin !== null
                          ? snap.readingMin - prevMin
                          : null;
                      const isUnitPolling = isPolling && (!pollingUnitId || pollingUnitId === u.unitId);
                      const hasReading = Boolean(snap && snap.readingMin !== null && snap.readingMin > 0);
                      const isChecked = Boolean(selectedUnits[u.unitId] && hasReading);
                      const isExpanded = expandedUnit === u.unitId;

                      return (
                        <div
                          key={u.unitId}
                          className={`rounded-xl border p-3.5 flex flex-col justify-between gap-3 transition-colors ${
                            !u.enabled
                              ? 'border-[#D4DAE1] dark:border-[#2B313A] bg-[#F8FAFC] dark:bg-[#16191D] opacity-65'
                              : snap?.online
                                ? 'border-[#BAE6FD] dark:border-[#1E4B73] bg-white dark:bg-[#1F242B]'
                                : 'border-[#D4DAE1] dark:border-[#3A414B] bg-[#F8FAFC] dark:bg-[#181C21]'
                          }`}
                        >
                          <div className="space-y-2.5">
                            {/* Top Row: Checkbox + Unit Title + Single Refresh */}
                            <div className="flex items-start justify-between gap-2">
                              <label className="flex items-start gap-2 cursor-pointer min-w-0">
                                <input
                                  type="checkbox"
                                  disabled={!hasReading}
                                  checked={isChecked}
                                  onChange={(e) =>
                                    setSelectedUnits((prev) => ({
                                      ...prev,
                                      [u.unitId]: e.target.checked,
                                    }))
                                  }
                                  className="mt-0.5 rounded border-[#BFC7D1] accent-[#E6C800]"
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#121417] dark:text-[#F3F5F7]">
                                    <span>{u.label}</span>
                                    <span className="font-mono font-normal text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                                      {u.ip}:{u.port}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] truncate">
                                    {snap?.name || u.expectedName}
                                  </div>
                                </div>
                              </label>

                              <button
                                type="button"
                                disabled={isPolling || !u.enabled}
                                onClick={() => void handlePollUnits([u.unitId])}
                                title={`Опросить ${u.label} (${u.ip})`}
                                className="p-1 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#0284C7] dark:hover:text-[#38BDF8] rounded hover:bg-[#F4F5F7] dark:hover:bg-[#23282F] disabled:opacity-40 shrink-0"
                              >
                                <RefreshCw
                                  className={`w-3.5 h-3.5 ${isUnitPolling ? 'animate-spin' : ''}`}
                                />
                              </button>
                            </div>

                            {/* Status line (unboxed metadata with separators) */}
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                              {!snap ? (
                                <span className="text-[#7A8491]">Ещё не опрашивалась</span>
                              ) : snap.online ? (
                                <>
                                  <span
                                    className={`font-semibold ${
                                      snap.pusk
                                        ? 'text-[#16A34A] dark:text-[#4ADE80]'
                                        : 'text-[#5B6470] dark:text-[#A7B0BA]'
                                    }`}
                                  >
                                    {snap.pusk ? 'ПУСК (работает)' : 'Стоп'}
                                  </span>
                                  {snap.verPlk !== undefined && (
                                    <>
                                      <span className="text-[#94A3B8]">·</span>
                                      <span className="font-mono text-[#5B6470] dark:text-[#A7B0BA]">
                                        ПЛК {snap.verPlk} {snap.versiya || ''}
                                      </span>
                                    </>
                                  )}
                                  {snap.latencyMs !== undefined && (
                                    <>
                                      <span className="text-[#94A3B8]">·</span>
                                      <span className="font-mono tabular-nums text-[#7A8491]">
                                        {snap.latencyMs} мс
                                      </span>
                                    </>
                                  )}
                                </>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[#DC2626] dark:text-[#FCA5A5] font-medium">
                                  <WifiOff className="w-3 h-3 shrink-0" />
                                  <span className="truncate">{snap.error || 'Нет связи'}</span>
                                </span>
                              )}
                            </div>

                            {/* Moto-hours Primary Figure */}
                            <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#2B313A]">
                              <div className="flex items-baseline justify-between gap-2">
                                <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                                  Моточасы (xm3)
                                </span>
                                {deltaMin !== null && (
                                  <span
                                    className={`font-mono tabular-nums text-[11px] font-semibold ${
                                      deltaMin < 0
                                        ? 'text-[#DC2626] dark:text-[#FCA5A5]'
                                        : 'text-[#2E8B3C] dark:text-[#46B958]'
                                    }`}
                                  >
                                    {deltaMin >= 0 ? `+${formatDurationHMS(deltaMin)}` : 'меньше пред.'}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                                {snap?.readingMin !== null && snap?.readingMin !== undefined
                                  ? formatMeterHM(snap.readingMin, true)
                                  : '—'}
                              </div>
                              {snap?.xm3 && (
                                <div className="text-[11px] text-[#7A8491] font-mono">
                                  {snap.xm3}
                                </div>
                              )}
                            </div>

                            {/* Maintenance & Quick Telemetry */}
                            {snap?.online && (
                              <div className="space-y-1.5 pt-2 border-t border-[#E2E8F0] dark:border-[#2B313A] text-[11px]">
                                {snap.xm4 && (
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[#5B6470] dark:text-[#A7B0BA] truncate">
                                      {snap.x9 || 'До ТО'}
                                    </span>
                                    <span className="font-mono tabular-nums font-medium text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                                      {snap.xm4}
                                    </span>
                                  </div>
                                )}
                                <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                                  <span>
                                    Pрес:{' '}
                                    <strong className="text-[#121417] dark:text-[#F3F5F7]">
                                      {snap.values.Pres !== undefined
                                        ? formatRuNum(snap.values.Pres, 2)
                                        : '—'}
                                    </strong>
                                  </span>
                                  <span>
                                    Pвх:{' '}
                                    <strong className="text-[#121417] dark:text-[#F3F5F7]">
                                      {snap.values.Pinput !== undefined
                                        ? formatRuNum(snap.values.Pinput, 2)
                                        : '—'}
                                    </strong>
                                  </span>
                                  <span>
                                    Tгаз:{' '}
                                    <strong className="text-[#121417] dark:text-[#F3F5F7]">
                                      {snap.values.Tgas_out !== undefined
                                        ? formatRuNum(snap.values.Tgas_out, 1)
                                        : '—'}
                                    </strong>
                                  </span>
                                  <span>
                                    Tм:{' '}
                                    <strong className="text-[#121417] dark:text-[#F3F5F7]">
                                      {snap.values.Toil !== undefined
                                        ? formatRuNum(snap.values.Toil, 1)
                                        : '—'}
                                    </strong>
                                  </span>
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Expand 25 channels button */}
                          {snap?.online && (
                            <button
                              type="button"
                              onClick={() => setExpandedUnit(isExpanded ? null : u.unitId)}
                              className="pt-2 border-t border-[#E2E8F0] dark:border-[#2B313A] flex items-center justify-between text-[11px] font-medium text-[#0284C7] dark:text-[#38BDF8] hover:underline"
                            >
                              <span>
                                {isExpanded ? 'Скрыть 25 каналов' : '25 каналов и флаги B1–B18'}
                              </span>
                              {isExpanded ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Expanded 25-Channel Telemetry Inspector */}
                  {expandedUnit && status?.latestByUnit[expandedUnit]?.online && (() => {
                    const snap = status.latestByUnit[expandedUnit]!;
                    return (
                      <div className="rounded-xl border border-[#D4DAE1] dark:border-[#3A414B] bg-[#F8FAFC] dark:bg-[#16191D] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                            Телеметрия {expandedUnit.toUpperCase()} ({snap.name}) ·{' '}
                            <span className="font-mono font-normal text-[#5B6470] dark:text-[#A7B0BA]">
                              {snap.calibrated ? 'калиброванные значения' : 'сырые float'}
                            </span>
                          </div>
                          <span className="text-[11px] font-mono text-[#5B6470] dark:text-[#A7B0BA]">
                            Снимок: {formatCapturedAtRu(snap.capturedAt)}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
                          {SKU_CHANNELS.map((ch) => {
                            const val = snap.values[ch.key];
                            return (
                              <div
                                key={ch.key}
                                title={`${ch.key} — ${ch.label}`}
                                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#1B1F24] border border-[#E2E8F0] dark:border-[#2B313A] flex items-center justify-between gap-2 text-[11px]"
                              >
                                <span className="text-[#5B6470] dark:text-[#A7B0BA] truncate">
                                  {ch.shortLabel}
                                </span>
                                <span className="font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7]">
                                  {val !== undefined ? formatRuNum(val, 3) : '—'}
                                </span>
                              </div>
                            );
                          })}
                        </div>

                        {snap.flags.length > 0 && (
                          <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#2B313A] flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="text-[#5B6470] dark:text-[#A7B0BA] mr-1">
                              Флаги B1–B18:
                            </span>
                            {snap.flags.map((bit, idx) => (
                              <span
                                key={idx}
                                className={`px-1.5 py-0.5 rounded font-mono tabular-nums text-[10px] ${
                                  bit
                                    ? 'bg-[#DCFCE7] dark:bg-[#163320] text-[#15803D] dark:text-[#4ADE80] font-bold'
                                    : 'bg-[#ECEFF2] dark:bg-[#23282F] text-[#7A8491]'
                                }`}
                              >
                                B{idx + 1}={bit}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Target Shift Selector & Commit Bar */}
                  <div className="rounded-xl border border-[#D4DAE1] dark:border-[#3A414B] bg-[#F8FAFC] dark:bg-[#16191D] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                          Целевая смена для записи показаний КУ
                        </div>
                        <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                          Существующие поля смены (эл.энергия, УЗГ, реализация, персонал) сохранятся без изменений
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setTargetIsoDate(operatorWindow.yesterdayIso);
                            setTargetShiftKind('night');
                          }}
                          className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-[#D4DAE1] dark:border-[#3A414B] bg-white dark:bg-[#1B1F24] text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]"
                        >
                          Ночь {isoToRuDate(operatorWindow.yesterdayIso).slice(0, 5)}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setTargetIsoDate(operatorWindow.todayIso);
                            setTargetShiftKind('day');
                          }}
                          className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-[#D4DAE1] dark:border-[#3A414B] bg-white dark:bg-[#1B1F24] text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]"
                        >
                          День {isoToRuDate(operatorWindow.todayIso).slice(0, 5)}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setTargetIsoDate(operatorWindow.todayIso);
                            setTargetShiftKind('night');
                          }}
                          className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-[#D4DAE1] dark:border-[#3A414B] bg-white dark:bg-[#1B1F24] text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]"
                        >
                          Ночь {isoToRuDate(operatorWindow.todayIso).slice(0, 5)}
                        </button>

                        <input
                          type="date"
                          aria-label="Дата целевой смены"
                          value={targetIsoDate}
                          min={isOperator ? operatorRange.minIso : undefined}
                          max={isOperator ? operatorRange.maxIso : undefined}
                          onChange={(e) => setTargetIsoDate(e.target.value)}
                          className="px-2.5 py-1 text-xs font-mono bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md"
                        />
                        <select
                          aria-label="Смена"
                          value={targetShiftKind}
                          onChange={(e) => setTargetShiftKind(e.target.value as EquipmentShiftKind)}
                          className="px-2.5 py-1 text-xs bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md"
                        >
                          <option value="day">день</option>
                          <option value="night">ночь</option>
                          <option value="00:00 - 08:00">00:00 - 08:00</option>
                        </select>
                      </div>
                    </div>

                    {/* Preview diff for target shift */}
                    <div className="pt-2.5 border-t border-[#E2E8F0] dark:border-[#2B313A] flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums">
                        {(['ku1', 'ku2', 'ku3'] as SkuUnitId[]).map((uid) => {
                          const snap = status?.latestByUnit[uid];
                          const willWrite = selectedLiveUnits.includes(uid);
                          const existingVal =
                            uid === 'ku1'
                              ? existingTargetEntry?.ku1ReadingMin
                              : uid === 'ku2'
                                ? existingTargetEntry?.ku2ReadingMin
                                : existingTargetEntry?.ku3ReadingMin;
                          return (
                            <span
                              key={uid}
                              className={
                                willWrite
                                  ? 'text-[#121417] dark:text-[#F3F5F7]'
                                  : 'text-[#7A8491]'
                              }
                            >
                              {uid.toUpperCase()}:{' '}
                              {existingVal !== null && existingVal !== undefined ? (
                                <span className="text-[#7A8491]">{formatMeterHM(existingVal)} → </span>
                              ) : null}
                              <strong>
                                {willWrite && snap?.readingMin !== null && snap?.readingMin !== undefined
                                  ? formatMeterHM(snap.readingMin)
                                  : 'без изм.'}
                              </strong>
                            </span>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        disabled={isApplying || selectedLiveUnits.length === 0 || !canWriteTargetShift}
                        onClick={() => void handleApplyLive()}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] rounded-lg disabled:opacity-45 transition-colors whitespace-nowrap"
                      >
                        <Check className="w-4 h-4" />
                        {isApplying
                          ? 'Запись...'
                          : `Записать в ${isoToRuDate(targetIsoDate)} (${shiftKindLabel(targetShiftKind)})`}
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 2: CSV / CONSOLE LOG IMPORT */}
          {tab === 'csv' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-[#D4DAE1] dark:border-[#3A414B] bg-[#F8FAFC] dark:bg-[#16191D]">
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                    Импорт журнала <span className="font-mono">kompressor_watch.csv</span>
                  </div>
                  <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                    Автоматически сопоставляет строки по IP/имени (КУ 1–3) и выбирает замер, ближайший к концу смены (08:10 / 20:10)
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={csvFileInputRef}
                    type="file"
                    accept=".csv,.txt,.log"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) void handleUploadCsvFile(f);
                    }}
                  />
                  <button
                    type="button"
                    disabled={isImportingCsv}
                    onClick={() => csvFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#121417] dark:bg-[#E6C800] text-white dark:text-[#121417] hover:opacity-90 rounded-lg disabled:opacity-50 whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {isImportingCsv ? 'Разбор...' : 'Выбрать kompressor_watch.csv'}
                  </button>

                  {status?.watchCsvConfigured && (
                    <button
                      type="button"
                      disabled={isImportingCsv || !status.watchCsvExists}
                      onClick={() => void handleReadServerWatchCsv()}
                      title={
                        status.watchCsvExists
                          ? `Прочитать ${status.watchCsvFileName} с сервера`
                          : 'Файл по пути SKU_WATCH_CSV_PATH не найден на диске'
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border border-[#D4DAE1] dark:border-[#3A414B] hover:bg-[#F4F5F7] dark:hover:bg-[#23282F] rounded-lg disabled:opacity-45 whitespace-nowrap"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#38BDF8]" />
                      С диска сервера ({status.watchCsvFileName})
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowConsolePaste((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white dark:bg-[#1B1F24] text-[#5B6470] dark:text-[#A7B0BA] border border-[#D4DAE1] dark:border-[#3A414B] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded-lg whitespace-nowrap"
                  >
                    <Terminal className="w-3.5 h-3.5" />
                    Вставить вывод скрипта
                  </button>
                </div>
              </div>

              {showConsolePaste && (
                <div className="space-y-2 p-3.5 rounded-xl border border-[#D4DAE1] dark:border-[#3A414B] bg-white dark:bg-[#1B1F24]">
                  <textarea
                    rows={5}
                    value={consoleText}
                    onChange={(e) => setConsoleText(e.target.value)}
                    placeholder={`2027-01-02 20:10:00\n20:10:01  192.168.3.105  Shelf 720 Георгиевск №1  ПУСК | наработка 14167 час 35 мин | до ТО 1832 час 24 мин (До следующего ТО3)`}
                    className="w-full p-2.5 text-xs font-mono bg-[#F8FAFC] dark:bg-[#121417] text-[#121417] dark:text-[#F3F5F7] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg outline-none focus:border-[#E6C800]"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowConsolePaste(false)}
                      className="px-3 py-1.5 text-xs text-[#5B6470] dark:text-[#A7B0BA] hover:underline"
                    >
                      Отмена
                    </button>
                    <button
                      type="button"
                      disabled={isImportingCsv || !consoleText.trim()}
                      onClick={() => void handleParseConsolePaste()}
                      className="px-3.5 py-1.5 text-xs font-semibold bg-[#0284C7] text-white hover:bg-[#0369A1] rounded-lg disabled:opacity-50"
                    >
                      Распознать строки
                    </button>
                  </div>
                </div>
              )}

              {csvMeta && csvMeta.warnings.length > 0 && (
                <div className="text-xs text-[#B45309] dark:text-[#FCD34D] bg-[#FFFBEB] dark:bg-[#2B2412] border border-[#D97706]/40 rounded-lg px-3 py-2">
                  {csvMeta.warnings.join(' · ')}
                </div>
              )}

              {csvShifts.length > 0 ? (
                renderShiftImportTable(
                  csvShifts,
                  selectedCsvShiftKeys,
                  setSelectedCsvShiftKeys,
                  'sku_csv'
                )
              ) : (
                <div className="py-10 text-center space-y-1.5 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  <p>Выберите файл <span className="font-mono">kompressor_watch.csv</span>, чтобы увидеть сводку показаний КУ по сменам.</p>
                  <p className="text-[11px] text-[#7A8491]">
                    Поддерживаются все 25 каналов, моточасы <span className="font-mono">xm3</span>, остаток до ТО <span className="font-mono">xm4</span> и флаги <span className="font-mono">B1..B18</span>.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: SAVED SNAPSHOT HISTORY */}
          {tab === 'history' && (
            <div className="space-y-4">
              {isLoadingHistory ? (
                <div className="py-10 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  Загрузка сохранённой истории снимков СКУ...
                </div>
              ) : historyShifts.length === 0 && historySnapshots.length === 0 ? (
                <div className="py-10 text-center space-y-2 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  <Clock className="w-6 h-6 mx-auto text-[#94A3B8]" />
                  <p>История снимков пока пуста.</p>
                  <p className="text-[11px] text-[#7A8491]">
                    Опросите установки по TCP :1966, включите автоопрос в «Служебных параметрах» или загрузите <span className="font-mono">kompressor_watch.csv</span>.
                  </p>
                </div>
              ) : (
                <>
                  {historyShifts.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                        Снимки, привязанные к сменам (ближайшие к 08:10 / 20:10)
                      </div>
                      {renderShiftImportTable(
                        historyShifts,
                        selectedHistoryKeys,
                        setSelectedHistoryKeys,
                        'sku_live'
                      )}
                    </div>
                  )}

                  {historySnapshots.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-[#D4DAE1] dark:border-[#2B313A]">
                      <div className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                        Последние замеренные снимки ({historySnapshots.length})
                      </div>
                      <div className="border border-[#D4DAE1] dark:border-[#3A414B] rounded-xl overflow-x-auto max-h-52 overflow-y-auto">
                        <table className="w-full text-xs border-collapse">
                          <thead className="sticky top-0 bg-[#ECEFF2] dark:bg-[#23282F] border-b border-[#D4DAE1] dark:border-[#3A414B] text-[#5B6470] dark:text-[#A7B0BA]">
                            <tr>
                              <th className="px-2.5 py-1.5 text-left font-semibold">Время</th>
                              <th className="px-2.5 py-1.5 text-left font-semibold">Установка</th>
                              <th className="px-2.5 py-1.5 text-left font-semibold">Режим</th>
                              <th className="px-2.5 py-1.5 text-right font-semibold">Моточасы</th>
                              <th className="px-2.5 py-1.5 text-right font-semibold">Pрес</th>
                              <th className="px-2.5 py-1.5 text-right font-semibold">Tгаз / Tм</th>
                              <th className="px-2.5 py-1.5 text-left font-semibold">Источник</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#D4DAE1] dark:divide-[#2B313A]">
                            {historySnapshots.slice(0, 40).map((s) => (
                              <tr key={s.id} className="hover:bg-[#F4F5F7] dark:hover:bg-[#23282F]">
                                <td className="px-2.5 py-1.5 font-mono tabular-nums text-[11px] whitespace-nowrap text-[#5B6470] dark:text-[#A7B0BA]">
                                  {s.localDateTime || formatCapturedAtRu(s.capturedAt)}
                                </td>
                                <td className="px-2.5 py-1.5 font-semibold whitespace-nowrap text-[#121417] dark:text-[#F3F5F7]">
                                  {s.unitId.toUpperCase()} · {s.ip}
                                </td>
                                <td className="px-2.5 py-1.5 whitespace-nowrap">
                                  <span
                                    className={
                                      s.pusk
                                        ? 'text-[#16A34A] dark:text-[#4ADE80] font-semibold'
                                        : 'text-[#7A8491]'
                                    }
                                  >
                                    {s.pusk ? 'ПУСК' : 'стоп'}
                                  </span>
                                </td>
                                <td className="px-2.5 py-1.5 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7]">
                                  {formatMeterHM(s.readingMin)}
                                </td>
                                <td className="px-2.5 py-1.5 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                                  {s.values.Pres !== undefined ? formatRuNum(s.values.Pres, 2) : '—'}
                                </td>
                                <td className="px-2.5 py-1.5 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                                  {s.values.Tgas_out !== undefined
                                    ? formatRuNum(s.values.Tgas_out, 1)
                                    : '—'}{' '}
                                  /{' '}
                                  {s.values.Toil !== undefined ? formatRuNum(s.values.Toil, 1) : '—'}
                                </td>
                                <td className="px-2.5 py-1.5 text-[11px] text-[#7A8491] whitespace-nowrap">
                                  {s.source === 'tcp'
                                    ? 'TCP :1966'
                                    : s.source === 'csv'
                                      ? 'CSV'
                                      : s.source === 'ingest'
                                        ? 'Агент'
                                        : 'Лог'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
