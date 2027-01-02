export type ShiftPattern = '24h' | '12h';

/**
 * Structured shift code for a single employee on a single calendar day.
 * - S24: 24-hour shift start (top "12", bottom "4" = 16h; next day gets H8 = 8h)
 * - D12: 12-hour day shift (top "12", bottom "" = 12h)
 * - D8:  8-hour daytime internship/training shift (top "8", bottom "" = 8h; additive, does not affect 24h main coverage)
 * - N4:  12-hour night shift start (top "", bottom "4" = 4h; next day gets H8 = 8h)
 * - H8:  Night/24h shift handover 00:00-08:00 (top "", bottom "8" = 8h)
 * - V:   Day off (top "В", bottom "" = 0h)
 * - OT:  Vacation (top "ОТ", bottom "" = 0h)
 * - B:   Sick leave (top "Б", bottom "" = 0h)
 * - EMPTY: Unassigned / blank
 */
export type ShiftCellCode = 'S24' | 'D12' | 'D8' | 'N4' | 'H8' | 'V' | 'OT' | 'B' | 'EMPTY';

export type CellTint = 'green' | 'teal' | 'red' | null;

export interface ShiftCell {
  code: ShiftCellCode;
  pinned?: boolean;
  tint?: CellTint;
}

export interface ScheduleGroup {
  id: string;
  name: string;
  pattern: ShiftPattern;
  controlLabel: string;
  controlPlacement: 'inline' | 'bottom';
}

export interface ScheduleEmployee {
  id: string;
  groupId: string;
  tabNumber: string;
  fullName: string;
  position: string;
  topRowLabel?: string; // Defaults to "Всего"
  /** When true, employee is a trainee (8h daytime training only) and excluded from automatic 24h/12h main shift rotation */
  isTrainee?: boolean;
  /**
   * Optional explicit Day-1 state when no previous month exists in storage:
   * - 'H8': coming off night/24h shift from previous month
   * - 'N4': worked Day shift on last day of previous month (12h groups)
   * - 'D12' / 'S24': starts work on Day 1
   * - 'V': starts with day off
   */
  defaultDay1Role?: 'H8' | 'N4' | 'D12' | 'S24' | 'V';
}

export interface ScheduleHeaderInfo {
  title: string;
  organization: string;
  directorTitle: string;
  directorName: string;
}

export interface MonthHighlightedDays {
  red?: number[];
  gray?: number[];
}

export interface MonthScheduleData {
  monthKey: string; // YYYY-MM
  /** cells[employeeId][dayIndexZeroBased] */
  cells: Record<string, ShiftCell[]>;
  /** Optional explicit holiday (red) / weekend (gray) 1-based day highlights */
  highlightedDays?: MonthHighlightedDays;
  updatedAt: string;
}

export interface ScheduleVersionSnapshot {
  id: string;
  monthKey: string; // YYYY-MM
  createdAt: string;
  label: string;
  reason: 'manual' | 'auto_before_edit' | 'auto_before_autofill' | 'auto_before_restore' | 'baseline';
  cells: Record<string, ShiftCell[]>;
}

export interface VersionCellChange {
  employeeId: string;
  employeeName: string;
  day1: number;
  beforeLabel: string;
  afterLabel: string;
}

export interface VersionEmployeeHourDelta {
  employeeId: string;
  employeeName: string;
  beforeHours: number;
  afterHours: number;
  deltaHours: number;
}

export interface VersionDiffSummary {
  changedCellsCount: number;
  changes: VersionCellChange[];
  hourDeltas: VersionEmployeeHourDelta[];
}

export interface VacationPart {
  /** ISO date YYYY-MM-DD (or empty string if not scheduled) */
  startDate: string;
  /** Number of calendar days (0 if not scheduled) */
  days: number;
}

export interface EmployeeVacationRecord {
  part1: VacationPart;
  part2: VacationPart;
}

export interface ShiftScheduleDocument {
  version: number;
  updatedAt: string;
  header: ScheduleHeaderInfo;
  groups: ScheduleGroup[];
  employees: ScheduleEmployee[];
  months: Record<string, MonthScheduleData>;
  /** Version snapshots per monthKey (newest first) */
  versions?: Record<string, ScheduleVersionSnapshot[]>;
  /** Custom annual hours norm overrides keyed by YYYY string (e.g. "2026": 1972) */
  annualNormByYear?: Record<string, number>;
  /** Whether weekdays marked OT/B reduce the employee's individual norm (8h/weekday) */
  adjustNormForAbsence?: boolean;
  /** Annual vacation schedule keyed by YYYY string -> employeeId -> { part1, part2 } */
  vacationsByYear?: Record<string, Record<string, EmployeeVacationRecord>>;
  /** One-time schedule data migration IDs already applied to this station */
  appliedMigrations?: string[];
}

export interface EmployeeTotals {
  dayHours: number; // Top row sum (12s + D8s) -> column "ВСЕГО"
  nightHours: number; // Bottom row sum (4s + 8s) -> column "ночных"
  totalHours: number; // dayHours + nightHours -> Grand Total column
  vacationDays: number;
  sickDays: number;
  trainingDays: number;
}

export interface GroupControlStats {
  groupId: string;
  dailyTotals: number[]; // length = daysInMonth (main shifts only, excluding D8 internship)
  trainingDailyTotals: number[]; // length = daysInMonth (additive D8 internship hours per day)
  totalTrainingHours: number;
  deviationDays: number[]; // 1-based day numbers where main shift total !== 24
}

export interface ComputedMonthMetrics {
  daysInMonth: number;
  weekendDays: boolean[]; // 0-based
  employeeTotals: Record<string, EmployeeTotals>;
  groupControls: Record<string, GroupControlStats>;
  totalDeviationDays: number;
  totalTrainingHours: number;
}

export interface AnnualMonthCell {
  monthKey: string;
  filled: boolean;
  totalHours: number;
  nightHours: number;
  vacationDays: number;
  sickDays: number;
  trainingDays: number;
  absenceWeekdayHours: number;
}

export interface AnnualEmployeeSummary {
  employee: ScheduleEmployee;
  months: AnnualMonthCell[]; // length 12 (0=Jan .. 11=Dec)
  filledMonthsCount: number;
  yearTotalHours: number;
  yearNightHours: number;
  yearVacationDays: number;
  yearSickDays: number;
  yearTrainingDays: number;
  /** Individual norm for the filled months (or full year if all 12 filled) */
  effectiveNormHours: number;
  /** Full-year individual norm (all 12 months minus absence weekday hours) */
  fullYearIndividualNorm: number;
  deviationHours: number; // yearTotalHours - effectiveNormHours
}

export interface ComputedAnnualMetrics {
  year: number;
  annualNormHours: number;
  monthlyNorms: number[]; // length 12
  filledMonthsFlags: boolean[]; // length 12
  filledMonthsCount: number;
  filledMonthsBaseNorm: number;
  rows: AnnualEmployeeSummary[];
}
