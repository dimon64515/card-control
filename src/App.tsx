import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CreditCard,
  FileSpreadsheet,
  LayoutDashboard,
  ListChecks,
  Menu,
  RefreshCw,
  SlidersHorizontal,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  ActiveView,
  AuditRules,
  CardProfile,
  CardStatus,
  InspectorTarget,
  ReportDataset,
  ShelfServerStatus,
  ShelfSyncSettings,
  ShiftRecord,
  TimesheetState,
} from './types/audit';
import { parseShelfCsvArrayBuffer } from './lib/csvParser';
import { parseTimesheetFile } from './lib/xlsmParser';
import { runAuditAnalysis } from './lib/auditEngine';
import {
  fetchLocalTimesheetFromServer,
  fetchShelfReportFromServer,
  fetchShelfStatus,
  resolveShelfDateRange,
} from './lib/shelfClient';
import {
  loadActiveReportId,
  loadAuditRules,
  loadCardProfiles,
  loadShelfSyncSettings,
  loadStoredReports,
  loadStoredTimesheet,
  saveActiveReportId,
  saveAuditRules,
  saveCardProfiles,
  saveShelfSyncSettings,
  saveStoredReports,
  saveStoredTimesheet,
} from './lib/storage';
import { formatDateFromUtcMs, formatInt } from './lib/formatters';
import { OverviewView } from './components/OverviewView';
import { FillersView } from './components/FillersView';
import { CardsView } from './components/CardsView';
import { ReceiptsView } from './components/ReceiptsView';
import { FilesTimesheetView } from './components/FilesTimesheetView';
import { RulesWhitelistView } from './components/RulesWhitelistView';
import { InspectorDrawer } from './components/InspectorDrawer';

const PRELOADED_CSV_URL = '/assets/aistudio/ReportDocumentDiscard-20261222094403_f6de4f8f.csv';
const PRELOADED_CSV_NAME = 'ReportDocumentDiscard-20261222094403.csv';

const VIEW_TITLES: Record<ActiveView, string> = {
  overview: 'Обзор и риски',
  fillers: 'Наполнители и смены',
  cards: 'Карты и повторы',
  receipts: 'Журнал чеков',
  files: 'Файлы и табель',
  rules: 'Правила и белый список',
};

