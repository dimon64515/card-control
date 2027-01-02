import type {
  EquipmentShiftKind,
  ShelfRealizationConfig,
  SkuCalibrationCoefficients,
  SkuChannelDef,
  SkuChannelKey,
  SkuIntegrationConfig,
  SkuParsedShiftImport,
  SkuTelemetrySnapshot,
  SkuUnitConfig,
  SkuUnitId,
} from './types';

/**
 * Exact 25 channels decoded from Paket[3..103] (25 little-endian float32)
 * matching Qt_Kompressor_v108 (Ekran) and kompressor_probe.py.
 */
export const SKU_CHANNELS: SkuChannelDef[] = [
  { key: 'Pinput', shortLabel: 'Pвх', label: 'Давление на входе', group: 'pressure' },
  { key: 'Pres', shortLabel: 'Pрес', label: 'Давление на ресивере', group: 'pressure' },
  { key: 'Pdiff_oil', shortLabel: 'ΔPм', label: 'Перепад давления масла (без коэфф.)', group: 'pressure', uncalibrated: true },
  { key: 'Pcooling', shortLabel: 'Pохл', label: 'Давление охлаждения', group: 'pressure' },
  { key: 'Ppnevmo', shortLabel: 'Pпнев', label: 'Давление пневмо', group: 'pressure' },
  { key: 'Tgas_out', shortLabel: 'Tгаз', label: 'Темп. газа на выходе', group: 'temperature' },
  { key: 'Toil', shortLabel: 'Tм', label: 'Темп. масла', group: 'temperature' },
  { key: 'Tcooling', shortLabel: 'Tохл', label: 'Темп. охлаждения', group: 'temperature' },
  { key: 'Prec_1', shortLabel: 'Pр1', label: 'Давление ресивера 1', group: 'pressure' },
  { key: 'Prec_2', shortLabel: 'Pр2', label: 'Давление ресивера 2', group: 'pressure' },
  { key: 'Prec_3', shortLabel: 'Pр3', label: 'Давление ресивера 3', group: 'pressure' },
  { key: 'Prec_4', shortLabel: 'Pр4', label: 'Давление ресивера 4', group: 'pressure' },
  { key: 'Prec_5', shortLabel: 'Pр5', label: 'Давление ресивера 5', group: 'pressure' },
  { key: 'Tres_1', shortLabel: 'Tр1', label: 'Темп. ресивера 1', group: 'temperature' },
  { key: 'Tres_2', shortLabel: 'Tр2', label: 'Темп. ресивера 2', group: 'temperature' },
  { key: 'Tres_3', shortLabel: 'Tр3', label: 'Темп. ресивера 3', group: 'temperature' },
  { key: 'Tres_4', shortLabel: 'Tр4', label: 'Темп. ресивера 4', group: 'temperature' },
  { key: 'Tres_5', shortLabel: 'Tр5', label: 'Темп. ресивера 5', group: 'temperature' },
  { key: 'Tres_6', shortLabel: 'Tр6', label: 'Темп. ресивера 6', group: 'temperature' },
  { key: 'Tres_7', shortLabel: 'Tр7', label: 'Темп. ресивера 7', group: 'temperature' },
  { key: 'Tres_8', shortLabel: 'Tр8', label: 'Темп. ресивера 8', group: 'temperature' },
  { key: 'Vibra_1', shortLabel: 'V1', label: 'Вибрация 1', group: 'vibration' },
  { key: 'Vibra_2', shortLabel: 'V2', label: 'Вибрация 2', group: 'vibration' },
  { key: 'Poil_1', shortLabel: 'Pм1', label: 'Давление масла 1', group: 'pressure' },
  { key: 'Poil_2', shortLabel: 'Pм2', label: 'Давление масла 2', group: 'pressure' },
];

/**
 * Exact 24-channel order in Config/Kompressor_Kalibrovka_config_prd.txt:
 * First 24 numbers = k[0..23], next 24 numbers = b[0..23].
 * Value = (raw - b) / k. Channel Pdiff_oil has no calibration pair.
 */
export const SKU_CALIB_ORDER: SkuChannelKey[] = [
  'Poil_1',
  'Toil',
  'Pres',
  'Pcooling',
  'Pinput',
  'Tgas_out',
  'Prec_1',
  'Prec_2',
  'Prec_3',
  'Prec_4',
  'Prec_5',
  'Ppnevmo',
  'Tres_1',
  'Tres_2',
  'Tres_3',
  'Tres_4',
  'Tres_5',
  'Tres_6',
  'Tres_7',
  'Tres_8',
  'Tcooling',
  'Vibra_1',
  'Vibra_2',
  'Poil_2',
];

