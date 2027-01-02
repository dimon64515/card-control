import {
  ComputedEquipmentRow,
  ComputedShiftRow,
  EquipmentDowntimeEntry,
  EquipmentShiftKind,
} from './types';
import { addDaysIso, formatMonthLabelRu, isoToRuDate } from './formulaEngine';

export type PeriodPreset =
  | 'today'
  | 'yesterday'
  | '7d'
  | '14d'
  | '30d'
  | 'month'
  | 'prev_month'
  | 'all'
  | 'custom';

export type CompareMode = 'none' | 'prev_period' | 'prev_month' | 'custom';
export type ShiftFilterMode = 'all' | 'day' | 'night';
export type ChartGranularity = 'auto' | 'shift' | 'day' | 'week';

export interface DateRange {
  startIso: string;
  endIso: string;
}

export interface PeriodKpiSummary {
  activeDays: number;
  shiftsCount: number;
  soldM3: number;
  avgDailySoldM3: number;
  gasInM3: number;
  elecKwh: number;
  vehicles: number;
  avgFillM3: number;
  ureKwhPerM3: number;
  productivityM3PerH: number;
  imbalanceM3: number;
  imbalancePct: number; // e.g., -6.2 for -6.2%
  imbalanceSignal: 'green' | 'red';
  redImbalanceDays: number;
  ku1Min: number;
  ku2Min: number;
  ku3Min: number;
  kuTotalMin: number;
  cashM3: number;
  bankM3: number;
  fuelCardM3: number;
  statementM3: number;
  daySoldM3: number;
  nightSoldM3: number;
  dayVehicles: number;
  nightVehicles: number;
  dayShiftsCount: number;
  nightShiftsCount: number;
}

export interface MetricDelta {
  abs: number;
  pct: number | null; // null if previous is 0
  hasPrev: boolean;
}

export interface AnalyticsPoint {
  key: string;
  label: string; // X-axis short label
  fullLabel: string; // Tooltip title
  isoDate: string;
  soldM3: number;
  soldTrendM3: number | null;
  gasInM3: number;
  elecKwh: number;
  ure: number;
  ureTrend: number | null;
  imbalanceM3: number;
  imbalancePct: number;
  imbalanceSignal: 'green' | 'red';
  productivityM3PerH: number;
  vehicles: number;
  avgFillM3: number;
  ku1H: number;
  ku2H: number;
  ku3H: number;
  kuTotalH: number;
  // Comparison overlay aligned by ordinal bucket
  compLabel: string | null;
  compSoldM3: number | null;
  compUre: number | null;
  compImbalanceM3: number | null;
  compImbalancePct: number | null;
  compVehicles: number | null;
  compProductivityM3PerH: number | null;
}

export interface WeekdayStat {
  dayIndex: number; // 0=Пн .. 6=Вс
  label: string;
  daysCount: number;
  avgSoldM3: number;
  avgVehicles: number;
  avgUre: number;
  compAvgSoldM3: number | null;
}

export interface PaymentBreakdownItem {
  key: 'cash' | 'bank' | 'fuelCard' | 'statement';
  label: string;
  soldM3: number;
  sharePct: number;
  prevSoldM3: number | null;
  deltaPct: number | null;
  colorLight: string;
  colorDark: string;
}

export interface PeriodHighlights {
  peakDay: { dateRu: string; soldM3: number } | null;
  minDay: { dateRu: string; soldM3: number } | null;
  worstImbalanceDay: { dateRu: string; imbalanceM3: number; imbalancePct: number } | null;
  maxKuShare: { name: string; sharePct: number; hours: number } | null;
  kuSpreadPct: number;
}

export interface AnalyticsDataset {
  effectiveGranularity: 'shift' | 'day' | 'week';
  currentRange: DateRange;
  compareRange: DateRange | null;
  current: PeriodKpiSummary;
  previous: PeriodKpiSummary | null;
  points: AnalyticsPoint[];
  weekdays: WeekdayStat[];
  payments: PaymentBreakdownItem[];
  highlights: PeriodHighlights;
  deltas: {
    soldM3: MetricDelta;
    avgDailySoldM3: MetricDelta;
    vehicles: MetricDelta;
    avgFillM3: MetricDelta;
    elecKwh: MetricDelta;
    ureKwhPerM3: MetricDelta;
    imbalanceM3: MetricDelta;
    imbalancePct: MetricDelta;
    productivityM3PerH: MetricDelta;
    kuTotalHours: MetricDelta;
  };
}

const WEEKDAY_LABELS_MON_FIRST = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

export function parseIsoUtcMs(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return Date.UTC(y || 2026, (m || 1) - 1, d || 1);
}

export function diffDaysIso(startIso: string, endIso: string): number {
  return Math.round((parseIsoUtcMs(endIso) - parseIsoUtcMs(startIso)) / 86_400_000);
}

export function getWeekdayMonFirst(isoDate: string): number {
  const dow = new Date(parseIsoUtcMs(isoDate)).getUTCDay(); // 0=Sun..6=Sat
  return (dow + 6) % 7; // 0=Mon..6=Sun
}

export function getMonthBoundsIso(monthKey: string): DateRange {
  const [y, m] = monthKey.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  const dd = String(lastDay).padStart(2, '0');
  return {
    startIso: `${y}-${mm}-01`,
    endIso: `${y}-${mm}-${dd}`,
  };
}

export function shiftMonthIso(isoDate: string, deltaMonths: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const targetFirst = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  const targetY = targetFirst.getUTCFullYear();
  const targetM = targetFirst.getUTCMonth() + 1;
  const maxDay = new Date(Date.UTC(targetY, targetM, 0)).getUTCDate();
  const clampedD = Math.min(d, maxDay);
  return `${targetY}-${String(targetM).padStart(2, '0')}-${String(clampedD).padStart(2, '0')}`;
}

