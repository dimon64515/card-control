import type {
  EquipmentDowntimeEntry,
  EquipmentJournalDocument,
  EquipmentShiftEntry,
} from './types';
import { detectDowntimeEquipmentUnit, getDowntimeSortKey } from './downtimeEngine';
import { parseHoursMinutes } from './formulaEngine';

export type CompressorUnitId = 'ku1' | 'ku2' | 'ku3';

export interface MaintenanceTierConfig {
  id: 'to1' | 'to2' | 'to3' | 'to4';
  label: string;
  intervalHours: number;
}

export interface MaintenanceConfig {
  enabled: boolean;
  /** Default main TO cycle interval in moto-hours (e.g. 500h between TOs) */
  intervalHours: number;
  /** Warning threshold in remaining hours (yellow) */
  warnBeforeHours: number;
  /** Per-unit manual override for last TO moto-hours if no TO record exists yet */
  lastToOverrideHours?: Partial<Record<CompressorUnitId, number | null>>;
}

export const DEFAULT_MAINTENANCE_CONFIG: MaintenanceConfig = {
  enabled: true,
  intervalHours: 500,
  warnBeforeHours: 60,
  lastToOverrideHours: {},
};

export interface CompressorMaintenanceStatus {
  unitId: CompressorUnitId;
  unitLabel: string;
  currentHours: number | null;
  latestReadingDateIso: string | null;
  lastToDateIso: string | null;
  lastToLabel: string | null;
  lastToHours: number | null;
  nextToLabel: string;
  nextToAtHours: number | null;
  hoursSinceLastTo: number | null;
  hoursRemaining: number | null;
  progressPct: number;
  avgDailyHours: number;
  avgDailySampleDays: number;
  estimatedDaysLeft: number | null;
  estimatedDateIso: string | null;
  lastToSource: 'downtime' | 'manual' | 'estimated';
  status: 'ok' | 'soon' | 'overdue' | 'unknown';
}

export interface StationMaintenanceSummary {
  enabled: boolean;
  units: CompressorMaintenanceStatus[];
  nearestUnitId: CompressorUnitId | null;
  overdueCount: number;
  soonCount: number;
  intervalHours: number;
  warnBeforeHours: number;
}

const TO_PATTERN = /то\s*[-№]?\s*([1-4])/i;
const TO_GENERIC_PATTERN = /\bто\b|регламентн|тех\.?\s*обслуж|техобслуж/i;

function parseUnitHoursStr(raw: string): number | null {
  const s = (raw || '').trim();
  if (!s) return null;
  // Support "13472:11:00", "13472:11", "13472,5", "13472"
  const colon = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(s);
  if (colon) {
    const h = Number(colon[1]);
    const m = Number(colon[2]);
    if (Number.isFinite(h) && Number.isFinite(m)) {
      return Math.round((h + m / 60) * 10) / 10;
    }
  }
  const hm = parseHoursMinutes(s);
  if (hm !== null && hm > 0) {
    return Math.round((hm / 60) * 10) / 10;
  }
  const num = Number(s.replace(/\s+/g, '').replace(',', '.'));
  if (Number.isFinite(num) && num > 0) {
    return Math.round(num * 10) / 10;
  }
  return null;
}

function getLatestUnitHoursFromEntries(
  entries: EquipmentShiftEntry[]
): Record<CompressorUnitId, { hours: number | null; isoDate: string | null }> {
  const result: Record<CompressorUnitId, { hours: number | null; isoDate: string | null }> = {
    ku1: { hours: null, isoDate: null },
    ku2: { hours: null, isoDate: null },
    ku3: { hours: null, isoDate: null },
  };
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (result.ku1.hours === null && typeof e.ku1ReadingMin === 'number' && e.ku1ReadingMin > 0) {
      result.ku1 = { hours: Math.round((e.ku1ReadingMin / 60) * 10) / 10, isoDate: e.isoDate };
    }
    if (result.ku2.hours === null && typeof e.ku2ReadingMin === 'number' && e.ku2ReadingMin > 0) {
      result.ku2 = { hours: Math.round((e.ku2ReadingMin / 60) * 10) / 10, isoDate: e.isoDate };
    }
    if (result.ku3.hours === null && typeof e.ku3ReadingMin === 'number' && e.ku3ReadingMin > 0) {
      result.ku3 = { hours: Math.round((e.ku3ReadingMin / 60) * 10) / 10, isoDate: e.isoDate };
    }
    if (result.ku1.hours !== null && result.ku2.hours !== null && result.ku3.hours !== null) {
      break;
    }
  }
  return result;
}

