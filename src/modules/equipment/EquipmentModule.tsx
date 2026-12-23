import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EquipmentJournalDocument,
  EquipmentSettings,
  EquipmentShiftEntry,
  EquipmentShiftKind,
  EquipmentSubView,
  ParsedShelfShiftData,
} from './types';
import {
  addDaysIso,
  computeEquipmentRows,
  createDayShifts,
  getMonthKey,
  isoToRuDate,
  sortEntries,
} from './formulaEngine';
import {
  exportEquipmentToXlsx,
  exportPivotSheetToXlsx,
  importEquipmentFromWorkbook,
} from './excelAdapter';
import { loadEquipmentJournal, persistEquipmentJournal } from './storageClient';
import { EquipmentGridView } from './components/EquipmentGridView';
import { EquipmentAnalyticsView } from './components/EquipmentAnalyticsView';
import { EquipmentSettingsView } from './components/EquipmentSettingsView';
import { ShelfRealizationModal } from './components/ShelfRealizationModal';
import {
  EquipmentPivotSheetsView,
  PivotSheetKind,
} from './components/EquipmentPivotSheetsView';
import { UserRole } from '../../lib/authClient';

function getLocalTodayIso(): string {
  const now = new Date();
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export interface EquipmentModuleProps {
  activeSubView: EquipmentSubView;
  onSelectSubView: (view: EquipmentSubView) => void;
  shelfConfigured: boolean;
  userRole: UserRole;
  onEntriesSync?: (entries: EquipmentShiftEntry[]) => void;
  onExportShiftsToAuditTimesheet?: (entries: EquipmentShiftEntry[]) => void;
  onMetaChange?: (meta: {
    shiftCount: number;
    elecMultiplier: number;
    saveState: 'idle' | 'saving' | 'saved_server' | 'saved_browser';
  }) => void;
}

const EXCEL_SHEET_TABS: { id: EquipmentSubView; label: string; accent?: string }[] = [
  { id: 'journal', label: 'Журнал показателей' },
  { id: 'moto', label: 'Моточасы' },
  { id: 'balance', label: 'Баланс газа' },
  { id: 'kso', label: 'КСО' },
  { id: 'analytics', label: 'РеализацияДиаграмма' },
  { id: 'settings', label: 'Служебный' },
];

export const EquipmentModule: React.FC<EquipmentModuleProps> = ({
  activeSubView,
  onSelectSubView,
  shelfConfigured,
  userRole,
  onEntriesSync,
  onExportShiftsToAuditTimesheet,
  onMetaChange,
}) => {
  const [doc, setDoc] = useState<EquipmentJournalDocument | null>(null);
  const [todayIso, setTodayIso] = useState<string>(() => getLocalTodayIso());
  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');
  const [saveState, setSaveState] = useState<
    'idle' | 'saving' | 'saved_server' | 'saved_browser'
  >('idle');
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [shelfModalOpen, setShelfModalOpen] = useState(false);
  const [shelfModalPreset, setShelfModalPreset] = useState<{
    isoDate: string;
    shiftKind?: EquipmentShiftKind;
  } | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const didHydrateRef = useRef(false);
  const canEditAllDays = userRole === 'admin' || userRole === 'manager';

  const showNotice = useCallback((type: 'ok' | 'err', text: string) => {
    setNotice({ type, text });
    window.setTimeout(() => {
      setNotice((curr) => (curr && curr.text === text ? null : curr));
    }, 5500);
  }, []);

  const reloadFromServer = useCallback(async () => {
    const { doc: loaded, storageMode, serverTodayIso } = await loadEquipmentJournal();
    if (serverTodayIso) setTodayIso(serverTodayIso);
    setDoc(loaded);
    setSaveState(storageMode === 'server' ? 'saved_server' : 'saved_browser');
    return loaded;
  }, []);

  // Load persisted journal (server JSON -> localStorage -> empty)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { doc: loaded, storageMode, serverTodayIso } = await loadEquipmentJournal();
      if (cancelled) return;
      if (serverTodayIso) setTodayIso(serverTodayIso);
      setDoc(loaded);
      if (loaded.entries.length > 90) {
        const months = Array.from(new Set(loaded.entries.map((e) => getMonthKey(e.isoDate)))).sort();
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

  // Automatically sync equipment entries up to App.tsx so Cards Check module pulls personnel live
  useEffect(() => {
    if (!doc || !onEntriesSync) return;
    onEntriesSync(doc.entries);
  }, [doc, onEntriesSync]);

  // Debounced persistence on any edit
  const scheduleSave = useCallback(
    (nextDoc: EquipmentJournalDocument) => {
      if (!didHydrateRef.current) return;
      setSaveState('saving');
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        void persistEquipmentJournal(nextDoc).then(async (res) => {
          if (res.savedOnServer) {
            setSaveState('saved_server');
          } else if (res.forbidden) {
            showNotice('err', res.error || 'Недостаточно прав для сохранения этого изменения.');
            await reloadFromServer();
          } else {
            setSaveState('saved_browser');
            if (res.error) showNotice('err', res.error);
          }
        });
      }, 450);
    },
    [reloadFromServer, showNotice]
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  const updateDoc = useCallback(
    (updater: (prev: EquipmentJournalDocument) => EquipmentJournalDocument) => {
      setDoc((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        scheduleSave(next);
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
      elecMultiplier: doc.settings.elecMultiplier,
      saveState,
    });
  }, [doc, saveState, onMetaChange]);

  const handleUpdateEntry = useCallback(
    (entryId: string, patch: Partial<EquipmentShiftEntry>) => {
      updateDoc((prev) => {
        const target = prev.entries.find((e) => e.id === entryId);
        if (!target) return prev;
        if (!canEditAllDays && target.isoDate !== todayIso) {
          showNotice(
            'err',
            `Оператор может редактировать только сегодняшний день (${isoToRuDate(todayIso)}).`
          );
          return prev;
        }

        const nextMachinists =
          canEditAllDays && patch.machinist && !prev.settings.machinists.includes(patch.machinist)
            ? [...prev.settings.machinists, patch.machinist].sort((a, b) =>
                a.localeCompare(b, 'ru')
              )
            : prev.settings.machinists;
        const nextFillers =
          canEditAllDays && patch.filler && !prev.settings.fillers.includes(patch.filler)
            ? [...prev.settings.fillers, patch.filler].sort((a, b) => a.localeCompare(b, 'ru'))
            : prev.settings.fillers;

        return {
          ...prev,
          settings: {
            ...prev.settings,
            machinists: nextMachinists,
            fillers: nextFillers,
          },
          entries: prev.entries.map((e) => (e.id === entryId ? { ...e, ...patch } : e)),
        };
      });
    },
    [canEditAllDays, showNotice, todayIso, updateDoc]
  );

  const handleAddNextDay = useCallback(() => {
    if (!canEditAllDays) {
      showNotice('err', 'Добавлять произвольные сутки могут только Начальник и Админ.');
      return;
    }
    updateDoc((prev) => {
      const sorted = sortEntries(prev.entries);
      const last = sorted[sorted.length - 1];
      const nextIso = last ? addDaysIso(last.isoDate, 1) : todayIso;
      const added = createDayShifts(nextIso, last?.machinist || '', last?.filler || '');
      const nextMonth = getMonthKey(nextIso);
      if (selectedMonth !== 'ALL' && selectedMonth !== nextMonth) {
        setSelectedMonth(nextMonth);
      }
      return {
        ...prev,
        entries: sortEntries([...prev.entries, ...added]),
      };
    });
  }, [canEditAllDays, selectedMonth, showNotice, todayIso, updateDoc]);

  const handleAddToday = useCallback(() => {
    updateDoc((prev) => {
      if (prev.entries.some((e) => e.isoDate === todayIso)) return prev;
      const sorted = sortEntries(prev.entries);
      const last = sorted[sorted.length - 1];
      const added = createDayShifts(todayIso, last?.machinist || '', last?.filler || '');
      const nextMonth = getMonthKey(todayIso);
      if (selectedMonth !== 'ALL' && selectedMonth !== nextMonth) {
        setSelectedMonth(nextMonth);
      }
      return {
        ...prev,
        entries: sortEntries([...prev.entries, ...added]),
      };
    });
  }, [selectedMonth, todayIso, updateDoc]);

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
    },
    [canEditAllDays, showNotice, updateDoc]
  );

  const handleImportExcelFile = useCallback(
    async (file: File) => {
      if (!doc || !canEditAllDays) {
        showNotice('err', 'Импорт Excel доступен только ролям «Начальник» и «Админ».');
        return;
      }
      try {
        const buffer = await file.arrayBuffer();
        const imported = importEquipmentFromWorkbook(buffer, doc.settings, file.name);
        const sortedEntries = sortEntries(imported.entries);
        const nextDoc: EquipmentJournalDocument = {
          ...doc,
          sourceLabel: file.name,
          baseline: imported.baseline,
          settings: {
            ...doc.settings,
            elecMultiplier: imported.detectedElecMultiplier ?? doc.settings.elecMultiplier,
            machinists: imported.machinists,
            fillers: imported.fillers,
          },
          entries: sortedEntries,
        };
        setDoc(nextDoc);

        setSaveState('saving');
        const saveRes = await persistEquipmentJournal(nextDoc, { backupReason: 'pre-import' });
        setSaveState(saveRes.savedOnServer ? 'saved_server' : 'saved_browser');

        const importedMonths = Array.from(
          new Set(sortedEntries.map((e) => getMonthKey(e.isoDate)))
        ).sort();
        if (importedMonths.length > 1 || sortedEntries.length > 90) {
          setSelectedMonth(importedMonths[importedMonths.length - 1] || 'ALL');
        } else {
          setSelectedMonth('ALL');
        }

        if (saveRes.error) {
          showNotice('err', `Импортировано, но ошибка сохранения на сервер: ${saveRes.error}`);
        } else {
          showNotice(
            'ok',
            `Импортирован лист «${imported.sheetName}» (${sortedEntries.length} смен, ${importedMonths.length} мес.)${
              imported.detectedElecMultiplier
                ? `, к-т эл.эн. ${imported.detectedElecMultiplier}`
                : ''
            }. Предыдущая версия сохранена в бэкап.`
          );
        }
      } catch (err) {
        showNotice(
          'err',
          err instanceof Error ? err.message : 'Не удалось импортировать файл Excel.'
        );
      }
    },
    [canEditAllDays, doc, showNotice]
  );

  const handleRestoreBackupDoc = useCallback(
    (restored: EquipmentJournalDocument, fileName: string) => {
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

  const handleApplyShelfShifts = useCallback(
    (updates: ParsedShelfShiftData[]) => {
      const allowed = canEditAllDays
        ? updates
        : updates.filter((u) => u.isoDate === todayIso);
      if (allowed.length === 0) {
        showNotice(
          'err',
          `Оператор может применять данные Shelf только за сегодняшний день (${isoToRuDate(todayIso)}).`
        );
        return;
      }

      const nowIso = new Date().toISOString();
      updateDoc((prev) => {
        const map = new Map<string, EquipmentShiftEntry>();
        for (const e of prev.entries) {
          map.set(`${e.isoDate}__${e.shiftKind}`, e);
        }

        for (const u of allowed) {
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

        return {
          ...prev,
          entries: sortEntries(Array.from(map.values())),
        };
      });
      showNotice('ok', `Обновлена реализация из Shelf по ${allowed.length} сменам.`);
    },
    [canEditAllDays, showNotice, todayIso, updateDoc]
  );

  const handleUpdateSettings = useCallback(
    (nextSettings: EquipmentSettings) => {
      if (!canEditAllDays) {
        showNotice('err', 'Изменение настроек доступно только Начальнику и Админу.');
        return;
      }
      updateDoc((prev) => ({ ...prev, settings: nextSettings }));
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

  if (!doc) {
    return (
      <div className="p-4 sm:p-6">
        <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-12 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA]">
          Загрузка журнала производственных показателей...
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="flex-1 p-4 sm:p-6 space-y-3">
        {notice && (
          <div
            className={`border rounded-lg px-4 py-2.5 text-xs font-medium ${
              notice.type === 'err'
                ? 'bg-[#FEF2F2] dark:bg-[#2A1519] border-[#DC2626] dark:border-[#F87171]/60 text-[#DC2626] dark:text-[#FCA5A5]'
                : 'bg-[#EDF7EF] dark:bg-[#16291A] border-[#2E8B3C] dark:border-[#46B958]/60 text-[#2E8B3C] dark:text-[#46B958]'
            }`}
          >
            {notice.text}
          </div>
        )}

        {activeSubView === 'journal' && (
          <EquipmentGridView
            doc={doc}
            computedRows={computedRows}
            selectedMonth={selectedMonth}
            availableMonths={availableMonths}
            shelfConfigured={shelfConfigured}
            userRole={userRole}
            todayIso={todayIso}
            hasTodayEntries={hasTodayEntries}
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
            selectedMonth={selectedMonth}
            availableMonths={availableMonths}
            onSelectMonth={setSelectedMonth}
            todayIso={todayIso}
            imbalanceGreenMaxM3={doc.settings.imbalanceGreenMaxM3}
          />
        )}

        {activeSubView === 'settings' && (
          <EquipmentSettingsView
            doc={doc}
            shelfConfigured={shelfConfigured}
            userRole={userRole}
            onUpdateSettings={handleUpdateSettings}
            onRestoreBackupDoc={handleRestoreBackupDoc}
            onImportExcelFile={(f) => void handleImportExcelFile(f)}
            onClearAllEntries={handleClearAllEntries}
            onSyncShiftsToAuditTimesheet={
              onExportShiftsToAuditTimesheet
                ? () => {
                    onExportShiftsToAuditTimesheet(doc.entries);
                    showNotice(
                      'ok',
                      'Фамилии из журнала показателей синхронизируются с разделом проверки карт автоматически.'
                    );
                  }
                : undefined
            }
          />
        )}
      </div>

      {/* Excel-style Bottom Workbook Sheet Tab Bar */}
      <div
        role="tablist"
        aria-label="Листы книги оборудования"
        className="sticky bottom-0 z-30 bg-[#ECEFF2] dark:bg-[#23282F] border-t border-[#D4DAE1] dark:border-[#3A414B] px-3 sm:px-4 pb-1.5 pt-0 flex items-start gap-1 overflow-x-auto shadow-[0_-2px_8px_rgba(18,20,23,0.06)] dark:shadow-[0_-2px_10px_rgba(0,0,0,0.35)]"
      >
        {EXCEL_SHEET_TABS.map((tab) => {
          const isActive = activeSubView === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onSelectSubView(tab.id)}
              className={`px-3.5 py-1.5 text-xs rounded-b-md border-b border-x transition-colors whitespace-nowrap shrink-0 -mt-px ${
                isActive
                  ? 'bg-[#E6C800] text-[#121417] font-semibold border-[#E6C800] shadow-xs'
                  : 'bg-[#F4F5F7]/80 dark:bg-[#1B1F24]/80 text-[#5B6470] dark:text-[#A7B0BA] border-transparent hover:bg-white dark:hover:bg-[#1B1F24] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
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
    </div>
  );
};
