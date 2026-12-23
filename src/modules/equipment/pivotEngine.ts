import { ComputedEquipmentRow, ComputedShiftRow, EquipmentShiftKind } from './types';

const SHORT_MONTHS_RU = [
  'янв',
  'фев',
  'мар',
  'апр',
  'май',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек',
];

export interface PivotAgg {
  ku1Min: number;
  ku2Min: number;
  ku3Min: number;
  prodSum: number;
  prodCount: number;
  avgProductivity: number; // m3/h
  soldM3: number;
  gasInM3: number;
  imbalanceM3: number;
  vehicles: number;
  elecKwh: number;
  imbalancePerVehicle: number | null; // Расбаланс м3 / Заправлено авто
  shiftCount: number;
}

export interface PivotShiftNode {
  id: string;
  isoDate: string;
  shiftKind: EquipmentShiftKind;
  shiftLabel: string;
  machinist: string;
  filler: string;
  agg: PivotAgg;
}

export interface PivotDayNode {
  isoDate: string;
  dayLabel: string; // e.g. "27.окт"
  dateRu: string;
  agg: PivotAgg;
  shifts: PivotShiftNode[];
}

export interface PivotMonthNode {
  monthKey: string; // YYYY-MM
  monthShort: string; // "окт"
  agg: PivotAgg;
  days: PivotDayNode[];
}

export interface PivotYearNode {
  year: string; // "2026"
  agg: PivotAgg;
  months: PivotMonthNode[];
}

export interface PivotTree {
  years: PivotYearNode[];
  grandTotal: PivotAgg;
}

function emptyAgg(): PivotAgg {
  return {
    ku1Min: 0,
    ku2Min: 0,
    ku3Min: 0,
    prodSum: 0,
    prodCount: 0,
    avgProductivity: 0,
    soldM3: 0,
    gasInM3: 0,
    imbalanceM3: 0,
    vehicles: 0,
    elecKwh: 0,
    imbalancePerVehicle: null,
    shiftCount: 0,
  };
}

function finalizeAgg(a: PivotAgg): PivotAgg {
  const avgProductivity = a.prodCount > 0 ? a.prodSum / a.prodCount : 0;
  const imbalancePerVehicle = a.vehicles > 0 ? a.imbalanceM3 / a.vehicles : null;
  return {
    ...a,
    avgProductivity,
    imbalancePerVehicle,
  };
}

function accumulate(target: PivotAgg, shift: ComputedShiftRow): void {
  target.ku1Min += shift.ku1DeltaMin ?? 0;
  target.ku2Min += shift.ku2DeltaMin ?? 0;
  target.ku3Min += shift.ku3DeltaMin ?? 0;

  // Use exact unrounded shift productivity (soldTotalM3 / shiftHours) matching Excel pivot average
  const shiftHours = (shift.kuTotalShiftMin ?? 0) / 60;
  if (shiftHours > 0 && shift.soldTotalM3 > 0) {
    target.prodSum += shift.soldTotalM3 / shiftHours;
    target.prodCount += 1;
  }

  target.soldM3 += shift.soldTotalM3;
  target.gasInM3 += shift.gasInShiftM3;
  target.imbalanceM3 += shift.imbalanceM3;
  target.vehicles += shift.entry.vehiclesCount ?? 0;
  target.elecKwh += shift.elecConsumedKwh;
  target.shiftCount += 1;
}

function mergeAgg(target: PivotAgg, child: PivotAgg): void {
  target.ku1Min += child.ku1Min;
  target.ku2Min += child.ku2Min;
  target.ku3Min += child.ku3Min;
  target.prodSum += child.prodSum;
  target.prodCount += child.prodCount;
  target.soldM3 += child.soldM3;
  target.gasInM3 += child.gasInM3;
  target.imbalanceM3 += child.imbalanceM3;
  target.vehicles += child.vehicles;
  target.elecKwh += child.elecKwh;
  target.shiftCount += child.shiftCount;
}

export function formatShortMonthRu(monthKey: string): string {
  const mIdx = Number(monthKey.slice(5, 7)) - 1;
  return SHORT_MONTHS_RU[mIdx] || monthKey;
}

export function formatPivotDayLabel(isoDate: string): string {
  const dd = isoDate.slice(8, 10);
  const shortM = formatShortMonthRu(isoDate.slice(0, 7));
  return `${dd}.${shortM}`;
}

export function formatRuIntSpaced(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return Math.round(n).toLocaleString('ru-RU');
}

/**
 * Builds a hierarchical Year -> Month -> Day -> Shift pivot tree
 * directly from the computed journal rows, filtered by selected shift kinds.
 */
export function buildPivotTree(
  computedRows: ComputedEquipmentRow[],
  selectedShifts: EquipmentShiftKind[]
): PivotTree {
  const allowed = new Set<EquipmentShiftKind>(selectedShifts);
  const shiftRows = computedRows.filter(
    (r): r is ComputedShiftRow => r.rowType === 'shift' && allowed.has(r.entry.shiftKind)
  );

  const yearMap = new Map<string, Map<string, Map<string, ComputedShiftRow[]>>>();

  for (const s of shiftRows) {
    const year = s.isoDate.slice(0, 4);
    const monthKey = s.monthKey;
    let mMap = yearMap.get(year);
    if (!mMap) {
      mMap = new Map();
      yearMap.set(year, mMap);
    }
    let dMap = mMap.get(monthKey);
    if (!dMap) {
      dMap = new Map();
      mMap.set(monthKey, dMap);
    }
    let list = dMap.get(s.isoDate);
    if (!list) {
      list = [];
      dMap.set(s.isoDate, list);
    }
    list.push(s);
  }

  const grandRaw = emptyAgg();
  const years: PivotYearNode[] = [];

  for (const year of Array.from(yearMap.keys()).sort()) {
    const mMap = yearMap.get(year)!;
    const yearRaw = emptyAgg();
    const months: PivotMonthNode[] = [];

    for (const monthKey of Array.from(mMap.keys()).sort()) {
      const dMap = mMap.get(monthKey)!;
      const monthRaw = emptyAgg();
      const days: PivotDayNode[] = [];

      for (const isoDate of Array.from(dMap.keys()).sort()) {
        const dayShifts = dMap.get(isoDate)!;
        const dayRaw = emptyAgg();
        const shiftNodes: PivotShiftNode[] = dayShifts.map((sh) => {
          const shRaw = emptyAgg();
          accumulate(shRaw, sh);
          accumulate(dayRaw, sh);
          return {
            id: sh.id,
            isoDate: sh.isoDate,
            shiftKind: sh.entry.shiftKind,
            shiftLabel: sh.shiftLabel,
            machinist: sh.entry.machinist,
            filler: sh.entry.filler,
            agg: finalizeAgg(shRaw),
          };
        });

        const dayFinal = finalizeAgg(dayRaw);
        mergeAgg(monthRaw, dayRaw);
        days.push({
          isoDate,
          dayLabel: formatPivotDayLabel(isoDate),
          dateRu: dayShifts[0].dateRu,
          agg: dayFinal,
          shifts: shiftNodes,
        });
      }

      const monthFinal = finalizeAgg(monthRaw);
      mergeAgg(yearRaw, monthRaw);
      months.push({
        monthKey,
        monthShort: formatShortMonthRu(monthKey),
        agg: monthFinal,
        days,
      });
    }

    const yearFinal = finalizeAgg(yearRaw);
    mergeAgg(grandRaw, yearRaw);
    years.push({
      year,
      agg: yearFinal,
      months,
    });
  }

  return {
    years,
    grandTotal: finalizeAgg(grandRaw),
  };
}