export const DEFAULT_SKU_UNITS: SkuUnitConfig[] = [
  {
    unitId: 'ku1',
    label: 'КУ 1',
    ip: '192.168.3.105',
    port: 1966,
    expectedName: 'Shelf 720 Георгиевск №1',
    enabled: true,
  },
  {
    unitId: 'ku2',
    label: 'КУ 2',
    ip: '192.168.3.109',
    port: 1966,
    expectedName: 'Shelf 720 Георгиевск №2',
    enabled: true,
  },
  {
    unitId: 'ku3',
    label: 'КУ 3',
    ip: '192.168.3.44',
    port: 1966,
    expectedName: 'Shelf 720 Георгиевск №3',
    enabled: true,
  },
];

export const DEFAULT_SKU_CONFIG: SkuIntegrationConfig = {
  enabled: true,
  port: 1966,
  timeoutMs: 5000,
  retries: 2,
  retryGapMs: 1800,
  autoPollEnabled: false,
  autoPollIntervalMin: 5,
  units: DEFAULT_SKU_UNITS.map((u) => ({ ...u })),
};

export function createIdentityCalibration(): SkuCalibrationCoefficients {
  const map: Record<string, { k: number; b: number }> = {};
  for (const ch of SKU_CALIB_ORDER) {
    map[ch] = { k: 1.0, b: 0.0 };
  }
  return {
    channels: map as Record<SkuChannelKey, { k: number; b: number }>,
    isIdentity: true,
    parsedNumbers: 48,
  };
}

/**
 * Parses Kompressor_Kalibrovka_config_prd.txt (48 floating-point numbers: 24 k, 24 b).
 */
export function parseCalibrationFileText(text: string): SkuCalibrationCoefficients {
  const matches = text.match(/[-+]?\d+(?:[.,]\d+)?(?:[eE][-+]?\d+)?/g) || [];
  const nums = matches
    .map((m) => Number(m.replace(',', '.')))
    .filter((n) => Number.isFinite(n));

  if (nums.length < 48) {
    const id = createIdentityCalibration();
    return { ...id, parsedNumbers: nums.length };
  }

  const map: Record<string, { k: number; b: number }> = {};
  let isIdentity = true;
  for (let i = 0; i < SKU_CALIB_ORDER.length; i++) {
    const key = SKU_CALIB_ORDER[i];
    const k = nums[i];
    const b = nums[24 + i];
    const safeK = Math.abs(k) > 1e-12 ? k : 1.0;
    if (Math.abs(safeK - 1.0) > 1e-6 || Math.abs(b) > 1e-6) {
      isIdentity = false;
    }
    map[key] = { k: safeK, b };
  }

  return {
    channels: map as Record<SkuChannelKey, { k: number; b: number }>,
    isIdentity,
    parsedNumbers: nums.length,
  };
}

export function applyCalibrationToRaw(
  rawValues: Partial<Record<SkuChannelKey, number>>,
  calib: SkuCalibrationCoefficients
): Partial<Record<SkuChannelKey, number>> {
  const out: Partial<Record<SkuChannelKey, number>> = {};
  for (const ch of SKU_CHANNELS) {
    const raw = rawValues[ch.key];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    if (ch.uncalibrated) {
      out[ch.key] = Math.round(raw * 10000) / 10000;
      continue;
    }
    const pair = calib.channels[ch.key];
    if (!pair || Math.abs(pair.k) <= 1e-12) {
      out[ch.key] = Math.round(raw * 10000) / 10000;
    } else {
      out[ch.key] = Math.round(((raw - pair.b) / pair.k) * 10000) / 10000;
    }
  }
  return out;
}

/**
 * Parses Russian moto-hour strings from SKU packets:
 * - "14167 час 35 мин"
 * - "14167 ч 35 мин"
 * - "14 167 ч. 35 м."
 * - "14167:35"
 * - "14167:35:00"
 * Returns total minutes (e.g. 14167*60 + 35 = 850055).
 */
