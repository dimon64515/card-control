export type EquipmentShiftKind = '00:00 - 08:00' | 'day' | 'night';

export type EquipmentSubView =
  | 'journal'
  | 'moto'
  | 'kso'
  | 'balance'
  | 'density'
  | 'downtime'
  | 'analytics'
  | 'settings';

export type PaymentBucketKey = 'cash' | 'bank' | 'fuelCard' | 'statement';

export type DailyCumulativeMode = 'excel_exact' | 'daily_sum';

export interface EquipmentShiftEntry {
  id: string;
  isoDate: string; // YYYY-MM-DD
  shiftKind: EquipmentShiftKind;
  machinist: string;
  filler: string;
  // Raw compressor operating hour meter readings in total minutes (e.g. 13472:11 => 808331)
  ku1ReadingMin: number | null;
  ku2ReadingMin: number | null;
  ku3ReadingMin: number | null;
  // Electricity meter reading (kWh before multiplier)
  elecReading: number | null;
  // Vehicles refueled
  vehiclesCount: number | null;
  // Gas sold by payment type (m3)
  soldCashM3: number | null;
  soldBankM3: number | null;
  soldFuelCardM3: number | null;
  soldStatementM3: number | null;
  // Input gas flow meter UZG (m3)
  uzgDirectM3: number | null;
  // Optional metadata when auto-filled from Shelf
  realizationSource?: 'manual' | 'shelf';
  realizationSyncedAt?: string;
  // Optional metadata when KU moto-hours are imported from SKU compressors
  kuSource?: 'manual' | 'sku_live' | 'sku_csv';
  kuSyncedAt?: string;
}

/**
 * Optional carry-over baseline right before the very first shift in the journal.
 * Allows starting a journal mid-month (e.g. 27.10.2026) while keeping exact
 * deltas and monthly cumulative totals identical to the full Excel sheet.
 */
export interface EquipmentBaseline {
  monthKey: string; // YYYY-MM to which cumulative baseline applies
  prevKu1ReadingMin: number | null;
  prevKu2ReadingMin: number | null;
  prevKu3ReadingMin: number | null;
  prevElecReading: number | null;
  prevUzgDirectM3: number | null;
  // Monthly cumulative carry-over before first shift of `monthKey`
  cumKuTotalMin: number; // Col K on previous сутки
  cumColNMin: number; // Col N on previous сутки
  cumElecKwh: number; // Col P on previous сутки
  cumVehicles: number; // Col R on previous сутки
  cumSoldCashM3: number; // Col S on previous сутки
  cumSoldBankM3: number; // Col T on previous сутки
  cumSoldFuelCardM3: number; // Col U on previous сутки
  cumSoldTotalM3: number; // Col W on previous сутки
  cumGasInM3: number; // Col AA / AB on previous сутки
}

export interface ShelfPaymentMappingRules {
  cash: string[];
  bank: string[];
  fuelCard: string[];
  statement: string[];
}

export interface ShelfRealizationConfig {
  reportCode: string;
  reportLabel: string;
  productCode: string;
  paymentCode: string;
  dayStartTime: string; // "08:00"
  nightStartTime: string; // "20:00"
  paymentMapping: ShelfPaymentMappingRules;
}

export interface EquipmentBackupConfig {
  enabled: boolean;
  minIntervalMinutes: number; // 0 = every save, 15, 30, 60, 1440
  maxBackups: number; // rotation limit (e.g. 30)
}

export interface EquipmentBackupItem {
  fileName: string;
  createdAt: string;
  sizeBytes: number;
  shiftCount: number | null;
  reason: 'auto' | 'manual' | 'pre-restore' | 'pre-import';
}

export interface EquipmentMaintenanceConfig {
  enabled: boolean;
  intervalHours: number;
  warnBeforeHours: number;
  lastToOverrideHours?: Partial<Record<'ku1' | 'ku2' | 'ku3', number | null>>;
}

export interface EquipmentSettings {
  elecMultiplier: number; // Служебный!$D$2 = 200
  dailyColNMode: DailyCumulativeMode; // 'excel_exact' mirrors =IF(K>0, K+prevN, 0)
  imbalanceGreenMaxM3: number; // Traffic light threshold: <= -250 => green, > -250 => red
  machinists: string[];
  fillers: string[];
  dismissedMachinists?: string[];
  dismissedFillers?: string[];
  shelfConfig: ShelfRealizationConfig;
  backupConfig: EquipmentBackupConfig;
  maintenanceConfig?: EquipmentMaintenanceConfig;
  skuConfig?: SkuIntegrationConfig;
}

export type DensityTrafficLight = 'green' | 'yellow' | 'red' | 'neutral';

export type DensityIntervalMode = 'shift_start' | 'prev_measurement' | 'manual';

export interface DensityControlSettings {
  /** Target coefficient for recommended density on sales PC (default 0.95 = -5.0%). Omitted for operators! */
  targetCoeff?: number;
  /** Green corridor lower bound for % losses (e.g. -6.0) */
  greenMinPct: number;
  /** Green corridor upper bound for % losses (e.g. -4.0) */
  greenMaxPct: number;
  /** Yellow warning buffer outside green bounds (e.g. 1.5 percentage points) */
  yellowMarginPct: number;
  /** Minimum received m3 for a reliable measurement (default 500) */
  minReliableVolumeM3: number;
}

