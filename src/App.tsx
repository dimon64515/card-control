import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Banknote,
  BarChart3,
  CalendarDays,
  CalendarRange,
  ClipboardList,
  Clock,
  CreditCard,
  Eye,
  FileSpreadsheet,
  Gauge,
  History,
  KeyRound,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  ListChecks,
  Lock,
  LogIn,
  LogOut,
  Menu,
  MonitorPlay,
  Moon,
  Palmtree,
  PanelLeftClose,
  PanelLeftOpen,
  Printer,
  RefreshCw,
  Scale,
  Settings2,
  Shield,
  SlidersHorizontal,
  Snowflake,
  Sun,
  Table2,
  Upload,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { useTheme } from './lib/theme';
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
import { buildShiftIntervalMs } from './lib/xlsmParser';
import { runAuditAnalysis } from './lib/auditEngine';
import {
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
import { formatDateFromUtcMs, formatInt, isoToRuDate, parseTimeToMinutes } from './lib/formatters';
import { OverviewView } from './components/OverviewView';
import { FillersView } from './components/FillersView';
import { CardsView } from './components/CardsView';
import { ReceiptsView } from './components/ReceiptsView';
import { FilesTimesheetView } from './components/FilesTimesheetView';
import { RulesWhitelistView } from './components/RulesWhitelistView';
import { InspectorDrawer } from './components/InspectorDrawer';
import { AuthGateView } from './components/AuthGateView';
import { LaunchSplashOverlay } from './components/LaunchSplashOverlay';
import { ScreensaverOverlay } from './components/ScreensaverOverlay';
import { UsersRolesView } from './components/UsersRolesView';
import { ActivityLogView } from './components/ActivityLogView';
import { ShiftDigestView } from './components/ShiftDigestView';
import { EquipmentModule } from './modules/equipment/EquipmentModule';
import { EquipmentShiftEntry, EquipmentSubView } from './modules/equipment/types';
import { shiftKindLabel } from './modules/equipment/formulaEngine';
import { loadEquipmentJournal } from './modules/equipment/storageClient';
import {
  ScheduleSubView,
  ShiftScheduleModule,
} from './modules/schedule/ShiftScheduleModule';
import { CashierModule } from './modules/cashier/CashierModule';
import { CashierSubView } from './modules/cashier/types';
import {
  AuthUser,
  DEFAULT_OPERATOR_USER,
  ROLE_LABELS_RU,
  changeOwnPassword,
  fetchAuthStatus,
  logoutSession,
  recordActivityEvent,
  restoreSession,
  setUnauthorizedHandler,
} from './lib/authClient';
import {
  CardsAuditServerState,
  loadCardsStateFromServer,
  saveCardsStateToServer,
  triggerServerCardsSync,
} from './lib/cardsApi';
import { HeaderPortalContext } from './lib/headerPortal';
import {
  SCREENSAVER_TIMEOUT_OPTIONS,
  ScreensaverTheme,
  ScreensaverTimeoutMinutes,
  loadScreensaverTheme,
  loadScreensaverTimeoutMinutes,
  saveScreensaverTheme,
  saveScreensaverTimeoutMinutes,
} from './lib/screensaverSettings';

const PRELOADED_CSV_URL = '/assets/aistudio/ReportDocumentDiscard-20261222094403_f6de4f8f.csv';
const PRELOADED_CSV_NAME = 'ReportDocumentDiscard-20261222094403.csv';

const VIEW_TITLES: Record<ActiveView, string> = {
  overview: 'Обзор и риски',
  fillers: 'Наполнители и смены',
  cards: 'Карты и повторы',
  receipts: 'Журнал чеков',
  files: 'Файлы и смены',
  rules: 'Правила и белый список',
};

const SIDEBAR_COLLAPSED_KEY = 'limon_sidebar_collapsed_v1';
const SIDEBAR_HOVER_EXPAND_DELAY_MS = 1050;
const ADMIN_MANAGER_IDLE_LOGOUT_MS = 5 * 60 * 1000;

const EQUIPMENT_VIEW_TITLES: Record<EquipmentSubView, string> = {
  journal: 'Журнал показателей',
  density: 'Контроль плотности',
  downtime: 'Журнал простоев',
  moto: 'Сводная «Моточасы»',
  balance: 'Сводная «Баланс газа»',
  kso: 'Сводная «КСО»',
  analytics: 'Сводка и графики',
  settings: 'Служебные параметры',
};

export default function App() {
  const { theme, isDark, setTheme, toggleTheme } = useTheme();
  const [reports, setReports] = useState<ReportDataset[]>(() => loadStoredReports());
  const [activeReportId, setActiveReportId] = useState<string | null>(() => loadActiveReportId());
  const [timesheet, setTimesheet] = useState<TimesheetState | null>(() => {
    const stored = loadStoredTimesheet();
    if (!stored) return null;
    const manualOnly = stored.shifts.filter(
      (s) => s.source === 'manual' && !s.id.startsWith('eq_')
    );
    if (manualOnly.length === 0) {
      saveStoredTimesheet(null);
      return null;
    }
    if (manualOnly.length !== stored.shifts.length) {
      const cleaned: TimesheetState = {
        ...stored,
        fileName: 'Ручные правки смен',
        sheetName: 'Ручной ввод',
        availableSheets: ['Ручной ввод'],
        dayShiftsCount: manualOnly.filter((s) => s.shiftType === 'day').length,
        nightShiftsCount: manualOnly.filter((s) => s.shiftType === 'night').length,
        customShiftsCount: manualOnly.filter((s) => s.shiftType === 'custom').length,
        dateRangeStart: manualOnly[0]?.dateStr ?? null,
        dateRangeEnd: manualOnly[manualOnly.length - 1]?.dateStr ?? null,
        shifts: manualOnly,
      };
      saveStoredTimesheet(cleaned);
      return cleaned;
    }
    return stored;
  });
  const [cardProfiles, setCardProfiles] = useState<Record<string, CardProfile>>(() =>
    loadCardProfiles()
  );
  const [rules, setRules] = useState<AuditRules>(() => loadAuditRules());

  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthUser>(DEFAULT_OPERATOR_USER);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [showLaunchSplash, setShowLaunchSplash] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return !(window.matchMedia && window.matchMedia('print').matches);
  });
  const [screensaverOpen, setScreensaverOpen] = useState(false);
  const [screensaverTimeoutMin, setScreensaverTimeoutMin] = useState<ScreensaverTimeoutMinutes>(
    () => loadScreensaverTimeoutMinutes()
  );
  const [screensaverTheme, setScreensaverTheme] = useState<ScreensaverTheme>(() =>
    loadScreensaverTheme()
  );

  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [pwCurrent, setPwCurrent] = useState('');
  const [pwNext, setPwNext] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState<string | null>(null);

  const [activeModule, setActiveModule] = useState<
    'digest' | 'audit' | 'equipment' | 'schedule' | 'cashier' | 'admin'
  >('equipment');
  const [headerSlotEl, setHeaderSlotEl] = useState<HTMLDivElement | null>(null);
  const [headerPortalCount, setHeaderPortalCount] = useState(0);
  const registerHeaderPortal = useCallback(() => {
    setHeaderPortalCount((c) => c + 1);
    return () => setHeaderPortalCount((c) => Math.max(0, c - 1));
  }, []);
  const hasHeaderToolbar = headerPortalCount > 0;
  const headerPortalValue = useMemo(
    () => ({ container: headerSlotEl, registerPortal: registerHeaderPortal }),
    [headerSlotEl, registerHeaderPortal]
  );
  const [adminSubView, setAdminSubView] = useState<'activity' | 'users'>('activity');
  const [equipmentSubView, setEquipmentSubView] = useState<EquipmentSubView>('journal');
  const [scheduleSubView, setScheduleSubView] = useState<ScheduleSubView>('editor');
  const [cashierSubView, setCashierSubView] = useState<CashierSubView>('entry');
  const [cashierMeta, setCashierMeta] = useState<{
    archiveCount: number;
    todayTotal: number;
    storageMode: 'server' | 'browser';
  }>({
    archiveCount: 0,
    todayTotal: 0,
    storageMode: 'server',
  });
  const [scheduleMeta, setScheduleMeta] = useState<{
    monthTitle: string;
    employeesCount: number;
    deviationDays: number;
    saveState: 'idle' | 'saving' | 'saved_server' | 'saved_browser';
  }>({
    monthTitle: 'Декабрь 2026',
    employeesCount: 12,
    deviationDays: 0,
    saveState: 'idle',
  });
  const [equipmentEntries, setEquipmentEntries] = useState<EquipmentShiftEntry[]>([]);
  const [equipmentMeta, setEquipmentMeta] = useState<{
    shiftCount: number;
    downtimeCount: number;
    elecMultiplier: number;
    saveState: 'idle' | 'saving' | 'saved_server' | 'saved_browser';
  }>({ shiftCount: 0, downtimeCount: 0, elecMultiplier: 200, saveState: 'idle' });

  const [activeView, setActiveView] = useState<ActiveView>('overview');
  const [inspectorTarget, setInspectorTarget] = useState<InspectorTarget>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [sidebarHoverExpanded, setSidebarHoverExpanded] = useState(false);

  const [isInitializing, setIsInitializing] = useState(reports.length === 0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);

  const [shelfStatus, setShelfStatus] = useState<ShelfServerStatus | null>(null);
  const [shelfSync, setShelfSync] = useState<ShelfSyncSettings>(() => loadShelfSyncSettings());
  const [telegramDigestEnabled, setTelegramDigestEnabled] = useState(false);
  const [isSyncingShelf, setIsSyncingShelf] = useState(false);
  const [isRefreshingEquipmentShifts, setIsRefreshingEquipmentShifts] = useState(false);

  const quickCsvInputRef = useRef<HTMLInputElement>(null);
  const syncInFlightRef = useRef(false);
  const serverCardsHydratedRef = useRef(false);
  const skipNextServerCardsSaveRef = useRef(false);
  const cardsSaveTimerRef = useRef<number | null>(null);
  const sidebarHoverTimerRef = useRef<number | null>(null);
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

  const canAccessCards = currentUser.role === 'admin' || currentUser.role === 'manager';

  const checkAuthBootstrapStatus = useCallback(async () => {
    try {
      const status = await fetchAuthStatus();
      setNeedsBootstrap(status.needsBootstrap);
    } catch {
      // Non-blocking: operator workspace stays usable
    }
  }, []);

  const resetToOperatorMode = useCallback(() => {
    serverCardsHydratedRef.current = false;
    setCurrentUser(DEFAULT_OPERATOR_USER);
    setActiveModule('equipment');
    setEquipmentSubView('journal');
    setAdminSubView('activity');
    setPwModalOpen(false);
    setMobileNavOpen(false);
    setInspectorTarget(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setUnauthorizedHandler(() => {
      resetToOperatorMode();
    });
    void checkAuthBootstrapStatus();
    void (async () => {
      const restored = await restoreSession();
      if (!cancelled && restored) {
        setCurrentUser(restored);
      }
    })();
    return () => {
      cancelled = true;
      setUnauthorizedHandler(null);
    };
  }, [checkAuthBootstrapStatus, resetToOperatorMode]);

  useEffect(() => {
    if (currentUser.role !== 'admin' && activeModule === 'admin' && adminSubView === 'users') {
      setAdminSubView('activity');
    }
    if (
      !canAccessCards &&
      (activeModule === 'audit' || activeModule === 'digest' || activeModule === 'schedule')
    ) {
      setActiveModule('equipment');
    }
    if (currentUser.role === 'operator' && equipmentSubView === 'settings') {
      setEquipmentSubView('journal');
    }
  }, [currentUser.role, canAccessCards, activeModule, adminSubView, equipmentSubView]);

  const applyServerCardsState = useCallback((srv: CardsAuditServerState) => {
    skipNextServerCardsSaveRef.current = true;
    setRules(srv.rules);
    saveAuditRules(srv.rules);
    setCardProfiles(srv.cardProfiles);
    saveCardProfiles(srv.cardProfiles);
    setShelfSync(srv.shelfSync);
    saveShelfSyncSettings(srv.shelfSync);
    setReports(srv.reports);
    saveStoredReports(srv.reports);
    setActiveReportId(srv.activeReportId);
    saveActiveReportId(srv.activeReportId);
    setTelegramDigestEnabled(Boolean(srv.telegramDigestEnabled));
  }, []);

  // Debounced persistence of Cards Audit state to shared server disk store (Manager / Admin)
  useEffect(() => {
    if (!canAccessCards || !serverCardsHydratedRef.current) return;
    if (skipNextServerCardsSaveRef.current) {
      skipNextServerCardsSaveRef.current = false;
      return;
    }
    if (cardsSaveTimerRef.current !== null) {
      window.clearTimeout(cardsSaveTimerRef.current);
    }
    cardsSaveTimerRef.current = window.setTimeout(() => {
      cardsSaveTimerRef.current = null;
      void saveCardsStateToServer({
        rules,
        cardProfiles,
        shelfSync,
        reports,
        activeReportId,
        telegramDigestEnabled,
      }).catch(() => {
        // Non-blocking: localStorage fallback cache already holds changes
      });
    }, 600);
    return () => {
      if (cardsSaveTimerRef.current !== null) {
        window.clearTimeout(cardsSaveTimerRef.current);
        cardsSaveTimerRef.current = null;
      }
    };
  }, [
    canAccessCards,
    rules,
    cardProfiles,
    shelfSync,
    reports,
    activeReportId,
    telegramDigestEnabled,
  ]);

  const refreshEquipmentEntries = useCallback(
    async (silent = true) => {
      setIsRefreshingEquipmentShifts(true);
      try {
        const loaded = await loadEquipmentJournal();
        setEquipmentEntries(loaded.doc.entries);
        setEquipmentMeta({
          shiftCount: loaded.doc.entries.length,
          downtimeCount: loaded.doc.downtimes?.length ?? 0,
          elecMultiplier: loaded.doc.settings.elecMultiplier,
          saveState: loaded.storageMode === 'server' ? 'saved_server' : 'saved_browser',
        });
        if (!silent) {
          const filledCount = loaded.doc.entries.filter((e) => e.filler.trim().length > 0).length;
          notifySuccess(
            `Смены из «Журнала показателей» обновлены: ${formatInt(filledCount)} смен с наполнителем.`
          );
        }
      } catch (err) {
        if (!silent) {
          setUploadError(
            err instanceof Error
              ? err.message
              : 'Не удалось обновить смены из «Журнала показателей».'
          );
        }
      } finally {
        setIsRefreshingEquipmentShifts(false);
      }
    },
    [notifySuccess]
  );

  // Automatically load Equipment Journal shifts so Cards Audit pulls surnames immediately
  useEffect(() => {
    void refreshEquipmentEntries(true);
  }, [currentUser.id, refreshEquipmentEntries]);

  // Refresh Equipment Journal shifts whenever entering Cards Control so latest edits are always reflected
  useEffect(() => {
    if (activeModule === 'audit' && canAccessCards) {
      void refreshEquipmentEntries(true);
    }
  }, [activeModule, canAccessCards, refreshEquipmentEntries]);

  const handleLogout = useCallback(async () => {
    await logoutSession();
    resetToOperatorMode();
  }, [resetToOperatorMode]);

  // Auto-logout Admin & Manager back to Operator mode after 5 minutes of inactivity
  useEffect(() => {
    const shouldAutoLogout =
      !currentUser.isDefaultOperator &&
      (currentUser.role === 'admin' || currentUser.role === 'manager');
    if (!shouldAutoLogout) return;

    let lastActivityAt = Date.now();
    let idleTimerId: number | null = null;
    let triggered = false;

    const triggerLogoutIfIdle = () => {
      if (triggered) return;
      if (Date.now() - lastActivityAt >= ADMIN_MANAGER_IDLE_LOGOUT_MS) {
        triggered = true;
        if (idleTimerId !== null) {
          window.clearTimeout(idleTimerId);
          idleTimerId = null;
        }
        void handleLogout();
      }
    };

    const scheduleTimer = () => {
      if (idleTimerId !== null) {
        window.clearTimeout(idleTimerId);
      }
      const remaining = Math.max(0, ADMIN_MANAGER_IDLE_LOGOUT_MS - (Date.now() - lastActivityAt));
      idleTimerId = window.setTimeout(triggerLogoutIfIdle, remaining);
    };

    const recordUserActivity = () => {
      if (triggered) return;
      if (Date.now() - lastActivityAt >= ADMIN_MANAGER_IDLE_LOGOUT_MS) {
        triggerLogoutIfIdle();
        return;
      }
      lastActivityAt = Date.now();
      scheduleTimer();
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        triggerLogoutIfIdle();
      }
    };

    const activityEvents: (keyof WindowEventMap)[] = [
      'mousemove',
      'mousedown',
      'keydown',
      'scroll',
      'touchstart',
      'pointerdown',
      'click',
      'wheel',
    ];

    scheduleTimer();
    const checkIntervalId = window.setInterval(triggerLogoutIfIdle, 15_000);
    for (const evt of activityEvents) {
      window.addEventListener(evt, recordUserActivity, { passive: true });
    }
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      if (idleTimerId !== null) {
        window.clearTimeout(idleTimerId);
      }
      window.clearInterval(checkIntervalId);
      for (const evt of activityEvents) {
        window.removeEventListener(evt, recordUserActivity);
      }
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [currentUser.isDefaultOperator, currentUser.role, handleLogout]);

  const handleUpdateScreensaverTimeout = useCallback((nextMinutes: ScreensaverTimeoutMinutes) => {
    setScreensaverTimeoutMin(nextMinutes);
    saveScreensaverTimeoutMinutes(nextMinutes);
  }, []);

  const handleUpdateScreensaverTheme = useCallback((nextTheme: ScreensaverTheme) => {
    setScreensaverTheme(nextTheme);
    saveScreensaverTheme(nextTheme);
  }, []);

  // Configurable auto-activation of the 3D АГНКС «Лимон» screensaver on user inactivity
  useEffect(() => {
    const handleBeforePrint = () => {
      setScreensaverOpen(false);
    };
    window.addEventListener('beforeprint', handleBeforePrint);
    return () => window.removeEventListener('beforeprint', handleBeforePrint);
  }, []);

  useEffect(() => {
    if (screensaverTimeoutMin <= 0 || screensaverOpen || showLaunchSplash || loginModalOpen) {
      return;
    }

    const timeoutMs = screensaverTimeoutMin * 60 * 1000;
    let lastActivityAt = Date.now();
    let timerId: number | null = null;
    let triggered = false;

    const triggerIfIdle = () => {
      if (triggered || document.visibilityState !== 'visible') return;
      if (Date.now() - lastActivityAt >= timeoutMs) {
        triggered = true;
        if (timerId !== null) {
          window.clearTimeout(timerId);
          timerId = null;
        }
        setScreensaverOpen(true);
      }
    };

    const scheduleTimer = () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      const remaining = Math.max(0, timeoutMs - (Date.now() - lastActivityAt));
      timerId = window.setTimeout(triggerIfIdle, remaining);
    };

    const onActivity = () => {
      if (triggered) return;
      lastActivityAt = Date.now();
      scheduleTimer();
    };

    const activityEvents: (keyof WindowEventMap)[] = [
      'mousemove',
      'mousedown',
      'keydown',
      'scroll',
      'touchstart',
      'pointerdown',
      'click',
      'wheel',
    ];

    scheduleTimer();
    const checkId = window.setInterval(triggerIfIdle, 15_000);
    for (const evt of activityEvents) {
      window.addEventListener(evt, onActivity, { passive: true });
    }

    return () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      window.clearInterval(checkId);
      for (const evt of activityEvents) {
        window.removeEventListener(evt, onActivity);
      }
    };
  }, [screensaverTimeoutMin, screensaverOpen, showLaunchSplash, loginModalOpen]);

  const handleChangeOwnPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwSuccess(null);
    if (!pwCurrent || !pwNext) {
      setPwError('Заполните текущий и новый пароль.');
      return;
    }
    if (pwNext.length < 6) {
      setPwError('Новый пароль должен содержать минимум 6 символов.');
      return;
    }
    if (pwNext !== pwConfirm) {
      setPwError('Подтверждение пароля не совпадает.');
      return;
    }
    setPwSaving(true);
    try {
      await changeOwnPassword(pwCurrent, pwNext);
      setPwSuccess('Пароль успешно изменён.');
      setPwCurrent('');
      setPwNext('');
      setPwConfirm('');
    } catch (err) {
      setPwError(err instanceof Error ? err.message : 'Не удалось изменить пароль.');
    } finally {
      setPwSaving(false);
    }
  };

  const handleUpdateShelfSync = useCallback((next: ShelfSyncSettings) => {
    setShelfSync(next);
    saveShelfSyncSettings(next);
    if (canAccessCards && serverCardsHydratedRef.current) {
      void saveCardsStateToServer({ shelfSync: next }).catch(() => {
        // Handled by debounced fallback
      });
    }
  }, [canAccessCards]);

  const handleToggleTelegramDigest = useCallback(async (enabled: boolean) => {
    setTelegramDigestEnabled(enabled);
    await saveCardsStateToServer({ telegramDigestEnabled: enabled });
  }, []);

  const handleSyncShelf = useCallback(
    async (options?: { silent?: boolean; switchToOverview?: boolean; rethrow?: boolean }) => {
      if (syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      setIsSyncingShelf(true);
      if (!options?.silent) setUploadError(null);

      try {
        const currentSync = shelfSyncRef.current;

        // Prefer server-side atomic Shelf sync so report is immediately shared across all LAN PCs
        if (canAccessCards) {
          try {
            await saveCardsStateToServer({ shelfSync: currentSync });
            const synced = await triggerServerCardsSync();
            applyServerCardsState(synced.state);
            if (options?.switchToOverview) {
              setActiveView('overview');
            }
            const latestStatus = await fetchShelfStatus();
            if (latestStatus) setShelfStatus(latestStatus);
            await refreshEquipmentEntries(true);
            if (!options?.silent) {
              notifySuccess(
                `Обновлено из Shelf («${synced.fileName || 'отчёт'}»): ${formatInt(synced.receiptsCount ?? 0)} чеков.`
              );
            }
            return;
          } catch (serverErr) {
            if (!options?.silent) {
              setUploadError(
                serverErr instanceof Error
                  ? serverErr.message
                  : 'Ошибка серверной выгрузки из Shelf.'
              );
            }
            if (options?.rethrow) throw serverErr;
            return;
          }
        }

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

        const latestStatus = await fetchShelfStatus();
        if (latestStatus) setShelfStatus(latestStatus);
        await refreshEquipmentEntries(true);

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
        if (options?.rethrow) throw err;
      } finally {
        syncInFlightRef.current = false;
        setIsSyncingShelf(false);
      }
    },
    [applyServerCardsState, canAccessCards, notifySuccess, refreshEquipmentEntries]
  );

  // Check Shelf server status + (for Manager/Admin) hydrate shared Cards state from server disk
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const status = await fetchShelfStatus();
      if (!cancelled && status) {
        setShelfStatus(status);
        shelfStatusRef.current = status;
      }

      if (!canAccessCards) {
        serverCardsHydratedRef.current = false;
        if (!cancelled) setIsInitializing(false);
        return;
      }

      // 1. Load shared server state (data/cards-audit.json)
      try {
        const srvRes = await loadCardsStateFromServer();
        if (cancelled) return;
        if (srvRes.exists) {
          applyServerCardsState(srvRes.state);
          serverCardsHydratedRef.current = true;
          if (srvRes.state.reports.length > 0) {
            setIsInitializing(false);
            return;
          }
        } else {
          // One-time seamless migration of existing browser-local Cards data to server disk
          const localReports = loadStoredReports();
          const localRules = loadAuditRules();
          const localProfiles = loadCardProfiles();
          const localSync = loadShelfSyncSettings();
          const localActiveId = loadActiveReportId();
          serverCardsHydratedRef.current = true;
          if (
            localReports.length > 0 ||
            Object.keys(localProfiles).length > 0
          ) {
            void saveCardsStateToServer({
              rules: localRules,
              cardProfiles: localProfiles,
              shelfSync: localSync,
              reports: localReports,
              activeReportId: localActiveId,
            }).catch(() => {
              // Non-blocking migration
            });
            setIsInitializing(false);
            return;
          }
        }
      } catch {
        serverCardsHydratedRef.current = true;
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
  }, [applyServerCardsState, canAccessCards, handleSyncShelf]);

  // Lightweight background refresh from server store so open browser tabs receive server-scheduled Shelf syncs
  useEffect(() => {
    if (!canAccessCards || !shelfStatus?.configured || shelfSync.schedule === 'off') return;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const srvRes = await loadCardsStateFromServer();
          if (srvRes.exists && srvRes.state.reports.length > 0) {
            applyServerCardsState(srvRes.state);
          }
        } catch {
          // Non-blocking poll
        }
      })();
    }, 3 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [applyServerCardsState, canAccessCards, shelfStatus?.configured, shelfSync.schedule]);

  const activeReport = useMemo(() => {
    if (reports.length === 0) return null;
    return reports.find((r) => r.id === activeReportId) ?? reports[0];
  }, [reports, activeReportId]);

  // Automatically convert Equipment Journal entries into ShiftRecords for Cards Audit
  const equipmentDerivedShifts = useMemo<ShiftRecord[]>(() => {
    if (equipmentEntries.length === 0) return [];
    const dayStartMin = parseTimeToMinutes(rules.dayStartTime, 8 * 60);
    const nightStartMin = parseTimeToMinutes(rules.nightStartTime, 20 * 60);
    const list: ShiftRecord[] = [];

    for (const e of equipmentEntries) {
      const fillerName = e.filler.trim().replace(/\s+/g, ' ');
      if (!fillerName) continue;
      const parts = e.isoDate.split('-').map(Number);
      if (parts.length !== 3) continue;
      const shiftRaw = shiftKindLabel(e.shiftKind);
      const interval = buildShiftIntervalMs(
        parts[0],
        parts[1],
        parts[2],
        shiftRaw,
        dayStartMin,
        nightStartMin
      );
      if (!interval) continue;

      list.push({
        id: `eq_${e.id}`,
        dateStr: isoToRuDate(e.isoDate),
        isoDate: e.isoDate,
        shiftRaw,
        shiftType: interval.shiftType,
        startMs: interval.startMs,
        endMs: interval.endMs,
        priority: interval.priority,
        fillerName,
        machinistName: e.machinist.trim().replace(/\s+/g, ' '),
        source: 'equipment',
      });
    }

    list.sort((a, b) => a.startMs - b.startMs || b.priority - a.priority);
    return list;
  }, [equipmentEntries, rules.dayStartTime, rules.nightStartTime]);

  const manualOverrideShifts = useMemo<ShiftRecord[]>(() => {
    const baseShifts = timesheet?.shifts ?? [];
    return baseShifts.filter((s) => s.source === 'manual' && !s.id.startsWith('eq_'));
  }, [timesheet]);

  // Merge shifts with priority: manual overrides > Equipment Journal (auto-synced)
  const effectiveTimesheet = useMemo<TimesheetState | null>(() => {
    if (manualOverrideShifts.length === 0 && equipmentDerivedShifts.length === 0) {
      return null;
    }

    const slotKey = (s: ShiftRecord) => `${s.isoDate}|${s.shiftType}`;
    const manualKeys = new Set(manualOverrideShifts.map(slotKey));
    const equipmentFiltered = equipmentDerivedShifts.filter((s) => !manualKeys.has(slotKey(s)));

    const merged = [...manualOverrideShifts, ...equipmentFiltered].sort(
      (a, b) => a.startMs - b.startMs || b.priority - a.priority
    );

    if (merged.length === 0) return null;

    const fileName =
      manualOverrideShifts.length > 0 && equipmentDerivedShifts.length > 0
        ? 'Журнал показателей + ручные правки'
        : equipmentDerivedShifts.length > 0
          ? 'Журнал показателей'
          : 'Ручные правки смен';

    return {
      fileName,
      importedAt: new Date().toISOString(),
      sheetName: 'Журнал показателей',
      availableSheets: ['Журнал показателей'],
      totalRowsScanned: equipmentEntries.length + manualOverrideShifts.length,
      dayShiftsCount: merged.filter((s) => s.shiftType === 'day').length,
      nightShiftsCount: merged.filter((s) => s.shiftType === 'night').length,
      customShiftsCount: merged.filter((s) => s.shiftType === 'custom').length,
      skippedRowsCount: Math.max(0, equipmentEntries.length - equipmentDerivedShifts.length),
      dateRangeStart: merged[0]?.dateStr ?? null,
      dateRangeEnd: merged[merged.length - 1]?.dateStr ?? null,
      shifts: merged,
    };
  }, [manualOverrideShifts, equipmentDerivedShifts, equipmentEntries.length]);

  const analysis = useMemo(() => {
    if (!activeReport) return null;
    return runAuditAnalysis(activeReport, effectiveTimesheet?.shifts ?? [], cardProfiles, rules);
  }, [activeReport, effectiveTimesheet, cardProfiles, rules]);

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
      recordActivityEvent({
        module: 'cards',
        action: 'upload_csv',
        summary: `Загружен CSV-отчёт «${file.name}» (${dataset.receipts.length} чеков)`,
      });
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Ошибка при разборе CSV-файла отчёта Shelf.'
      );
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

  const handleClearManualShifts = () => {
    setTimesheet(null);
    saveStoredTimesheet(null);
    notifySuccess('Ручные правки смен сброшены — используются данные из «Журнала показателей».');
  };

  const handleAddManualShift = (shift: ShiftRecord) => {
    const slotKey = `${shift.isoDate}|${shift.shiftType}`;
    const existingShifts = (timesheet?.shifts ?? []).filter(
      (s) =>
        s.source === 'manual' &&
        !s.id.startsWith('eq_') &&
        `${s.isoDate}|${s.shiftType}` !== slotKey
    );
    const nextShifts = [...existingShifts, shift].sort(
      (a, b) => a.startMs - b.startMs || b.priority - a.priority
    );
    const nextState: TimesheetState = {
      fileName: 'Ручные правки смен',
      importedAt: new Date().toISOString(),
      sheetName: 'Ручной ввод',
      availableSheets: ['Ручной ввод'],
      totalRowsScanned: nextShifts.length,
      dayShiftsCount: nextShifts.filter((s) => s.shiftType === 'day').length,
      nightShiftsCount: nextShifts.filter((s) => s.shiftType === 'night').length,
      customShiftsCount: nextShifts.filter((s) => s.shiftType === 'custom').length,
      skippedRowsCount: 0,
      dateRangeStart: nextShifts[0]?.dateStr ?? null,
      dateRangeEnd: nextShifts[nextShifts.length - 1]?.dateStr ?? null,
      shifts: nextShifts,
    };
    setTimesheet(nextState);
    saveStoredTimesheet(nextState);
    notifySuccess(`Назначена смена ${shift.dateStr} (${shift.shiftRaw}) — ${shift.fillerName}.`);
    recordActivityEvent({
      module: 'cards',
      action: 'add_manual_shift',
      summary: `Добавлена ручная смена ${shift.dateStr} (${shift.shiftRaw}): ${shift.fillerName}`,
    });
  };

  const handleDeleteShift = (shiftId: string) => {
    if (!timesheet) return;
    const removed = timesheet.shifts.find((s) => s.id === shiftId);
    const nextShifts = timesheet.shifts.filter(
      (s) => s.id !== shiftId && s.source === 'manual' && !s.id.startsWith('eq_')
    );
    if (nextShifts.length === 0) {
      handleClearManualShifts();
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
    if (removed) {
      recordActivityEvent({
        module: 'cards',
        action: 'delete_shift',
        summary: `Удалена ручная смена ${removed.dateStr} (${removed.shiftRaw}): ${removed.fillerName}`,
      });
    }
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
    recordActivityEvent({
      module: 'cards',
      action: 'update_card_profile',
      summary: `Обновлён статус карты ${cardNumber}: ${status}`,
      details: comment.trim() ? `Комментарий: ${comment.trim()}` : undefined,
    });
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
    recordActivityEvent({
      module: 'cards',
      action: 'delete_card_profile',
      summary: `Сброшен статус карты ${cardNumber}`,
    });
  };

  const handleUpdateRules = (next: AuditRules) => {
    setRules(next);
    saveAuditRules(next);
    recordActivityEvent({
      module: 'cards',
      action: 'update_rules',
      summary: `Изменены правила аудита карт (порог: ${next.maxSwipesPerShift} повт., интервал: ${next.minIntervalMinutes} мин)`,
    });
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
    { id: 'files', label: 'Файлы и смены', icon: FileSpreadsheet },
    { id: 'rules', label: 'Правила и белый список', icon: SlidersHorizontal },
  ];

  const allEquipmentNavItems: {
    id: EquipmentSubView;
    label: string;
    icon: typeof Table2;
    count?: number;
  }[] = [
    {
      id: 'journal',
      label: 'Журнал показателей',
      icon: LayoutGrid,
      count: equipmentMeta.shiftCount || undefined,
    },
    { id: 'density', label: 'Контроль плотности', icon: Gauge },
    {
      id: 'downtime',
      label: 'Простои',
      icon: Wrench,
      count: equipmentMeta.downtimeCount || undefined,
    },
    { id: 'moto', label: 'Моточасы', icon: Clock },
    { id: 'balance', label: 'Баланс газа', icon: Scale },
    { id: 'kso', label: 'КСО', icon: Layers },
    { id: 'analytics', label: 'Сводка и графики', icon: BarChart3 },
    { id: 'settings', label: 'Служебные параметры', icon: Settings2 },
  ];

  const equipmentNavItems =
    currentUser.role === 'operator'
      ? allEquipmentNavItems.filter((item) => item.id !== 'settings')
      : allEquipmentNavItems;

  const clearSidebarHoverTimer = useCallback(() => {
    if (sidebarHoverTimerRef.current !== null) {
      window.clearTimeout(sidebarHoverTimerRef.current);
      sidebarHoverTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearSidebarHoverTimer();
  }, [clearSidebarHoverTimer]);

  const setCollapsedPersist = useCallback(
    (collapsed: boolean) => {
      clearSidebarHoverTimer();
      setSidebarHoverExpanded(false);
      setSidebarCollapsed(collapsed);
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
    },
    [clearSidebarHoverTimer]
  );

  const handleSidebarMouseEnter = useCallback(() => {
    if (!sidebarCollapsed || sidebarHoverExpanded) return;
    clearSidebarHoverTimer();
    sidebarHoverTimerRef.current = window.setTimeout(() => {
      setSidebarHoverExpanded(true);
      sidebarHoverTimerRef.current = null;
    }, SIDEBAR_HOVER_EXPAND_DELAY_MS);
  }, [sidebarCollapsed, sidebarHoverExpanded, clearSidebarHoverTimer]);

  const handleSidebarMouseLeave = useCallback(() => {
    clearSidebarHoverTimer();
    if (sidebarHoverExpanded) {
      setSidebarHoverExpanded(false);
    }
  }, [clearSidebarHoverTimer, sidebarHoverExpanded]);

  const handleNavClick = (id: ActiveView) => {
    if (!canAccessCards) {
      setActiveModule('equipment');
      setMobileNavOpen(false);
      return;
    }
    setActiveModule('audit');
    setActiveView(id);
    setMobileNavOpen(false);
  };

  const handleEquipmentNavClick = (id: EquipmentSubView) => {
    setActiveModule('equipment');
    setEquipmentSubView(id);
    setMobileNavOpen(false);
  };

  const handleScheduleNavClick = (sub: ScheduleSubView) => {
    if (!canAccessCards) {
      setActiveModule('equipment');
      setMobileNavOpen(false);
      return;
    }
    setActiveModule('schedule');
    setScheduleSubView(sub);
    setMobileNavOpen(false);
  };

  const handleCashierNavClick = (sub: CashierSubView) => {
    setActiveModule('cashier');
    setCashierSubView(sub);
    setMobileNavOpen(false);
  };

  const handleAdminNavClick = (sub: 'activity' | 'users') => {
    setActiveModule('admin');
    setAdminSubView(sub);
    setMobileNavOpen(false);
  };

  const renderSidebarContent = (isCompact: boolean, isMobile = false) => (
    <div className="flex flex-col h-full glass-sidebar">
      {/* Brand Wordmark + Collapse/Expand Toggle */}
      <div
        className={`h-14 border-b border-[#1E293B]/[0.07] dark:border-white/[0.07] flex items-center shrink-0 ${
          isCompact ? 'justify-center px-2' : 'justify-between px-4'
        }`}
      >
        <button
          type="button"
          onClick={() => handleEquipmentNavClick('journal')}
          title="АГНКС «Лимон»"
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
        >
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="shrink-0 drop-shadow-[0_4px_10px_rgba(18,20,23,0.18)]"
          >
            <rect
              width="24"
              height="24"
              rx="7"
              className="fill-[#121417] dark:fill-[#23282F]"
            />
            <path
              d="M7.2 15.2C7.2 11.4 10.2 8.4 14 8.4C15 8.4 16 8.7 16 9.4C16 13.2 13 16.2 9.2 16.2C8.2 16.2 7.2 15.9 7.2 15.2Z"
              fill="#E6C800"
            />
            <path
              d="M14.2 8.1C14.8 6.2 16.5 5.2 18.2 5.4C17.8 7.1 16.4 8.3 14.2 8.1Z"
              fill="#2E8B3C"
            />
            <path
              d="M9.3 17L14.5 11.8"
              className="stroke-[#121417] dark:stroke-[#23282F]"
              strokeWidth="1.35"
              strokeLinecap="round"
            />
          </svg>
          {!isCompact && (
            <span className="text-[15px] font-bold tracking-tight text-[#121417] dark:text-[#F3F5F7]">
              АГНКС «Лимон»
            </span>
          )}
        </button>

        {isMobile ? (
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="p-1.5 rounded-lg text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-white/60 dark:hover:bg-white/[0.08] transition-colors"
            aria-label="Закрыть меню"
          >
            <X className="w-5 h-5" />
          </button>
        ) : !isCompact ? (
          <button
            type="button"
            onClick={() => setCollapsedPersist(!sidebarCollapsed)}
            title={sidebarCollapsed ? 'Закрепить панель развёрнутой' : 'Свернуть панель влево'}
            aria-label={sidebarCollapsed ? 'Развернуть панель' : 'Свернуть панель'}
            className="p-1.5 rounded-xl text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-white/70 dark:hover:bg-white/[0.08] transition-colors shrink-0"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        ) : null}
      </div>

      {/* Explicit Expand Button in Collapsed Icon Strip */}
      {isCompact && !isMobile && (
        <div className="px-2 pt-2.5 pb-2 border-b border-[#1E293B]/[0.07] dark:border-white/[0.07] flex justify-center shrink-0">
          <button
            type="button"
            onClick={() => setCollapsedPersist(false)}
            title="Развернуть левую панель"
            aria-label="Развернуть левую панель"
            className="w-9 h-9 inline-flex items-center justify-center rounded-xl glass-control text-[#121417] dark:text-[#F3F5F7] hover:bg-[#E6C800] hover:text-[#121417] hover:border-[#E6C800] transition-all duration-150"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Top-Level Module Switcher (Cards module is hidden for Operators) */}
      <div
        className={`border-b border-[#1E293B]/[0.07] dark:border-white/[0.07] shrink-0 ${
          isCompact ? 'px-2 py-2' : 'px-3 pt-3 pb-2.5'
        }`}
      >
        {canAccessCards ? (
          isCompact ? (
            <div className="flex flex-col items-center gap-1 p-1 glass-segmented rounded-xl">
              {currentUser.role !== 'manager' && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveModule('digest');
                    setMobileNavOpen(false);
                  }}
                  title="Сводка за смену"
                  aria-label="Сводка за смену"
                  className={`w-8 h-8 inline-flex items-center justify-center rounded-lg transition-all duration-150 ${
                    activeModule === 'digest'
                      ? 'bg-[#E6C800] text-[#121417] shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)]'
                      : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-white/60 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  <ClipboardList className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setActiveModule('audit');
                  setMobileNavOpen(false);
                }}
                title="Контроль дисконтных карт"
                aria-label="Контроль дисконтных карт"
                className={`w-8 h-8 inline-flex items-center justify-center rounded-lg transition-all duration-150 ${
                  activeModule === 'audit'
                    ? 'bg-[#E6C800] text-[#121417] shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)]'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-white/60 dark:hover:bg-white/[0.06]'
                }`}
              >
                <CreditCard className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveModule('equipment');
                  setMobileNavOpen(false);
                }}
                title="Оборудование"
                aria-label="Оборудование"
                className={`w-8 h-8 inline-flex items-center justify-center rounded-lg transition-all duration-150 ${
                  activeModule === 'equipment' ||
                  (currentUser.role === 'manager' && activeModule === 'digest')
                    ? 'bg-[#E6C800] text-[#121417] shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)]'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-white/60 dark:hover:bg-white/[0.06]'
                }`}
              >
                <Gauge className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveModule('schedule');
                  setMobileNavOpen(false);
                }}
                title="График сменности"
                aria-label="График сменности"
                className={`w-8 h-8 inline-flex items-center justify-center rounded-lg transition-all duration-150 ${
                  activeModule === 'schedule'
                    ? 'bg-[#E6C800] text-[#121417] shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)]'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-white/60 dark:hover:bg-white/[0.06]'
                }`}
              >
                <CalendarDays className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => handleCashierNavClick('entry')}
                title="Касса — сдача смены"
                aria-label="Касса — сдача смены"
                className={`w-8 h-8 inline-flex items-center justify-center rounded-lg transition-all duration-150 ${
                  activeModule === 'cashier'
                    ? 'bg-[#E6C800] text-[#121417] shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)]'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-white/60 dark:hover:bg-white/[0.06]'
                }`}
              >
                <Banknote className="w-4 h-4" />
              </button>
            </div>
          ) : currentUser.role === 'manager' ? (
            <div className="flex flex-col gap-1 p-1 glass-segmented rounded-xl">
              <button
                type="button"
                onClick={() => {
                  setActiveModule('audit');
                  setMobileNavOpen(false);
                }}
                className={`w-full inline-flex items-center justify-start gap-2 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-all duration-150 whitespace-nowrap ${
                  activeModule === 'audit'
                    ? 'bg-[#E6C800] text-[#121417] shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)]'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-white/55 dark:hover:bg-white/[0.06]'
                }`}
              >
                <CreditCard className="w-3.5 h-3.5 shrink-0" />
                Карты
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveModule('equipment');
                  setMobileNavOpen(false);
                }}
                className={`w-full inline-flex items-center justify-start gap-2 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-all duration-150 whitespace-nowrap ${
                  activeModule === 'equipment' || activeModule === 'digest'
                    ? 'bg-[#E6C800] text-[#121417] shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)]'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-white/55 dark:hover:bg-white/[0.06]'
                }`}
              >
                <Gauge className="w-3.5 h-3.5 shrink-0" />
                Оборудование
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveModule('schedule');
                  setMobileNavOpen(false);
                }}
                className={`w-full inline-flex items-center justify-start gap-2 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-all duration-150 whitespace-nowrap ${
                  activeModule === 'schedule'
                    ? 'bg-[#E6C800] text-[#121417] shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)]'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-white/55 dark:hover:bg-white/[0.06]'
                }`}
              >
                <CalendarDays className="w-3.5 h-3.5 shrink-0" />
                График сменности
              </button>
              <button
                type="button"
                onClick={() => handleCashierNavClick('entry')}
                className={`w-full inline-flex items-center justify-start gap-2 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-all duration-150 whitespace-nowrap ${
                  activeModule === 'cashier'
                    ? 'bg-[#E6C800] text-[#121417] shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)]'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-white/55 dark:hover:bg-white/[0.06]'
                }`}
              >
                <Banknote className="w-3.5 h-3.5 shrink-0" />
                Касса (сдача смены)
              </button>
            </div>
          ) : (
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => {
                  setActiveModule('digest');
                  setMobileNavOpen(false);
                }}
                className={`w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold transition-all duration-150 whitespace-nowrap ${
                  activeModule === 'digest'
                    ? 'bg-[#E6C800] text-[#121417] shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)]'
                    : 'glass-control text-[#121417] dark:text-[#F3F5F7] hover:bg-white/90 dark:hover:bg-white/[0.1]'
                }`}
              >
                <ClipboardList className="w-3.5 h-3.5 shrink-0" />
                Сводка за смену
              </button>
              <div className="grid grid-cols-2 gap-1 p-1 glass-segmented rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setActiveModule('audit');
                    setMobileNavOpen(false);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-semibold transition-all duration-150 whitespace-nowrap ${
                    activeModule === 'audit'
                      ? 'bg-[#E6C800] text-[#121417] shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)]'
                      : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                  }`}
                >
                  <CreditCard className="w-3.5 h-3.5 shrink-0" />
                  Карты
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveModule('equipment');
                    setMobileNavOpen(false);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-semibold transition-all duration-150 whitespace-nowrap ${
                    activeModule === 'equipment'
                      ? 'bg-[#E6C800] text-[#121417] shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)]'
                      : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                  }`}
                >
                  <Gauge className="w-3.5 h-3.5 shrink-0" />
                  Оборудование
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1 p-1 glass-segmented rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setActiveModule('schedule');
                    setMobileNavOpen(false);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-semibold transition-all duration-150 whitespace-nowrap ${
                    activeModule === 'schedule'
                      ? 'bg-[#E6C800] text-[#121417] shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)]'
                      : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                  }`}
                >
                  <CalendarDays className="w-3.5 h-3.5 shrink-0" />
                  График
                </button>
                <button
                  type="button"
                  onClick={() => handleCashierNavClick('entry')}
                  className={`inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-semibold transition-all duration-150 whitespace-nowrap ${
                    activeModule === 'cashier'
                      ? 'bg-[#E6C800] text-[#121417] shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)]'
                      : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                  }`}
                >
                  <Banknote className="w-3.5 h-3.5 shrink-0" />
                  Касса
                </button>
              </div>
            </div>
          )
        ) : isCompact ? (
          <div className="flex flex-col items-center gap-1 p-1 glass-segmented rounded-xl">
            <button
              type="button"
              onClick={() => handleEquipmentNavClick('journal')}
              title="Журнал показателей"
              aria-label="Журнал показателей"
              className={`w-8 h-8 inline-flex items-center justify-center rounded-lg transition-all duration-150 ${
                activeModule === 'equipment'
                  ? 'bg-[#E6C800] text-[#121417] shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)]'
                  : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
              }`}
            >
              <Gauge className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => handleCashierNavClick('entry')}
              title="Касса — сдача смены"
              aria-label="Касса — сдача смены"
              className={`w-8 h-8 inline-flex items-center justify-center rounded-lg transition-all duration-150 ${
                activeModule === 'cashier'
                  ? 'bg-[#E6C800] text-[#121417] shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)]'
                  : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
              }`}
            >
              <Banknote className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-1 p-1 glass-segmented rounded-xl">
            <button
              type="button"
              onClick={() => handleEquipmentNavClick('journal')}
              className={`inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-semibold transition-all duration-150 whitespace-nowrap ${
                activeModule === 'equipment'
                  ? 'bg-[#E6C800] text-[#121417] shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)]'
                  : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
              }`}
            >
              <Gauge className="w-3.5 h-3.5 shrink-0" />
              Оборудование
            </button>
            <button
              type="button"
              onClick={() => handleCashierNavClick('entry')}
              className={`inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-semibold transition-all duration-150 whitespace-nowrap ${
                activeModule === 'cashier'
                  ? 'bg-[#E6C800] text-[#121417] shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)]'
                  : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
              }`}
            >
              <Banknote className="w-3.5 h-3.5 shrink-0" />
              Касса
            </button>
          </div>
        )}
      </div>

      {/* Primary Navigation */}
      <nav
        className={`flex-1 overflow-y-auto ${
          isCompact ? 'px-2 py-3 space-y-1.5 flex flex-col items-center' : 'px-3 py-4 space-y-1'
        }`}
      >
        {activeModule === 'cashier'
          ? (
              [
                { id: 'entry' as CashierSubView, label: 'Сдача смены', icon: Printer },
                {
                  id: 'archive' as CashierSubView,
                  label: 'Архив квитанций',
                  icon: Archive,
                  count: cashierMeta.archiveCount || undefined,
                },
              ] as { id: CashierSubView; label: string; icon: typeof Printer; count?: number }[]
            ).map((item) => {
              const Icon = item.icon;
              const isActive = cashierSubView === item.id;
              if (isCompact) {
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleCashierNavClick(item.id)}
                    title={item.label}
                    aria-label={item.label}
                    className={`w-9 h-9 inline-flex items-center justify-center rounded-xl transition-all duration-150 shrink-0 ${
                      isActive
                        ? 'bg-[#181B22] dark:bg-white/[0.12] text-[#F3F5F7] shadow-[0_8px_18px_-6px_rgba(15,23,42,0.42)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.55)] dark:ring-1 dark:ring-inset dark:ring-white/[0.14]'
                        : 'text-[#5B6470] dark:text-[#A7B0BA] hover:bg-white/70 dark:hover:bg-white/[0.07] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-[#E6C800]' : 'text-[#5B6470] dark:text-[#A7B0BA]'
                      }`}
                    />
                  </button>
                );
              }
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleCashierNavClick(item.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-medium transition-all duration-150 whitespace-nowrap ${
                    isActive
                      ? 'bg-[#181B22] dark:bg-white/[0.12] text-[#F3F5F7] shadow-[0_8px_18px_-6px_rgba(15,23,42,0.38)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.55)] dark:ring-1 dark:ring-inset dark:ring-white/[0.14]'
                      : 'text-[#5B6470] dark:text-[#A7B0BA] hover:bg-white/70 dark:hover:bg-white/[0.07] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5 truncate">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-[#E6C800]' : 'text-[#5B6470] dark:text-[#A7B0BA]'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.count !== undefined && (
                    <span
                      className={`font-mono tabular-nums text-[11px] shrink-0 ${
                        isActive ? 'text-[#E6C800]' : 'text-[#7A8491] dark:text-[#7B8591]'
                      }`}
                    >
                      {formatInt(item.count)}
                    </span>
                  )}
                </button>
              );
            })
          : activeModule === 'schedule' && canAccessCards
          ? (
              [
                { id: 'editor' as ScheduleSubView, label: 'График на месяц', icon: Table2 },
                { id: 'year' as ScheduleSubView, label: 'Годовой баланс', icon: CalendarRange },
                { id: 'vacations' as ScheduleSubView, label: 'График отпусков', icon: Palmtree },
                { id: 'print' as ScheduleSubView, label: 'Бланк для печати', icon: Eye },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const isActive = scheduleSubView === item.id;
              if (isCompact) {
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleScheduleNavClick(item.id)}
                    title={item.label}
                    aria-label={item.label}
                    className={`w-9 h-9 inline-flex items-center justify-center rounded-xl transition-all duration-150 shrink-0 ${
                      isActive
                        ? 'bg-[#181B22] dark:bg-white/[0.12] text-[#F3F5F7] shadow-[0_8px_18px_-6px_rgba(15,23,42,0.42)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.55)] dark:ring-1 dark:ring-inset dark:ring-white/[0.14]'
                        : 'text-[#5B6470] dark:text-[#A7B0BA] hover:bg-white/70 dark:hover:bg-white/[0.07] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-[#E6C800]' : 'text-[#5B6470] dark:text-[#A7B0BA]'
                      }`}
                    />
                  </button>
                );
              }
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleScheduleNavClick(item.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-all duration-150 whitespace-nowrap ${
                    isActive
                      ? 'bg-[#181B22] dark:bg-white/[0.12] text-[#F3F5F7] shadow-[0_8px_18px_-6px_rgba(15,23,42,0.38)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.55)] dark:ring-1 dark:ring-inset dark:ring-white/[0.14]'
                      : 'text-[#5B6470] dark:text-[#A7B0BA] hover:bg-white/70 dark:hover:bg-white/[0.07] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive ? 'text-[#E6C800]' : 'text-[#5B6470] dark:text-[#A7B0BA]'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })
          : !canAccessCards ||
              (activeModule !== 'audit' &&
                (currentUser.role === 'manager' || activeModule !== 'digest'))
          ? (
              <>
                {equipmentNavItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeModule === 'equipment' && equipmentSubView === item.id;
                  if (isCompact) {
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleEquipmentNavClick(item.id)}
                        title={item.label}
                        aria-label={item.label}
                        className={`w-9 h-9 inline-flex items-center justify-center rounded-xl transition-all duration-150 shrink-0 ${
                          isActive
                            ? 'bg-[#181B22] dark:bg-white/[0.12] text-[#F3F5F7] shadow-[0_8px_18px_-6px_rgba(15,23,42,0.42)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.55)] dark:ring-1 dark:ring-inset dark:ring-white/[0.14]'
                            : 'text-[#5B6470] dark:text-[#A7B0BA] hover:bg-white/70 dark:hover:bg-white/[0.07] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                        }`}
                      >
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isActive ? 'text-[#E6C800]' : 'text-[#5B6470] dark:text-[#A7B0BA]'
                          }`}
                        />
                      </button>
                    );
                  }
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleEquipmentNavClick(item.id)}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-medium transition-all duration-150 whitespace-nowrap ${
                        isActive
                          ? 'bg-[#181B22] dark:bg-white/[0.12] text-[#F3F5F7] shadow-[0_8px_18px_-6px_rgba(15,23,42,0.38)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.55)] dark:ring-1 dark:ring-inset dark:ring-white/[0.14]'
                          : 'text-[#5B6470] dark:text-[#A7B0BA] hover:bg-white/70 dark:hover:bg-white/[0.07] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2.5 truncate">
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isActive ? 'text-[#E6C800]' : 'text-[#5B6470] dark:text-[#A7B0BA]'
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.count !== undefined && (
                        <span
                          className={`font-mono tabular-nums text-[11px] shrink-0 ${
                            isActive ? 'text-[#E6C800]' : 'text-[#7A8491] dark:text-[#7B8591]'
                          }`}
                        >
                          {formatInt(item.count)}
                        </span>
                      )}
                    </button>
                  );
                })}
                {currentUser.role === 'manager' &&
                  (isCompact ? (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveModule('digest');
                        setMobileNavOpen(false);
                      }}
                      title="Сводка за смену"
                      aria-label="Сводка за смену"
                      className={`w-9 h-9 inline-flex items-center justify-center rounded-xl transition-all duration-150 shrink-0 ${
                        activeModule === 'digest'
                          ? 'bg-[#181B22] dark:bg-white/[0.12] text-[#F3F5F7] shadow-[0_8px_18px_-6px_rgba(15,23,42,0.42)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.55)] dark:ring-1 dark:ring-inset dark:ring-white/[0.14]'
                          : 'text-[#5B6470] dark:text-[#A7B0BA] hover:bg-white/70 dark:hover:bg-white/[0.07] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                      }`}
                    >
                      <ClipboardList
                        className={`w-4 h-4 shrink-0 ${
                          activeModule === 'digest'
                            ? 'text-[#E6C800]'
                            : 'text-[#5B6470] dark:text-[#A7B0BA]'
                        }`}
                      />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveModule('digest');
                        setMobileNavOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-all duration-150 whitespace-nowrap ${
                        activeModule === 'digest'
                          ? 'bg-[#181B22] dark:bg-white/[0.12] text-[#F3F5F7] shadow-[0_8px_18px_-6px_rgba(15,23,42,0.38)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.55)] dark:ring-1 dark:ring-inset dark:ring-white/[0.14]'
                          : 'text-[#5B6470] dark:text-[#A7B0BA] hover:bg-white/70 dark:hover:bg-white/[0.07] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                      }`}
                    >
                      <ClipboardList
                        className={`w-4 h-4 shrink-0 ${
                          activeModule === 'digest'
                            ? 'text-[#E6C800]'
                            : 'text-[#5B6470] dark:text-[#A7B0BA]'
                        }`}
                      />
                      <span className="truncate">Сводка за смену</span>
                    </button>
                  ))}
              </>
            )
          : navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeModule === 'audit' && activeView === item.id;
              if (isCompact) {
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    title={item.label}
                    aria-label={item.label}
                    className={`w-9 h-9 inline-flex items-center justify-center rounded-xl transition-all duration-150 shrink-0 ${
                      isActive
                        ? 'bg-[#181B22] dark:bg-white/[0.12] text-[#F3F5F7] shadow-[0_8px_18px_-6px_rgba(15,23,42,0.42)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.55)] dark:ring-1 dark:ring-inset dark:ring-white/[0.14]'
                        : 'text-[#5B6470] dark:text-[#A7B0BA] hover:bg-white/70 dark:hover:bg-white/[0.07] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-[#E6C800]' : 'text-[#5B6470] dark:text-[#A7B0BA]'
                      }`}
                    />
                  </button>
                );
              }
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-medium transition-all duration-150 whitespace-nowrap ${
                    isActive
                      ? 'bg-[#181B22] dark:bg-white/[0.12] text-[#F3F5F7] shadow-[0_8px_18px_-6px_rgba(15,23,42,0.38)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.55)] dark:ring-1 dark:ring-inset dark:ring-white/[0.14]'
                      : 'text-[#5B6470] dark:text-[#A7B0BA] hover:bg-white/70 dark:hover:bg-white/[0.07] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5 truncate">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-[#E6C800]' : 'text-[#5B6470] dark:text-[#A7B0BA]'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.count !== undefined && (
                    <span
                      className={`font-mono tabular-nums text-[11px] shrink-0 ${
                        isActive
                          ? 'text-[#E6C800]'
                          : item.id === 'cards' && item.count > 0
                            ? 'text-[#DC2626] dark:text-[#F87171] font-semibold'
                            : 'text-[#7A8491] dark:text-[#7B8591]'
                      }`}
                    >
                      {formatInt(item.count)}
                    </span>
                  )}
                </button>
              );
            })}

        {/* System / Administration Links (Activity Log + Admin Users/Roles) */}
        <div
          className={`pt-3 mt-3 border-t border-[#1E293B]/[0.07] dark:border-white/[0.07] ${
            isCompact ? 'flex flex-col items-center gap-1.5 w-full' : 'space-y-1'
          }`}
        >
          {!isCompact && (
            <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#7A8491] dark:text-[#7B8591]">
              Контроль и доступ
            </div>
          )}

          {isCompact ? (
            <>
              <button
                type="button"
                onClick={() => handleAdminNavClick('activity')}
                title="Журнал действий"
                aria-label="Журнал действий"
                className={`w-9 h-9 inline-flex items-center justify-center rounded-xl transition-all duration-150 shrink-0 ${
                  activeModule === 'admin' && adminSubView === 'activity'
                    ? 'bg-[#181B22] dark:bg-white/[0.12] text-[#F3F5F7] shadow-[0_8px_18px_-6px_rgba(15,23,42,0.42)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.55)] dark:ring-1 dark:ring-inset dark:ring-white/[0.14]'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:bg-white/70 dark:hover:bg-white/[0.07] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                }`}
              >
                <History
                  className={`w-4 h-4 shrink-0 ${
                    activeModule === 'admin' && adminSubView === 'activity'
                      ? 'text-[#E6C800]'
                      : 'text-[#5B6470] dark:text-[#A7B0BA]'
                  }`}
                />
              </button>
              {currentUser?.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => handleAdminNavClick('users')}
                  title="Пользователи и роли"
                  aria-label="Пользователи и роли"
                  className={`w-9 h-9 inline-flex items-center justify-center rounded-xl transition-all duration-150 shrink-0 ${
                    activeModule === 'admin' && adminSubView === 'users'
                      ? 'bg-[#181B22] dark:bg-white/[0.12] text-[#F3F5F7] shadow-[0_8px_18px_-6px_rgba(15,23,42,0.42)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.55)] dark:ring-1 dark:ring-inset dark:ring-white/[0.14]'
                      : 'text-[#5B6470] dark:text-[#A7B0BA] hover:bg-white/70 dark:hover:bg-white/[0.07] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                  }`}
                >
                  <Shield
                    className={`w-4 h-4 shrink-0 ${
                      activeModule === 'admin' && adminSubView === 'users'
                        ? 'text-[#E6C800]'
                        : 'text-[#5B6470] dark:text-[#A7B0BA]'
                    }`}
                  />
                </button>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => handleAdminNavClick('activity')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-all duration-150 whitespace-nowrap ${
                  activeModule === 'admin' && adminSubView === 'activity'
                    ? 'bg-[#181B22] dark:bg-white/[0.12] text-[#F3F5F7] shadow-[0_8px_18px_-6px_rgba(15,23,42,0.38)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.55)] dark:ring-1 dark:ring-inset dark:ring-white/[0.14]'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:bg-white/70 dark:hover:bg-white/[0.07] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                }`}
              >
                <History
                  className={`w-4 h-4 shrink-0 ${
                    activeModule === 'admin' && adminSubView === 'activity'
                      ? 'text-[#E6C800]'
                      : 'text-[#5B6470] dark:text-[#A7B0BA]'
                  }`}
                />
                <span className="truncate">Журнал действий</span>
              </button>
              {currentUser?.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => handleAdminNavClick('users')}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-all duration-150 whitespace-nowrap ${
                    activeModule === 'admin' && adminSubView === 'users'
                      ? 'bg-[#181B22] dark:bg-white/[0.12] text-[#F3F5F7] shadow-[0_8px_18px_-6px_rgba(15,23,42,0.38)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.55)] dark:ring-1 dark:ring-inset dark:ring-white/[0.14]'
                      : 'text-[#5B6470] dark:text-[#A7B0BA] hover:bg-white/70 dark:hover:bg-white/[0.07] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                  }`}
                >
                  <Shield
                    className={`w-4 h-4 shrink-0 ${
                      activeModule === 'admin' && adminSubView === 'users'
                        ? 'text-[#E6C800]'
                        : 'text-[#5B6470] dark:text-[#A7B0BA]'
                    }`}
                  />
                  <span className="truncate">Пользователи и роли</span>
                </button>
              )}
            </>
          )}
        </div>
      </nav>

      {/* Theme & Screensaver Controls */}
      <div
        className={`border-t border-[#1E293B]/[0.07] dark:border-white/[0.07] shrink-0 ${
          isCompact ? 'px-2 py-2.5 flex flex-col items-center gap-1.5' : 'px-3 py-2.5 space-y-2'
        }`}
      >
        {isCompact ? (
          <>
            <button
              type="button"
              onClick={toggleTheme}
              title={isDark ? 'Включить светлую тему' : 'Включить тёмную тему'}
              aria-label={isDark ? 'Включить светлую тему' : 'Включить тёмную тему'}
              className="w-9 h-9 inline-flex items-center justify-center rounded-xl glass-control text-[#121417] dark:text-[#E6C800] hover:bg-[#E6C800] hover:text-[#121417] hover:border-[#E6C800] transition-all duration-150"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                setScreensaverOpen(true);
              }}
              title={
                screensaverTimeoutMin > 0
                  ? `Запустить ${screensaverTheme === 'newyear' ? 'новогодний ' : ''}скринсейвер (авто: ${screensaverTimeoutMin} мин)`
                  : `Запустить ${screensaverTheme === 'newyear' ? 'новогодний ' : ''}скринсейвер`
              }
              aria-label="Запустить скринсейвер"
              className={`w-9 h-9 inline-flex items-center justify-center rounded-xl glass-control hover:bg-[#E6C800] hover:text-[#121417] hover:border-[#E6C800] transition-all duration-150 ${
                screensaverTheme === 'newyear'
                  ? 'text-[#0284C7] dark:text-[#7DD3FC]'
                  : 'text-[#121417] dark:text-[#A7B0BA]'
              }`}
            >
              {screensaverTheme === 'newyear' ? (
                <Snowflake className="w-4 h-4" />
              ) : (
                <MonitorPlay className="w-4 h-4" />
              )}
            </button>
          </>
        ) : (
          <>
            <div
              role="group"
              aria-label="Тема оформления"
              className="grid grid-cols-2 gap-1 p-1 glass-segmented rounded-xl"
            >
              <button
                type="button"
                onClick={() => setTheme('light')}
                aria-pressed={theme === 'light'}
                className={`inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-semibold transition-all duration-150 whitespace-nowrap ${
                  theme === 'light'
                    ? 'glass-tab-active'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                }`}
              >
                <Sun className="w-3.5 h-3.5 shrink-0" />
                Светлая
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                aria-pressed={theme === 'dark'}
                className={`inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-semibold transition-all duration-150 whitespace-nowrap ${
                  theme === 'dark'
                    ? 'glass-tab-active text-[#E6C800]'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                }`}
              >
                <Moon className="w-3.5 h-3.5 shrink-0" />
                Тёмная
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  setScreensaverOpen(true);
                }}
                title={
                  screensaverTheme === 'newyear'
                    ? 'Включить новогодний 3D-скринсейвер станции'
                    : 'Включить 3D-скринсейвер станции'
                }
                className="flex-1 min-w-0 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold glass-control hover:bg-[#E6C800] hover:text-[#121417] text-[#121417] dark:text-[#F3F5F7] hover:border-[#E6C800] rounded-xl transition-all duration-150 whitespace-nowrap"
              >
                {screensaverTheme === 'newyear' ? (
                  <Snowflake className="w-3.5 h-3.5 shrink-0 text-[#0284C7] dark:text-[#7DD3FC]" />
                ) : (
                  <MonitorPlay className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">Скринсейвер</span>
              </button>
              <select
                aria-label="Таймер автозапуска скринсейвера"
                title="Автозапуск скринсейвера при простое"
                value={screensaverTimeoutMin}
                onChange={(e) =>
                  handleUpdateScreensaverTimeout(Number(e.target.value) as ScreensaverTimeoutMinutes)
                }
                className="px-2 py-1.5 text-[11px] font-medium glass-control rounded-xl text-[#121417] dark:text-[#F3F5F7] outline-none focus:border-[#E6C800] shrink-0"
              >
                {SCREENSAVER_TIMEOUT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div
              role="group"
              aria-label="Версия скринсейвера"
              className="grid grid-cols-2 gap-1 p-1 glass-segmented rounded-xl"
            >
              <button
                type="button"
                onClick={() => handleUpdateScreensaverTheme('newyear')}
                aria-pressed={screensaverTheme === 'newyear'}
                className={`inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition-all duration-150 whitespace-nowrap ${
                  screensaverTheme === 'newyear'
                    ? 'glass-tab-active text-[#0284C7] dark:text-[#7DD3FC]'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                }`}
              >
                <Snowflake className="w-3 h-3 shrink-0" />
                Новый год
              </button>
              <button
                type="button"
                onClick={() => handleUpdateScreensaverTheme('standard')}
                aria-pressed={screensaverTheme === 'standard'}
                className={`inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition-all duration-150 whitespace-nowrap ${
                  screensaverTheme === 'standard'
                    ? 'glass-tab-active'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                }`}
              >
                <MonitorPlay className="w-3 h-3 shrink-0" />
                Обычный
              </button>
            </div>
          </>
        )}
      </div>

      {/* Quiet Loaded Data Context (hidden in collapsed icon-only rail) */}
      {!isCompact && activeModule !== 'admin' &&
        (activeModule === 'cashier' ? (
          <div className="px-4 py-3 border-t border-[#1E293B]/[0.07] dark:border-white/[0.07] text-[11px] text-[#5B6470] dark:text-[#A7B0BA] space-y-1.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <span>В архиве:</span>
              <span className="font-mono tabular-nums font-medium text-[#121417] dark:text-[#F3F5F7]">
                {formatInt(cashierMeta.archiveCount)} шт.
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Сдано сегодня:</span>
              <span className="font-mono tabular-nums font-medium text-[#2E8B3C] dark:text-[#46B958]">
                {formatInt(cashierMeta.todayTotal)} ₽
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Сохранение:</span>
              <span className="font-medium text-[#121417] dark:text-[#F3F5F7]">
                {cashierMeta.storageMode === 'server' ? 'ПК сервера' : 'Браузер'}
              </span>
            </div>
          </div>
        ) : activeModule === 'schedule' && canAccessCards ? (
          <div className="px-4 py-3 border-t border-[#1E293B]/[0.07] dark:border-white/[0.07] text-[11px] text-[#5B6470] dark:text-[#A7B0BA] space-y-1.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <span>Период:</span>
              <span className="font-medium text-[#121417] dark:text-[#F3F5F7]">
                {scheduleMeta.monthTitle}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Сохранение:</span>
              <span className="font-medium text-[#121417] dark:text-[#F3F5F7]">
                {scheduleMeta.saveState === 'saving'
                  ? 'Сохранение...'
                  : scheduleMeta.saveState === 'saved_server'
                    ? 'ПК сервера'
                    : 'Браузер'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Контроль 24ч:</span>
              <span
                className={`font-medium ${
                  scheduleMeta.deviationDays === 0
                    ? 'text-[#2E8B3C] dark:text-[#46B958]'
                    : 'text-[#DC2626] dark:text-[#F87171]'
                }`}
              >
                {scheduleMeta.deviationDays === 0
                  ? 'Без отклонений'
                  : `Ошибок: ${scheduleMeta.deviationDays}`}
              </span>
            </div>
          </div>
        ) : activeModule === 'audit' ? (
          <div className="px-4 py-3 border-t border-[#1E293B]/[0.07] dark:border-white/[0.07] text-[11px] text-[#5B6470] dark:text-[#A7B0BA] space-y-1.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <span>Shelf:</span>
              <span
                className={`font-medium truncate max-w-[130px] ${
                  shelfStatus?.configured
                    ? 'text-[#2E8B3C] dark:text-[#46B958]'
                    : 'text-[#5B6470] dark:text-[#A7B0BA]'
                }`}
              >
                {shelfStatus?.configured ? 'Подключён' : 'Ручной CSV'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Фамилии смен:</span>
              <span
                className={`font-medium truncate max-w-[130px] ${
                  effectiveTimesheet
                    ? 'text-[#2E8B3C] dark:text-[#46B958]'
                    : 'text-[#9A7B00] dark:text-[#E6C800]'
                }`}
              >
                {equipmentDerivedShifts.length > 0
                  ? `Авто (${effectiveTimesheet?.shifts.length ?? 0})`
                  : effectiveTimesheet
                    ? `${effectiveTimesheet.shifts.length} смен`
                    : 'Нет данных'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Смены:</span>
              <span className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                {rules.dayStartTime} / {rules.nightStartTime}
              </span>
            </div>
          </div>
        ) : (
          <div className="px-4 py-3 border-t border-[#1E293B]/[0.07] dark:border-white/[0.07] text-[11px] text-[#5B6470] dark:text-[#A7B0BA] space-y-1.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <span>Сохранение:</span>
              <span className="font-medium text-[#121417] dark:text-[#F3F5F7]">
                {equipmentMeta.saveState === 'saving'
                  ? 'Сохранение...'
                  : equipmentMeta.saveState === 'saved_server'
                    ? 'ПК сервера'
                    : 'Браузер'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>К-т эл.эн. (D2):</span>
              <span className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                ×{equipmentMeta.elecMultiplier}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Shelf реал.:</span>
              <span
                className={`font-medium ${
                  shelfStatus?.configured
                    ? 'text-[#2E8B3C] dark:text-[#46B958]'
                    : 'text-[#5B6470] dark:text-[#A7B0BA]'
                }`}
              >
                {shelfStatus?.configured ? 'Подключён' : 'Через CSV'}
              </span>
            </div>
          </div>
        ))}

      {/* Current User & Session Actions */}
      <div
        className={`border-t border-[#1E293B]/[0.07] dark:border-white/[0.07] shrink-0 ${
          isCompact ? 'px-2 py-2.5 flex flex-col items-center gap-1.5' : 'px-3 py-2.5 space-y-2'
        }`}
      >
        {currentUser.isDefaultOperator ? (
          isCompact ? (
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                setLoginModalOpen(true);
              }}
              title={needsBootstrap ? 'Настроить Администратора' : 'Войти как Начальник / Админ'}
              aria-label="Войти как Начальник или Администратор"
              className="w-9 h-9 inline-flex items-center justify-center rounded-md bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] transition-colors"
            >
              <LogIn className="w-4 h-4" />
            </button>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] truncate">
                    Оператор
                  </div>
                  <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] truncate">
                    Редактирование: ±3 дня
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  setLoginModalOpen(true);
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold bg-[#121417] dark:bg-[#23282F] text-[#F3F5F7] hover:bg-[#23282F] dark:hover:bg-[#2D343E] border border-[#3A414B] rounded-md transition-colors whitespace-nowrap"
              >
                <LogIn className="w-3.5 h-3.5 text-[#E6C800] shrink-0" />
                {needsBootstrap ? 'Настроить Админа' : 'Войти (Начальник / Админ)'}
              </button>
            </>
          )
        ) : isCompact ? (
          <>
            {!currentUser.isEnvAdmin && (
              <button
                type="button"
                onClick={() => {
                  setPwError(null);
                  setPwSuccess(null);
                  setPwModalOpen(true);
                }}
                title={`Сменить пароль (${currentUser.displayName})`}
                aria-label="Сменить пароль"
                className="w-9 h-9 inline-flex items-center justify-center rounded-md text-[#5B6470] dark:text-[#A7B0BA] hover:bg-[#ECEFF2] dark:hover:bg-[#23282F] hover:text-[#121417] dark:hover:text-[#F3F5F7]"
              >
                <KeyRound className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleLogout()}
              title={`Выйти (${currentUser.displayName}) — перейти в режим Оператора`}
              aria-label="Выйти и перейти в режим Оператора"
              className="w-9 h-9 inline-flex items-center justify-center rounded-md text-[#5B6470] dark:text-[#A7B0BA] hover:bg-[#FEE2E2] dark:hover:bg-[#3A1E22] hover:text-[#DC2626] dark:hover:text-[#FCA5A5]"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] truncate">
                {currentUser.displayName}
              </div>
              <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] truncate">
                {ROLE_LABELS_RU[currentUser.role]} · @{currentUser.username}
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {!currentUser.isEnvAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setPwError(null);
                    setPwSuccess(null);
                    setPwModalOpen(true);
                  }}
                  title="Сменить свой пароль"
                  aria-label="Сменить свой пароль"
                  className="p-1.5 rounded-md text-[#5B6470] dark:text-[#A7B0BA] hover:bg-[#ECEFF2] dark:hover:bg-[#23282F] hover:text-[#121417] dark:hover:text-[#F3F5F7] transition-colors"
                >
                  <KeyRound className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleLogout()}
                title="Выйти и перейти в режим Оператора"
                aria-label="Выйти и перейти в режим Оператора"
                className="p-1.5 rounded-md text-[#5B6470] dark:text-[#A7B0BA] hover:bg-[#FEE2E2] dark:hover:bg-[#3A1E22] hover:text-[#DC2626] dark:hover:text-[#FCA5A5] transition-colors"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const isVisualSidebarCompact = sidebarCollapsed && !sidebarHoverExpanded;

  return (
    <div className="min-h-screen glass-canvas text-[#121417] dark:text-[#F3F5F7] flex print:block print:bg-white">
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

      {/* Desktop Collapsible Sidebar (256px expanded / 56px icon-only rail + >1s hover overlay) */}
      <aside
        className={`hidden lg:block print:hidden shrink-0 sticky top-0 h-screen z-40 transition-[width] duration-200 ${
          sidebarCollapsed ? 'w-14' : 'w-64'
        }`}
        onMouseEnter={handleSidebarMouseEnter}
        onMouseLeave={handleSidebarMouseLeave}
      >
        <div
          className={`h-full transition-[width,box-shadow] duration-200 ${
            sidebarCollapsed && sidebarHoverExpanded
              ? 'w-64 relative z-50 shadow-2xl'
              : sidebarCollapsed
                ? 'w-14'
                : 'w-64'
          }`}
        >
          {renderSidebarContent(isVisualSidebarCompact, false)}
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden print:hidden flex">
          <div
            className="fixed inset-0 bg-[#0F172A]/35 dark:bg-black/65 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-64 h-full">{renderSidebarContent(false, true)}</div>
        </div>
      )}

      {/* Main Content Workspace */}
      <HeaderPortalContext.Provider value={headerPortalValue}>
        <div className="flex-1 min-w-0 flex flex-col print:block">
          {/* Unified Action Header (renders active screen's toolbar directly here) */}
          <header className="print:hidden min-h-14 py-2 glass-header px-3 sm:px-5 flex items-center gap-2.5 sticky top-0 z-30">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded-xl hover:bg-white/60 dark:hover:bg-white/[0.08] shrink-0 transition-colors"
              aria-label="Открыть меню"
            >
              <Menu className="w-5 h-5" />
            </button>

            {/* Active Screen Toolbar Portal Container */}
            <div
              ref={setHeaderSlotEl}
              className={
                hasHeaderToolbar
                  ? 'flex-1 min-w-0 flex flex-wrap items-center justify-between gap-2'
                  : 'hidden'
              }
            />

            {/* Fallback Header Content (only for screens without their own toolbar, e.g. Settings/Files/Rules/Users) */}
            {!hasHeaderToolbar && (
              <div className="flex-1 min-w-0 flex items-center justify-between gap-4">
                <div className="flex items-center gap-2 text-sm min-w-0 whitespace-nowrap">
                  <span className="hidden sm:inline text-[#5B6470] dark:text-[#A7B0BA]">
                    {activeModule === 'digest'
                      ? 'Оперативный контроль'
                      : activeModule === 'audit'
                        ? 'Контроль карт'
                        : activeModule === 'equipment'
                          ? 'Оборудование'
                          : activeModule === 'schedule'
                            ? 'Персонал'
                            : activeModule === 'cashier'
                              ? 'Касса'
                              : 'Контроль и доступ'}
                  </span>
                  <span className="hidden sm:inline text-[#BFC7D1] dark:text-[#3A414B]">/</span>
                  <h1 className="font-semibold text-[#121417] dark:text-[#F3F5F7] truncate">
                    {activeModule === 'digest'
                      ? 'Сводка за смену'
                      : activeModule === 'audit'
                        ? VIEW_TITLES[activeView]
                        : activeModule === 'equipment'
                          ? EQUIPMENT_VIEW_TITLES[equipmentSubView]
                          : activeModule === 'schedule'
                            ? scheduleSubView === 'print'
                              ? 'Бланк графика (А4)'
                              : scheduleSubView === 'year'
                                ? 'Годовой баланс часов'
                                : scheduleSubView === 'vacations'
                                  ? 'График отпусков'
                                  : 'График сменности'
                            : activeModule === 'cashier'
                              ? cashierSubView === 'archive'
                                ? 'Архив квитанций'
                                : 'Сдача смены кассира'
                              : adminSubView === 'users'
                                ? 'Пользователи и роли'
                                : 'Журнал действий'}
                  </h1>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {activeModule === 'audit' && activeReport && reports.length > 1 && (
                    <select
                      aria-label="Выбор загруженного отчёта"
                      value={activeReport.id}
                      onChange={(e) => handleSelectReport(e.target.value)}
                      className="hidden md:block px-2.5 py-1 text-xs font-mono bg-[#F4F5F7] dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                    >
                      {reports.map((rep) => (
                        <option key={rep.id} value={rep.id}>
                          {formatDateFromUtcMs(rep.metadata.periodStartMs)} –{' '}
                          {formatDateFromUtcMs(rep.metadata.periodEndMs)} ({rep.receipts.length})
                        </option>
                      ))}
                    </select>
                  )}

                  {activeModule === 'schedule' ? (
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Печать бланка
                    </button>
                  ) : activeModule === 'audit' ? (
                    shelfStatus?.configured ? (
                      <button
                        type="button"
                        disabled={isSyncingShelf}
                        onClick={() => void handleSyncShelf()}
                        className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-lg disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isSyncingShelf ? 'animate-spin' : ''}`} />
                        {isSyncingShelf ? 'Обновление...' : 'Обновить с Shelf'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setActiveView('files')}
                        className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Загрузить файлы
                      </button>
                    )
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveModule('equipment');
                        setEquipmentSubView('journal');
                      }}
                      className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      <Table2 className="w-3.5 h-3.5" />
                      К журналу
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Compact Right-Edge Session / Audit Actions */}
            <div className="flex items-center gap-1.5 shrink-0">
              {hasHeaderToolbar && activeModule === 'audit' && activeReport && reports.length > 1 && (
                <select
                  aria-label="Выбор загруженного отчёта"
                  value={activeReport.id}
                  onChange={(e) => handleSelectReport(e.target.value)}
                  className="hidden 2xl:block px-2 py-1 text-[11px] font-mono bg-[#F4F5F7] dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                >
                  {reports.map((rep) => (
                    <option key={rep.id} value={rep.id}>
                      {formatDateFromUtcMs(rep.metadata.periodStartMs)} –{' '}
                      {formatDateFromUtcMs(rep.metadata.periodEndMs)} ({rep.receipts.length})
                    </option>
                  ))}
                </select>
              )}

              {hasHeaderToolbar && activeModule === 'audit' && shelfStatus?.configured && (
                <button
                  type="button"
                  disabled={isSyncingShelf}
                  onClick={() => void handleSyncShelf()}
                  title="Обновить отчёт из Shelf"
                  aria-label="Обновить отчёт из Shelf"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-md disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncingShelf ? 'animate-spin' : ''}`} />
                  <span className="hidden xl:inline">{isSyncingShelf ? 'Shelf...' : 'Shelf'}</span>
                </button>
              )}

              {!currentUser.isDefaultOperator && (
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  title="Заблокировать станцию и вернуться в режим Оператора"
                  aria-label="В режим Оператора"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] glass-control rounded-xl transition-all duration-150 whitespace-nowrap shrink-0"
                >
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  {!hasHeaderToolbar && <span className="hidden sm:inline">В режим Оператора</span>}
                </button>
              )}
            </div>
          </header>

          {/* Global Toast for Quick Uploads outside Files screen */}
          {activeModule === 'audit' && activeView !== 'files' && (uploadError || uploadSuccess) && (
            <div className="px-4 sm:px-6 pt-3">
              {uploadError && (
                <div className="bg-white dark:bg-[#23181B] border border-[#DC2626] dark:border-[#F87171]/60 rounded-lg px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#FCA5A5] font-medium">
                  {uploadError}
                </div>
              )}
              {uploadSuccess && (
                <div className="bg-[#EDF7EF] dark:bg-[#16291A] border border-[#2E8B3C] dark:border-[#2E8B3C] rounded-lg px-4 py-2.5 text-xs text-[#2E8B3C] dark:text-[#46B958] font-medium">
                  {uploadSuccess}
                </div>
              )}
            </div>
          )}

          {/* Viewport Content */}
          <main
            className={`flex-1 w-full mx-auto ${
              activeModule === 'equipment' || activeModule === 'schedule'
                ? 'max-w-full flex flex-col p-0 print:block'
                : 'max-w-[1440px] p-3 sm:p-4 print:max-w-none print:p-0 print:block'
            }`}
          >
            {activeModule === 'cashier' ? (
              <CashierModule
                activeSubView={cashierSubView}
                onSelectSubView={setCashierSubView}
                userRole={currentUser.role}
                onMetaChange={setCashierMeta}
              />
            ) : activeModule === 'schedule' && canAccessCards ? (
              <ShiftScheduleModule
                activeSubView={scheduleSubView}
                onSelectSubView={setScheduleSubView}
                onMetaChange={setScheduleMeta}
              />
          ) : activeModule === 'admin' ? (
            adminSubView === 'users' && currentUser.role === 'admin' ? (
              <UsersRolesView currentUser={currentUser} />
            ) : (
              <ActivityLogView key={currentUser.id} />
            )
          ) : activeModule === 'digest' && canAccessCards ? (
            <ShiftDigestView
              shelfConfigured={Boolean(shelfStatus?.configured)}
              isSyncingShelf={isSyncingShelf}
              onSyncShelfNow={() => handleSyncShelf({ silent: true, rethrow: true })}
              onToggleTelegramDigest={handleToggleTelegramDigest}
              onOpenEquipmentJournal={() => {
                setActiveModule('equipment');
                setEquipmentSubView('journal');
              }}
              onOpenCardsOverview={() => {
                setActiveModule('audit');
                setActiveView('overview');
              }}
              onInspectCard={(cardNumber) => {
                setActiveModule('audit');
                setActiveView('cards');
                setInspectorTarget({ type: 'card', cardNumber });
              }}
            />
          ) : !canAccessCards || activeModule === 'equipment' ? (
            <EquipmentModule
              activeSubView={equipmentSubView}
              onSelectSubView={setEquipmentSubView}
              shelfConfigured={Boolean(shelfStatus?.configured)}
              userRole={currentUser.role}
              onEntriesSync={setEquipmentEntries}
              onMetaChange={setEquipmentMeta}
            />
          ) : isInitializing ? (
            <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-12 text-center space-y-2">
              <p className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                Загрузка и анализ отчёта Shelf GasStation...
              </p>
              <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                Декодирование Windows-1251 и расчёт повторов дисконтных карт
              </p>
            </div>
          ) : activeView === 'files' ? (
            <FilesTimesheetView
              reports={reports}
              activeReport={activeReport}
              analysis={analysis}
              timesheet={effectiveTimesheet}
              equipmentSyncedShiftsCount={equipmentDerivedShifts.length}
              manualOverridesCount={manualOverrideShifts.length}
              rules={rules}
              uploadError={uploadError}
              uploadSuccess={uploadSuccess}
              shelfStatus={shelfStatus}
              shelfSync={shelfSync}
              isSyncingShelf={isSyncingShelf}
              isRefreshingEquipmentShifts={isRefreshingEquipmentShifts}
              onUpdateShelfSync={handleUpdateShelfSync}
              onSyncShelf={() => handleSyncShelf()}
              onRefreshEquipmentShifts={() => refreshEquipmentEntries(false)}
              onOpenEquipmentJournal={() => {
                setActiveModule('equipment');
                setEquipmentSubView('journal');
              }}
              onUploadCsv={handleUploadCsv}
              onSelectReport={handleSelectReport}
              onDeleteReport={handleDeleteReport}
              onClearManualShifts={handleClearManualShifts}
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
            <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-10 text-center space-y-4 max-w-xl mx-auto mt-6">
              <h2 className="text-base font-semibold text-[#121417] dark:text-[#F3F5F7]">
                Загрузите отчёт Shelf GasStation для начала анализа
              </h2>
              <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA] leading-relaxed">
                Выберите выгрузку «Документы по дисконтным картам» (.csv). Фамилии наполнителей и машинистов автоматически подтягиваются из «Журнала показателей».
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => quickCsvInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-lg transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Загрузить CSV-отчёт
                </button>
              </div>
            </div>
          ) : (
            <>
              {activeView === 'overview' && (
                <OverviewView
                  analysis={analysis}
                  timesheet={effectiveTimesheet}
                  onNavigate={setActiveView}
                  onInspect={setInspectorTarget}
                />
              )}

              {activeView === 'fillers' && (
                <FillersView
                  analysis={analysis}
                  timesheet={effectiveTimesheet}
                  onInspect={setInspectorTarget}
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
      </HeaderPortalContext.Provider>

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

      {/* Own Password Change Modal */}
      {pwModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/40 dark:bg-black/70 backdrop-blur-xs">
          <div className="w-full max-w-sm glass-card-dense rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                Смена пароля
              </h2>
              <button
                type="button"
                onClick={() => setPwModalOpen(false)}
                className="p-1 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]"
                aria-label="Закрыть"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleChangeOwnPasswordSubmit(e)} className="space-y-3">
              <div>
                <label className="block text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  Текущий пароль
                </label>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={pwCurrent}
                  onChange={(e) => setPwCurrent(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  Новый пароль (минимум 6 символов)
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={pwNext}
                  onChange={(e) => setPwNext(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  Повторите новый пароль
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={pwConfirm}
                  onChange={(e) => setPwConfirm(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7]"
                />
              </div>

              {pwError && (
                <div className="text-xs text-[#DC2626] dark:text-[#FCA5A5] font-medium">
                  {pwError}
                </div>
              )}
              {pwSuccess && (
                <div className="text-xs text-[#2E8B3C] dark:text-[#46B958] font-medium">
                  {pwSuccess}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPwModalOpen(false)}
                  className="px-3 py-1.5 text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]"
                >
                  Закрыть
                </button>
                <button
                  type="submit"
                  disabled={pwSaving}
                  className="px-4 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-lg disabled:opacity-60 transition-colors"
                >
                  {pwSaving ? 'Сохранение...' : 'Сохранить'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Full-Screen Branded Manager / Admin Sign-In Screen (Operator works by default without signing in) */}
      {loginModalOpen && (
        <AuthGateView
          needsBootstrap={needsBootstrap}
          shelfConnected={Boolean(shelfStatus?.configured)}
          onClose={() => setLoginModalOpen(false)}
          onAuthenticated={(user) => {
            setCurrentUser(user);
            setNeedsBootstrap(false);
            setLoginModalOpen(false);
            setActiveModule('equipment');
            setEquipmentSubView('journal');
          }}
        />
      )}

      {/* Configurable Full-Screen 2.5D + WebGL Screensaver */}
      {screensaverOpen && !showLaunchSplash && !loginModalOpen && (
        <ScreensaverOverlay
          shelfConnected={Boolean(shelfStatus?.configured)}
          theme={screensaverTheme}
          userLabel={
            currentUser.isDefaultOperator
              ? 'Режим: Оператор'
              : `${ROLE_LABELS_RU[currentUser.role]} · ${currentUser.displayName}`
          }
          onWake={() => setScreensaverOpen(false)}
        />
      )}

      {/* Animated 3D Launch Splash Screen */}
      {showLaunchSplash && <LaunchSplashOverlay onFinish={() => setShowLaunchSplash(false)} />}
    </div>
  );
}