export function parseSkuDurationToMinutes(raw: string | null | undefined): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/\u00A0/g, ' ');
  if (!cleaned) return null;

  // Format: "14167 час 35 мин" / "14167 ч 35 мин" / "14167 ч. 35 м."
  const ruMatch = /(\d[\d\s]*)\s*(?:час(?:а|ов)?|ч\.?)\s*(?:(\d{1,2})\s*(?:мин(?:ут[ыа]?)?|м\.?))?/i.exec(
    cleaned
  );
  if (ruMatch) {
    const hours = Number(ruMatch[1].replace(/\s+/g, ''));
    const mins = ruMatch[2] ? Number(ruMatch[2]) : 0;
    if (Number.isFinite(hours) && Number.isFinite(mins) && hours >= 0 && mins >= 0 && mins < 60) {
      return Math.round(hours * 60 + mins);
    }
  }

  // Format: "14167:35" or "14167:35:00"
  const colonMatch = /^(\d[\d\s]*):(\d{1,2})(?::\d{1,2})?$/.exec(cleaned);
  if (colonMatch) {
    const hours = Number(colonMatch[1].replace(/\s+/g, ''));
    const mins = Number(colonMatch[2]);
    if (Number.isFinite(hours) && Number.isFinite(mins) && hours >= 0 && mins >= 0 && mins < 60) {
      return Math.round(hours * 60 + mins);
    }
  }

  return null;
}

export function formatMinutesToSkuHM(totalMin: number | null | undefined): string {
  if (totalMin === null || totalMin === undefined || !Number.isFinite(totalMin)) return '—';
  const abs = Math.max(0, Math.round(totalMin));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `${h}:${m < 10 ? `0${m}` : m}`;
}

export function resolveUnitIdFromIpOrName(
  ip: string | undefined,
  name: string | undefined,
  units: SkuUnitConfig[] = DEFAULT_SKU_UNITS
): SkuUnitId | null {
  const cleanIp = (ip || '').trim().split(':')[0];
  if (cleanIp) {
    const byIp = units.find((u) => u.ip.trim() === cleanIp);
    if (byIp) return byIp.unitId;
    if (cleanIp.endsWith('.105')) return 'ku1';
    if (cleanIp.endsWith('.109')) return 'ku2';
    if (cleanIp.endsWith('.44')) return 'ku3';
  }
  const cleanName = (name || '').trim().toLowerCase();
  if (cleanName) {
    for (const u of units) {
      if (u.expectedName && cleanName.includes(u.expectedName.toLowerCase())) {
        return u.unitId;
      }
    }
    if (/(?:№|#|ку[\s-]*|ску[\s-]*)1\b/i.test(cleanName)) return 'ku1';
    if (/(?:№|#|ку[\s-]*|ску[\s-]*)2\b/i.test(cleanName)) return 'ku2';
    if (/(?:№|#|ку[\s-]*|ску[\s-]*)3\b/i.test(cleanName)) return 'ku3';
  }
  return null;
}

function parseCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      cells.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

function parseWatchDateTime(raw: string): { isoDate: string; timeHHMM: string; tsMs: number; isoTimestamp: string } | null {
  const s = raw.trim();
  // Format 1: YYYY-MM-DD HH:MM:SS or YYYY-MM-DDTHH:MM:SS
  let m = /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2}))?/.exec(s);
  if (m) {
    const [, y, mo, d, hh, mm, ss = '00'] = m;
    const dt = new Date(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mm), Number(ss));
    if (!Number.isNaN(dt.getTime())) {
      return {
        isoDate: `${y}-${mo}-${d}`,
        timeHHMM: `${hh}:${mm}`,
        tsMs: dt.getTime(),
        isoTimestamp: `${y}-${mo}-${d}T${hh}:${mm}:${ss}`,
      };
    }
  }
  // Format 2: DD.MM.YYYY HH:MM(:SS)
  m = /^(\d{2})\.(\d{2})\.(\d{4})[\sT]+(\d{2}):(\d{2})(?::(\d{2}))?/.exec(s);
  if (m) {
    const [, d, mo, y, hh, mm, ss = '00'] = m;
    const dt = new Date(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mm), Number(ss));
    if (!Number.isNaN(dt.getTime())) {
      return {
        isoDate: `${y}-${mo}-${d}`,
        timeHHMM: `${hh}:${mm}`,
        tsMs: dt.getTime(),
        isoTimestamp: `${y}-${mo}-${d}T${hh}:${mm}:${ss}`,
      };
    }
  }
  return null;
}

function parseHHMMToMin(hhmm: string | undefined, fallback: number): number {
  if (!hhmm) return fallback;
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return fallback;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h < 0 || h > 23 || min < 0 || min > 59) {
    return fallback;
  }
  return h * 60 + min;
}

