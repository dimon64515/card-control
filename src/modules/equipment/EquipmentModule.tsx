import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EquipmentJournalDocument,
  EquipmentSettings,
  EquipmentShiftEntry,
  EquipmentShiftKind,
  EquipmentSubView,
  ParsedShelfShiftData,
} from './types';
import { createSeedEquipmentJournal } from './seedData';
import {
  addDaysIso,
  computeEquipmentRows,
  createDayShifts,
  generateMonthShifts,
  getMonthKey,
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

export interface EquipmentModuleProps {
  activeSubView: EquipmentSubView;
  onSelectSubView: (view: EquipmentSubView) => void;
  shelfConfigured: boolean;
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
  onExportShiftsToAuditTimesheet,
  onMetaChange,
}) => {
  const [doc, setDoc] = useState<EquipmentJournalDocument | null>(null);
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

  const showNotice = useCallback((type: 'ok' | 'err', text: string) => {
    setNotice({ type, text });
    window.setTimeout(() => {
      setNotice((curr) => (curr && curr.text === text ? null : curr));
    }, 5500);
  }, []);

  // Load persisted journal (server JSON -> localStorage -> reference seed)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { doc: loaded, storageMode } = await loadEquipmentJournal();
      if (cancelled) return;
      setDoc(loaded);
      didHydrateRef.current = true;
      setSaveState(storageMode === 'server' ? 'saved_server' : 'saved_browser');
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced persistence on any edit
  const scheduleSave = useCallback((nextDoc: EquipmentJournalDocument) => {
    if (!didHydrateRef.current) return;
    setSaveState('saving');
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      void persistEquipmentJournal(nextDoc).then(({ savedOnServer }) => {
        setSaveState(savedOnServer ? 'saved_server' : 'saved_browser');
      });
    }, 450);
  }, []);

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
        const nextMachinists =
          patch.machinist && !prev.settings.machinists.includes(patch.machinist)
            ? [...prev.settings.machinists, patch.machinist].sort((a, b) =>
                a.localeCompare(b, 'ru')
              )
            : prev.settings.machinists;
        const nextFillers =
          patch.filler && !prev.settings.fillers.includes(patch.filler)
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
    [updateDoc]
  );

  const handleAddNextDay = useCallback(() => {
    updateDoc((prev) => {
      const sorted = sortEntries(prev.entries);
      const last = sorted[sorted.length - 1];
      const nextIso = last ? addDaysIso(last.isoDate, 1) : new Date().toISOString().slice(0, 10);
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
  }, [selectedMonth, updateDoc]);

  const handleGenerateNextMonth = useCallback(() => {
    updateDoc((prev) => {
      const sorted = sortEntries(prev.entries);
      const last = sorted[sorted.length - 1];
      let targetYear: number;
      let targetMonth: number;
      if (last) {
        const [y, m] = last.isoDate.split('-').map(Number);
        targetMonth = m === 12 ? 1 : m + 1;
        targetYear = m === 12 ? y + 1 : y;
      } else {
        const now = new Date();
        targetYear = now.getFullYear();
        targetMonth = now.getMonth() + 1;
      }
      const existingKeys = new Set(prev.entries.map((e) => `${e.isoDate}__${e.shiftKind}`));
      const generated = generateMonthShifts(targetYear, targetMonth).filter(
        (e) => !existingKeys.has(`${e.isoDate}__${e.shiftKind}`)
      );
      const mKey = `${targetYear}-${String(targetMonth).padStart(2, '0')}`;
      setSelectedMonth(mKey);
      showNotice('ok', `Сформированы сутки за ${mKey} (${generated.length} смен, включая 00:00 - 08:00 на 1-е число).`);
      return {
        ...prev,
        entries: sortEntries([...prev.entries, ...generated]),
      };
    });
  }, [showNotice, updateDoc]);

  const handleDeleteDay = useCallback(
    (isoDate: string) => {
      updateDoc((prev) => ({
        ...prev,
        entries: prev.entries.filter((e) => e.isoDate !== isoDate),
      }));
    },
    [updateDoc]
  );

  const handleImportExcelFile = useCallback(
    async (file: File) => {
      if (!doc) return;
      try {
        const buffer = await file.arrayBuffer();
        const imported = importEquipmentFromWorkbook(buffer, doc.settings);
        updateDoc((prev) => ({
          ...prev,
          sourceLabel: file.name,
          baseline: imported.baseline,
          settings: {
            ...prev.settings,
            elecMultiplier: imported.detectedElecMultiplier ?? prev.settings.elecMultiplier,
            machinists: imported.machinists,
            fillers: imported.fillers,
          },
          entries: sortEntries(imported.entries),
        }));
        setSelectedMonth('ALL');
        showNotice(
          'ok',
          `Импортирован лист «${imported.sheetName}» (${imported.entries.length} смен)${
            imported.detectedElecMultiplier
              ? `, коэффициент эл.эн. ${imported.detectedElecMultiplier}`
              : ''
          }.`
        );
      } catch (err) {
        showNotice(
          'err',
          err instanceof Error ? err.message : 'Не удалось импортировать файл Excel.'
        );
      }
    },
    [doc, showNotice, updateDoc]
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
      const nowIso = new Date().toISOString();
      updateDoc((prev) => {
        const map = new Map<string, EquipmentShiftEntry>();
        for (const e of prev.entries) {
          map.set(`${e.isoDate}__${e.shiftKind}`, e);
        }

        for (const u of updates) {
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
      showNotice('ok', `Обновлена реализация из Shelf по ${updates.length} сменам.`);
    },
    [showNotice, updateDoc]
  );

  const handleUpdateSettings = useCallback(
    (nextSettings: EquipmentSettings) => {
      updateDoc((prev) => ({ ...prev, settings: nextSettings }));
    },
    [updateDoc]
  );

  const handleResetToSeed = useCallback(() => {
    const seed = createSeedEquipmentJournal();
    setDoc(seed);
    scheduleSave(seed);
    setSelectedMonth('ALL');
    showNotice('ok', 'Восстановлен эталонный фрагмент журнала (27.10.2026 – 03.11.2026).');
  }, [scheduleSave, showNotice]);

  const handleClearAllEntries = useCallback(() => {
    updateDoc((prev) => ({
      ...prev,
      baseline: null,
      sourceLabel: 'Пустой журнал',
      entries: [],
    }));
    setSelectedMonth('ALL');
    showNotice('ok', 'Журнал очищен. Нажмите «+ Сутки» или «Импорт XLSM» для начала работы.');
  }, [showNotice, updateDoc]);

  if (!doc) {
    return (
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-12 text-center text-xs text-[#64748B]">
        Загрузка журнала производственных показателей...
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Familiar Excel Workbook Sheet Tab Bar */}
      <div className="bg-[#F1F5F9] border border-[#CBD5E1] rounded-lg px-2 pt-1.5 flex items-end gap-1 overflow-x-auto">
        {EXCEL_SHEET_TABS.map((tab) => {
          const isActive = activeSubView === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectSubView(tab.id)}
              className={`px-3.5 py-1.5 text-xs rounded-t-md border-t border-x transition-colors whitespace-nowrap shrink-0 -mb-px ${
                isActive
                  ? 'bg-white text-[#16A34A] font-semibold border-[#CBD5E1] border-b-2 border-b-[#16A34A]'
                  : 'bg-[#E2E8F0]/70 text-[#475569] border-transparent hover:bg-white/70 hover:text-[#0F172A]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {notice && (
        <div
          className={`bg-white border rounded-lg px-4 py-2.5 text-xs font-medium ${
            notice.type === 'err'
              ? 'border-[#DC2626] text-[#DC2626]'
              : 'border-[#16A34A] text-[#16A34A]'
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
          onSelectMonth={setSelectedMonth}
          onUpdateEntry={handleUpdateEntry}
          onDeleteDay={handleDeleteDay}
          onAddNextDay={handleAddNextDay}
          onGenerateNextMonth={handleGenerateNextMonth}
          onImportExcelFile={(f) => void handleImportExcelFile(f)}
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
        />
      )}

      {activeSubView === 'settings' && (
        <EquipmentSettingsView
          doc={doc}
          shelfConfigured={shelfConfigured}
          onUpdateSettings={handleUpdateSettings}
          onResetToSeed={handleResetToSeed}
          onClearAllEntries={handleClearAllEntries}
          onSyncShiftsToAuditTimesheet={
            onExportShiftsToAuditTimesheet
              ? () => {
                  onExportShiftsToAuditTimesheet(doc.entries);
                  showNotice(
                    'ok',
                    'Смены с фамилиями наполнителей переданы в табель модуля «Контроль карт».'
                  );
                }
              : undefined
          }
        />
      )}

      {shelfModalOpen && (
        <ShelfRealizationModal
          isOpen={shelfModalOpen}
          shelfConfigured={shelfConfigured}
          config={doc.settings.shelfConfig}
          entries={doc.entries}
          preset={shelfModalPreset}
          onClose={() => setShelfModalOpen(false)}
          onUpdateShelfConfig={(nextShelf) =>
            handleUpdateSettings({ ...doc.settings, shelfConfig: nextShelf })
          }
          onApplyShifts={handleApplyShelfShifts}
        />
      )}
    </div>
  );
};