export function formatShortDateRu(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}`;
}

export function formatRangeLabelRu(range: DateRange): string {
  if (range.startIso === range.endIso) {
    return isoToRuDate(range.startIso);
  }
  const startMonth = range.startIso.slice(0, 7);
  const endMonth = range.endIso.slice(0, 7);
  if (startMonth === endMonth) {
    const bounds = getMonthBoundsIso(startMonth);
    if (range.startIso === bounds.startIso && range.endIso === bounds.endIso) {
      return formatMonthLabelRu(startMonth);
    }
  }
  return `${isoToRuDate(range.startIso)} – ${isoToRuDate(range.endIso)}`;
}

export function resolveCompareRange(
  current: DateRange,
  mode: CompareMode,
  customRange: DateRange
): DateRange | null {
  if (mode === 'none') return null;
  if (mode === 'custom') {
    if (!customRange.startIso || !customRange.endIso) return null;
    return customRange.startIso <= customRange.endIso
      ? customRange
      : { startIso: customRange.endIso, endIso: customRange.startIso };
  }
  if (mode === 'prev_month') {
    const startMonth = current.startIso.slice(0, 7);
    const endMonth = current.endIso.slice(0, 7);
    if (startMonth === endMonth) {
      const bounds = getMonthBoundsIso(startMonth);
      if (current.startIso === bounds.startIso && current.endIso === bounds.endIso) {
        const prevMonthStart = shiftMonthIso(bounds.startIso, -1);
        return getMonthBoundsIso(prevMonthStart.slice(0, 7));
      }
    }
    return {
      startIso: shiftMonthIso(current.startIso, -1),
      endIso: shiftMonthIso(current.endIso, -1),
    };
  }
  // prev_period: equal length immediately preceding current.startIso
  const spanDays = Math.max(0, diffDaysIso(current.startIso, current.endIso));
  const compEnd = addDaysIso(current.startIso, -1);
  const compStart = addDaysIso(compEnd, -spanDays);
  return { startIso: compStart, endIso: compEnd };
}

function isShiftPopulated(s: ComputedShiftRow): boolean {
  return (
    s.soldTotalM3 > 0 ||
    s.gasInShiftM3 > 0 ||
    s.elecConsumedKwh > 0 ||
    (s.kuTotalShiftMin ?? 0) > 0 ||
    (s.entry.vehiclesCount ?? 0) > 0
  );
}

function matchesShiftFilter(kind: EquipmentShiftKind, filter: ShiftFilterMode): boolean {
  if (filter === 'all') return true;
  if (filter === 'day') return kind === 'day';
  return kind === 'night' || kind === '00:00 - 08:00';
}

function shiftShortLabel(kind: EquipmentShiftKind): string {
  if (kind === 'day') return 'День';
  if (kind === 'night') return 'Ночь';
  return '00–08';
}

function getIsoWeekStart(isoDate: string): string {
  const dow = getWeekdayMonFirst(isoDate); // 0=Mon..6=Sun
  return addDaysIso(isoDate, -dow);
}

interface RawBucket {
  key: string;
  label: string;
  fullLabel: string;
  isoDate: string;
  soldM3: number;
  gasInM3: number;
  elecKwh: number;
  vehicles: number;
  ku1Min: number;
  ku2Min: number;
  ku3Min: number;
  shiftKind?: EquipmentShiftKind;
}

function aggregateShiftsIntoBuckets(
  shifts: ComputedShiftRow[],
  granularity: 'shift' | 'day' | 'week',
  singleDayMode: boolean
): RawBucket[] {
  const map = new Map<string, RawBucket>();

  for (const s of shifts) {
    let key: string;
    let label: string;
    let fullLabel: string;
    let isoDate = s.isoDate;

    if (granularity === 'shift') {
      key = `${s.isoDate}_${s.entry.shiftKind}`;
      const shortShift = shiftShortLabel(s.entry.shiftKind);
      label = singleDayMode ? shortShift : `${formatShortDateRu(s.isoDate)} ${shortShift}`;
      fullLabel = `${s.dateRu} · ${s.shiftLabel}`;
    } else if (granularity === 'week') {
      const weekStart = getIsoWeekStart(s.isoDate);
      const weekEnd = addDaysIso(weekStart, 6);
      key = weekStart;
      isoDate = weekStart;
      label = `${formatShortDateRu(weekStart)}–${formatShortDateRu(weekEnd)}`;
      fullLabel = `Неделя ${isoToRuDate(weekStart)} – ${isoToRuDate(weekEnd)}`;
    } else {
      key = s.isoDate;
      label = formatShortDateRu(s.isoDate);
      fullLabel = `${s.dateRu} (${WEEKDAY_LABELS_MON_FIRST[getWeekdayMonFirst(s.isoDate)]})`;
    }

    let bucket = map.get(key);
    if (!bucket) {
      bucket = {
        key,
        label,
        fullLabel,
        isoDate,
        soldM3: 0,
        gasInM3: 0,
        elecKwh: 0,
        vehicles: 0,
        ku1Min: 0,
        ku2Min: 0,
        ku3Min: 0,
        shiftKind: granularity === 'shift' ? s.entry.shiftKind : undefined,
      };
      map.set(key, bucket);
    }

    bucket.soldM3 += s.soldTotalM3;
    bucket.gasInM3 += s.gasInShiftM3;
    bucket.elecKwh += s.elecConsumedKwh;
    bucket.vehicles += s.entry.vehiclesCount ?? 0;
    bucket.ku1Min += s.ku1DeltaMin ?? 0;
    bucket.ku2Min += s.ku2DeltaMin ?? 0;
    bucket.ku3Min += s.ku3DeltaMin ?? 0;
  }

  return Array.from(map.values());
}

function summarizeShifts(
  shifts: ComputedShiftRow[],
  imbalanceGreenMaxM3: number
): PeriodKpiSummary {
  let soldM3 = 0;
  let gasInM3 = 0;
  let elecKwh = 0;
  let vehicles = 0;
  let ku1Min = 0;
  let ku2Min = 0;
  let ku3Min = 0;
  let cashM3 = 0;
  let bankM3 = 0;
  let fuelCardM3 = 0;
  let statementM3 = 0;
  let daySoldM3 = 0;
  let nightSoldM3 = 0;
  let dayVehicles = 0;
  let nightVehicles = 0;
  let dayShiftsCount = 0;
  let nightShiftsCount = 0;

  const dayMap = new Map<string, { gasIn: number; sold: number }>();

  for (const s of shifts) {
    soldM3 += s.soldTotalM3;
    gasInM3 += s.gasInShiftM3;
    elecKwh += s.elecConsumedKwh;
    const v = s.entry.vehiclesCount ?? 0;
    vehicles += v;
    ku1Min += s.ku1DeltaMin ?? 0;
    ku2Min += s.ku2DeltaMin ?? 0;
    ku3Min += s.ku3DeltaMin ?? 0;

    cashM3 += s.entry.soldCashM3 ?? 0;
    bankM3 += s.entry.soldBankM3 ?? 0;
    fuelCardM3 += s.entry.soldFuelCardM3 ?? 0;
    statementM3 += s.entry.soldStatementM3 ?? 0;

    if (s.entry.shiftKind === 'day') {
      daySoldM3 += s.soldTotalM3;
      dayVehicles += v;
      dayShiftsCount++;
    } else {
      nightSoldM3 += s.soldTotalM3;
      nightVehicles += v;
      nightShiftsCount++;
    }

    const prevDay = dayMap.get(s.isoDate) || { gasIn: 0, sold: 0 };
    prevDay.gasIn += s.gasInShiftM3;
    prevDay.sold += s.soldTotalM3;
    dayMap.set(s.isoDate, prevDay);
  }

  const activeDays = dayMap.size;
  let redImbalanceDays = 0;
  for (const d of dayMap.values()) {
    if (d.sold > 0 || d.gasIn > 0) {
      const imb = d.gasIn - d.sold;
      if (imb > imbalanceGreenMaxM3) {
        redImbalanceDays++;
      }
    }
  }

  const kuTotalMin = ku1Min + ku2Min + ku3Min;
  const kuTotalHours = kuTotalMin / 60;
  const imbalanceM3 = gasInM3 - soldM3;
  const imbalancePct = soldM3 > 0 ? (imbalanceM3 / soldM3) * 100 : 0;
  const avgDailyImb = activeDays > 0 ? imbalanceM3 / activeDays : imbalanceM3;

  return {
    activeDays,
    shiftsCount: shifts.length,
    soldM3,
    avgDailySoldM3: activeDays > 0 ? soldM3 / activeDays : 0,
    gasInM3,
    elecKwh,
    vehicles,
    avgFillM3: vehicles > 0 ? soldM3 / vehicles : 0,
    ureKwhPerM3: soldM3 > 0 ? elecKwh / soldM3 : 0,
    productivityM3PerH: kuTotalHours > 0 ? soldM3 / kuTotalHours : 0,
    imbalanceM3,
    imbalancePct,
    imbalanceSignal: avgDailyImb <= imbalanceGreenMaxM3 ? 'green' : 'red',
    redImbalanceDays,
    ku1Min,
    ku2Min,
    ku3Min,
    kuTotalMin,
    cashM3,
    bankM3,
    fuelCardM3,
    statementM3,
    daySoldM3,
    nightSoldM3,
    dayVehicles,
    nightVehicles,
    dayShiftsCount,
    nightShiftsCount,
  };
}

function calcDelta(curr: number, prev: number | null, hasPrev: boolean): MetricDelta {
  if (!hasPrev || prev === null) {
    return { abs: 0, pct: null, hasPrev: false };
  }
  const abs = curr - prev;
  const pct = Math.abs(prev) > 1e-6 ? ((curr - prev) / Math.abs(prev)) * 100 : null;
  return { abs, pct, hasPrev: true };
}

function computeMovingAverage(values: number[], windowSize: number): (number | null)[] {
  if (values.length < 3 || windowSize <= 1) {
    return values.map(() => null);
  }
  return values.map((_, idx) => {
    const start = Math.max(0, idx - windowSize + 1);
    let sum = 0;
    let count = 0;
    for (let i = start; i <= idx; i++) {
      if (values[i] > 0) {
        sum += values[i];
        count++;
      }
    }
    return count > 0 ? sum / count : null;
  });
}

function buildWeekdayStats(
  currDayBuckets: RawBucket[],
  prevDayBuckets: RawBucket[] | null
): WeekdayStat[] {
  const currAcc = Array.from({ length: 7 }, () => ({
    days: 0,
    sold: 0,
    vehicles: 0,
    elec: 0,
  }));
  for (const b of currDayBuckets) {
    const dow = getWeekdayMonFirst(b.isoDate);
    currAcc[dow].days++;
    currAcc[dow].sold += b.soldM3;
    currAcc[dow].vehicles += b.vehicles;
    currAcc[dow].elec += b.elecKwh;
  }

  const prevAcc = prevDayBuckets
    ? Array.from({ length: 7 }, () => ({ days: 0, sold: 0 }))
    : null;
  if (prevDayBuckets && prevAcc) {
    for (const b of prevDayBuckets) {
      const dow = getWeekdayMonFirst(b.isoDate);
      prevAcc[dow].days++;
      prevAcc[dow].sold += b.soldM3;
    }
  }

  return currAcc.map((a, idx) => ({
    dayIndex: idx,
    label: WEEKDAY_LABELS_MON_FIRST[idx],
    daysCount: a.days,
    avgSoldM3: a.days > 0 ? Math.round(a.sold / a.days) : 0,
    avgVehicles: a.days > 0 ? Math.round(a.vehicles / a.days) : 0,
    avgUre: a.sold > 0 ? Number((a.elec / a.sold).toFixed(3)) : 0,
    compAvgSoldM3:
      prevAcc && prevAcc[idx].days > 0
        ? Math.round(prevAcc[idx].sold / prevAcc[idx].days)
        : null,
  }));
}

export function buildAnalyticsDataset(params: {
  computedRows: ComputedEquipmentRow[];
  currentRange: DateRange;
  compareMode: CompareMode;
  customCompareRange: DateRange;
  shiftFilter: ShiftFilterMode;
  granularity: ChartGranularity;
  imbalanceGreenMaxM3: number;
}): AnalyticsDataset {
  const {
    computedRows,
    currentRange,
    compareMode,
    customCompareRange,
    shiftFilter,
    granularity,
    imbalanceGreenMaxM3,
  } = params;

  const allShifts = computedRows.filter(
    (r): r is ComputedShiftRow => r.rowType === 'shift' && isShiftPopulated(r)
  );

  const currShifts = allShifts.filter(
    (s) =>
      s.isoDate >= currentRange.startIso &&
      s.isoDate <= currentRange.endIso &&
      matchesShiftFilter(s.entry.shiftKind, shiftFilter)
  );

  const compareRange = resolveCompareRange(currentRange, compareMode, customCompareRange);
  const prevShifts = compareRange
    ? allShifts.filter(
        (s) =>
          s.isoDate >= compareRange.startIso &&
          s.isoDate <= compareRange.endIso &&
          matchesShiftFilter(s.entry.shiftKind, shiftFilter)
      )
    : [];

  const hasPrevData = Boolean(compareRange && prevShifts.length > 0);

  const spanDays = Math.max(0, diffDaysIso(currentRange.startIso, currentRange.endIso)) + 1;
  const singleDayMode = spanDays === 1;

  let effectiveGranularity: 'shift' | 'day' | 'week';
  if (granularity !== 'auto') {
    effectiveGranularity = granularity;
  } else if (singleDayMode) {
    effectiveGranularity = 'shift';
  } else if (spanDays > 65) {
    effectiveGranularity = 'week';
  } else {
    effectiveGranularity = 'day';
  }

  const currBuckets = aggregateShiftsIntoBuckets(currShifts, effectiveGranularity, singleDayMode);
  const prevBuckets = hasPrevData
    ? aggregateShiftsIntoBuckets(prevShifts, effectiveGranularity, singleDayMode)
    : [];

  // Daily buckets (always day-level for highlights & weekday stats)
  const currDayBuckets =
    effectiveGranularity === 'day'
      ? currBuckets
      : aggregateShiftsIntoBuckets(currShifts, 'day', false);
  const prevDayBuckets = hasPrevData
    ? effectiveGranularity === 'day'
      ? prevBuckets
      : aggregateShiftsIntoBuckets(prevShifts, 'day', false)
    : null;

  const currentSummary = summarizeShifts(currShifts, imbalanceGreenMaxM3);
  const prevSummary = hasPrevData ? summarizeShifts(prevShifts, imbalanceGreenMaxM3) : null;

  const soldSeries = currBuckets.map((b) => b.soldM3);
  const ureSeries = currBuckets.map((b) => (b.soldM3 > 0 ? b.elecKwh / b.soldM3 : 0));
  const maWindow =
    effectiveGranularity === 'day'
      ? currBuckets.length >= 14
        ? 7
        : currBuckets.length >= 5
          ? 3
          : 1
      : 1;

  const soldMA = computeMovingAverage(soldSeries, maWindow);
  const ureMA = computeMovingAverage(ureSeries, maWindow);

  const points: AnalyticsPoint[] = currBuckets.map((b, idx) => {
    const imbM3 = b.gasInM3 - b.soldM3;
    const imbPct = b.soldM3 > 0 ? (imbM3 / b.soldM3) * 100 : 0;
    const kuTotalMin = b.ku1Min + b.ku2Min + b.ku3Min;
    const kuTotalH = kuTotalMin / 60;
    const prod = kuTotalH > 0 ? b.soldM3 / kuTotalH : 0;
    const ure = b.soldM3 > 0 ? b.elecKwh / b.soldM3 : 0;

    // Match comparison bucket: in 1-day shift mode match by shiftKind; otherwise by index
    let compBucket: RawBucket | undefined;
    if (hasPrevData) {
      if (singleDayMode && effectiveGranularity === 'shift' && b.shiftKind) {
        compBucket = prevBuckets.find((pb) => pb.shiftKind === b.shiftKind);
      } else {
        compBucket = prevBuckets[idx];
      }
    }

    const compImbM3 = compBucket ? compBucket.gasInM3 - compBucket.soldM3 : null;
    const compImbPct =
      compBucket && compBucket.soldM3 > 0 && compImbM3 !== null
        ? Number(((compImbM3 / compBucket.soldM3) * 100).toFixed(1))
        : null;
    const compKuH = compBucket
      ? (compBucket.ku1Min + compBucket.ku2Min + compBucket.ku3Min) / 60
      : 0;

    const thresholdForBucket =
      effectiveGranularity === 'week' ? imbalanceGreenMaxM3 * 7 : imbalanceGreenMaxM3;

    return {
      key: b.key,
      label: b.label,
      fullLabel: b.fullLabel,
      isoDate: b.isoDate,
      soldM3: Math.round(b.soldM3),
      soldTrendM3: soldMA[idx] !== null ? Math.round(soldMA[idx]!) : null,
      gasInM3: Math.round(b.gasInM3),
      elecKwh: Math.round(b.elecKwh),
      ure: Number(ure.toFixed(3)),
      ureTrend: ureMA[idx] !== null ? Number(ureMA[idx]!.toFixed(3)) : null,
      imbalanceM3: Math.round(imbM3),
      imbalancePct: Number(imbPct.toFixed(1)),
      imbalanceSignal: imbM3 <= thresholdForBucket ? 'green' : 'red',
      productivityM3PerH: Math.round(prod),
      vehicles: b.vehicles,
      avgFillM3: b.vehicles > 0 ? Number((b.soldM3 / b.vehicles).toFixed(1)) : 0,
      ku1H: Number((b.ku1Min / 60).toFixed(2)),
      ku2H: Number((b.ku2Min / 60).toFixed(2)),
      ku3H: Number((b.ku3Min / 60).toFixed(2)),
      kuTotalH: Number(kuTotalH.toFixed(2)),
      compLabel: compBucket ? compBucket.fullLabel : null,
      compSoldM3: compBucket ? Math.round(compBucket.soldM3) : null,
      compUre:
        compBucket && compBucket.soldM3 > 0
          ? Number((compBucket.elecKwh / compBucket.soldM3).toFixed(3))
          : null,
      compImbalanceM3: compImbM3 !== null ? Math.round(compImbM3) : null,
      compImbalancePct: compImbPct,
      compVehicles: compBucket ? compBucket.vehicles : null,
      compProductivityM3PerH:
        compBucket && compKuH > 0 ? Math.round(compBucket.soldM3 / compKuH) : null,
    };
  });

  // Payment breakdown
  const totalPay = currentSummary.soldM3;
  const makePayItem = (
    key: PaymentBreakdownItem['key'],
    label: string,
    currVal: number,
    prevVal: number | null,
    colorLight: string,
    colorDark: string
  ): PaymentBreakdownItem => ({
    key,
    label,
    soldM3: currVal,
    sharePct: totalPay > 0 ? (currVal / totalPay) * 100 : 0,
    prevSoldM3: prevVal,
    deltaPct:
      hasPrevData && prevVal !== null && prevVal > 0
        ? ((currVal - prevVal) / prevVal) * 100
        : null,
    colorLight,
    colorDark,
  });

  const payments: PaymentBreakdownItem[] = [
    makePayItem('cash', 'Наличные', currentSummary.cashM3, prevSummary?.cashM3 ?? null, '#E6C800', '#E6C800'),
    makePayItem('bank', 'Банк. карты', currentSummary.bankM3, prevSummary?.bankM3 ?? null, '#2E8B3C', '#46B958'),
    makePayItem('statement', 'Ведомость', currentSummary.statementM3, prevSummary?.statementM3 ?? null, '#2563EB', '#60A5FA'),
    makePayItem('fuelCard', 'Топливные карты', currentSummary.fuelCardM3, prevSummary?.fuelCardM3 ?? null, '#64748B', '#94A3B8'),
  ];

  // Highlights
  let peakDay: PeriodHighlights['peakDay'] = null;
  let minDay: PeriodHighlights['minDay'] = null;
  let worstImbalanceDay: PeriodHighlights['worstImbalanceDay'] = null;

  for (const d of currDayBuckets) {
    if (d.soldM3 > 0) {
      if (!peakDay || d.soldM3 > peakDay.soldM3) {
        peakDay = { dateRu: isoToRuDate(d.isoDate), soldM3: Math.round(d.soldM3) };
      }
      if (!minDay || d.soldM3 < minDay.soldM3) {
        minDay = { dateRu: isoToRuDate(d.isoDate), soldM3: Math.round(d.soldM3) };
      }
      const imb = d.gasInM3 - d.soldM3;
      const pct = (imb / d.soldM3) * 100;
      if (!worstImbalanceDay || imb > worstImbalanceDay.imbalanceM3) {
        worstImbalanceDay = {
          dateRu: isoToRuDate(d.isoDate),
          imbalanceM3: Math.round(imb),
          imbalancePct: Number(pct.toFixed(1)),
        };
      }
    }
  }

  const kuShares = [
    { name: 'СКУ-1', min: currentSummary.ku1Min },
    { name: 'СКУ-2', min: currentSummary.ku2Min },
    { name: 'СКУ-3', min: currentSummary.ku3Min },
  ].map((k) => ({
    name: k.name,
    sharePct: currentSummary.kuTotalMin > 0 ? (k.min / currentSummary.kuTotalMin) * 100 : 0,
    hours: k.min / 60,
  }));
  const sortedKu = [...kuShares].sort((a, b) => b.sharePct - a.sharePct);
  const maxKuShare = currentSummary.kuTotalMin > 0 ? sortedKu[0] : null;
  const kuSpreadPct =
    currentSummary.kuTotalMin > 0
      ? sortedKu[0].sharePct - sortedKu[sortedKu.length - 1].sharePct
      : 0;

  return {
    effectiveGranularity,
    currentRange,
    compareRange,
    current: currentSummary,
    previous: prevSummary,
    points,
    weekdays: buildWeekdayStats(currDayBuckets, prevDayBuckets),
    payments,
    highlights: {
      peakDay,
      minDay,
      worstImbalanceDay,
      maxKuShare,
      kuSpreadPct,
    },
    deltas: {
      soldM3: calcDelta(currentSummary.soldM3, prevSummary?.soldM3 ?? null, hasPrevData),
      avgDailySoldM3: calcDelta(
        currentSummary.avgDailySoldM3,
        prevSummary?.avgDailySoldM3 ?? null,
        hasPrevData
      ),
      vehicles: calcDelta(currentSummary.vehicles, prevSummary?.vehicles ?? null, hasPrevData),
      avgFillM3: calcDelta(currentSummary.avgFillM3, prevSummary?.avgFillM3 ?? null, hasPrevData),
      elecKwh: calcDelta(currentSummary.elecKwh, prevSummary?.elecKwh ?? null, hasPrevData),
      ureKwhPerM3: calcDelta(
        currentSummary.ureKwhPerM3,
        prevSummary?.ureKwhPerM3 ?? null,
        hasPrevData
      ),
      imbalanceM3: calcDelta(
        currentSummary.imbalanceM3,
        prevSummary?.imbalanceM3 ?? null,
        hasPrevData
      ),
      imbalancePct: calcDelta(
        currentSummary.imbalancePct,
        prevSummary?.imbalancePct ?? null,
        hasPrevData
      ),
      productivityM3PerH: calcDelta(
        currentSummary.productivityM3PerH,
        prevSummary?.productivityM3PerH ?? null,
        hasPrevData
      ),
      kuTotalHours: calcDelta(
        currentSummary.kuTotalMin / 60,
        prevSummary ? prevSummary.kuTotalMin / 60 : null,
        hasPrevData
      ),
    },
  };
}

// ============================================================================
// Operational Diagnostics & Single-Shift Debrief Engine
// ============================================================================

export type DiagnosticMetricTarget = 'realization' | 'imbalance' | 'ure' | 'ku' | 'traffic';

export interface DiagnosticItem {
  id: string;
  severity: 'issue' | 'warn' | 'good';
  title: string;
  detail: string;
  metricTag: DiagnosticMetricTarget;
  targetShiftId?: string;
}

export interface PeriodDiagnostics {
  overallStatus: 'ok' | 'warn' | 'alert';
  headline: string;
  subline: string;
  issues: DiagnosticItem[];
  improvements: DiagnosticItem[];
  warningShiftsCount: number;
}

export interface ShiftBaselineComparison {
  sampleSize: number;
  label: string; // e.g. "ср. дневная (14 см.)"
  avgSoldM3: number;
  avgVehicles: number;
  avgFillM3: number;
  avgUre: number;
  avgImbalanceM3: number;
  avgImbalancePct: number;
  avgKuHours: number;
  avgProductivityM3PerH: number;
}

export interface ShiftDebrief {
  shift: ComputedShiftRow;
  shiftIndex: number;
  totalShifts: number;
  prevShiftId: string | null;
  nextShiftId: string | null;
  isLatest: boolean;
  verdict: 'ok' | 'warn' | 'alert';
  verdictTitle: string;
  verdictSummary: string;
  baseline: ShiftBaselineComparison | null;
  deltas: {
    soldPct: number | null;
    vehiclesPct: number | null;
    urePct: number | null;
    ureAbs: number | null;
    imbalanceAbsM3: number | null;
    productivityPct: number | null;
  };
  kuShares: {
    name: string;
    hours: number;
    sharePct: number;
    colorLight: string;
    colorDark: string;
  }[];
  kuTotalHours: number;
  kuSpreadPct: number;
  payments: {
    key: 'cash' | 'bank' | 'statement' | 'fuelCard';
    label: string;
    soldM3: number;
    sharePct: number;
    colorLight: string;
    colorDark: string;
  }[];
  goodPoints: DiagnosticItem[];
  attentionPoints: DiagnosticItem[];
  nearbyShifts: ComputedShiftRow[];
}

function fmtIntSpaced(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return Math.round(n).toLocaleString('ru-RU');
}

function fmtSignedIntSpaced(n: number): string {
  const rounded = Math.round(n);
  return `${rounded > 0 ? '+' : ''}${rounded.toLocaleString('ru-RU')}`;
}

function fmtNumRu(n: number, decimals = 1): string {
  if (!Number.isFinite(n)) return '0';
  return n.toFixed(decimals).replace('.', ',');
}

function fmtSignedPctRu(n: number, decimals = 1): string {
  return `${n > 0 ? '+' : ''}${n.toFixed(decimals).replace('.', ',')}%`;
}

export function getPopulatedShifts(computedRows: ComputedEquipmentRow[]): ComputedShiftRow[] {
  return computedRows.filter(
    (r): r is ComputedShiftRow => r.rowType === 'shift' && isShiftPopulated(r)
  );
}

export function buildPeriodDiagnostics(
  dataset: AnalyticsDataset,
  shiftsInPeriod: ComputedShiftRow[],
  imbalanceGreenMaxM3: number
): PeriodDiagnostics {
  const issues: DiagnosticItem[] = [];
  const improvements: DiagnosticItem[] = [];
  const { current, previous, deltas, highlights } = dataset;
  const hasPrev = Boolean(previous);

  // 1. Gas imbalance checks
  const worstDay = highlights.worstImbalanceDay;
  if (current.redImbalanceDays > 0) {
    const severe = current.imbalanceSignal === 'red' || current.redImbalanceDays >= Math.ceil(current.activeDays * 0.4);
    issues.push({
      id: 'imbalance-red-days',
      severity: severe ? 'issue' : 'warn',
      title: `Расбаланс выше порога: ${current.redImbalanceDays} из ${current.activeDays} сут.`,
      detail: worstDay
        ? `Максимум ${worstDay.dateRu}: ${fmtSignedIntSpaced(worstDay.imbalanceM3)} м³ (${fmtNumRu(worstDay.imbalancePct, 1)}%), норма ≤ ${fmtIntSpaced(imbalanceGreenMaxM3)} м³.`
        : `Среднесуточный расбаланс превышает порог ${fmtIntSpaced(imbalanceGreenMaxM3)} м³.`,
      metricTag: 'imbalance',
    });
  } else if (current.activeDays > 0) {
    improvements.push({
      id: 'imbalance-all-green',
      severity: 'good',
      title: 'Расбаланс стабильно в норме',
      detail: `Все ${current.activeDays} сут. в зелёной зоне (${fmtNumRu(current.imbalancePct, 1)}%, ${fmtSignedIntSpaced(current.imbalanceM3)} м³).`,
      metricTag: 'imbalance',
    });
  }

  // 2. URE (specific electricity consumption — lower is better)
  if (hasPrev && deltas.ureKwhPerM3.hasPrev && deltas.ureKwhPerM3.pct !== null && current.ureKwhPerM3 > 0) {
    if (deltas.ureKwhPerM3.pct >= 3) {
      issues.push({
        id: 'ure-worse',
        severity: deltas.ureKwhPerM3.pct >= 7 ? 'issue' : 'warn',
        title: `Вырос расход энергии (УРЭ ${fmtSignedPctRu(deltas.ureKwhPerM3.pct, 1)})`,
        detail: `${fmtNumRu(current.ureKwhPerM3, 3)} против ${fmtNumRu(previous!.ureKwhPerM3, 3)} кВт·ч/м³ в прошлом периоде.`,
        metricTag: 'ure',
      });
    } else if (deltas.ureKwhPerM3.pct <= -2) {
      improvements.push({
        id: 'ure-better',
        severity: 'good',
        title: `Станция стала экономичнее (УРЭ ${fmtSignedPctRu(deltas.ureKwhPerM3.pct, 1)})`,
        detail: `${fmtNumRu(current.ureKwhPerM3, 3)} против ${fmtNumRu(previous!.ureKwhPerM3, 3)} кВт·ч/м³ ранее.`,
        metricTag: 'ure',
      });
    }
  }

  // 3. Realization dynamics
  if (hasPrev && deltas.soldM3.hasPrev && deltas.soldM3.pct !== null) {
    if (deltas.soldM3.pct <= -7) {
      issues.push({
        id: 'sold-drop',
        severity: deltas.soldM3.pct <= -15 ? 'issue' : 'warn',
        title: `Снизилась реализация газа (${fmtSignedPctRu(deltas.soldM3.pct, 1)})`,
        detail: `${fmtSignedIntSpaced(deltas.soldM3.abs)} м³ к прошлому периоду (${fmtIntSpaced(current.avgDailySoldM3)} м³/сут).`,
        metricTag: 'realization',
      });
    } else if (deltas.soldM3.pct >= 3) {
      improvements.push({
        id: 'sold-growth',
        severity: 'good',
        title: `Выросла реализация газа (${fmtSignedPctRu(deltas.soldM3.pct, 1)})`,
        detail: `+${fmtIntSpaced(deltas.soldM3.abs)} м³ к прошлому периоду (в среднем ${fmtIntSpaced(current.avgDailySoldM3)} м³/сут).`,
        metricTag: 'realization',
      });
    }
  }

  // 4. Compressor load balance (СКУ 1–3)
  if (highlights.maxKuShare && current.kuTotalMin > 0) {
    if (highlights.kuSpreadPct > 18) {
      issues.push({
        id: 'ku-skew',
        severity: highlights.kuSpreadPct > 30 ? 'issue' : 'warn',
        title: `Неравномерная нагрузка СКУ (разброс ${Math.round(highlights.kuSpreadPct)}%)`,
        detail: `${highlights.maxKuShare.name} взял ${Math.round(highlights.maxKuShare.sharePct)}% наработки (${fmtNumRu(highlights.maxKuShare.hours, 1)} ч) — стоит чередовать компрессоры.`,
        metricTag: 'ku',
      });
    } else if (current.activeDays >= 2) {
      improvements.push({
        id: 'ku-balanced',
        severity: 'good',
        title: 'Ровная нагрузка компрессоров СКУ 1–3',
        detail: `Разброс по наработке всего ${Math.round(highlights.kuSpreadPct)}% — износ распределён равномерно.`,
        metricTag: 'ku',
      });
    }
  }

  // 5. Journal data warnings inside selected period
  const warningShifts = shiftsInPeriod.filter((s) => s.warnings.length > 0);
  if (warningShifts.length > 0) {
    const latestWarnShift = warningShifts[warningShifts.length - 1];
    issues.push({
      id: 'journal-warnings',
      severity: 'warn',
      title: `Есть предупреждения счётчиков в ${warningShifts.length} см.`,
      detail: `Последнее: ${latestWarnShift.dateRu} (${latestWarnShift.shiftLabel}) — ${latestWarnShift.warnings[0].message}.`,
      metricTag: 'realization',
      targetShiftId: latestWarnShift.id,
    });
  }

  // 6. Traffic / Vehicles growth if improvements still light
  if (
    improvements.length < 3 &&
    hasPrev &&
    deltas.vehicles.hasPrev &&
    deltas.vehicles.pct !== null &&
    deltas.vehicles.pct >= 4
  ) {
    improvements.push({
      id: 'vehicles-growth',
      severity: 'good',
      title: `Вырос поток машин (${fmtSignedPctRu(deltas.vehicles.pct, 1)})`,
      detail: `${fmtIntSpaced(current.vehicles)} авто за период, средний чек ${fmtNumRu(current.avgFillM3, 1)} м³.`,
      metricTag: 'traffic',
    });
  }

  // 7. Peak day context if improvements are empty (e.g. no comparison period)
  if (improvements.length === 0 && highlights.peakDay && current.activeDays > 1) {
    improvements.push({
      id: 'peak-day',
      severity: 'good',
      title: `Лучший день периода — ${highlights.peakDay.dateRu}`,
      detail: `Реализовано ${fmtIntSpaced(highlights.peakDay.soldM3)} м³ (в среднем за период ${fmtIntSpaced(current.avgDailySoldM3)} м³/сут).`,
      metricTag: 'realization',
    });
  }

  const hasCritical = issues.some((i) => i.severity === 'issue');
  const overallStatus: 'ok' | 'warn' | 'alert' = hasCritical
    ? 'alert'
    : issues.length > 0
      ? 'warn'
      : 'ok';

  let headline = 'Станция работает стабильно, отклонений нет';
  if (overallStatus === 'alert') {
    headline =
      issues.length === 1
        ? `Требует внимания: ${issues[0].title.toLowerCase()}`
        : `Требуют внимания ${issues.length} показателя за период`;
  } else if (overallStatus === 'warn') {
    headline =
      issues.length === 1
        ? `Есть 1 замечание за период`
        : `Есть ${issues.length} замечания для проверки`;
  }

  const sublineParts: string[] = [
    `${current.activeDays} сут. · ${current.shiftsCount} см.`,
  ];
  if (dataset.compareRange && hasPrev) {
    sublineParts.push(`сравнение с ${formatRangeLabelRu(dataset.compareRange)}`);
  }

  return {
    overallStatus,
    headline,
    subline: sublineParts.join(' · '),
    issues: issues.slice(0, 4),
    improvements: improvements.slice(0, 4),
    warningShiftsCount: warningShifts.length,
  };
}

export function buildShiftDebrief(
  allPopulatedShifts: ComputedShiftRow[],
  targetShiftId: string | null,
  imbalanceGreenMaxM3: number
): ShiftDebrief | null {
  if (allPopulatedShifts.length === 0) return null;

  let idx = targetShiftId
    ? allPopulatedShifts.findIndex((s) => s.id === targetShiftId)
    : allPopulatedShifts.length - 1;
  if (idx < 0) idx = allPopulatedShifts.length - 1;

  const shift = allPopulatedShifts[idx];
  const prevShiftId = idx > 0 ? allPopulatedShifts[idx - 1].id : null;
  const nextShiftId = idx < allPopulatedShifts.length - 1 ? allPopulatedShifts[idx + 1].id : null;

  // Comparable shifts of the SAME type (day vs day, night vs night) prior to this shift (up to last 14)
  const isDay = shift.entry.shiftKind === 'day';
  const sameKindPrior = allPopulatedShifts
    .slice(0, idx)
    .filter((s) => (isDay ? s.entry.shiftKind === 'day' : s.entry.shiftKind !== 'day'))
    .slice(-14);

  // Fallback to all other same-kind shifts if target is the earliest one
  const sameKindPool =
    sameKindPrior.length >= 2
      ? sameKindPrior
      : allPopulatedShifts
          .filter(
            (s) =>
              s.id !== shift.id &&
              (isDay ? s.entry.shiftKind === 'day' : s.entry.shiftKind !== 'day')
          )
          .slice(-14);

  let baseline: ShiftBaselineComparison | null = null;
  if (sameKindPool.length > 0) {
    const n = sameKindPool.length;
    const sumSold = sameKindPool.reduce((a, s) => a + s.soldTotalM3, 0);
    const sumVehicles = sameKindPool.reduce((a, s) => a + (s.entry.vehiclesCount ?? 0), 0);
    const sumElec = sameKindPool.reduce((a, s) => a + s.elecConsumedKwh, 0);
    const sumGasIn = sameKindPool.reduce((a, s) => a + s.gasInShiftM3, 0);
    const sumKuMin = sameKindPool.reduce((a, s) => a + (s.kuTotalShiftMin ?? 0), 0);
    const sumImb = sumGasIn - sumSold;
    const sumKuH = sumKuMin / 60;

    baseline = {
      sampleSize: n,
      label: isDay ? `ср. дневная (${n} см.)` : `ср. ночная (${n} см.)`,
      avgSoldM3: sumSold / n,
      avgVehicles: sumVehicles / n,
      avgFillM3: sumVehicles > 0 ? sumSold / sumVehicles : 0,
      avgUre: sumSold > 0 ? sumElec / sumSold : 0,
      avgImbalanceM3: sumImb / n,
      avgImbalancePct: sumSold > 0 ? (sumImb / sumSold) * 100 : 0,
      avgKuHours: sumKuH / n,
      avgProductivityM3PerH: sumKuH > 0 ? sumSold / sumKuH : 0,
    };
  }

  const shiftVehicles = shift.entry.vehiclesCount ?? 0;
  const shiftImbPct = shift.imbalancePct * 100;
  const ku1H = (shift.ku1DeltaMin ?? 0) / 60;
  const ku2H = (shift.ku2DeltaMin ?? 0) / 60;
  const ku3H = (shift.ku3DeltaMin ?? 0) / 60;
  const kuTotalHours = (shift.kuTotalShiftMin ?? 0) / 60;

  const kuSharesRaw = [
    { name: 'СКУ-1', hours: ku1H, colorLight: '#3A414B', colorDark: '#8B95A5' },
    { name: 'СКУ-2', hours: ku2H, colorLight: '#2E8B3C', colorDark: '#46B958' },
    { name: 'СКУ-3', hours: ku3H, colorLight: '#E6C800', colorDark: '#E6C800' },
  ].map((k) => ({
    ...k,
    sharePct: kuTotalHours > 0 ? (k.hours / kuTotalHours) * 100 : 0,
  }));

  const sortedKu = [...kuSharesRaw].sort((a, b) => b.sharePct - a.sharePct);
  const kuSpreadPct =
    kuTotalHours > 0 ? sortedKu[0].sharePct - sortedKu[sortedKu.length - 1].sharePct : 0;

  const totalPay = shift.soldTotalM3;
  const payments = [
    {
      key: 'cash' as const,
      label: 'Наличные',
      soldM3: shift.entry.soldCashM3 ?? 0,
      colorLight: '#E6C800',
      colorDark: '#E6C800',
    },
    {
      key: 'bank' as const,
      label: 'Банк. карты',
      soldM3: shift.entry.soldBankM3 ?? 0,
      colorLight: '#2E8B3C',
      colorDark: '#46B958',
    },
    {
      key: 'statement' as const,
      label: 'Ведомость',
      soldM3: shift.entry.soldStatementM3 ?? 0,
      colorLight: '#2563EB',
      colorDark: '#60A5FA',
    },
    {
      key: 'fuelCard' as const,
      label: 'Топливные карты',
      soldM3: shift.entry.soldFuelCardM3 ?? 0,
      colorLight: '#64748B',
      colorDark: '#94A3B8',
    },
  ].map((p) => ({
    ...p,
    sharePct: totalPay > 0 ? (p.soldM3 / totalPay) * 100 : 0,
  }));

  const pctDiff = (curr: number, base: number | undefined): number | null =>
    base !== undefined && base > 1e-6 ? ((curr - base) / base) * 100 : null;

  const soldPct = pctDiff(shift.soldTotalM3, baseline?.avgSoldM3);
  const vehiclesPct = pctDiff(shiftVehicles, baseline?.avgVehicles);
  const urePct =
    shift.ureKwhPerM3 > 0 && baseline && baseline.avgUre > 0
      ? ((shift.ureKwhPerM3 - baseline.avgUre) / baseline.avgUre) * 100
      : null;
  const ureAbs =
    shift.ureKwhPerM3 > 0 && baseline && baseline.avgUre > 0
      ? shift.ureKwhPerM3 - baseline.avgUre
      : null;
  const imbalanceAbsM3 = baseline ? shift.imbalanceM3 - baseline.avgImbalanceM3 : null;
  const productivityPct = pctDiff(shift.productivityM3PerH, baseline?.avgProductivityM3PerH);

  const goodPoints: DiagnosticItem[] = [];
  const attentionPoints: DiagnosticItem[] = [];

  // Imbalance check
  if (shift.gasInShiftM3 > 0 || shift.soldTotalM3 > 0) {
    if (shift.imbalanceSignal === 'green') {
      goodPoints.push({
        id: 'shift-imb-ok',
        severity: 'good',
        title: `Расбаланс в зелёной зоне (${fmtNumRu(shiftImbPct, 1)}%)`,
        detail: `${fmtSignedIntSpaced(shift.imbalanceM3)} м³ при пороге нормы ≤ ${fmtIntSpaced(imbalanceGreenMaxM3)} м³.`,
        metricTag: 'imbalance',
      });
    } else {
      attentionPoints.push({
        id: 'shift-imb-bad',
        severity: 'issue',
        title: `Расбаланс вышел из нормы (${fmtSignedIntSpaced(shift.imbalanceM3)} м³)`,
        detail: `${fmtNumRu(shiftImbPct, 1)}% — выше порога ${fmtIntSpaced(imbalanceGreenMaxM3)} м³. Проверьте УЗГ и плотность.`,
        metricTag: 'imbalance',
      });
    }
  }

  // Realization vs typical shift
  if (soldPct !== null && baseline) {
    if (soldPct >= 3) {
      goodPoints.push({
        id: 'shift-sold-high',
        severity: 'good',
        title: `Реализация выше средней на ${fmtSignedPctRu(soldPct, 1)}`,
        detail: `${fmtIntSpaced(shift.soldTotalM3)} м³ против обычных ${fmtIntSpaced(baseline.avgSoldM3)} м³ (${baseline.label}).`,
        metricTag: 'realization',
      });
    } else if (soldPct <= -10) {
      attentionPoints.push({
        id: 'shift-sold-low',
        severity: 'warn',
        title: `Реализация ниже средней на ${fmtSignedPctRu(soldPct, 1)}`,
        detail: `${fmtIntSpaced(shift.soldTotalM3)} м³ против обычных ${fmtIntSpaced(baseline.avgSoldM3)} м³.`,
        metricTag: 'realization',
      });
    } else {
      goodPoints.push({
        id: 'shift-sold-steady',
        severity: 'good',
        title: 'Реализация на привычном уровне',
        detail: `${fmtIntSpaced(shift.soldTotalM3)} м³ (средняя: ${fmtIntSpaced(baseline.avgSoldM3)} м³).`,
        metricTag: 'realization',
      });
    }
  }

  // URE vs typical shift
  if (urePct !== null && baseline) {
    if (urePct <= -2) {
      goodPoints.push({
        id: 'shift-ure-good',
        severity: 'good',
        title: `Экономичный расход электроэнергии (${fmtSignedPctRu(urePct, 1)})`,
        detail: `УРЭ ${fmtNumRu(shift.ureKwhPerM3, 3)} против ср. ${fmtNumRu(baseline.avgUre, 3)} кВт·ч/м³.`,
        metricTag: 'ure',
      });
    } else if (urePct >= 5) {
      attentionPoints.push({
        id: 'shift-ure-bad',
        severity: urePct >= 10 ? 'issue' : 'warn',
        title: `Повышенный УРЭ (${fmtSignedPctRu(urePct, 1)} к норме)`,
        detail: `${fmtNumRu(shift.ureKwhPerM3, 3)} против обычных ${fmtNumRu(baseline.avgUre, 3)} кВт·ч/м³.`,
        metricTag: 'ure',
      });
    }
  }

  // Compressor distribution on this shift
  if (kuTotalHours > 0) {
    const activeKus = kuSharesRaw.filter((k) => k.hours > 0.05);
    if (activeKus.length === 1 && kuTotalHours >= 4) {
      attentionPoints.push({
        id: 'shift-ku-single',
        severity: 'warn',
        title: `Вся нагрузка пришлась на ${activeKus[0].name}`,
        detail: `Отработал ${fmtNumRu(activeKus[0].hours, 1)} ч в одиночку — при следующей смене переключите на другие СКУ.`,
        metricTag: 'ku',
      });
    } else if (kuSpreadPct > 35 && activeKus.length >= 2) {
      attentionPoints.push({
        id: 'shift-ku-skew',
        severity: 'warn',
        title: `Перекос наработки на ${sortedKu[0].name} (${Math.round(sortedKu[0].sharePct)}%)`,
        detail: `СКУ-1: ${fmtNumRu(ku1H, 1)} ч · СКУ-2: ${fmtNumRu(ku2H, 1)} ч · СКУ-3: ${fmtNumRu(ku3H, 1)} ч.`,
        metricTag: 'ku',
      });
    } else {
      goodPoints.push({
        id: 'shift-ku-ok',
        severity: 'good',
        title: 'Сбалансированная работа СКУ',
        detail: `Суммарно ${fmtNumRu(kuTotalHours, 1)} ч (${fmtIntSpaced(shift.productivityM3PerH)} м³/ч).`,
        metricTag: 'ku',
      });
    }
  }

  // Missing readings or meter warnings from formulaEngine
  for (let wIdx = 0; wIdx < shift.warnings.length; wIdx++) {
    const w = shift.warnings[wIdx];
    attentionPoints.push({
      id: `shift-warn-${wIdx}`,
      severity: 'issue',
      title: 'Проверьте показание в журнале',
      detail: w.message,
      metricTag: 'realization',
    });
  }

  // Missing key fields notice
  const missingFields: string[] = [];
  if (!shift.entry.machinist.trim()) missingFields.push('машинист');
  if (!shift.entry.filler.trim()) missingFields.push('наполнитель');
  if (shift.gasInShiftM3 <= 0 && shift.soldTotalM3 > 0) missingFields.push('УЗГ');
  if (shift.elecConsumedKwh <= 0 && shift.soldTotalM3 > 0) missingFields.push('электросчётчик');
  if (missingFields.length > 0) {
    attentionPoints.push({
      id: 'shift-missing',
      severity: 'warn',
      title: `Не заполнены поля: ${missingFields.join(', ')}`,
      detail: 'Дополните строку в журнале показателей для точного расчёта баланса и УРЭ.',
      metricTag: 'realization',
    });
  }

  const hasIssue = attentionPoints.some((a) => a.severity === 'issue');
  const verdict: 'ok' | 'warn' | 'alert' = hasIssue
    ? 'alert'
    : attentionPoints.length > 0
      ? 'warn'
      : 'ok';

  const verdictTitle =
    verdict === 'ok'
      ? 'Смена прошла ровно, без отклонений'
      : verdict === 'warn'
        ? `Есть ${attentionPoints.length} ${attentionPoints.length === 1 ? 'замечание' : 'замечания'} по смене`
        : 'Есть отклонения, требующие внимания';

  const personnelText = [shift.entry.machinist, shift.entry.filler].filter(Boolean).join(' / ');
  const verdictSummary = personnelText
    ? `${shift.dateRu} · ${shift.shiftLabel} · ${personnelText}`
    : `${shift.dateRu} · ${shift.shiftLabel}`;

  // Nearby 8 shifts ending at or around this shift
  const startNearby = Math.max(0, idx - 7);
  const nearbyShifts = allPopulatedShifts.slice(startNearby, idx + 1);

  return {
    shift,
    shiftIndex: idx,
    totalShifts: allPopulatedShifts.length,
    prevShiftId,
    nextShiftId,
    isLatest: idx === allPopulatedShifts.length - 1,
    verdict,
    verdictTitle,
    verdictSummary,
    baseline,
    deltas: {
      soldPct,
      vehiclesPct,
      urePct,
      ureAbs,
      imbalanceAbsM3,
      productivityPct,
    },
    kuShares: kuSharesRaw,
    kuTotalHours,
    kuSpreadPct,
    payments,
    goodPoints: goodPoints.slice(0, 4),
    attentionPoints: attentionPoints.slice(0, 4),
    nearbyShifts,
  };
}

export interface MachinistKpiRow {
  name: string;
  shiftsCount: number;
  totalSoldM3: number;
  totalElecKwh: number;
  avgUre: number;
  kuTotalHours: number;
  kuSpreadPct: number;
  redImbalanceShifts: number;
  downtimesCount: number;
}

export interface FillerKpiRow {
  name: string;
  shiftsCount: number;
  totalSoldM3: number;
  totalVehicles: number;
  avgSoldPerShift: number;
  avgFillM3: number;
  cashSharePct: number;
}

export interface PersonnelLeaderboardData {
  machinists: MachinistKpiRow[];
  fillers: FillerKpiRow[];
  bestUre: number | null;
}

function surnameKey(name: string): string {
  return name.trim().toLowerCase().split(/\s+/)[0] || '';
}

export function computePersonnelLeaderboard(
  shifts: ComputedShiftRow[],
  downtimes: EquipmentDowntimeEntry[] = [],
  dateRange?: DateRange
): PersonnelLeaderboardData {
  const machMap = new Map<
    string,
    {
      name: string;
      shiftsCount: number;
      totalSoldM3: number;
      totalElecKwh: number;
      ku1Min: number;
      ku2Min: number;
      ku3Min: number;
      redImbalanceShifts: number;
    }
  >();

  const fillMap = new Map<
    string,
    {
      name: string;
      shiftsCount: number;
      totalSoldM3: number;
      totalVehicles: number;
      totalCashM3: number;
    }
  >();

  for (const s of shifts) {
    const mName = (s.entry.machinist || '').trim();
    if (mName) {
      const mKey = mName.toLowerCase();
      const cur = machMap.get(mKey) || {
        name: mName,
        shiftsCount: 0,
        totalSoldM3: 0,
        totalElecKwh: 0,
        ku1Min: 0,
        ku2Min: 0,
        ku3Min: 0,
        redImbalanceShifts: 0,
      };
      cur.shiftsCount += 1;
      cur.totalSoldM3 += s.soldTotalM3;
      cur.totalElecKwh += s.elecConsumedKwh;
      cur.ku1Min += s.ku1DeltaMin ?? 0;
      cur.ku2Min += s.ku2DeltaMin ?? 0;
      cur.ku3Min += s.ku3DeltaMin ?? 0;
      if (s.imbalanceSignal === 'red') cur.redImbalanceShifts += 1;
      machMap.set(mKey, cur);
    }

    const fName = (s.entry.filler || '').trim();
    if (fName) {
      const fKey = fName.toLowerCase();
      const cur = fillMap.get(fKey) || {
        name: fName,
        shiftsCount: 0,
        totalSoldM3: 0,
        totalVehicles: 0,
        totalCashM3: 0,
      };
      cur.shiftsCount += 1;
      cur.totalSoldM3 += s.soldTotalM3;
      cur.totalVehicles += s.entry.vehiclesCount ?? 0;
      cur.totalCashM3 += s.entry.soldCashM3 ?? 0;
      fillMap.set(fKey, cur);
    }
  }

  // Count downtimes per machinist surname within period
  const dtBySurname = new Map<string, number>();
  for (const d of downtimes) {
    const refIso = d.startIsoDate || d.endIsoDate || '';
    if (dateRange && refIso) {
      if (refIso < dateRange.startIso || refIso > dateRange.endIso) continue;
    }
    const sk = surnameKey(d.machinist || '');
    if (!sk) continue;
    dtBySurname.set(sk, (dtBySurname.get(sk) || 0) + 1);
  }

  const machinists: MachinistKpiRow[] = Array.from(machMap.values())
    .map((m) => {
      const kuTotalMin = m.ku1Min + m.ku2Min + m.ku3Min;
      const shares =
        kuTotalMin > 0
          ? [(m.ku1Min / kuTotalMin) * 100, (m.ku2Min / kuTotalMin) * 100, (m.ku3Min / kuTotalMin) * 100]
          : [0, 0, 0];
      const kuSpreadPct = kuTotalMin > 0 ? Math.round((Math.max(...shares) - Math.min(...shares)) * 10) / 10 : 0;
      const avgUre = m.totalSoldM3 > 0 ? Math.round((m.totalElecKwh / m.totalSoldM3) * 1000) / 1000 : 0;
      return {
        name: m.name,
        shiftsCount: m.shiftsCount,
        totalSoldM3: Math.round(m.totalSoldM3 * 10) / 10,
        totalElecKwh: Math.round(m.totalElecKwh),
        avgUre,
        kuTotalHours: Math.round((kuTotalMin / 60) * 10) / 10,
        kuSpreadPct,
        redImbalanceShifts: m.redImbalanceShifts,
        downtimesCount: dtBySurname.get(surnameKey(m.name)) || 0,
      };
    })
    .sort((a, b) => {
      if (b.shiftsCount !== a.shiftsCount) return b.shiftsCount - a.shiftsCount;
      return (a.avgUre || 99) - (b.avgUre || 99);
    });

  const fillers: FillerKpiRow[] = Array.from(fillMap.values())
    .map((f) => ({
      name: f.name,
      shiftsCount: f.shiftsCount,
      totalSoldM3: Math.round(f.totalSoldM3 * 10) / 10,
      totalVehicles: f.totalVehicles,
      avgSoldPerShift: f.shiftsCount > 0 ? Math.round((f.totalSoldM3 / f.shiftsCount) * 10) / 10 : 0,
      avgFillM3: f.totalVehicles > 0 ? Math.round((f.totalSoldM3 / f.totalVehicles) * 10) / 10 : 0,
      cashSharePct: f.totalSoldM3 > 0 ? Math.round((f.totalCashM3 / f.totalSoldM3) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.totalSoldM3 - a.totalSoldM3);

  const validUres = machinists.filter((m) => m.avgUre > 0).map((m) => m.avgUre);
  const bestUre = validUres.length > 0 ? Math.min(...validUres) : null;

  return { machinists, fillers, bestUre };
}


