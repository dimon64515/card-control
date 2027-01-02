import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import {
  EquipmentDowntimeEntry,
  EquipmentJournalDocument,
  EquipmentSettings,
  EquipmentShiftEntry,
  EquipmentShiftKind,
  EquipmentSubView,
  OperatorEditWindow,
  ParsedShelfShiftData,
} from './types';
import {
  addDaysIso,
  computeEquipmentRows,
  createDayShifts,
  ensureTrailingEmptyDayIfLastFilled,
  fillMissingDaysUpTo,
  getMonthKey,
  isoToRuDate,
  sortEntries,
} from './formulaEngine';
import {
  EquipmentImportMode,
  exportDensityControlToXlsx,
  exportDowntimesToXlsx,
  exportEquipmentToXlsx,
  exportPivotSheetToXlsx,
  importEquipmentFromWorkbook,
  mergeEquipmentJournals,
  parseEquipmentJournalJson,
} from './excelAdapter';
import {
  buildLocalOperatorWindow,
  getOperatorEditRangeClient,
  isShiftEditableByOperatorClient,
  loadEquipmentJournal,
  patchEquipmentShift,
  persistEquipmentJournal,
} from './storageClient';
import { EquipmentJournalCardsView } from './components/EquipmentJournalCardsView';
import { EquipmentAnalyticsView } from './components/EquipmentAnalyticsView';
import { EquipmentSettingsView } from './components/EquipmentSettingsView';
import { EquipmentDensityControlView } from './components/EquipmentDensityControlView';
import { EquipmentDowntimesView } from './components/EquipmentDowntimesView';
import { ShelfRealizationModal } from './components/ShelfRealizationModal';
import { SkuImportModal } from './components/SkuImportModal';
import { ShiftHandoffPanel } from './components/ShiftHandoffPanel';
import {
  EquipmentPivotSheetsView,
  PivotSheetKind,
} from './components/EquipmentPivotSheetsView';
import { UserRole } from '../../lib/authClient';

export interface EquipmentModuleProps {
  activeSubView: EquipmentSubView;
  onSelectSubView: (view: EquipmentSubView) => void;
  shelfConfigured: boolean;
  userRole: UserRole;
  onEntriesSync?: (entries: EquipmentShiftEntry[]) => void;
  onDocSync?: (doc: EquipmentJournalDocument) => void;
  liveRefreshTick?: number;
  onMetaChange?: (meta: {
    shiftCount: number;
    downtimeCount: number;
    elecMultiplier: number;
    saveState: 'idle' | 'saving' | 'saved_server' | 'saved_browser';
  }) => void;
}

const EXCEL_SHEET_TABS: { id: EquipmentSubView; label: string; managerOnly?: boolean }[] = [
  { id: 'journal', label: 'Журнал показателей' },
  { id: 'density', label: 'Контроль плотности' },
  { id: 'downtime', label: 'Простои' },
  { id: 'moto', label: 'Моточасы' },
  { id: 'balance', label: 'Баланс газа' },
  { id: 'kso', label: 'КСО' },
  { id: 'analytics', label: 'РеализацияДиаграмма' },
  { id: 'settings', label: 'Служебный', managerOnly: true },
];

