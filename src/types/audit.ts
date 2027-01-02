export type PaymentType = 'cash' | 'card' | 'other';

export type ShiftType = 'day' | 'night' | 'custom';

export type CardStatus = 'normal' | 'whitelist' | 'watch' | 'abuse';

export type RiskLevel = 'none' | 'low' | 'medium' | 'high' | 'whitelist';

export type BehaviorFlagCode =
  | 'behavior_time'
  | 'behavior_frequency'
  | 'behavior_cashier'
  | 'behavior_payment';

export type RiskFlagCode =
  | 'rapid_repeat'
  | 'shift_repeat'
  | 'day_repeat'
  | 'cash_discount_change'
  | 'operator_concentration'
  | 'night_burst'
  | BehaviorFlagCode
  | 'manual_watch'
  | 'manual_abuse';

export interface Receipt {
  id: string;
  rowNumber: number;
  docType: string;
  docNumber: string;
  docDate: string; // YYYY.MM.DD
  movementDateStr: string; // YYYY.MM.DD HH:MM:SS
  timestampMs: number; // Station wall-clock normalized as UTC ms
  seller: string;
  amount: number; // Сумма (после скидки)
  vat: number; // НДС
  paymentAmount: number; // Сумма платежа
  change: number; // Сдача
  paymentTypeRaw: string;
  paymentType: PaymentType;
  cardNumber: string; // Дополнительно
  product: string;
  estimatedDiscount: number; // Расчетная 5% скидка (amount / 0.95 - amount)
}

export interface ReportMetadata {
  reportName: string;
  generatedAt: string;
  generatedBy: string;
  periodRaw: string;
  periodStartMs: number;
  periodEndMs: number;
  reportedTotalAmount: number | null;
  reportedTotalDiscount: number | null;
  encodingUsed: 'UTF-8' | 'Windows-1251';
}

export interface ReportDataset {
  id: string;
  fileName: string;
  importedAt: string;
  isPreloaded?: boolean;
  metadata: ReportMetadata;
  receipts: Receipt[];
}

export interface ShiftRecord {
  id: string;
  dateStr: string; // DD.MM.YYYY
  isoDate: string; // YYYY-MM-DD
  shiftRaw: string; // "день", "ночь", "00:00 - 08:00"
  shiftType: ShiftType;
  startMs: number; // Station wall-clock normalized as UTC ms
  endMs: number; // Exclusive upper bound
  priority: number; // 2 for explicit time ranges (00:00 - 08:00), 1 for standard day/night
  fillerName: string;
  machinistName: string;
  source: 'xlsm' | 'manual' | 'equipment';
}

export interface TimesheetState {
  fileName: string;
  importedAt: string;
  sheetName: string;
  availableSheets: string[];
  totalRowsScanned: number;
  dayShiftsCount: number;
  nightShiftsCount: number;
  customShiftsCount: number;
  skippedRowsCount: number;
  dateRangeStart: string | null;
  dateRangeEnd: string | null;
  shifts: ShiftRecord[];
}

export interface CardProfile {
  cardNumber: string;
  status: CardStatus;
  comment: string;
  updatedAt: string;
}

export interface AuditRules {
  dayStartTime: string; // "08:00"
  nightStartTime: string; // "20:00" (день = 08:00–19:59:59, ночь = 20:00–07:59:59)
  maxSwipesPerShift: number; // default 3
  maxSwipesPerDay: number; // default 4
  minIntervalMinutes: number; // default 15
  cashChangeToleranceRub: number; // default 1.0
  enableCashDiscountRule: boolean; // default true
  cashRuleOnlyRepeatedCards: boolean; // default true
  minSwipesForConcentration: number; // default 4
  operatorConcentrationPct: number; // default 75
  fillerDeviationPct: number; // default 140
  deepNightStartHour: number; // default 0
  deepNightEndHour: number; // default 6
  minDeepNightSwipes: number; // default 2
}

export interface RiskFlag {
  code: RiskFlagCode;
  label: string;
  detail: string;
  severity: 'medium' | 'high';
}

export interface CardBehaviorAnomaly {
  code: BehaviorFlagCode;
  label: string;
  detail: string;
  severity: 'medium' | 'high';
  receiptIds: string[];
  suspectFillerName: string | null;
}

export interface CardBehaviorSummary {
  habitSummary: string;
  typicalHours: number[];
  medianGapSec: number | null;
  anomalies: CardBehaviorAnomaly[];
  anomalyReceiptIds: string[];
  hasAnomaly: boolean;
}

export interface EnrichedReceipt extends Receipt {
  shiftKey: string;
  shiftDateStr: string;
  shiftType: ShiftType;
  shiftLabel: string;
  fillerName: string | null;
  machinistName: string | null;
  matchedFromTimesheet: boolean;
  prevCardGapSec: number | null;
  isRapidRepeat: boolean;
  isCashExactDiscount: boolean;
  isDeepNight: boolean;
  isBehaviorAnomaly: boolean;
  cardStatus: CardStatus;
  flags: RiskFlag[];
  riskLevel: RiskLevel;
}

export interface FillerCardShare {
  fillerName: string;
  count: number;
  sharePct: number;
}