function addDaysIsoLocal(isoDate: string, delta: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/**
 * Determines which shift a reading belongs to when recording end-of-shift KU readings.
 * Grace window: readings within +45 min after shift end (e.g. 08:10..08:55 for night,
 * 20:10..20:55 for day) are attributed to the finishing shift!
 */
export function mapTimestampToTargetShift(
  isoDate: string,
  timeHHMM: string,
  shiftCfg?: Pick<ShelfRealizationConfig, 'dayStartTime' | 'nightStartTime'>
): {
  isoDate: string;
  shiftKind: EquipmentShiftKind;
  targetEndMs: number;
} {
  const dayStartMin = parseHHMMToMin(shiftCfg?.dayStartTime, 8 * 60 + 10); // 08:10
  const nightStartMin = parseHHMMToMin(shiftCfg?.nightStartTime, 20 * 60 + 10); // 20:10
  const tMin = parseHHMMToMin(timeHHMM, 12 * 60);
  const GRACE_AFTER_END_MIN = 45;

  const mkMs = (iso: string, totalMin: number): number => {
    const [y, mo, d] = iso.split('-').map(Number);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return new Date(y, mo - 1, d, h, m, 0).getTime();
  };

  // Night shift finishing in the morning (00:00 .. dayStart + 45m)
  if (tMin <= dayStartMin + GRACE_AFTER_END_MIN) {
    // 1st of month special 00:00 - 08:00 shift vs previous day's night shift
    const prevIso = addDaysIsoLocal(isoDate, -1);
    return {
      isoDate: prevIso,
      shiftKind: 'night',
      targetEndMs: mkMs(isoDate, dayStartMin),
    };
  }

  // Day shift (dayStart + 45m .. nightStart + 45m)
  if (tMin <= nightStartMin + GRACE_AFTER_END_MIN) {
    return {
      isoDate,
      shiftKind: 'day',
      targetEndMs: mkMs(isoDate, nightStartMin),
    };
  }

  // Night shift starting in the evening (nightStart + 45m .. 23:59)
  const nextIso = addDaysIsoLocal(isoDate, 1);
  return {
    isoDate,
    shiftKind: 'night',
    targetEndMs: mkMs(nextIso, dayStartMin),
  };
}

export interface ParsedWatchCsvResult {
  snapshots: SkuTelemetrySnapshot[];
  latestByUnit: Partial<Record<SkuUnitId, SkuTelemetrySnapshot>>;
  shifts: SkuParsedShiftImport[];
  totalRows: number;
  skippedRows: number;
  warnings: string[];
}

/**
 * Parses kompressor_watch.csv produced by kompressor_watch.py:
 * datetime,Pinput,Pres,...,Poil_2,xm3,xm4,x9,pusk,B1..B18,ip,name
 */
export function parseKompressorWatchCsv(
  csvText: string,
  units: SkuUnitConfig[] = DEFAULT_SKU_UNITS,
  shiftCfg?: Pick<ShelfRealizationConfig, 'dayStartTime' | 'nightStartTime'>
): ParsedWatchCsvResult {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const rawLines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (rawLines.length < 2) {
    return {
      snapshots: [],
      latestByUnit: {},
      shifts: [],
      totalRows: 0,
      skippedRows: 0,
      warnings: ['Файл CSV не содержит строк с замерами.'],
    };
  }

  const headerLine = rawLines[0];
  const delimiter =
    (headerLine.match(/;/g)?.length || 0) > (headerLine.match(/,/g)?.length || 0) ? ';' : ',';
  const headers = parseCsvLine(headerLine, delimiter).map((h) => h.trim());
  const colIdx = new Map<string, number>();
  headers.forEach((h, i) => colIdx.set(h.toLowerCase(), i));

  const dtIdx = colIdx.get('datetime') ?? colIdx.get('time') ?? colIdx.get('timestamp') ?? 0;
  const xm3Idx = colIdx.get('xm3');
  const xm4Idx = colIdx.get('xm4');
  const x9Idx = colIdx.get('x9');
  const puskIdx = colIdx.get('pusk') ?? colIdx.get('pusk_true');
  const flagsIdx = colIdx.get('b1..b18') ?? colIdx.get('flags');
  const ipIdx = colIdx.get('ip');
  const nameIdx = colIdx.get('name') ?? colIdx.get('xuniqname');

  const channelIndices: { key: SkuChannelKey; idx: number }[] = [];
  for (const ch of SKU_CHANNELS) {
    const idx = colIdx.get(ch.key.toLowerCase());
    if (idx !== undefined) {
      channelIndices.push({ key: ch.key, idx });
    }
  }

  const warnings: string[] = [];
  if (xm3Idx === undefined) {
    warnings.push('В CSV не найден столбец xm3 (моточасы). Проверьте формат файла kompressor_watch.csv.');
  }

  const snapshots: SkuTelemetrySnapshot[] = [];
  let skippedRows = 0;

  for (let i = 1; i < rawLines.length; i++) {
    const cols = parseCsvLine(rawLines[i], delimiter);
    const dtInfo = parseWatchDateTime(cols[dtIdx] || '');
    if (!dtInfo) {
      skippedRows += 1;
      continue;
    }

    const ip = ipIdx !== undefined ? (cols[ipIdx] || '').trim() : '';
    const name = nameIdx !== undefined ? (cols[nameIdx] || '').trim() : '';
    const unitId = resolveUnitIdFromIpOrName(ip, name, units);
    if (!unitId) {
      skippedRows += 1;
      continue;
    }

    const xm3 = xm3Idx !== undefined ? (cols[xm3Idx] || '').trim() : '';
    const xm4 = xm4Idx !== undefined ? (cols[xm4Idx] || '').trim() : '';
    const x9 = x9Idx !== undefined ? (cols[x9Idx] || '').trim() : '';
    const readingMin = parseSkuDurationToMinutes(xm3);
    const toRemainingMin = parseSkuDurationToMinutes(xm4);
    const puskRaw = puskIdx !== undefined ? (cols[puskIdx] || '').trim().toLowerCase() : '';
    const pusk = puskRaw === '1' || puskRaw === 'true' || puskRaw === 'да' || puskRaw === 'пуск';

    const flags: number[] = [];
    if (flagsIdx !== undefined && cols[flagsIdx]) {
      for (const tok of cols[flagsIdx].split(/[,;\s]+/)) {
        const n = Number(tok.trim());
        if (Number.isFinite(n)) flags.push(n ? 1 : 0);
      }
    }

    const values: Partial<Record<SkuChannelKey, number>> = {};
    for (const ci of channelIndices) {
      const rawStr = (cols[ci.idx] || '').trim().replace(',', '.');
      if (rawStr !== '') {
        const n = Number(rawStr);
        if (Number.isFinite(n)) values[ci.key] = n;
      }
    }

    snapshots.push({
      id: `csv_${dtInfo.tsMs}_${unitId}_${i}`,
      unitId,
      ip: ip || units.find((u) => u.unitId === unitId)?.ip || '',
      port: 1966,
      capturedAt: new Date(dtInfo.tsMs).toISOString(),
      localDateTime: `${dtInfo.isoDate} ${dtInfo.timeHHMM}`,
      source: 'csv',
      online: true,
      name: name || units.find((u) => u.unitId === unitId)?.expectedName || unitId.toUpperCase(),
      pusk,
      xm3,
      xm4,
      x9,
      readingMin,
      toRemainingMin,
      flags,
      values,
      calibrated: false,
    });
  }

  snapshots.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));

  const latestByUnit: Partial<Record<SkuUnitId, SkuTelemetrySnapshot>> = {};
  for (const snap of snapshots) {
    latestByUnit[snap.unitId] = snap;
  }

  const shifts = groupSnapshotsIntoShiftImports(snapshots, shiftCfg);

  return {
    snapshots,
    latestByUnit,
    shifts,
    totalRows: rawLines.length - 1,
    skippedRows,
    warnings,
  };
}

