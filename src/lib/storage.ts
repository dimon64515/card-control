import {
  AuditRules,
  CardProfile,
  ReportDataset,
  ShelfSyncSettings,
  TimesheetState,
} from '../types/audit';

function localIsoDate(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const DEFAULT_SHELF_SYNC_SETTINGS: ShelfSyncSettings = {
  schedule: 'off',
  preset: '7d',
  customDateBegin: localIsoDate(-6),
  customTimeBegin: '00:00',
  customDateEnd: localIsoDate(0),
  customTimeEnd: '23:59',
  autoReloadTimesheet: true,
  lastSyncedAt: null,
};

export const DEFAULT_AUDIT_RULES: AuditRules = {
  dayStartTime: '08:00',
  nightStartTime: '20:00',
  maxSwipesPerShift: 3,
  maxSwipesPerDay: 4,
  minIntervalMinutes: 15,
  cashChangeToleranceRub: 1.0,
  enableCashDiscountRule: false,
  cashRuleOnlyRepeatedCards: true,
  minSwipesForConcentration: 6,
  operatorConcentrationPct: 80,
  fillerDeviationPct: 140,
  deepNightStartHour: 0,
  deepNightEndHour: 6,
  minDeepNightSwipes: 2,
};

const KEYS = {
  reports: 'limon_audit_reports_v1',
  activeReportId: 'limon_audit_active_report_v1',
  timesheet: 'limon_audit_timesheet_v1',
  cardProfiles: 'limon_audit_card_profiles_v1',
  rules: 'limon_audit_rules_v1',
  shelfSync: 'limon_audit_shelf_sync_v1',
};

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadStoredReports(): ReportDataset[] {
  return safeRead<ReportDataset[]>(KEYS.reports, []);
}

const MAX_LOCAL_REPORTS_CHARS = 1_800_000;

export function saveStoredReports(reports: ReportDataset[]): boolean {
  // Guard against browser 5 MB localStorage quota when server holds up to 12 full CSV reports
  try {
    const full = JSON.stringify(reports);
    if (full.length <= MAX_LOCAL_REPORTS_CHARS) {
      localStorage.setItem(KEYS.reports, full);
      return true;
    }
    for (const keepCount of [3, 1]) {
      const subset = reports.slice(0, keepCount);
      const subStr = JSON.stringify(subset);
      if (subStr.length <= MAX_LOCAL_REPORTS_CHARS) {
        localStorage.setItem(KEYS.reports, subStr);
        return true;
      }
    }
    // Too large even for 1 report — clear stale browser cache and rely on server disk store
    localStorage.removeItem(KEYS.reports);
    return false;
  } catch {
    if (reports.length > 1) {
      return safeWrite(KEYS.reports, reports.slice(0, 1));
    }
    return false;
  }
}

export function loadActiveReportId(): string | null {
  return safeRead<string | null>(KEYS.activeReportId, null);
}

export function saveActiveReportId(id: string | null): void {
  safeWrite(KEYS.activeReportId, id);
}

export function loadStoredTimesheet(): TimesheetState | null {
  return safeRead<TimesheetState | null>(KEYS.timesheet, null);
}

export function saveStoredTimesheet(timesheet: TimesheetState | null): boolean {
  if (!timesheet) {
    try {
      localStorage.removeItem(KEYS.timesheet);
    } catch {
      // ignore
    }
    return true;
  }
  return safeWrite(KEYS.timesheet, timesheet);
}

export function loadCardProfiles(): Record<string, CardProfile> {
  return safeRead<Record<string, CardProfile>>(KEYS.cardProfiles, {});
}

export function saveCardProfiles(profiles: Record<string, CardProfile>): void {
  safeWrite(KEYS.cardProfiles, profiles);
}

export function loadAuditRules(): AuditRules {
  const saved = safeRead<Partial<AuditRules>>(KEYS.rules, {});
  return { ...DEFAULT_AUDIT_RULES, ...saved };
}

export function saveAuditRules(rules: AuditRules): void {
  safeWrite(KEYS.rules, rules);
}

export function loadShelfSyncSettings(): ShelfSyncSettings {
  const saved = safeRead<Partial<ShelfSyncSettings>>(KEYS.shelfSync, {});
  return { ...DEFAULT_SHELF_SYNC_SETTINGS, ...saved };
}

export function saveShelfSyncSettings(settings: ShelfSyncSettings): void {
  safeWrite(KEYS.shelfSync, settings);
}