function shiftEndOffsetDays(shiftKind: EquipmentShiftEntry['shiftKind']): number {
  if (shiftKind === '00:00 - 08:00') return 1 / 3;
  if (shiftKind === 'day') return 0.5;
  return 1;
}

function getAvgDailyUnitHours(
  entries: EquipmentShiftEntry[],
  unitId: CompressorUnitId
): { avgDailyHours: number; sampleDays: number } {
  const key =
    unitId === 'ku1'
      ? 'ku1ReadingMin'
      : unitId === 'ku2'
        ? 'ku2ReadingMin'
        : 'ku3ReadingMin';

  // Look at the most recent ~30 days (up to 60 shifts) with valid readings
  const points: { isoDate: string; shiftKind: EquipmentShiftEntry['shiftKind']; min: number }[] = [];
  for (const e of entries) {
    const val = e[key];
    if (typeof val === 'number' && val > 0) {
      points.push({ isoDate: e.isoDate, shiftKind: e.shiftKind, min: val });
    }
  }
  if (points.length < 2) return { avgDailyHours: 0, sampleDays: 0 };

  const recent = points.slice(-60);
  let deltaMin = 0;
  for (let i = 1; i < recent.length; i++) {
    const diff = recent[i].min - recent[i - 1].min;
    if (diff > 0) {
      deltaMin += diff;
    }
  }
  const deltaHours = deltaMin / 60;
  if (deltaHours <= 0) return { avgDailyHours: 0, sampleDays: 0 };

  const first = recent[0];
  const last = recent[recent.length - 1];
  const t1 =
    new Date(`${first.isoDate}T00:00:00Z`).getTime() + shiftEndOffsetDays(first.shiftKind) * 86_400_000;
  const t2 =
    new Date(`${last.isoDate}T00:00:00Z`).getTime() + shiftEndOffsetDays(last.shiftKind) * 86_400_000;
  const daysSpan = Math.max(0.5, (t2 - t1) / 86_400_000);
  return {
    avgDailyHours: Math.round((deltaHours / daysSpan) * 100) / 100,
    sampleDays: Math.max(1, Math.round(daysSpan)),
  };
}

function inferNextToLabel(lastLabel: string | null): string {
  if (!lastLabel) return 'ТО-1';
  const m = TO_PATTERN.exec(lastLabel);
  if (!m) return 'Плановое ТО';
  const num = Number(m[1]);
  if (num === 1) return 'ТО-2';
  if (num === 2) return 'ТО-3';
  if (num === 3) return 'ТО-4';
  return 'ТО-1';
}