/**
 * Groups telemetry snapshots into shift rows, picking the snapshot closest to shift end
 * (e.g. 20:10 for day shift, 08:10 for night shift) for each unit KU1/KU2/KU3.
 */
export function groupSnapshotsIntoShiftImports(
  snapshots: SkuTelemetrySnapshot[],
  shiftCfg?: Pick<ShelfRealizationConfig, 'dayStartTime' | 'nightStartTime'>
): SkuParsedShiftImport[] {
  interface UnitPick {
    readingMin: number;
    xm3: string;
    capturedAt: string;
    localDateTime: string;
    distMs: number;
    pusk: boolean;
  }
  const bucket = new Map<
    string,
    {
      isoDate: string;
      shiftKind: EquipmentShiftKind;
      units: Partial<Record<SkuUnitId, UnitPick>>;
    }
  >();

  for (const snap of snapshots) {
    if (!snap.online || snap.readingMin === null || snap.readingMin <= 0) continue;
    const localDt = snap.localDateTime || '';
    const dtParts = parseWatchDateTime(localDt) || (() => {
      const d = new Date(snap.capturedAt);
      if (Number.isNaN(d.getTime())) return null;
      const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
      return {
        isoDate: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
        timeHHMM: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
        tsMs: d.getTime(),
        isoTimestamp: snap.capturedAt,
      };
    })();
    if (!dtParts) continue;

    const target = mapTimestampToTargetShift(dtParts.isoDate, dtParts.timeHHMM, shiftCfg);
    const key = `${target.isoDate}__${target.shiftKind}`;
    let entry = bucket.get(key);
    if (!entry) {
      entry = { isoDate: target.isoDate, shiftKind: target.shiftKind, units: {} };
      bucket.set(key, entry);
    }
    const distMs = Math.abs(dtParts.tsMs - target.targetEndMs);
    const prev = entry.units[snap.unitId];
    if (!prev || distMs < prev.distMs) {
      entry.units[snap.unitId] = {
        readingMin: snap.readingMin,
        xm3: snap.xm3,
        capturedAt: snap.capturedAt,
        localDateTime: `${dtParts.isoDate} ${dtParts.timeHHMM}`,
        distMs,
        pusk: snap.pusk,
      };
    }
  }

  const order: Record<EquipmentShiftKind, number> = {
    '00:00 - 08:00': 0,
    day: 1,
    night: 2,
  };

  return Array.from(bucket.values())
    .sort((a, b) =>
      a.isoDate !== b.isoDate
        ? a.isoDate.localeCompare(b.isoDate)
        : order[a.shiftKind] - order[b.shiftKind]
    )
    .map((item) => ({
      isoDate: item.isoDate,
      shiftKind: item.shiftKind,
      ku1ReadingMin: item.units.ku1?.readingMin ?? null,
      ku2ReadingMin: item.units.ku2?.readingMin ?? null,
      ku3ReadingMin: item.units.ku3?.readingMin ?? null,
      ku1Xm3: item.units.ku1?.xm3,
      ku2Xm3: item.units.ku2?.xm3,
      ku3Xm3: item.units.ku3?.xm3,
      capturedTimeLabel:
        item.units.ku1?.localDateTime ||
        item.units.ku2?.localDateTime ||
        item.units.ku3?.localDateTime ||
        '',
    }));
}