export interface CardSummary {
  cardNumber: string;
  status: CardStatus;
  comment: string;
  totalSwipes: number;
  cashSwipes: number;
  cardPaymentSwipes: number;
  cashSharePct: number;
  cashExactDiscountCount: number;
  totalAmount: number;
  totalDiscount: number;
  maxSwipesInShift: number;
  maxSwipesInDay: number;
  uniqueShiftsCount: number;
  uniqueDaysCount: number;
  minGapSec: number | null;
  rapidRepeatCount: number;
  deepNightSwipes: number;
  topFillerName: string | null;
  topFillerSharePct: number;
  assignedFillersCount: number;
  fillerBreakdown: FillerCardShare[];
  flags: RiskFlag[];
  behavior: CardBehaviorSummary | null;
  riskScore: number;
  riskLevel: RiskLevel;
  firstSeenMs: number;
  lastSeenMs: number;
}

export interface ShiftSummary {
  shiftKey: string;
  dateStr: string;
  isoDate: string;
  shiftType: ShiftType;
  shiftLabel: string;
  startMs: number;
  endMs: number;
  fillerName: string | null;
  machinistName: string | null;
  matchedFromTimesheet: boolean;
  receiptCount: number;
  uniqueCardsCount: number;
  repeatSwipesCount: number; // receiptCount - uniqueCardsCount
  repeatRatio: number;
  rapidRepeatCount: number;
  cashSwipesCount: number;
  cashExactDiscountCount: number;
  flaggedReceiptsCount: number;
  totalAmount: number;
  totalDiscount: number;
  topCardNumber: string | null;
  topCardCount: number;
  riskLevel: RiskLevel;
}

export interface FillerSummary {
  fillerName: string;
  isUnassignedBucket: boolean;
  shiftsCount: number;
  dayShiftsCount: number;
  nightShiftsCount: number;
  customShiftsCount: number;
  receiptCount: number;
  avgReceiptsPerShift: number;
  deviationFromAvgPct: number | null;
  uniqueCardsCount: number;
  repeatRatio: number;
  rapidRepeatCount: number;
  cashSwipesCount: number;
  cashExactDiscountCount: number;
  cashExactDiscountSharePct: number;
  flaggedReceiptsCount: number;
  totalAmount: number;
  totalDiscount: number;
  topCards: { cardNumber: string; count: number; status: CardStatus; discount: number }[];
  shifts: ShiftSummary[];
  isElevated: boolean;
  riskLevel: RiskLevel;
}

export interface DailySeriesPoint {
  isoDate: string;
  dateLabel: string;
  dayCount: number;
  nightCount: number;
  flaggedCount: number;
  totalCount: number;
  discountSum: number;
}

export interface HourlySeriesPoint {
  hour: number;
  hourLabel: string;
  totalCount: number;
  flaggedCount: number;
  cashExactCount: number;
}

export interface AuditKpis {
  totalReceipts: number;
  totalAmount: number;
  totalDiscount: number;
  reportedTotalDiscount: number | null;
  uniqueCardsCount: number;
  matchedReceiptsCount: number;
  matchedReceiptsPct: number;
  flaggedReceiptsCount: number;
  flaggedCardsCount: number;
  highRiskCardsCount: number;
  behaviorAnomalyCardsCount: number;
  rapidRepeatEventsCount: number;
  cashExactDiscountCount: number;
  riskDiscountSum: number;
  whitelistedCardsCount: number;
  avgReceiptsPerShift: number;
}

export interface AuditAnalysis {
  kpis: AuditKpis;
  receipts: EnrichedReceipt[];
  cards: CardSummary[];
  fillers: FillerSummary[];
  shifts: ShiftSummary[];
  dailySeries: DailySeriesPoint[];
  hourlySeries: HourlySeriesPoint[];
  rapidRepeatPairs: {
    id: string;
    cardNumber: string;
    cardStatus: CardStatus;
    prevReceipt: EnrichedReceipt;
    currReceipt: EnrichedReceipt;
    gapSec: number;
  }[];
}

export type ActiveView =
  | 'overview'
  | 'fillers'
  | 'cards'
  | 'receipts'
  | 'files'
  | 'rules';

export type InspectorTarget =
  | { type: 'card'; cardNumber: string }
  | { type: 'filler'; fillerName: string }
  | { type: 'shift'; shiftKey: string }
  | null;

export interface ShelfServerStatus {
  configured: boolean;
  baseUrl: string;
  hasActiveSession: boolean;
  timesheetConfigured: boolean;
  timesheetExists: boolean;
  timesheetFileName: string | null;
  timesheetMtime: string | null;
}

export type ShelfSyncSchedule = 'off' | '15m' | '60m' | 'shift';

export type ShelfPeriodPreset = 'today' | 'yesterday' | '7d' | '14d' | 'month' | 'custom';

export interface ShelfSyncSettings {
  schedule: ShelfSyncSchedule;
  preset: ShelfPeriodPreset;
  customDateBegin: string;
  customTimeBegin: string;
  customDateEnd: string;
  customTimeEnd: string;
  autoReloadTimesheet: boolean;
  lastSyncedAt: string | null;
}

