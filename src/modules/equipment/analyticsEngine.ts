import { ComputedEquipmentRow, ComputedShiftRow, EquipmentShiftKind } from './types';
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