/**
 * Parses pasted console text from kompressor_watch.py or kompressor_probe.py.
 */
export function parseKompressorConsoleText(
  text: string,
  units: SkuUnitConfig[] = DEFAULT_SKU_UNITS
): SkuTelemetrySnapshot[] {
  const lines = text.split(/\r?\n/);
  const now = new Date();
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  let currentDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const out: SkuTelemetrySnapshot[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const dateLine = /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})/.exec(line);
    if (dateLine) {
      currentDate = dateLine[1];
      continue;
    }

    // Match kompressor_watch summary line:
    // 14:22:01  192.168.3.105  Shelf 720 Георгиевск №1  ПУСК | наработка 14167 час 35 мин | до ТО 1832 час 24 мин (До следующего ТО3)
    const watchMatch =
      /^(\d{2}:\d{2}:\d{2})\s+(\d{1,3}(?:\.\d{1,3}){3})\s+(.+?)\s+(ПУСК|стоп)\s*\|\s*наработка\s+([^|]+?)\s*\|\s*до\s*ТО\s+([^(]+?)(?:\(([^)]*)\))?$/i.exec(
        line
      );
    if (watchMatch) {
      const [, timeStr, ip, name, puskWord, xm3, xm4, x9 = ''] = watchMatch;
      const unitId = resolveUnitIdFromIpOrName(ip, name, units);
      if (!unitId) continue;
      const readingMin = parseSkuDurationToMinutes(xm3);
      const toRemainingMin = parseSkuDurationToMinutes(xm4);
      const dt = parseWatchDateTime(`${currentDate} ${timeStr}`);
      out.push({
        id: `txt_${i}_${unitId}`,
        unitId,
        ip,
        port: 1966,
        capturedAt: dt ? new Date(dt.tsMs).toISOString() : new Date().toISOString(),
        localDateTime: `${currentDate} ${timeStr.slice(0, 5)}`,
        source: 'console',
        online: true,
        name: name.trim(),
        pusk: puskWord.toUpperCase() === 'ПУСК',
        xm3: xm3.trim(),
        xm4: xm4.trim(),
        x9: x9.trim(),
        readingMin,
        toRemainingMin,
        flags: [],
        values: {},
        calibrated: false,
      });
    }
  }

  return out;
}