export interface DispenserDensityChange {
  id: string;
  isoDate: string; // YYYY-MM-DD
  timeHHMM: string; // HH:MM
  shiftKind?: EquipmentShiftKind;
  density: number; // kg/m3, e.g. 0.675
  note?: string;
  createdBy?: string;
  createdAt: string;
}

export interface DensityMeasurementEntry {
  id: string;
  startIsoDate: string;
  startTime: string;
  endIsoDate: string;
  endTime: string;
  intervalMode: DensityIntervalMode;
  shiftRefId?: string;
  uzgStartM3: number;
  uzgEndM3: number;
  soldM3: number;
  dispenserDensity: number;
  appliedNewDensity?: number | null;
  realizationSource: 'shelf' | 'journal' | 'manual';
  returnsM3?: number;
  note?: string;
  createdBy?: string;
  createdAt: string;
  updatedAt?: string;
  /** Server-computed fields attached when targetCoeff is redacted for operators */
  serverRecommendedDensity?: number | null;
  serverTrafficLight?: DensityTrafficLight;
}

export interface EquipmentDensityControlState {
  settings: DensityControlSettings;
  currentDispenserDensity: number;
  dispenserHistory: DispenserDensityChange[];
  measurements: DensityMeasurementEntry[];
  /** Server-computed recommendations for journal shift rows (used when targetCoeff is redacted for operators) */
  serverShiftComputed?: Record<
    string,
    { recommendedDensity: number | null; trafficLight: DensityTrafficLight }
  >;
}

export type DowntimeUnitTag = 'ku1' | 'ku2' | 'ku3' | 'other';

