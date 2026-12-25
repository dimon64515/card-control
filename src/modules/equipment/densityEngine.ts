import {
  ComputedEquipmentRow,
  ComputedShiftRow,
  DensityControlSettings,
  DensityMeasurementEntry,
  DensityTrafficLight,
  DispenserDensityChange,
  EquipmentBaseline,
  EquipmentDensityControlState,
  EquipmentShiftEntry,
  EquipmentShiftKind,
  ShelfRealizationConfig,
} from './types';
import { addDaysIso, isoToRuDate, shiftKindLabel, sortEntries } from './formulaEngine';

export const DEFAULT_DISPENSER_DENSITY = 0.675;

export const DEFAULT_DENSITY_CONTROL_SETTINGS: DensityControlSettings = {
  targetCoeff: 0.95,
  greenMinPct: -6.0,
  greenMaxPct: -4.0,
  yellowMarginPct: 1.5,
  minReliableVolumeM3: 500,
};

export function createDefaultDensityControlState(): EquipmentDensityControlState {
  return {
    settings: { ...DEFAULT_DENSITY_CONTROL_SETTINGS },
    currentDispenserDensity: DEFAULT_DISPENSER_DENSITY,
    dispenserHistory: [],
    measurements: [],
  };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export interface ComputedDensityMetrics {
  receivedM3: number | null;
  realDensity: number | null;
  realDensityRaw: number | null;
  imbalanceM3: number | null;
  lossPct: number | null;
  recommendedDensity: number | null;
  trafficLight: DensityTrafficLight;
  lowVolumeWarning: boolean;
}

export function classifyDensityTrafficLight(
  lossPct: number | null,
  settings: Pick<DensityControlSettings, 'greenMinPct' | 'greenMaxPct' | 'yellowMarginPct'>
): DensityTrafficLight {
  if (lossPct === null || !Number.isFinite(lossPct)) return 'neutral';
  const minG = Math.min(settings.greenMinPct, settings.greenMaxPct);
  const maxG = Math.max(settings.greenMinPct, settings.greenMaxPct);
  const margin = Math.max(0, settings.yellowMarginPct);
  if (lossPct >= minG && lossPct <= maxG) return 'green';
  if (lossPct >= minG - margin && lossPct <= maxG + margin) return 'yellow';
  return 'red';
}

export function computeDensityMetrics(
  input: {
    uzgStartM3: number | null;
    uzgEndM3: number | null;
    soldM3: number | null;
    dispenserDensity: number | null;
  },
  settings: {
    targetCoeff?: number | null;
    greenMinPct: number;
    greenMaxPct: number;
    yellowMarginPct: number;
    minReliableVolumeM3: number;
  },
  serverOverride?: {
    recommendedDensity?: number | null;
    trafficLight?: DensityTrafficLight;
  }
): ComputedDensityMetrics {
  const { uzgStartM3, uzgEndM3, soldM3, dispenserDensity } = input;
  const receivedM3 =
    uzgStartM3 !== null &&
    uzgEndM3 !== null &&
    Number.isFinite(uzgStartM3) &&
    Number.isFinite(uzgEndM3)
      ? round2(uzgEndM3 - uzgStartM3)
      : null;

  if (
    receivedM3 === null ||
    receivedM3 <= 0 ||
    soldM3 === null ||
    !Number.isFinite(soldM3) ||
    soldM3 <= 0 ||
    dispenserDensity === null ||
    !Number.isFinite(dispenserDensity) ||
    dispenserDensity <= 0
  ) {
    return {
      receivedM3,
      realDensity: null,
      realDensityRaw: null,
      imbalanceM3:
        receivedM3 !== null && soldM3 !== null && Number.isFinite(soldM3)
          ? round2(receivedM3 - soldM3)
          : null,
      lossPct: null,
      recommendedDensity: null,
      trafficLight: 'neutral',
      lowVolumeWarning: false,
    };
  }

  const realDensityRaw = (soldM3 * dispenserDensity) / receivedM3;
  const realDensity = round3(realDensityRaw);
  const imbalanceM3 = round2(receivedM3 - soldM3);
  const lossPct = round1((imbalanceM3 / soldM3) * 100);

  let recommendedDensity: number | null = null;
  if (typeof settings.targetCoeff === 'number' && Number.isFinite(settings.targetCoeff) && settings.targetCoeff > 0) {
    recommendedDensity = round3(realDensityRaw * settings.targetCoeff);
  } else if (
    serverOverride &&
    typeof serverOverride.recommendedDensity === 'number' &&
    Number.isFinite(serverOverride.recommendedDensity)
  ) {
    recommendedDensity = round3(serverOverride.recommendedDensity);
  }

  const trafficLight =
    serverOverride?.trafficLight ?? classifyDensityTrafficLight(lossPct, settings);
  const lowVolumeWarning = receivedM3 < Math.max(0, settings.minReliableVolumeM3);

  return {
    receivedM3,
    realDensity,
    realDensityRaw,
    imbalanceM3,
    lossPct,
    recommendedDensity,
    trafficLight,
    lowVolumeWarning,
  };
}

export interface ComputedDensityMeasurementRow {
  entry: DensityMeasurementEntry;
  metrics: ComputedDensityMetrics;
}

export function sortDensityMeasurements(
  items: DensityMeasurementEntry[]
): DensityMeasurementEntry[] {
  return [...items].sort((a, b) => {
    const ka = `${a.endIsoDate}T${a.endTime || '00:00'}`;
    const kb = `${b.endIsoDate}T${b.endTime || '00:00'}`;
    if (ka !== kb) return ka.localeCompare(kb);
    return (a.createdAt || '').localeCompare(b.createdAt || '');
  });
}

export function sortDispenserHistory(
  items: DispenserDensityChange[]
): DispenserDensityChange[] {
  return [...items].sort((a, b) => {
    const ka = `${a.isoDate}T${a.timeHHMM || '00:00'}`;
    const kb = `${b.isoDate}T${b.timeHHMM || '00:00'}`;
    if (ka !== kb) return ka.localeCompare(kb);
    return (a.createdAt || '').localeCompare(b.createdAt || '');
  });
}

export function resolveDispenserDensityAt(
  isoDate: string,
  timeHHMM: string,
  history: DispenserDensityChange[],
  fallbackDensity: number
): { density: number; matchedChange: DispenserDensityChange | null } {
  const sorted = sortDispenserHistory(history);
  if (sorted.length === 0) {
    return { density: fallbackDensity, matchedChange: null };
  }
  const targetKey = `${isoDate}T${timeHHMM || '00:00'}`;
  let matched: DispenserDensityChange | null = null;
  for (const item of sorted) {
    const key = `${item.isoDate}T${item.timeHHMM || '00:00'}`;
    if (key <= targetKey) {
      matched = item;
    } else {
      break;
    }
  }
  if (matched) {
    return { density: matched.density, matchedChange: matched };
  }
  return { density: fallbackDensity, matchedChange: null };
}

export function computeMeasurementRows(
  densityControl: EquipmentDensityControlState
): ComputedDensityMeasurementRow[] {
  const sorted = sortDensityMeasurements(densityControl.measurements);
  return sorted.map((entry) => ({
    entry,
    metrics: computeDensityMetrics(
      {
        uzgStartM3: entry.uzgStartM3,
        uzgEndM3: entry.uzgEndM3,
        soldM3: entry.soldM3,
        dispenserDensity: entry.dispenserDensity,
      },
      densityControl.settings,
      {
        recommendedDensity: entry.serverRecommendedDensity,
        trafficLight: entry.serverTrafficLight,
      }
    ),
  }));
}

export interface ComputedShiftDensityRow {
  shiftId: string;
  isoDate: string;
  dateRu: string;
  monthKey: string;
  shiftKind: EquipmentShiftKind;
  shiftLabel: string;
  shiftStartTime: string;
  machinist: string;
  uzgStartM3: number | null;
  uzgEndM3: number | null;
  soldM3: number;
  dispenserDensity: number;
  densitySource: 'history' | 'default';
  metrics: ComputedDensityMetrics;
}

export function getShiftStartTimeForKind(
  shiftKind: EquipmentShiftKind,
  shelfConfig: Pick<ShelfRealizationConfig, 'dayStartTime' | 'nightStartTime'>
): string {
  if (shiftKind === 'day') return shelfConfig.dayStartTime || '08:10';
  if (shiftKind === 'night') return shelfConfig.nightStartTime || '20:10';
  return '00:00';
}

export function computeShiftDensityRows(
  computedRows: ComputedEquipmentRow[],
  baseline: EquipmentBaseline | null,
  densityControl: EquipmentDensityControlState,
  shelfConfig: Pick<ShelfRealizationConfig, 'dayStartTime' | 'nightStartTime'>
): ComputedShiftDensityRow[] {
  const shiftRows = computedRows.filter(
    (r): r is ComputedShiftRow => r.rowType === 'shift'
  );
  const out: ComputedShiftDensityRow[] = [];
  let prevUzg: number | null = baseline?.prevUzgDirectM3 ?? null;
  const serverMap = densityControl.serverShiftComputed || {};

  for (const sr of shiftRows) {
    const uzgEndM3 = sr.entry.uzgDirectM3;
    const uzgStartM3 = prevUzg;
    if (uzgEndM3 !== null && uzgEndM3 > 0) {
      prevUzg = uzgEndM3;
    }

    if (sr.gasInShiftM3 <= 0 || sr.soldTotalM3 <= 0) continue;

    const effectiveUzgStart =
      uzgStartM3 !== null && uzgEndM3 !== null
        ? uzgStartM3
        : uzgEndM3 !== null
          ? round2(uzgEndM3 - sr.gasInShiftM3)
          : 0;
    const effectiveUzgEnd =
      uzgEndM3 !== null ? uzgEndM3 : sr.gasInShiftM3;

    const shiftStartTime = getShiftStartTimeForKind(sr.entry.shiftKind, shelfConfig);
    const resolved = resolveDispenserDensityAt(
      sr.isoDate,
      shiftStartTime,
      densityControl.dispenserHistory,
      densityControl.currentDispenserDensity
    );
    const serverOverride = serverMap[sr.id];

    const metrics = computeDensityMetrics(
      {
        uzgStartM3: effectiveUzgStart,
        uzgEndM3: effectiveUzgEnd,
        soldM3: sr.soldTotalM3,
        dispenserDensity: resolved.density,
      },
      densityControl.settings,
      serverOverride
    );

    out.push({
      shiftId: sr.id,
      isoDate: sr.isoDate,
      dateRu: sr.dateRu,
      monthKey: sr.monthKey,
      shiftKind: sr.entry.shiftKind,
      shiftLabel: sr.shiftLabel,
      shiftStartTime,
      machinist: sr.entry.machinist || '',
      uzgStartM3: uzgStartM3,
      uzgEndM3: uzgEndM3,
      soldM3: sr.soldTotalM3,
      dispenserDensity: resolved.density,
      densitySource: resolved.matchedChange ? 'history' : 'default',
      metrics,
    });
  }

  return out;
}

export interface AggregateDensitySummary {
  totalSoldM3: number;
  totalReceivedM3: number;
  weightedDispenserDensity: number | null;
  weightedRealDensity: number | null;
  totalImbalanceM3: number;
  totalLossPct: number | null;
  recommendedDensity: number | null;
  trafficLight: DensityTrafficLight;
  count: number;
}

export function computeAggregateDensitySummary(
  rows: {
    soldM3: number;
    receivedM3: number | null;
    dispenserDensity: number;
    recommendedDensity?: number | null;
  }[],
  settings: {
    targetCoeff?: number | null;
    greenMinPct: number;
    greenMaxPct: number;
    yellowMarginPct: number;
  }
): AggregateDensitySummary {
  let totalSoldM3 = 0;
  let totalReceivedM3 = 0;
  let totalMassKg = 0;
  let recWeightedSum = 0;
  let recWeight = 0;
  let count = 0;

  for (const r of rows) {
    if (r.receivedM3 === null || r.receivedM3 <= 0 || r.soldM3 <= 0) continue;
    totalSoldM3 += r.soldM3;
    totalReceivedM3 += r.receivedM3;
    totalMassKg += r.soldM3 * r.dispenserDensity;
    if (typeof r.recommendedDensity === 'number' && Number.isFinite(r.recommendedDensity)) {
      recWeightedSum += r.recommendedDensity * r.receivedM3;
      recWeight += r.receivedM3;
    }
    count += 1;
  }

  if (count === 0 || totalReceivedM3 <= 0 || totalSoldM3 <= 0) {
    return {
      totalSoldM3: 0,
      totalReceivedM3: 0,
      weightedDispenserDensity: null,
      weightedRealDensity: null,
      totalImbalanceM3: 0,
      totalLossPct: null,
      recommendedDensity: null,
      trafficLight: 'neutral',
      count: 0,
    };
  }

  const weightedDispenserDensity = round3(totalMassKg / totalSoldM3);
  const weightedRealDensityRaw = totalMassKg / totalReceivedM3;
  const weightedRealDensity = round3(weightedRealDensityRaw);
  const totalImbalanceM3 = round2(totalReceivedM3 - totalSoldM3);
  const totalLossPct = round1((totalImbalanceM3 / totalSoldM3) * 100);

  let recommendedDensity: number | null = null;
  if (typeof settings.targetCoeff === 'number' && Number.isFinite(settings.targetCoeff) && settings.targetCoeff > 0) {
    recommendedDensity = round3(weightedRealDensityRaw * settings.targetCoeff);
  } else if (recWeight > 0) {
    recommendedDensity = round3(recWeightedSum / recWeight);
  }

  return {
    totalSoldM3: round2(totalSoldM3),
    totalReceivedM3: round2(totalReceivedM3),
    weightedDispenserDensity,
    weightedRealDensity,
    totalImbalanceM3,
    totalLossPct,
    recommendedDensity,
    trafficLight: classifyDensityTrafficLight(totalLossPct, settings),
    count,
  };
}

function parseTimeMin(hhmm: string, fallback: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec((hhmm || '').trim());
  if (!m) return fallback;
  return Number(m[1]) * 60 + Number(m[2]);
}

function formatNowLocal(now = new Date()): { isoDate: string; timeHHMM: string } {
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return {
    isoDate: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    timeHHMM: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
  };
}

export interface ActiveShiftStartContext {
  shiftIsoDate: string;
  shiftKind: EquipmentShiftKind;
  shiftLabelRu: string;
  startIsoDate: string;
  startTime: string;
  endIsoDate: string;
  endTime: string;
  uzgStartM3: number | null;
  uzgSourceLabel: string | null;
  shiftRefId: string;
}

/**
 * Determines the current active shift start timestamp and the last closed shift's UZG reading
 * before that shift — enabling 1-click "С начала смены" density checks.
 */
export function detectActiveShiftStartContext(
  entries: EquipmentShiftEntry[],
  baseline: EquipmentBaseline | null,
  shelfConfig: Pick<ShelfRealizationConfig, 'dayStartTime' | 'nightStartTime'>,
  now = new Date()
): ActiveShiftStartContext {
  const { isoDate: todayIso, timeHHMM: nowTime } = formatNowLocal(now);
  const nowMin = parseTimeMin(nowTime, 12 * 60);
  const dayStartStr = shelfConfig.dayStartTime || '08:10';
  const nightStartStr = shelfConfig.nightStartTime || '20:10';
  const dayStartMin = parseTimeMin(dayStartStr, 8 * 60 + 10);
  const nightStartMin = parseTimeMin(nightStartStr, 20 * 60 + 10);

  let shiftIsoDate = todayIso;
  let shiftKind: EquipmentShiftKind = 'day';
  let startIsoDate = todayIso;
  let startTime = dayStartStr;

  if (nowMin >= dayStartMin && nowMin < nightStartMin) {
    shiftIsoDate = todayIso;
    shiftKind = 'day';
    startIsoDate = todayIso;
    startTime = dayStartStr;
  } else if (nowMin >= nightStartMin) {
    shiftIsoDate = todayIso;
    shiftKind = 'night';
    startIsoDate = todayIso;
    startTime = nightStartStr;
  } else if (todayIso.endsWith('-01')) {
    shiftIsoDate = todayIso;
    shiftKind = '00:00 - 08:00';
    startIsoDate = todayIso;
    startTime = '00:00';
  } else {
    shiftIsoDate = addDaysIso(todayIso, -1);
    shiftKind = 'night';
    startIsoDate = shiftIsoDate;
    startTime = nightStartStr;
  }

  const shiftOrder: Record<EquipmentShiftKind, number> = {
    '00:00 - 08:00': 0,
    day: 1,
    night: 2,
  };
  const currentSortKey = `${shiftIsoDate}_${shiftOrder[shiftKind]}`;

  const sorted = sortEntries(entries);
  let lastClosedUzg: number | null = null;
  let uzgSourceLabel: string | null = null;

  // Find latest shift strictly before the current shift that has a recorded UZG reading
  for (let i = sorted.length - 1; i >= 0; i--) {
    const e = sorted[i];
    if (e.uzgDirectM3 === null || e.uzgDirectM3 <= 0) continue;
    const key = `${e.isoDate}_${shiftOrder[e.shiftKind]}`;
    if (key < currentSortKey) {
      lastClosedUzg = e.uzgDirectM3;
      uzgSourceLabel = `${isoToRuDate(e.isoDate)} (${shiftKindLabel(e.shiftKind)})`;
      break;
    }
  }

  // Fallback: if journal is in a different date (e.g., historical/test data), use the very last recorded UZG
  if (lastClosedUzg === null) {
    for (let i = sorted.length - 1; i >= 0; i--) {
      const e = sorted[i];
      if (e.uzgDirectM3 !== null && e.uzgDirectM3 > 0) {
        lastClosedUzg = e.uzgDirectM3;
        uzgSourceLabel = `${isoToRuDate(e.isoDate)} (${shiftKindLabel(e.shiftKind)})`;
        break;
      }
    }
  }

  if (lastClosedUzg === null && baseline?.prevUzgDirectM3) {
    lastClosedUzg = baseline.prevUzgDirectM3;
    uzgSourceLabel = 'базовый остаток';
  }

  return {
    shiftIsoDate,
    shiftKind,
    shiftLabelRu: `${isoToRuDate(shiftIsoDate)} (${shiftKindLabel(shiftKind)})`,
    startIsoDate,
    startTime,
    endIsoDate: todayIso,
    endTime: nowTime,
    uzgStartM3: lastClosedUzg,
    uzgSourceLabel,
    shiftRefId: `${shiftIsoDate}_${shiftKind === '00:00 - 08:00' ? '00-08' : shiftKind}`,
  };
}

export function formatDensityRu(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return val.toFixed(3).replace('.', ',');
}

export function formatLossPctRu(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(1).replace('.', ',')}%`;
}

export function trafficLightLabelRu(light: DensityTrafficLight): string {
  if (light === 'green') return 'Норма';
  if (light === 'yellow') return 'Внимание';
  if (light === 'red') return 'Коррекция';
  return '—';
}