function addDaysIso(baseIso: string, days: number): string {
  const parts = baseIso.split('-').map(Number);
  if (parts.length !== 3) return baseIso;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function findUnitReadingNearDate(
  entries: EquipmentShiftEntry[],
  unitId: CompressorUnitId,
  isoDate: string
): number | null {
  if (!isoDate) return null;
  const key =
    unitId === 'ku1'
      ? 'ku1ReadingMin'
      : unitId === 'ku2'
        ? 'ku2ReadingMin'
        : 'ku3ReadingMin';
  let best: number | null = null;
  for (const e of entries) {
    const v = e[key];
    if (typeof v !== 'number' || v <= 0) continue;
    if (e.isoDate <= isoDate) {
      best = Math.round((v / 60) * 10) / 10;
    } else {
      break;
    }
  }
  return best;
}

export function computeStationMaintenance(
  doc: EquipmentJournalDocument | null | undefined,
  referenceIsoDate?: string
): StationMaintenanceSummary {
  const cfg: MaintenanceConfig = {
    ...DEFAULT_MAINTENANCE_CONFIG,
    ...(doc?.settings?.maintenanceConfig || {}),
    lastToOverrideHours: {
      ...(doc?.settings?.maintenanceConfig?.lastToOverrideHours || {}),
    },
  };
  const intervalHours = Math.max(50, Math.round(cfg.intervalHours || 500));
  const warnBeforeHours = Math.max(10, Math.round(cfg.warnBeforeHours || 60));

  const entries = Array.isArray(doc?.entries) ? doc!.entries : [];
  const downtimes: EquipmentDowntimeEntry[] = Array.isArray(doc?.downtimes) ? doc!.downtimes : [];
  const latestMap = getLatestUnitHoursFromEntries(entries);

  const todayIso =
    referenceIsoDate ||
    (() => {
      const d = new Date();
      const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    })();

  const sortedDowntimes = [...downtimes].sort((a, b) =>
    getDowntimeSortKey(b).localeCompare(getDowntimeSortKey(a))
  );

  const unitDefs: { id: CompressorUnitId; label: string; hoursField: 'ku1Hours' | 'ku2Hours' | 'ku3Hours' }[] = [
    { id: 'ku1', label: 'КУ-1', hoursField: 'ku1Hours' },
    { id: 'ku2', label: 'КУ-2', hoursField: 'ku2Hours' },
    { id: 'ku3', label: 'КУ-3', hoursField: 'ku3Hours' },
  ];

  const units: CompressorMaintenanceStatus[] = unitDefs.map((u) => {
    const currentHours = latestMap[u.id].hours;
    const latestReadingDateIso = latestMap[u.id].isoDate;
    const { avgDailyHours, sampleDays: avgDailySampleDays } = getAvgDailyUnitHours(entries, u.id);

    // Find most recent TO record in downtimes for this compressor
    let lastToRecord: EquipmentDowntimeEntry | null = null;
    for (const dt of sortedDowntimes) {
      const text = `${dt.reason || ''} ${dt.actions || ''}`;
      if (!TO_PATTERN.test(text) && !TO_GENERIC_PATTERN.test(text)) continue;
      const tag = detectDowntimeEquipmentUnit(dt);
      if (tag === u.id) {
        lastToRecord = dt;
        break;
      }
    }

    let lastToDateIso: string | null = null;
    let lastToLabel: string | null = null;
    let lastToHours: number | null = null;
    let lastToSource: CompressorMaintenanceStatus['lastToSource'] = 'estimated';

    if (lastToRecord) {
      lastToDateIso = lastToRecord.endIsoDate || lastToRecord.startIsoDate || null;
      const m = TO_PATTERN.exec(`${lastToRecord.reason || ''} ${lastToRecord.actions || ''}`);
      lastToLabel = m ? `ТО-${m[1]}` : 'ТО';
      const explicitHours = parseUnitHoursStr(lastToRecord[u.hoursField]);
      lastToHours =
        explicitHours !== null
          ? explicitHours
          : lastToDateIso
            ? findUnitReadingNearDate(entries, u.id, lastToDateIso)
            : null;
      if (lastToHours !== null) {
        lastToSource = 'downtime';
      }
    }

    const manualOverride = cfg.lastToOverrideHours?.[u.id];
    if (typeof manualOverride === 'number' && Number.isFinite(manualOverride) && manualOverride > 0) {
      if (lastToHours === null || manualOverride > lastToHours) {
        lastToHours = manualOverride;
        lastToSource = 'manual';
        if (!lastToLabel) lastToLabel = 'База ТО';
      }
    }

    // If downtime TO record is from an archived period (> 2 full intervals behind current meter,
    // or meter was reset below it), fall back to current cycle multiplicity so forecast stays accurate.
    let effectiveBaseHours = lastToHours;
    if (
      lastToSource === 'downtime' &&
      effectiveBaseHours !== null &&
      currentHours !== null &&
      (currentHours - effectiveBaseHours >= intervalHours * 2 || currentHours < effectiveBaseHours)
    ) {
      effectiveBaseHours = Math.floor(currentHours / intervalHours) * intervalHours;
      lastToSource = 'estimated';
    }

    // If no TO history at all, estimate previous cycle boundary from current moto-hours
    if (effectiveBaseHours === null && currentHours !== null) {
      effectiveBaseHours = Math.floor(currentHours / intervalHours) * intervalHours;
      lastToSource = 'estimated';
    }

    const nextToAtHours =
      effectiveBaseHours !== null ? Math.round((effectiveBaseHours + intervalHours) * 10) / 10 : null;
    const hoursSinceLastTo =
      currentHours !== null && effectiveBaseHours !== null
        ? Math.max(0, Math.round((currentHours - effectiveBaseHours) * 10) / 10)
        : null;
    const hoursRemaining =
      currentHours !== null && nextToAtHours !== null
        ? Math.round((nextToAtHours - currentHours) * 10) / 10
        : null;

    const progressPct =
      hoursSinceLastTo !== null
        ? Math.min(100, Math.max(0, Math.round((hoursSinceLastTo / intervalHours) * 100)))
        : 0;

    let status: CompressorMaintenanceStatus['status'] = 'unknown';
    if (hoursRemaining !== null) {
      if (hoursRemaining <= 0) status = 'overdue';
      else if (hoursRemaining <= warnBeforeHours) status = 'soon';
      else status = 'ok';
    }

    const forecastBaseIso =
      latestReadingDateIso && latestReadingDateIso > todayIso ? latestReadingDateIso : todayIso;

    let estimatedDaysLeft: number | null = null;
    let estimatedDateIso: string | null = null;
    if (hoursRemaining !== null) {
      if (hoursRemaining <= 0) {
        estimatedDaysLeft = 0;
        estimatedDateIso = forecastBaseIso;
      } else if (avgDailyHours >= 0.1) {
        const rawDays = hoursRemaining / avgDailyHours;
        estimatedDaysLeft = rawDays < 0.5 ? 0 : Math.round(rawDays);
        estimatedDateIso = addDaysIso(forecastBaseIso, estimatedDaysLeft);
      }
    }

    return {
      unitId: u.id,
      unitLabel: u.label,
      currentHours,
      latestReadingDateIso,
      lastToDateIso,
      lastToLabel,
      lastToHours,
      nextToLabel: inferNextToLabel(lastToLabel),
      nextToAtHours,
      hoursSinceLastTo,
      hoursRemaining,
      progressPct,
      avgDailyHours,
      avgDailySampleDays,
      estimatedDaysLeft,
      estimatedDateIso,
      lastToSource,
      status,
    };
  });

  // Identify the compressor with the nearest upcoming (or overdue) TO
  const activeUnits = units.filter((u) => u.hoursRemaining !== null);
  let nearestUnitId: CompressorUnitId | null = null;
  if (activeUnits.length > 0) {
    const sorted = [...activeUnits].sort((a, b) => {
      const aOverdue = a.status === 'overdue' ? 0 : 1;
      const bOverdue = b.status === 'overdue' ? 0 : 1;
      if (aOverdue !== bOverdue) return aOverdue - bOverdue;
      if (a.status === 'overdue' && b.status === 'overdue') {
        return (a.hoursRemaining ?? 0) - (b.hoursRemaining ?? 0);
      }
      const aHasDays = a.estimatedDaysLeft !== null ? 0 : 1;
      const bHasDays = b.estimatedDaysLeft !== null ? 0 : 1;
      if (aHasDays !== bHasDays) return aHasDays - bHasDays;
      if (a.estimatedDaysLeft !== null && b.estimatedDaysLeft !== null && a.estimatedDaysLeft !== b.estimatedDaysLeft) {
        return a.estimatedDaysLeft - b.estimatedDaysLeft;
      }
      return (a.hoursRemaining ?? Infinity) - (b.hoursRemaining ?? Infinity);
    });
    nearestUnitId = sorted[0].unitId;
  }

  return {
    enabled: cfg.enabled,
    units,
    nearestUnitId,
    overdueCount: units.filter((u) => u.status === 'overdue').length,
    soonCount: units.filter((u) => u.status === 'soon').length,
    intervalHours,
    warnBeforeHours,
  };
}