export const EquipmentModule: React.FC<EquipmentModuleProps> = ({
  activeSubView,
  onSelectSubView,
  shelfConfigured,
  userRole,
  onEntriesSync,
  onDocSync,
  liveRefreshTick,
  onMetaChange,
}) => {
  const [doc, setDoc] = useState<EquipmentJournalDocument | null>(null);
  const [operatorWindow, setOperatorWindow] = useState<OperatorEditWindow>(() =>
    buildLocalOperatorWindow()
  );
  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');
  const [saveState, setSaveState] = useState<
    'idle' | 'saving' | 'saved_server' | 'saved_browser'
  >('idle');
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [conflictDoc, setConflictDoc] = useState<EquipmentJournalDocument | null>(null);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [shelfModalOpen, setShelfModalOpen] = useState(false);
  const [shelfModalPreset, setShelfModalPreset] = useState<{
    isoDate: string;
    shiftKind?: EquipmentShiftKind;
  } | null>(null);
  const [skuModalOpen, setSkuModalOpen] = useState(false);
  const [skuModalPreset, setSkuModalPreset] = useState<{
    isoDate: string;
    shiftKind?: EquipmentShiftKind;
  } | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const pendingDocRef = useRef<EquipmentJournalDocument | null>(null);
  const inFlightFullSaveRef = useRef<Promise<void> | null>(null);
  const serverUpdatedAtRef = useRef<string | null>(null);
  const didHydrateRef = useRef(false);
  const canEditAllDays = userRole === 'admin' || userRole === 'manager';
  const todayIso = operatorWindow.todayIso;

  const showNotice = useCallback((type: 'ok' | 'err', text: string) => {
    setNotice({ type, text });
    window.setTimeout(() => {
      setNotice((curr) => (curr && curr.text === text ? null : curr));
    }, 5500);
  }, []);

  const reloadFromServer = useCallback(async () => {
    const {
      doc: loaded,
      storageMode,
      operatorWindow: win,
      serverUpdatedAt,
    } = await loadEquipmentJournal();
    setOperatorWindow(win);
    if (serverUpdatedAt || loaded.updatedAt) {
      serverUpdatedAtRef.current = serverUpdatedAt || loaded.updatedAt;
    }
    setDoc(loaded);
    setConflictDoc(null);
    setSaveState(storageMode === 'server' ? 'saved_server' : 'saved_browser');
    return loaded;
  }, []);

  // Load persisted journal (server JSON -> localStorage -> empty)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const {
        doc: loaded,
        storageMode,
        operatorWindow: win,
        serverUpdatedAt,
      } = await loadEquipmentJournal();
      if (cancelled) return;
      setOperatorWindow(win);
      if (serverUpdatedAt || loaded.updatedAt) {
        serverUpdatedAtRef.current = serverUpdatedAt || loaded.updatedAt;
      }
      const ensured = ensureTrailingEmptyDayIfLastFilled(loaded.entries);
      const readyDoc = ensured.addedIsoDate
        ? { ...loaded, entries: ensured.entries }
        : loaded;
      setDoc(readyDoc);
      if (readyDoc.entries.length > 90) {
        const months = Array.from(
          new Set(readyDoc.entries.map((e) => getMonthKey(e.isoDate)))
        ).sort();
        if (months.length > 0) {
          setSelectedMonth(months[months.length - 1]);
        }
      }
      didHydrateRef.current = true;
      setSaveState(storageMode === 'server' ? 'saved_server' : 'saved_browser');
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // If an Operator happens to be on 'settings', redirect cleanly to 'journal'
  useEffect(() => {
    if (!canEditAllDays && activeSubView === 'settings') {
      onSelectSubView('journal');
    }
  }, [activeSubView, canEditAllDays, onSelectSubView]);

  // Re-fetch journal whenever userRole changes (e.g. login as Manager/Admin or logout to Operator)
  // so server-redacted fields (like targetCoeff) are always strictly synchronized with the active role.
  const prevRoleRef = useRef<UserRole>(userRole);
  useEffect(() => {
    if (prevRoleRef.current === userRole) return;
    prevRoleRef.current = userRole;
    if (!didHydrateRef.current) return;
    void reloadFromServer();
  }, [reloadFromServer, userRole]);

  // Automatically sync equipment entries up to App.tsx so Cards Check module pulls personnel live
  useEffect(() => {
    if (!doc) return;
    if (onEntriesSync) onEntriesSync(doc.entries);
    if (onDocSync) onDocSync(doc);
  }, [doc, onDocSync, onEntriesSync]);

  // Silent reload when another workstation updates equipment over LAN (SSE)
  const prevLiveTickRef = useRef<number>(liveRefreshTick ?? 0);
  useEffect(() => {
    const tick = liveRefreshTick ?? 0;
    if (tick === prevLiveTickRef.current) return;
    prevLiveTickRef.current = tick;
    if (!didHydrateRef.current) return;
    if (pendingDocRef.current || inFlightFullSaveRef.current || saveTimerRef.current) return;
    void reloadFromServer();
  }, [liveRefreshTick, reloadFromServer]);

  const commitFullSaveNow = useCallback(
    (nextDoc: EquipmentJournalDocument): Promise<void> => {
      pendingDocRef.current = null;
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      setSaveState('saving');
      const task = persistEquipmentJournal(nextDoc, {
        expectedUpdatedAt: serverUpdatedAtRef.current,
      }).then(async (res) => {
        if (res.operatorWindow) setOperatorWindow(res.operatorWindow);
        if (res.savedOnServer) {
          serverUpdatedAtRef.current = res.updatedAt;
          setConflictDoc(null);
          setSaveState('saved_server');
        } else if (res.conflict) {
          setConflictDoc(res.latestDoc || null);
          setSaveState('saved_browser');
          showNotice(
            'err',
            res.error || 'Журнал был обновлён с другого ПК. Загрузите свежую версию.'
          );
        } else if (res.forbidden) {
          showNotice('err', res.error || 'Недостаточно прав для сохранения этого изменения.');
          await reloadFromServer();
        } else {
          setSaveState('saved_browser');
          if (res.error) showNotice('err', res.error);
        }
      });
      const tracked = task.finally(() => {
        if (inFlightFullSaveRef.current === tracked) {
          inFlightFullSaveRef.current = null;
        }
      });
      inFlightFullSaveRef.current = tracked;
      return tracked;
    },
    [reloadFromServer, showNotice]
  );

  // Debounced full-document persistence (for settings, day add/delete, multi-shift Shelf apply)
  const scheduleSave = useCallback(
    (nextDoc: EquipmentJournalDocument, immediate = false) => {
      if (!didHydrateRef.current) return;
      if (immediate) {
        void commitFullSaveNow(nextDoc);
        return;
      }
      setSaveState('saving');
      pendingDocRef.current = nextDoc;
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        const latest = pendingDocRef.current || nextDoc;
        void commitFullSaveNow(latest);
      }, 450);
    },
    [commitFullSaveNow]
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  const updateDoc = useCallback(
    (
      updater: (prev: EquipmentJournalDocument) => EquipmentJournalDocument,
      options?: { immediate?: boolean }
    ) => {
      setDoc((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        scheduleSave(next, Boolean(options?.immediate));
        return next;
      });
    },
    [scheduleSave]
  );

  const computedRows = useMemo(() => (doc ? computeEquipmentRows(doc) : []), [doc]);

  const availableMonths = useMemo(() => {
    if (!doc) return [];
    const set = new Set<string>();
    for (const e of doc.entries) {
      set.add(getMonthKey(e.isoDate));
    }
    return Array.from(set).sort();
  }, [doc]);

  const hasTodayEntries = useMemo(
    () => Boolean(doc?.entries.some((e) => e.isoDate === todayIso)),
    [doc, todayIso]
  );

  useEffect(() => {
    if (!doc || !onMetaChange) return;
    onMetaChange({
      shiftCount: doc.entries.length,
      downtimeCount: doc.downtimes?.length ?? 0,
      elecMultiplier: doc.settings.elecMultiplier,
      saveState,
    });
  }, [doc, saveState, onMetaChange]);

  // Atomic single-shift save (used by both Grid cell edits and Shift Handoff form — zero lost updates!)
  const persistSingleShift = useCallback(
    async (nextEntry: EquipmentShiftEntry, showToast = false): Promise<boolean> => {
      // Flush any pending full-document save (e.g. recently hired/dismissed staff in Settings)
      // BEFORE patching a single shift so server response never overwrites fresh settings.
      if (pendingDocRef.current) {
        await commitFullSaveNow(pendingDocRef.current);
      } else if (inFlightFullSaveRef.current) {
        await inFlightFullSaveRef.current;
      }
      setSaveState('saving');
      const res = await patchEquipmentShift(nextEntry, doc?.settings);
      if (res.operatorWindow) setOperatorWindow(res.operatorWindow);
      if (res.savedOnServer && res.doc) {
        serverUpdatedAtRef.current = res.updatedAt || res.doc.updatedAt;
        setDoc(res.doc);
        setConflictDoc(null);
        setSaveState('saved_server');
        if (showToast) {
          showNotice('ok', `Смена ${isoToRuDate(nextEntry.isoDate)} сохранена в журнале.`);
        }
        return true;
      }
      if (res.forbidden) {
        showNotice('err', res.error || 'Недостаточно прав для сохранения этой смены.');
        await reloadFromServer();
        return false;
      }
      setSaveState('saved_browser');
      if (res.error) showNotice('err', res.error);
      return false;
    },
    [commitFullSaveNow, doc?.settings, reloadFromServer, showNotice]
  );

  const handleUpdateEntry = useCallback(
    (entryId: string, patch: Partial<EquipmentShiftEntry>) => {
      if (!doc) return;
      const target = doc.entries.find((e) => e.id === entryId);
      if (!target) return;
      if (!canEditAllDays && !isShiftEditableByOperatorClient(target.isoDate, target.shiftKind, operatorWindow)) {
        const range = getOperatorEditRangeClient(operatorWindow);
        showNotice(
          'err',
          `Оператор может редактировать смены только с ${isoToRuDate(range.minIso)} по ${isoToRuDate(range.maxIso)} (±${range.windowDays} дня от текущей даты).`
        );
        return;
      }

      const updatedEntry: EquipmentShiftEntry = { ...target, ...patch };
      // Optimistic local state update for snappy grid feel (+ auto-append empty next day if last day filled),
      // then atomic PATCH to server which confirms and persists the same state
      setDoc((prev) => {
        if (!prev) return prev;
        const mapped = prev.entries.map((e) => (e.id === entryId ? updatedEntry : e));
        const { entries: nextEntries } = ensureTrailingEmptyDayIfLastFilled(mapped, [
          updatedEntry.isoDate,
        ]);
        return {
          ...prev,
          entries: nextEntries,
        };
      });
      void persistSingleShift(updatedEntry, false);
    },
    [canEditAllDays, doc, operatorWindow, persistSingleShift, showNotice, todayIso]
  );

  const handleSaveHandoffShift = useCallback(
    async (entry: EquipmentShiftEntry): Promise<boolean> => {
      const ok = await persistSingleShift(entry, true);
      if (ok) {
        const nextMonth = getMonthKey(entry.isoDate);
        if (selectedMonth !== 'ALL' && selectedMonth !== nextMonth) {
          setSelectedMonth(nextMonth);
        }
      }
      return ok;
    },
    [persistSingleShift, selectedMonth]
  );

  const handleForceOverwriteConflict = useCallback(async () => {
    if (!doc || !canEditAllDays) return;
    setSaveState('saving');
    const res = await persistEquipmentJournal(doc, { force: true });
    if (res.savedOnServer) {
      serverUpdatedAtRef.current = res.updatedAt;
      setConflictDoc(null);
      setSaveState('saved_server');
      showNotice('ok', 'Ваши изменения применены и сохранены на сервере.');
    } else if (res.error) {
      showNotice('err', res.error);
    }
  }, [canEditAllDays, doc, showNotice]);

  const handleAddNextDay = useCallback(() => {
    if (!canEditAllDays) {
      showNotice('err', 'Добавлять произвольные сутки могут только Начальник и Админ.');
      return;
    }
    updateDoc((prev) => {
      const sorted = sortEntries(prev.entries);
      const last = sorted[sorted.length - 1];
      const nextIso = last ? addDaysIso(last.isoDate, 1) : todayIso;
      const added = createDayShifts(nextIso, '', '');
      const nextMonth = getMonthKey(nextIso);
      if (selectedMonth !== 'ALL' && selectedMonth !== nextMonth) {
        setSelectedMonth(nextMonth);
      }
      return {
        ...prev,
        entries: sortEntries([...prev.entries, ...added]),
      };
    }, { immediate: true });
  }, [canEditAllDays, selectedMonth, showNotice, todayIso, updateDoc]);

  const handleAddToday = useCallback(() => {
    if (!doc) return;
    if (doc.entries.some((e) => e.isoDate === todayIso)) return;
    const preview = fillMissingDaysUpTo(doc.entries, todayIso);
    if (preview.addedDates.length === 0) return;

    const nextMonth = getMonthKey(todayIso);
    if (selectedMonth !== 'ALL' && selectedMonth !== nextMonth) {
      setSelectedMonth(nextMonth);
    }

    updateDoc(
      (prev) => {
        if (prev.entries.some((e) => e.isoDate === todayIso)) return prev;
        const filled = fillMissingDaysUpTo(prev.entries, todayIso);
        return {
          ...prev,
          entries: filled.entries,
        };
      },
      { immediate: true }
    );

    if (preview.addedDates.length > 1) {
      showNotice(
        'ok',
        `Добавлены сутки с ${isoToRuDate(preview.addedDates[0])} по ${isoToRuDate(
          preview.addedDates[preview.addedDates.length - 1]
        )} (пропущенные даты созданы пустыми).`
      );
    } else {
      showNotice('ok', `Добавлены сутки ${isoToRuDate(preview.addedDates[0])}.`);
    }
  }, [doc, selectedMonth, showNotice, todayIso, updateDoc]);

  const handleDeleteDay = useCallback(
    (isoDate: string) => {
      if (!canEditAllDays) {
        showNotice('err', 'Удалять сутки могут только Начальник и Админ.');
        return;
      }
      updateDoc((prev) => ({
        ...prev,
        entries: prev.entries.filter((e) => e.isoDate !== isoDate),
      }));
      showNotice('ok', `Сутки ${isoToRuDate(isoDate)} удалены из журнала.`);
    },
    [canEditAllDays, showNotice, updateDoc]
  );

  const handleImportExcelFile = useCallback(
    async (file: File, mode: EquipmentImportMode = 'merge') => {
      if (!doc || !canEditAllDays) {
        showNotice('err', 'Импорт данных доступен только ролям «Начальник» и «Админ».');
        return;
      }
      try {
        const isJson =
          file.name.toLowerCase().endsWith('.json') || file.type === 'application/json';
        const imported = isJson
          ? parseEquipmentJournalJson(await file.text(), doc.settings, file.name)
          : importEquipmentFromWorkbook(await file.arrayBuffer(), doc.settings, file.name);

        const { nextDoc: mergedDoc, stats } = mergeEquipmentJournals(doc, imported, mode, file.name);
        const ensuredImport = ensureTrailingEmptyDayIfLastFilled(mergedDoc.entries);
        const nextDoc = ensuredImport.addedIsoDate
          ? { ...mergedDoc, entries: ensuredImport.entries }
          : mergedDoc;
        setDoc(nextDoc);

        setSaveState('saving');
        const saveRes = await persistEquipmentJournal(nextDoc, { backupReason: 'pre-import' });
        if (saveRes.savedOnServer) {
          serverUpdatedAtRef.current = saveRes.updatedAt;
          setConflictDoc(null);
        }
        setSaveState(saveRes.savedOnServer ? 'saved_server' : 'saved_browser');

        const importedMonths = Array.from(
          new Set(nextDoc.entries.map((e) => getMonthKey(e.isoDate)))
        ).sort();
        if (importedMonths.length > 1 || nextDoc.entries.length > 90) {
          setSelectedMonth(importedMonths[importedMonths.length - 1] || 'ALL');
        } else {
          setSelectedMonth('ALL');
        }

        if (saveRes.error) {
          showNotice('err', `Импортировано, но ошибка сохранения на сервер: ${saveRes.error}`);
        } else if (mode === 'merge') {
          const updatedPart = stats.updated > 0 ? `, дополнено пустых: ${stats.updated}` : '';
          showNotice(
            'ok',
            `Слияние из «${file.name}»: добавлено ${stats.added} смен${updatedPart}, пропущено дублей: ${stats.skippedDuplicates}. Всего в журнале: ${stats.total} смен (${importedMonths.length} мес.). Создан автобэкап.`
          );
        } else {
          showNotice(
            'ok',
            `Журнал заменён из «${imported.sheetName}» (${stats.total} смен, ${importedMonths.length} мес.)${
              imported.detectedElecMultiplier
                ? `, к-т эл.эн. ${imported.detectedElecMultiplier}`
                : ''
            }. Предыдущая версия сохранена в бэкап.`
          );
        }
      } catch (err) {
        showNotice(
          'err',
          err instanceof Error ? err.message : 'Не удалось импортировать файл.'
        );
      }
    },
    [canEditAllDays, doc, showNotice]
  );

  const handleRestoreBackupDoc = useCallback(
    (restored: EquipmentJournalDocument, fileName: string) => {
      serverUpdatedAtRef.current = restored.updatedAt;
      setConflictDoc(null);
      setDoc(restored);
      setSaveState('saved_server');
      const months = Array.from(
        new Set(restored.entries.map((e) => getMonthKey(e.isoDate)))
      ).sort();
      setSelectedMonth(
        restored.entries.length > 90 && months.length > 0 ? months[months.length - 1] : 'ALL'
      );
      showNotice('ok', `Журнал восстановлен из резервной копии ${fileName}.`);
    },
    [showNotice]
  );

  const handleExportExcel = useCallback(() => {
    if (!doc) return;
    try {
      exportEquipmentToXlsx(doc, selectedMonth === 'ALL' ? null : selectedMonth);
      showNotice('ok', 'Книга Excel (.xlsx) со сводными листами и формулами скачана.');
    } catch (err) {
      showNotice(
        'err',
        err instanceof Error ? err.message : 'Ошибка при экспорте в Excel.'
      );
    }
  }, [doc, selectedMonth, showNotice]);

  const handleExportPivotSheet = useCallback(
    (sheet: PivotSheetKind, selectedShifts: EquipmentShiftKind[]) => {
      if (!doc) return;
      try {
        exportPivotSheetToXlsx(doc, sheet, selectedShifts);
        const label =
          sheet === 'moto' ? 'Моточасы' : sheet === 'kso' ? 'КСО' : 'Баланс газа';
        showNotice('ok', `Сводный лист «${label}» экспортирован в XLSX.`);
      } catch (err) {
        showNotice(
          'err',
          err instanceof Error ? err.message : 'Ошибка при экспорте сводного листа.'
        );
      }
    },
    [doc, showNotice]
  );

  const handleExportDensityExcel = useCallback(() => {
    if (!doc) return;
    try {
      exportDensityControlToXlsx(doc, selectedMonth === 'ALL' ? null : selectedMonth);
      showNotice('ok', 'Отчёт «Контроль плотности» экспортирован в XLSX.');
    } catch (err) {
      showNotice(
        'err',
        err instanceof Error ? err.message : 'Ошибка при экспорте контроля плотности.'
      );
    }
  }, [doc, selectedMonth, showNotice]);

  const handleExportDowntimesExcel = useCallback(
    (entries: EquipmentDowntimeEntry[]) => {
      try {
        exportDowntimesToXlsx(entries);
        showNotice('ok', `Журнал простоев (${entries.length} зап.) экспортирован в XLSX.`);
      } catch (err) {
        showNotice(
          'err',
          err instanceof Error ? err.message : 'Ошибка при экспорте журнала простоев.'
        );
      }
    },
    [showNotice]
  );

  const handleApplyServerDoc = useCallback(
    (
      nextDoc: EquipmentJournalDocument,
      updatedAt?: string,
      nextWin?: OperatorEditWindow
    ) => {
      if (nextWin) setOperatorWindow(nextWin);
      if (updatedAt || nextDoc.updatedAt) {
        serverUpdatedAtRef.current = updatedAt || nextDoc.updatedAt;
      }
      setDoc(nextDoc);
      setConflictDoc(null);
      setSaveState('saved_server');
    },
    []
  );

  const handleApplyShelfShifts = useCallback(
    (updates: ParsedShelfShiftData[]) => {
      const allowed = canEditAllDays
        ? updates
        : updates.filter((u) =>
            isShiftEditableByOperatorClient(u.isoDate, u.shiftKind, operatorWindow)
          );
      if (allowed.length === 0) {
        const range = getOperatorEditRangeClient(operatorWindow);
        showNotice(
          'err',
          `Оператор может применять данные Shelf только за смены с ${isoToRuDate(range.minIso)} по ${isoToRuDate(range.maxIso)} (±${range.windowDays} дня).`
        );
        return;
      }

      const nowIso = new Date().toISOString();
      // If only 1 shift updated, save atomically via PATCH /shift!
      if (allowed.length === 1 && doc) {
        const u = allowed[0];
        const existing = doc.entries.find(
          (e) => e.isoDate === u.isoDate && e.shiftKind === u.shiftKind
        );
        const mergedEntry: EquipmentShiftEntry = existing
          ? {
              ...existing,
              vehiclesCount: u.vehiclesCount,
              soldCashM3: u.soldCashM3,
              soldBankM3: u.soldBankM3,
              soldFuelCardM3: u.soldFuelCardM3,
              soldStatementM3: u.soldStatementM3,
              realizationSource: 'shelf',
              realizationSyncedAt: nowIso,
            }
          : {
              id: `${u.isoDate}_${u.shiftKind === '00:00 - 08:00' ? '00-08' : u.shiftKind}`,
              isoDate: u.isoDate,
              shiftKind: u.shiftKind,
              machinist: '',
              filler: '',
              ku1ReadingMin: null,
              ku2ReadingMin: null,
              ku3ReadingMin: null,
              elecReading: null,
              vehiclesCount: u.vehiclesCount,
              soldCashM3: u.soldCashM3,
              soldBankM3: u.soldBankM3,
              soldFuelCardM3: u.soldFuelCardM3,
              soldStatementM3: u.soldStatementM3,
              uzgDirectM3: null,
              realizationSource: 'shelf',
              realizationSyncedAt: nowIso,
            };
        void persistSingleShift(mergedEntry, false).then((ok) => {
          if (ok) showNotice('ok', `Обновлена реализация из Shelf за ${isoToRuDate(u.isoDate)}.`);
        });
        return;
      }

      updateDoc((prev) => {
        // Fill any missing intermediate dates up to the latest applied Shelf date so no days are skipped
        let seededEntries = prev.entries;
        const maxAllowedIso = allowed.reduce(
          (max, u) => (!max || u.isoDate > max ? u.isoDate : max),
          ''
        );
        if (maxAllowedIso) {
          seededEntries = fillMissingDaysUpTo(seededEntries, maxAllowedIso).entries;
        }

        const map = new Map<string, EquipmentShiftEntry>();
        for (const e of seededEntries) {
          map.set(`${e.isoDate}__${e.shiftKind}`, e);
        }

        for (const u of allowed) {
          // Ensure full day shift structure exists for this date if it was missing
          const hasAnyForDate = Array.from(map.values()).some((e) => e.isoDate === u.isoDate);
          if (!hasAnyForDate) {
            for (const s of createDayShifts(u.isoDate, '', '')) {
              map.set(`${s.isoDate}__${s.shiftKind}`, s);
            }
          }

          const key = `${u.isoDate}__${u.shiftKind}`;
          const existing = map.get(key);
          if (existing) {
            map.set(key, {
              ...existing,
              vehiclesCount: u.vehiclesCount,
              soldCashM3: u.soldCashM3,
              soldBankM3: u.soldBankM3,
              soldFuelCardM3: u.soldFuelCardM3,
              soldStatementM3: u.soldStatementM3,
              realizationSource: 'shelf',
              realizationSyncedAt: nowIso,
            });
          } else {
            map.set(key, {
              id: `${u.isoDate}_${u.shiftKind === '00:00 - 08:00' ? '00-08' : u.shiftKind}`,
              isoDate: u.isoDate,
              shiftKind: u.shiftKind,
              machinist: '',
              filler: '',
              ku1ReadingMin: null,
              ku2ReadingMin: null,
              ku3ReadingMin: null,
              elecReading: null,
              vehiclesCount: u.vehiclesCount,
              soldCashM3: u.soldCashM3,
              soldBankM3: u.soldBankM3,
              soldFuelCardM3: u.soldFuelCardM3,
              soldStatementM3: u.soldStatementM3,
              uzgDirectM3: null,
              realizationSource: 'shelf',
              realizationSyncedAt: nowIso,
            });
          }
        }

        const sortedEntries = sortEntries(Array.from(map.values()));
        const { entries: withTrailingDay } = ensureTrailingEmptyDayIfLastFilled(
          sortedEntries,
          allowed.map((u) => u.isoDate)
        );

        return {
          ...prev,
          entries: withTrailingDay,
        };
      }, { immediate: true });
      showNotice('ok', `Обновлена реализация из Shelf по ${allowed.length} сменам.`);
    },
    [canEditAllDays, doc, operatorWindow, persistSingleShift, showNotice, todayIso, updateDoc]
  );

  const handleUpdateSettings = useCallback(
    (nextSettings: EquipmentSettings) => {
      if (!canEditAllDays) {
        showNotice('err', 'Изменение настроек доступно только Начальнику и Админу.');
        return;
      }
      updateDoc((prev) => ({ ...prev, settings: nextSettings }), { immediate: true });
    },
    [canEditAllDays, showNotice, updateDoc]
  );

  const handleClearAllEntries = useCallback(() => {
    if (!canEditAllDays) {
      showNotice('err', 'Очистка журнала доступна только Начальнику и Админу.');
      return;
    }
    updateDoc((prev) => ({
      ...prev,
      baseline: null,
      sourceLabel: 'Пустой журнал',
      entries: [],
    }));
    setSelectedMonth('ALL');
    showNotice('ok', 'Журнал очищен. Нажмите «+ Сутки» или «Импорт Excel / CSV» для начала работы.');
  }, [canEditAllDays, showNotice, updateDoc]);

  const visibleTabs = useMemo(
    () => EXCEL_SHEET_TABS.filter((t) => !t.managerOnly || canEditAllDays),
    [canEditAllDays]
  );

  if (!doc) {
    return (
      <div className="p-3 sm:p-4">
        <div className="glass-card rounded-2xl p-12 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA]">
          Загрузка журнала производственных показателей...
        </div>
      </div>
    );
  }

  const isEdgeToEdgeJournal = activeSubView === 'journal';
  const hasTopPanels = Boolean(conflictDoc || notice || (isEdgeToEdgeJournal && handoffOpen));

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div
        className={
          isEdgeToEdgeJournal
            ? 'flex-1 flex flex-col min-h-0'
            : 'flex-1 p-3 sm:p-4 space-y-3'
        }
      >
        {hasTopPanels && (
          <div
            className={
              isEdgeToEdgeJournal
                ? 'p-3 sm:p-4 space-y-3 border-b border-[#D4DAE1] dark:border-[#3A414B] shrink-0'
                : 'space-y-3'
            }
          >
            {conflictDoc && (
              <div className="glass-banner-warn rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2 text-[#121417] dark:text-[#F3F5F7]">
                  <AlertTriangle className="w-4 h-4 text-[#B45309] dark:text-[#E6C800] shrink-0" />
                  <span>
                    <strong>Конфликт версий:</strong> журнал был изменён с другого компьютера. Чтобы не
                    потерять чужие правки, загрузите свежую версию с сервера.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void reloadFromServer()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] rounded-xl shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)] whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Загрузить свежую версию
                  </button>
                  {canEditAllDays && (
                    <button
                      type="button"
                      onClick={() => void handleForceOverwriteConflict()}
                      className="px-3 py-1.5 text-xs font-medium text-[#DC2626] dark:text-[#FCA5A5] glass-control rounded-xl hover:bg-[#FEF2F2] dark:hover:bg-[#2A1519] whitespace-nowrap"
                    >
                      Перезаписать моими
                    </button>
                  )}
                </div>
              </div>
            )}

            {notice && (
              <div
                className={`rounded-2xl px-4 py-2.5 text-xs font-medium ${
                  notice.type === 'err'
                    ? 'glass-banner-danger text-[#B91C1C] dark:text-[#FCA5A5]'
                    : 'glass-banner-ok text-[#256D30] dark:text-[#46B958]'
                }`}
              >
                {notice.text}
              </div>
            )}

            {activeSubView === 'journal' && handoffOpen && (
              <ShiftHandoffPanel
                doc={doc}
                operatorWindow={operatorWindow}
                userRole={userRole}
                shelfConfigured={shelfConfigured}
                onSaveShift={handleSaveHandoffShift}
                onOpenFullShelfModal={(preset) => {
                  setShelfModalPreset(preset);
                  setShelfModalOpen(true);
                }}
                onOpenFullSkuModal={(preset) => {
                  setSkuModalPreset(preset);
                  setSkuModalOpen(true);
                }}
                onClose={() => setHandoffOpen(false)}
              />
            )}
          </div>
        )}

        {activeSubView === 'journal' && (
          <EquipmentJournalCardsView
            doc={doc}
            computedRows={computedRows}
            selectedMonth={selectedMonth}
            availableMonths={availableMonths}
            shelfConfigured={shelfConfigured}
            userRole={userRole}
            todayIso={todayIso}
            operatorWindow={operatorWindow}
            hasTodayEntries={hasTodayEntries}
            handoffOpen={handoffOpen}
            onToggleHandoff={() => setHandoffOpen((v) => !v)}
            onSelectMonth={setSelectedMonth}
            onUpdateEntry={handleUpdateEntry}
            onDeleteDay={handleDeleteDay}
            onAddNextDay={handleAddNextDay}
            onAddToday={handleAddToday}
            onExportExcel={handleExportExcel}
            onOpenShelfModal={(preset) => {
              setShelfModalPreset(preset || null);
              setShelfModalOpen(true);
            }}
            onOpenSkuModal={(preset) => {
              setSkuModalPreset(preset || null);
              setSkuModalOpen(true);
            }}
          />
        )}

        {activeSubView === 'density' && (
          <EquipmentDensityControlView
            doc={doc}
            computedRows={computedRows}
            selectedMonth={selectedMonth}
            availableMonths={availableMonths}
            onSelectMonth={setSelectedMonth}
            shelfConfigured={shelfConfigured}
            userRole={userRole}
            operatorWindow={operatorWindow}
            onApplyServerDoc={handleApplyServerDoc}
            onNotify={showNotice}
            onExportDensityExcel={handleExportDensityExcel}
          />
        )}

        {activeSubView === 'downtime' && (
          <EquipmentDowntimesView
            doc={doc}
            userRole={userRole}
            operatorWindow={operatorWindow}
            onApplyServerDoc={handleApplyServerDoc}
            onNotify={showNotice}
            onExportDowntimesExcel={handleExportDowntimesExcel}
          />
        )}

        {(activeSubView === 'moto' ||
          activeSubView === 'kso' ||
          activeSubView === 'balance') && (
          <EquipmentPivotSheetsView
            sheet={activeSubView}
            computedRows={computedRows}
            onExportSheet={handleExportPivotSheet}
            onJumpToMonthInJournal={(monthKey) => {
              setSelectedMonth(monthKey);
              onSelectSubView('journal');
            }}
          />
        )}

        {activeSubView === 'analytics' && (
          <EquipmentAnalyticsView
            computedRows={computedRows}
            downtimes={doc.downtimes || []}
            selectedMonth={selectedMonth}
            availableMonths={availableMonths}
            onSelectMonth={setSelectedMonth}
            todayIso={todayIso}
            imbalanceGreenMaxM3={doc.settings.imbalanceGreenMaxM3}
            densityControl={doc.densityControl}
            onOpenJournal={() => onSelectSubView('journal')}
            onOpenDensity={() => onSelectSubView('density')}
          />
        )}

        {activeSubView === 'settings' && canEditAllDays && (
          <EquipmentSettingsView
            doc={doc}
            shelfConfigured={shelfConfigured}
            userRole={userRole}
            onUpdateSettings={handleUpdateSettings}
            onRestoreBackupDoc={handleRestoreBackupDoc}
            onImportExcelFile={(f, mode) => void handleImportExcelFile(f, mode)}
            onClearAllEntries={handleClearAllEntries}
          />
        )}
      </div>

      {/* Frosted Floating Bottom Workbook Sheet Tab Bar */}
      <div
        role="tablist"
        aria-label="Листы книги оборудования"
        className="sticky bottom-0 z-30 glass-bottombar px-3 sm:px-5 py-2 flex items-center gap-2 overflow-x-auto"
      >
        {visibleTabs.map((tab) => {
          const isActive = activeSubView === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onSelectSubView(tab.id)}
              className={`px-3.5 py-1.5 text-xs rounded-xl transition-all duration-150 whitespace-nowrap shrink-0 ${
                isActive
                  ? 'glass-tab-active font-semibold ring-1 ring-[#E6C800]/80 dark:ring-[#E6C800]/45'
                  : 'bg-white/55 dark:bg-white/[0.04] border border-white/80 dark:border-white/[0.08] text-[#5B6470] dark:text-[#A7B0BA] shadow-[0_2px_8px_-4px_rgba(30,41,59,0.1)] hover:bg-white/90 dark:hover:bg-white/[0.1] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {shelfModalOpen && (
        <ShelfRealizationModal
          isOpen={shelfModalOpen}
          shelfConfigured={shelfConfigured}
          userRole={userRole}
          todayIso={todayIso}
          operatorWindow={operatorWindow}
          config={doc.settings.shelfConfig}
          entries={doc.entries}
          preset={shelfModalPreset}
          onClose={() => setShelfModalOpen(false)}
          onUpdateShelfConfig={(nextShelf) => {
            if (canEditAllDays) {
              handleUpdateSettings({ ...doc.settings, shelfConfig: nextShelf });
            }
          }}
          onApplyShifts={handleApplyShelfShifts}
        />
      )}

      {skuModalOpen && (
        <SkuImportModal
          isOpen={skuModalOpen}
          userRole={userRole}
          todayIso={todayIso}
          operatorWindow={operatorWindow}
          entries={doc.entries}
          preset={skuModalPreset}
          onClose={() => setSkuModalOpen(false)}
          onApplyServerDoc={handleApplyServerDoc}
          onNotify={showNotice}
        />
      )}
    </div>
  );
};