export default function App() {
  const [reports, setReports] = useState<ReportDataset[]>(() => loadStoredReports());
  const [activeReportId, setActiveReportId] = useState<string | null>(() => loadActiveReportId());
  const [timesheet, setTimesheet] = useState<TimesheetState | null>(() => loadStoredTimesheet());
  const [cardProfiles, setCardProfiles] = useState<Record<string, CardProfile>>(() =>
    loadCardProfiles()
  );
  const [rules, setRules] = useState<AuditRules>(() => loadAuditRules());

  const [activeView, setActiveView] = useState<ActiveView>('overview');
  const [inspectorTarget, setInspectorTarget] = useState<InspectorTarget>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [isInitializing, setIsInitializing] = useState(reports.length === 0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);

  const [shelfStatus, setShelfStatus] = useState<ShelfServerStatus | null>(null);
  const [shelfSync, setShelfSync] = useState<ShelfSyncSettings>(() => loadShelfSyncSettings());
  const [isSyncingShelf, setIsSyncingShelf] = useState(false);
  const [isSyncingTimesheet, setIsSyncingTimesheet] = useState(false);

  const rawXlsmBufferRef = useRef<{ buffer: ArrayBuffer; fileName: string } | null>(null);
  const quickCsvInputRef = useRef<HTMLInputElement>(null);
  const quickXlsmInputRef = useRef<HTMLInputElement>(null);
  const syncInFlightRef = useRef(false);
  const lastShiftSlotRef = useRef<string | null>(null);
  const rulesRef = useRef(rules);
  rulesRef.current = rules;
  const shelfSyncRef = useRef(shelfSync);
  shelfSyncRef.current = shelfSync;
  const shelfStatusRef = useRef(shelfStatus);
  shelfStatusRef.current = shelfStatus;

  const notifySuccess = useCallback((msg: string) => {
    setUploadError(null);
    setUploadSuccess(msg);
    window.setTimeout(() => {
      setUploadSuccess((curr) => (curr === msg ? null : curr));
    }, 5000);
  }, []);

  const handleUpdateShelfSync = useCallback((next: ShelfSyncSettings) => {
    setShelfSync(next);
    saveShelfSyncSettings(next);
  }, []);

  const handleSyncLocalTimesheet = useCallback(
    async (silent = false) => {
      setIsSyncingTimesheet(true);
      if (!silent) setUploadError(null);
      try {
        const { buffer, fileName } = await fetchLocalTimesheetFromServer();
        rawXlsmBufferRef.current = { buffer, fileName };
        const parsed = parseTimesheetFile(buffer, fileName, rulesRef.current);
        setTimesheet(parsed);
        saveStoredTimesheet(parsed);
        if (!silent) {
          notifySuccess(
            `Табель «${fileName}» обновлён с диска: ${formatInt(parsed.shifts.length)} смен.`
          );
        }
      } catch (err) {
        if (!silent) {
          setUploadError(
            err instanceof Error ? err.message : 'Не удалось загрузить табель с диска.'
          );
        }
      } finally {
        setIsSyncingTimesheet(false);
      }
    },
    [notifySuccess]
  );

  const handleSyncShelf = useCallback(
    async (options?: { silent?: boolean; switchToOverview?: boolean }) => {
      if (syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      setIsSyncingShelf(true);
      if (!options?.silent) setUploadError(null);

      try {
        const currentSync = shelfSyncRef.current;
        const range = resolveShelfDateRange(currentSync);
        const { buffer, fileName } = await fetchShelfReportFromServer(range);
        const dataset = parseShelfCsvArrayBuffer(buffer, fileName);

        setReports((prev) => {
          const hadReports = prev.length > 0;
          const nextReports = [
            dataset,
            ...prev.filter(
              (r) =>
                r.fileName !== fileName &&
                !(
                  r.metadata.periodStartMs === dataset.metadata.periodStartMs &&
                  r.metadata.periodEndMs === dataset.metadata.periodEndMs &&
                  r.receipts.length === dataset.receipts.length
                )
            ),
          ].slice(0, 12);
          saveStoredReports(nextReports);
          if (!hadReports || options?.switchToOverview) {
            setActiveView('overview');
          }
          return nextReports;
        });
        setActiveReportId(dataset.id);
        saveActiveReportId(dataset.id);

        const nextSyncState: ShelfSyncSettings = {
          ...shelfSyncRef.current,
          lastSyncedAt: new Date().toISOString(),
        };
        setShelfSync(nextSyncState);
        saveShelfSyncSettings(nextSyncState);

        // Refresh server status and optional local XLSM
        const latestStatus = await fetchShelfStatus();
        if (latestStatus) setShelfStatus(latestStatus);
        if (
          nextSyncState.autoReloadTimesheet &&
          (latestStatus?.timesheetExists || shelfStatusRef.current?.timesheetExists)
        ) {
          await handleSyncLocalTimesheet(true);
        }

        if (!options?.silent) {
          notifySuccess(
            `Обновлено из Shelf («${fileName}»): ${formatInt(dataset.receipts.length)} чеков.`
          );
        }
      } catch (err) {
        if (!options?.silent) {
          setUploadError(
            err instanceof Error ? err.message : 'Ошибка автоматической загрузки из Shelf.'
          );
        }
      } finally {
        syncInFlightRef.current = false;
        setIsSyncingShelf(false);
      }
    },
    [handleSyncLocalTimesheet, notifySuccess]
  );

  // Check Shelf server status + preload sample CSV (or auto-pull from Shelf on configured local PC)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const status = await fetchShelfStatus();
      if (!cancelled && status) {
        setShelfStatus(status);
        shelfStatusRef.current = status;
        if (status.timesheetExists && !loadStoredTimesheet()) {
          void handleSyncLocalTimesheet(true);
        }
      }

      if (loadStoredReports().length > 0) {
        if (!cancelled) setIsInitializing(false);
        return;
      }

      try {
        const res = await fetch(PRELOADED_CSV_URL);
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (res.ok && !contentType.includes('text/html')) {
          const buffer = await res.arrayBuffer();
          const probeHead = new TextDecoder('utf-8')
            .decode(new Uint8Array(buffer).subarray(0, 64))
            .trim()
            .toLowerCase();
          if (!probeHead.startsWith('<!doctype') && !probeHead.startsWith('<html')) {
            const dataset = parseShelfCsvArrayBuffer(buffer, PRELOADED_CSV_NAME, {
              isPreloaded: true,
              id: 'preloaded_2026_12_15',
            });
            if (!cancelled) {
              const nextReports = [dataset];
              setReports(nextReports);
              setActiveReportId(dataset.id);
              saveStoredReports(nextReports);
              saveActiveReportId(dataset.id);
              setIsInitializing(false);
            }
            return;
          }
        }
      } catch {
        // Sample CSV not bundled on local copy
      }

      if (!cancelled) {
        if (status?.configured) {
          await handleSyncShelf({ silent: false, switchToOverview: true });
        } else {
          setActiveView('files');
        }
        setIsInitializing(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [handleSyncLocalTimesheet, handleSyncShelf]);

  // Scheduled automatic Shelf refresh
  useEffect(() => {
    if (!shelfStatus?.configured || shelfSync.schedule === 'off') return;

    if (shelfSync.schedule === '15m' || shelfSync.schedule === '60m') {
      const intervalMs = shelfSync.schedule === '15m' ? 15 * 60 * 1000 : 60 * 60 * 1000;
      const timer = window.setInterval(() => {
        void handleSyncShelf({ silent: true });
      }, intervalMs);
      return () => window.clearInterval(timer);
    }

    // Shift-boundary mode: auto-pull at 08:05 and 20:05 local time
    const shiftTimer = window.setInterval(() => {
      const now = new Date();
      const h = now.getHours();
      const m = now.getMinutes();
      const isMorningSlot = h === 8 && m >= 5 && m <= 14;
      const isEveningSlot = h === 20 && m >= 5 && m <= 14;
      if (!isMorningSlot && !isEveningSlot) return;

      const dateKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}_${isMorningSlot ? 'day' : 'night'}`;
      if (lastShiftSlotRef.current === dateKey) return;
      lastShiftSlotRef.current = dateKey;
      void handleSyncShelf({ silent: true });
    }, 60_000);

    return () => window.clearInterval(shiftTimer);
  }, [shelfStatus?.configured, shelfSync.schedule, handleSyncShelf]);

  const activeReport = useMemo(() => {
    if (reports.length === 0) return null;
    return reports.find((r) => r.id === activeReportId) ?? reports[0];
  }, [reports, activeReportId]);

  const analysis = useMemo(() => {
    if (!activeReport) return null;
    return runAuditAnalysis(activeReport, timesheet?.shifts ?? [], cardProfiles, rules);
  }, [activeReport, timesheet, cardProfiles, rules]);

  const handleUploadCsv = async (file: File) => {
    setUploadError(null);
    try {
      const hadReports = reports.length > 0;
      const buffer = await file.arrayBuffer();
      const dataset = parseShelfCsvArrayBuffer(buffer, file.name);
      const nextReports = [dataset, ...reports.filter((r) => r.fileName !== file.name)];
      setReports(nextReports);
      setActiveReportId(dataset.id);
      saveStoredReports(nextReports);
      saveActiveReportId(dataset.id);
      if (!hadReports) {
        setActiveView('overview');
      }
      notifySuccess(
        `Загружен отчёт «${file.name}»: ${formatInt(dataset.receipts.length)} чеков (${dataset.metadata.encodingUsed}).`
      );
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Ошибка при разборе CSV-файла отчёта Shelf.'
      );
    }
  };

  const handleUploadXlsm = async (file: File) => {
    setUploadError(null);
    try {
      const buffer = await file.arrayBuffer();
      rawXlsmBufferRef.current = { buffer, fileName: file.name };
      const parsed = parseTimesheetFile(buffer, file.name, rules);
      setTimesheet(parsed);
      saveStoredTimesheet(parsed);
      notifySuccess(
        `Загружен табель «${file.name}» (лист «${parsed.sheetName}»): ${formatInt(parsed.shifts.length)} смен (день: ${parsed.dayShiftsCount}, ночь: ${parsed.nightShiftsCount}, 00:00–08:00: ${parsed.customShiftsCount}).`
      );
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Ошибка при чтении файла табеля XLSM/XLSX.'
      );
    }
  };

  const handleChangeXlsmSheet = (sheetName: string) => {
    const raw = rawXlsmBufferRef.current;
    if (!raw) return;
    setUploadError(null);
    try {
      const parsed = parseTimesheetFile(raw.buffer, raw.fileName, rules, sheetName);
      setTimesheet(parsed);
      saveStoredTimesheet(parsed);
      notifySuccess(
        `Переключено на лист «${parsed.sheetName}»: распознано ${formatInt(parsed.shifts.length)} смен.`
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Не удалось прочитать выбранный лист.');
    }
  };

  const handleSelectReport = (id: string) => {
    setActiveReportId(id);
    saveActiveReportId(id);
    setInspectorTarget(null);
  };

  const handleDeleteReport = (id: string) => {
    const next = reports.filter((r) => r.id !== id);
    if (next.length === 0) return;
    setReports(next);
    saveStoredReports(next);
    if (activeReportId === id) {
      setActiveReportId(next[0].id);
      saveActiveReportId(next[0].id);
    }
  };

  const handleClearTimesheet = () => {
    rawXlsmBufferRef.current = null;
    setTimesheet(null);
    saveStoredTimesheet(null);
    notifySuccess('Табель смен очищен.');
  };

  const handleAddManualShift = (shift: ShiftRecord) => {
    const existingShifts = timesheet?.shifts ?? [];
    const nextShifts = [...existingShifts, shift].sort(
      (a, b) => a.startMs - b.startMs || b.priority - a.priority
    );
    const nextState: TimesheetState = {
      fileName: timesheet?.fileName ?? 'Ручной табель',
      importedAt: new Date().toISOString(),
      sheetName: timesheet?.sheetName ?? 'Ручной ввод',
      availableSheets: timesheet?.availableSheets ?? ['Ручной ввод'],
      totalRowsScanned: (timesheet?.totalRowsScanned ?? 0) + 1,
      dayShiftsCount: nextShifts.filter((s) => s.shiftType === 'day').length,
      nightShiftsCount: nextShifts.filter((s) => s.shiftType === 'night').length,
      customShiftsCount: nextShifts.filter((s) => s.shiftType === 'custom').length,
      skippedRowsCount: timesheet?.skippedRowsCount ?? 0,
      dateRangeStart: nextShifts[0]?.dateStr ?? null,
      dateRangeEnd: nextShifts[nextShifts.length - 1]?.dateStr ?? null,
      shifts: nextShifts,
    };
    setTimesheet(nextState);
    saveStoredTimesheet(nextState);
    notifySuccess(`Назначена смена ${shift.dateStr} (${shift.shiftRaw}) — ${shift.fillerName}.`);
  };

  const handleDeleteShift = (shiftId: string) => {
    if (!timesheet) return;
    const nextShifts = timesheet.shifts.filter((s) => s.id !== shiftId);
    if (nextShifts.length === 0) {
      handleClearTimesheet();
      return;
    }
    const nextState: TimesheetState = {
      ...timesheet,
      dayShiftsCount: nextShifts.filter((s) => s.shiftType === 'day').length,
      nightShiftsCount: nextShifts.filter((s) => s.shiftType === 'night').length,
      customShiftsCount: nextShifts.filter((s) => s.shiftType === 'custom').length,
      dateRangeStart: nextShifts[0]?.dateStr ?? null,
      dateRangeEnd: nextShifts[nextShifts.length - 1]?.dateStr ?? null,
      shifts: nextShifts,
    };
    setTimesheet(nextState);
    saveStoredTimesheet(nextState);
  };

  const handleUpdateCardProfile = (cardNumber: string, status: CardStatus, comment: string) => {
    const next = { ...cardProfiles };
    if (status === 'normal' && !comment.trim()) {
      delete next[cardNumber];
    } else {
      next[cardNumber] = {
        cardNumber,
        status,
        comment,
        updatedAt: new Date().toISOString(),
      };
    }
    setCardProfiles(next);
    saveCardProfiles(next);
  };

  const handleQuickSetCardStatus = (cardNumber: string, status: CardStatus) => {
    const existingComment = cardProfiles[cardNumber]?.comment ?? '';
    handleUpdateCardProfile(cardNumber, status, existingComment);
  };

  const handleDeleteCardProfile = (cardNumber: string) => {
    const next = { ...cardProfiles };
    delete next[cardNumber];
    setCardProfiles(next);
    saveCardProfiles(next);
  };

  const handleUpdateRules = (next: AuditRules) => {
    setRules(next);
    saveAuditRules(next);
  };

  const triggerQuickXlsmPicker = () => {
    quickXlsmInputRef.current?.click();
  };

  const navItems: {
    id: ActiveView;
    label: string;
    icon: typeof LayoutDashboard;
    count?: number;
  }[] = [
    { id: 'overview', label: 'Обзор и риски', icon: LayoutDashboard },
    {
      id: 'fillers',
      label: 'Наполнители и смены',
      icon: Users,
      count: analysis ? analysis.shifts.length : undefined,
    },
    {
      id: 'cards',
      label: 'Карты и повторы',
      icon: CreditCard,
      count: analysis ? analysis.kpis.flaggedCardsCount : undefined,
    },
    {
      id: 'receipts',
      label: 'Журнал чеков',
      icon: ListChecks,
      count: analysis ? analysis.kpis.totalReceipts : undefined,
    },
    { id: 'files', label: 'Файлы и табель', icon: FileSpreadsheet },
    { id: 'rules', label: 'Правила и белый список', icon: SlidersHorizontal },
  ];

  const handleNavClick = (id: ActiveView) => {
    setActiveView(id);
    setMobileNavOpen(false);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-[#E2E8F0]">
      {/* Brand Wordmark */}
      <div className="h-14 px-5 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
        <button
          type="button"
          onClick={() => handleNavClick('overview')}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
        >
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <rect width="24" height="24" rx="6" fill="#0F172A" />
            <path
              d="M7.5 14.5C7.5 10.6 10.6 7.5 14.5 7.5C15.5 7.5 16.5 7.8 16.5 8.5C16.5 12.4 13.4 15.5 9.5 15.5C8.5 15.5 7.5 15.2 7.5 14.5Z"
              fill="#FACC15"
            />
            <path d="M9.5 16.5L15 11" stroke="#0F172A" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
          <span className="text-[15px] font-bold tracking-tight text-[#0F172A]">
            АГНКС «Лимон»
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden p-1 text-[#64748B] hover:text-[#0F172A]"
          aria-label="Закрыть меню"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Primary Navigation */}
      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavClick(item.id)}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A]'
              }`}
            >
              <span className="inline-flex items-center gap-2.5 truncate">
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#FACC15]' : 'text-[#64748B]'}`} />
                <span className="truncate">{item.label}</span>
              </span>
              {item.count !== undefined && (
                <span
                  className={`font-mono tabular-nums text-[11px] shrink-0 ${
                    isActive
                      ? 'text-[#CBD5E1]'
                      : item.id === 'cards' && item.count > 0
                        ? 'text-[#DC2626] font-semibold'
                        : 'text-[#94A3B8]'
                  }`}
                >
                  {formatInt(item.count)}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Quiet Loaded Data Context */}
      <div className="p-4 border-t border-[#E2E8F0] text-[11px] text-[#64748B] space-y-1.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <span>Shelf:</span>
          <span
            className={`font-medium truncate max-w-[130px] ${
              shelfStatus?.configured ? 'text-[#16A34A]' : 'text-[#64748B]'
            }`}
          >
            {shelfStatus?.configured ? 'Подключён' : 'Ручной CSV'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span>Табель XLSM:</span>
          <span className={`font-medium truncate max-w-[130px] ${timesheet ? 'text-[#16A34A]' : 'text-[#D97706]'}`}>
            {timesheet ? `${timesheet.shifts.length} смен` : 'Не загружен'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span>Смены:</span>
          <span className="font-mono tabular-nums text-[#0F172A]">
            {rules.dayStartTime} / {rules.nightStartTime}
          </span>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex">
      {/* Hidden quick pickers */}
      <input
        ref={quickCsvInputRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleUploadCsv(file);
          e.target.value = '';
        }}
      />
      <input
        ref={quickXlsmInputRef}
        type="file"
        accept=".xlsm,.xlsx,.xls,.csv"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleUploadXlsm(file);
          e.target.value = '';
        }}
      />

      {/* Desktop Fixed Sidebar (256px) */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#0F172A]/30"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-64 h-full">{sidebarContent}</div>
        </div>
      )}

      {/* Main Content Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Strict 3-Zone Top Bar */}
        <header className="h-14 bg-white border-b border-[#E2E8F0] px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
          {/* Zone 1: Breadcrumb */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 text-[#475569] hover:text-[#0F172A] rounded-md"
              aria-label="Открыть меню"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 whitespace-nowrap">
              <span className="hidden sm:inline text-[#64748B]">Контроль карт</span>
              <span className="hidden sm:inline text-[#CBD5E1]">/</span>
              <h1 className="font-semibold text-[#0F172A] truncate">{VIEW_TITLES[activeView]}</h1>
            </div>
          </div>

          {/* Zone 2: Active Period Metadata (clean unboxed text or report selector) */}
          <div className="hidden md:flex items-center gap-2 text-xs text-[#64748B] whitespace-nowrap">
            {activeReport && (
              <>
                {reports.length > 1 ? (
                  <select
                    aria-label="Выбор загруженного отчёта"
                    value={activeReport.id}
                    onChange={(e) => handleSelectReport(e.target.value)}
                    className="px-2.5 py-1 text-xs font-mono bg-[#F8FAFC] border border-[#E2E8F0] rounded-md text-[#0F172A]"
                  >
                    {reports.map((rep) => (
                      <option key={rep.id} value={rep.id}>
                        {formatDateFromUtcMs(rep.metadata.periodStartMs)} –{' '}
                        {formatDateFromUtcMs(rep.metadata.periodEndMs)} ({rep.receipts.length})
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="font-mono tabular-nums text-[#0F172A]">
                    {formatDateFromUtcMs(activeReport.metadata.periodStartMs)} –{' '}
                    {formatDateFromUtcMs(activeReport.metadata.periodEndMs)}
                  </span>
                )}
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{formatInt(activeReport.receipts.length)} чеков</span>
              </>
            )}
          </div>

          {/* Zone 3: 1 Primary Action Button */}
          <div className="shrink-0">
            {shelfStatus?.configured ? (
              <button
                type="button"
                disabled={isSyncingShelf}
                onClick={() => void handleSyncShelf()}
                className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0F172A] rounded-lg hover:bg-[#1E293B] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingShelf ? 'animate-spin' : ''}`} />
                {isSyncingShelf ? 'Обновление...' : 'Обновить с Shelf'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveView('files')}
                className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0F172A] rounded-lg hover:bg-[#1E293B] transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                Загрузить файлы
              </button>
            )}
          </div>
        </header>

        {/* Global Toast for Quick Uploads outside Files screen */}
        {activeView !== 'files' && (uploadError || uploadSuccess) && (
          <div className="px-4 sm:px-6 pt-4">
            {uploadError && (
              <div className="bg-white border border-[#DC2626] rounded-lg px-4 py-2.5 text-xs text-[#DC2626] font-medium">
                {uploadError}
              </div>
            )}
            {uploadSuccess && (
              <div className="bg-white border border-[#16A34A] rounded-lg px-4 py-2.5 text-xs text-[#16A34A] font-medium">
                {uploadSuccess}
              </div>
            )}
          </div>
        )}

        {/* Viewport Content */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {isInitializing ? (
            <div className="bg-white border border-[#E2E8F0] rounded-lg p-12 text-center space-y-2">
              <p className="text-sm font-semibold text-[#0F172A]">
                Загрузка и анализ отчёта Shelf GasStation...
              </p>
              <p className="text-xs text-[#64748B]">
                Декодирование Windows-1251 и расчёт повторов дисконтных карт
              </p>
            </div>
          ) : activeView === 'files' ? (
            <FilesTimesheetView
              reports={reports}
              activeReport={activeReport}
              analysis={analysis}
              timesheet={timesheet}
              rules={rules}
              xlsmHasRawBuffer={rawXlsmBufferRef.current !== null}
              uploadError={uploadError}
              uploadSuccess={uploadSuccess}
              shelfStatus={shelfStatus}
              shelfSync={shelfSync}
              isSyncingShelf={isSyncingShelf}
              isSyncingTimesheet={isSyncingTimesheet}
              onUpdateShelfSync={handleUpdateShelfSync}
              onSyncShelf={() => handleSyncShelf()}
              onSyncLocalTimesheet={() => handleSyncLocalTimesheet(false)}
              onUploadCsv={handleUploadCsv}
              onUploadXlsm={handleUploadXlsm}
              onChangeXlsmSheet={handleChangeXlsmSheet}
              onSelectReport={handleSelectReport}
              onDeleteReport={handleDeleteReport}
              onClearTimesheet={handleClearTimesheet}
              onAddManualShift={handleAddManualShift}
              onDeleteShift={handleDeleteShift}
            />
          ) : activeView === 'rules' ? (
            <RulesWhitelistView
              rules={rules}
              cardProfiles={cardProfiles}
              onUpdateRules={handleUpdateRules}
              onUpdateCardProfile={handleUpdateCardProfile}
              onDeleteCardProfile={handleDeleteCardProfile}
              onInspect={setInspectorTarget}
            />
          ) : !activeReport || !analysis ? (
            <div className="bg-white border border-[#E2E8F0] rounded-lg p-10 text-center space-y-4 max-w-xl mx-auto mt-6">
              <h2 className="text-base font-semibold text-[#0F172A]">
                Загрузите отчёт Shelf GasStation для начала анализа
              </h2>
              <p className="text-xs text-[#64748B] leading-relaxed">
                Выберите выгрузку «Документы по дисконтным картам» (.csv) и, при необходимости, табель смен «Журнал показателей» (.xlsm). Все данные обрабатываются и сохраняются локально на вашем компьютере.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => quickCsvInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0F172A] rounded-lg hover:bg-[#1E293B] transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Загрузить CSV-отчёт
                </button>
                <button
                  type="button"
                  onClick={() => quickXlsmInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#0F172A] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg hover:bg-[#F1F5F9] transition-colors"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Загрузить табель XLSM
                </button>
              </div>
            </div>
          ) : (
            <>
              {activeView === 'overview' && (
                <OverviewView
                  analysis={analysis}
                  timesheet={timesheet}
                  onNavigate={setActiveView}
                  onInspect={setInspectorTarget}
                  onQuickUploadXlsm={triggerQuickXlsmPicker}
                />
              )}

              {activeView === 'fillers' && (
                <FillersView
                  analysis={analysis}
                  timesheet={timesheet}
                  onInspect={setInspectorTarget}
                  onQuickUploadXlsm={triggerQuickXlsmPicker}
                />
              )}

              {activeView === 'cards' && (
                <CardsView
                  analysis={analysis}
                  onInspect={setInspectorTarget}
                  onQuickSetCardStatus={handleQuickSetCardStatus}
                />
              )}

              {activeView === 'receipts' && (
                <ReceiptsView analysis={analysis} onInspect={setInspectorTarget} />
              )}
            </>
          )}
        </main>
      </div>

      {/* Slide-Over Detail Inspector */}
      {analysis && (
        <InspectorDrawer
          target={inspectorTarget}
          analysis={analysis}
          cardProfiles={cardProfiles}
          onClose={() => setInspectorTarget(null)}
          onInspect={setInspectorTarget}
          onUpdateCardProfile={handleUpdateCardProfile}
        />
      )}
    </div>
  );
}