export interface EquipmentDowntimeEntry {
  id: string;
  startIsoDate: string; // YYYY-MM-DD or '' if unknown
  startTime: string; // HH:MM or ''
  endIsoDate: string; // YYYY-MM-DD or ''
  endTime: string; // HH:MM or ''
  /** Optional fallback duration in minutes when start or end timestamp is omitted */
  manualDurationMin?: number | null;
  reason: string;
  actions: string;
  machinist: string;
  ku1Hours: string;
  ku2Hours: string;
  ku3Hours: string;
  isCritical?: boolean;
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface EquipmentJournalDocument {
  version: number;
  updatedAt: string;
  sourceLabel?: string;
  baseline: EquipmentBaseline | null;
  settings: EquipmentSettings;
  entries: EquipmentShiftEntry[];
  densityControl?: EquipmentDensityControlState;
  downtimes?: EquipmentDowntimeEntry[];
  downtimesSeeded?: boolean;
}

export interface CellWarning {
  field: string;
  message: string;
}

export interface ComputedShiftRow {
  rowType: 'shift';
  id: string;
  entry: EquipmentShiftEntry;
  isoDate: string;
  dateRu: string;
  monthKey: string;
  isFirstOfMonth: boolean;
  shiftLabel: string;
  // Calculated deltas (minutes)
  ku1DeltaMin: number | null;
  ku2DeltaMin: number | null;
  ku3DeltaMin: number | null;
  kuTotalShiftMin: number | null; // Col N on shift row
  // Calculated electricity
  elecConsumedKwh: number; // Col P
  // Calculated realization
  soldTotalM3: number; // Col W
  // Calculated gas input
  gasInShiftM3: number; // Col AA
  gasInMonthM3: number; // Col AB
  // Calculated efficiency & imbalance
  ureKwhPerM3: number; // Col AC
  productivityM3PerH: number; // Col AD
  imbalanceM3: number; // Col AE
  imbalancePct: number; // Col AF (ratio, e.g. -0.062)
  imbalanceSignal: 'green' | 'red';
  // Formula hints for fx bar
  formulas: Record<string, string>;
  warnings: CellWarning[];
}

export interface ComputedDailyRow {
  rowType: 'daily';
  id: string;
  isoDate: string;
  dateRu: string;
  monthKey: string;
  isFirstOfMonth: boolean;
  // Monthly cumulative values on сутки row
  kuMonthCumMin: number; // Col K on сутки
  colNMin: number; // Col N on сутки (excel_exact or daily_sum)
  dailyKuSumMin: number; // True daily sum (день + ночь [+ 00-08]) for analytics
  elecLastReading: number | null; // Col O on сутки
  elecMonthKwh: number; // Col P & Q on сутки
  elecDailyKwh: number; // True daily electricity for analytics
  vehiclesMonth: number; // Col R
  vehiclesDaily: number;
  soldCashMonthM3: number; // Col S
  soldBankMonthM3: number; // Col T
  soldFuelCardMonthM3: number; // Col U
  soldTotalMonthM3: number; // Col W
  soldDailyM3: number; // True daily sold for analytics
  gasInMonthM3: number; // Col AA & AB
  gasInDailyM3: number; // True daily gas in for analytics
  ureKwhPerM3: number; // Col AC
  productivityM3PerH: number; // Col AD
  imbalanceM3: number; // Col AE
  imbalancePct: number; // Col AF
  imbalanceSignal: 'green' | 'red';
  ku1DailyMin: number;
  ku2DailyMin: number;
  ku3DailyMin: number;
  formulas: Record<string, string>;
}

export type ComputedEquipmentRow = ComputedShiftRow | ComputedDailyRow;

export interface ShelfSelectOption {
  value: string;
  label: string;
}

export interface ShelfReportsDiscovery {
  reports: ShelfSelectOption[];
  payments: ShelfSelectOption[];
  products: ShelfSelectOption[];
}

export interface ParsedShelfShiftData {
  isoDate: string;
  shiftKind: EquipmentShiftKind;
  vehiclesCount: number;
  soldCashM3: number;
  soldBankM3: number;
  soldFuelCardM3: number;
  soldStatementM3: number;
  unmatchedPayments: Record<string, { count: number; volumeM3: number }>;
  rowCount: number;
}

export interface ShelfRealizationParseResult {
  mode: 'receipts' | 'summary';
  encoding: 'UTF-8' | 'Windows-1251';
  totalRowsParsed: number;
  detectedColumns: string[];
  shifts: ParsedShelfShiftData[];
  unmatchedLabels: string[];
  warnings: string[];
}

export interface OperatorEditWindow {
  todayIso: string;
  yesterdayIso: string;
  tomorrowIso: string;
  minEditableIso?: string;
  maxEditableIso?: string;
  windowDays?: number;
  allowPrevNight: boolean;
  prevNightUntilHour: number;
  serverHour: number;
}

export type SkuUnitId = 'ku1' | 'ku2' | 'ku3';

export type SkuChannelKey =
  | 'Pinput'
  | 'Pres'
  | 'Pdiff_oil'
  | 'Pcooling'
  | 'Ppnevmo'
  | 'Tgas_out'
  | 'Toil'
  | 'Tcooling'
  | 'Prec_1'
  | 'Prec_2'
  | 'Prec_3'
  | 'Prec_4'
  | 'Prec_5'
  | 'Tres_1'
  | 'Tres_2'
  | 'Tres_3'
  | 'Tres_4'
  | 'Tres_5'
  | 'Tres_6'
  | 'Tres_7'
  | 'Tres_8'
  | 'Vibra_1'
  | 'Vibra_2'
  | 'Poil_1'
  | 'Poil_2';

export interface SkuChannelDef {
  key: SkuChannelKey;
  shortLabel: string;
  label: string;
  group: 'pressure' | 'temperature' | 'vibration';
  uncalibrated?: boolean;
}

export interface SkuUnitConfig {
  unitId: SkuUnitId;
  label: string;
  ip: string;
  port: number;
  expectedName: string;
  enabled: boolean;
}

export interface SkuIntegrationConfig {
  enabled: boolean;
  port: number;
  timeoutMs: number;
  retries: number;
  retryGapMs: number;
  autoPollEnabled: boolean;
  autoPollIntervalMin: number;
  units: SkuUnitConfig[];
  calibrationText?: string;
  calibrationFileName?: string;
}

export interface SkuCalibrationCoefficients {
  channels: Record<SkuChannelKey, { k: number; b: number }>;
  isIdentity: boolean;
  parsedNumbers: number;
}

export interface SkuTelemetrySnapshot {
  id: string;
  unitId: SkuUnitId;
  ip: string;
  port: number;
  capturedAt: string; // ISO timestamp
  localDateTime?: string; // "YYYY-MM-DD HH:MM"
  source: 'tcp' | 'csv' | 'console' | 'ingest';
  online: boolean;
  error?: string;
  latencyMs?: number;
  tipPaket?: number | string;
  name: string;
  verPlk?: string | number;
  versiya?: string;
  pusk: boolean;
  xm3: string;
  xm4: string;
  x9: string;
  readingMin: number | null;
  toRemainingMin: number | null;
  flags: number[]; // B1..B18
  values: Partial<Record<SkuChannelKey, number>>;
  rawValues?: Partial<Record<SkuChannelKey, number>>;
  calibrated: boolean;
}

export interface SkuParsedShiftImport {
  isoDate: string;
  shiftKind: EquipmentShiftKind;
  ku1ReadingMin: number | null;
  ku2ReadingMin: number | null;
  ku3ReadingMin: number | null;
  ku1Xm3?: string;
  ku2Xm3?: string;
  ku3Xm3?: string;
  capturedTimeLabel?: string;
}

export interface SkuServerStatusResponse {
  config: SkuIntegrationConfig;
  latestByUnit: Partial<Record<SkuUnitId, SkuTelemetrySnapshot>>;
  historyCount: number;
  lastPollAt: string | null;
  calibration: {
    active: boolean;
    source: 'settings' | 'env_file' | 'identity';
    fileName: string | null;
    isIdentity: boolean;
  };
  watchCsvConfigured: boolean;
  watchCsvExists: boolean;
  watchCsvFileName: string | null;
  watchCsvMtime: string | null;
}


