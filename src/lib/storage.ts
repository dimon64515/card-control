import { AuditRules, CardProfile, ReportDataset, TimesheetState } from '../types/audit';

export const DEFAULT_AUDIT_RULES: AuditRules = {
  dayStartTime: '08:00',
  nightStartTime: '20:00',
  maxSwipesPerShift: 3,
  maxSwipesPerDay: 4,
  minIntervalMinutes: 15,
  cashChangeToleranceRub: 1.0,
  enableCashDiscountRule: true,
  cashRuleOnlyRepeatedCards: true,
  minSwipesForConcentration: 4,
  operatorConcentrationPct: 75,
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

export function saveStoredReports(reports: ReportDataset[]): boolean {
  // If quota exceeded with many large reports, keep the most recent ones cleanly
  if (safeWrite(KEYS.reports, reports)) return true;
  if (reports.length > 1) {
    return safeWrite(KEYS.reports, reports.slice(0, 3));
  }
  return false;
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
