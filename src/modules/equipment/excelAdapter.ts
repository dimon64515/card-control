import * as XLSX from 'xlsx';
import {
  EquipmentBaseline,
  EquipmentDowntimeEntry,
  EquipmentJournalDocument,
  EquipmentSettings,
  EquipmentShiftEntry,
  EquipmentShiftKind,
} from './types';
import {
  computeEquipmentRows,
  formatDurationHMS,
  formatMeterHM,
  isoToRuDate,
  parseHoursMinutes,
  parseLocalizedNumber,
  shiftKindLabel,
  sortEntries,
} from './formulaEngine';
import { buildPivotTree } from './pivotEngine';
import {
  computeMeasurementRows,
  computeShiftDensityRows,
  createDefaultDensityControlState,
  trafficLightLabelRu,
} from './densityEngine';
import {
  computeDowntimeDurationMin,
  formatDowntimeDateTimeRu,
  formatDowntimeDurationHMS,
} from './downtimeEngine';

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function parseExcelDate(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value) && value > 20000 && value < 100000) {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${parsed.y}-${pad2(parsed.m)}-${pad2(parsed.d)}`;
    }
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${pad2(value.getMonth() + 1)}-${pad2(value.getDate())}`;
  }
  const str = String(value).trim();
  let m = /^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{2,4})/.exec(str);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${pad2(mo)}-${pad2(d)}`;
    }
  }
  m = /^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/.exec(str);
  if (m) {
    return `${Number(m[1])}-${pad2(Number(m[2]))}-${pad2(Number(m[3]))}`;
  }
  return null;
}

function normalizeText(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).replace(/\s+/g, ' ').trim();
}

function parseShiftKind(raw: string): EquipmentShiftKind | 'daily' | null {
  const lower = raw.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!lower) return null;
  if (lower.includes('сутки') || lower.includes('итог') || lower.includes('всего')) {
    return 'daily';
  }
  if (/00[:.]00\s*[-–—]\s*08[:.]00/.test(lower)) {
    return '00:00 - 08:00';
  }
  if (lower.includes('день') || lower.includes('днев')) return 'day';
  if (lower.includes('ноч')) return 'night';
  return null;
}

export type EquipmentImportMode = 'merge' | 'replace';

export interface EquipmentMergeStats {
  added: number;
  updated: number;
  skippedDuplicates: number;
  total: number;
}

export interface ExcelImportResult {
  entries: EquipmentShiftEntry[];
  baseline: EquipmentBaseline | null;
  detectedElecMultiplier: number | null;
  sheetName: string;
  machinists: string[];
  fillers: string[];
}

function decodeCsvBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  // UTF-8 BOM check
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  // If UTF-8 produced replacement characters, decode as Windows-1251
  if (utf8.includes('\uFFFD')) {
    return new TextDecoder('windows-1251').decode(bytes);
  }
  return utf8;
}

function parseSemicolonCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ';') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function isLikelyCsvBuffer(buffer: ArrayBuffer, fileName?: string): boolean {
  if (fileName && fileName.toLowerCase().endsWith('.csv')) return true;
  const bytes = new Uint8Array(buffer);
  // ZIP (xlsx/xlsm) starts with PK\x03\x04; OLE2 (xls) starts with D0 CF 11 E0
  if (bytes.length >= 4) {
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) return false;
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return false;
  }
  const head = decodeCsvBuffer(buffer.slice(0, 512));
  return head.includes(';');
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function importEquipmentFromWorkbook(
  buffer: ArrayBuffer,
  currentSettings: EquipmentSettings,
  fileName?: string
): ExcelImportResult {
  let detectedElecMultiplier: number | null = null;
  let targetSheetName = 'CSV';
  let rows: unknown[][] = [];

  if (isLikelyCsvBuffer(buffer, fileName)) {
    const csvText = decodeCsvBuffer(buffer);
    rows = parseSemicolonCsv(csvText);
    targetSheetName = fileName || 'CSV';
  } else {
    const wb = XLSX.read(buffer, {
      type: 'array',
      cellDates: false,
      cellNF: false,
      cellStyles: false,
    });

    if (wb.SheetNames.length === 0) {
      throw new Error('В файле Excel не найдено ни одного листа.');
    }

    // Try to read Служебный!$D$2 electricity multiplier if sheet exists
    const serviceSheetName = wb.SheetNames.find((s) => s.toLowerCase().includes('служеб'));
    if (serviceSheetName) {
      const sSheet = wb.Sheets[serviceSheetName];
      const d2 = sSheet?.['D2']?.v;
      const parsedD2 = parseLocalizedNumber(d2);
      if (parsedD2 !== null && parsedD2 > 0 && parsedD2 <= 100_000) {
        detectedElecMultiplier = parsedD2;
      }
    }

    // Locate main journal sheet
    targetSheetName =
      wb.SheetNames.find((s) => s.toLowerCase().includes('журнал показателей')) ||
      wb.SheetNames.find((s) => s.toLowerCase().includes('журнал')) ||
      wb.SheetNames[0];

    const sheet = wb.Sheets[targetSheetName];
    rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: true,
      defval: '',
    });
  }

  // Find header row
  let headerIdx = -1;
  let headers: string[] = [];
  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    const row = rows[i];
    if (!Array.isArray(row)) continue;
    const norm = row.map((c) => normalizeText(c).toLowerCase());
    const hasDate = norm.some((c) => c === 'дата' || c.startsWith('дата '));
    const hasShift = norm.some((c) => c === 'смена' || c.includes('смен'));
    if (hasDate && hasShift) {
      headerIdx = i;
      headers = norm;
      break;
    }
  }

  if (headerIdx === -1) {
    throw new Error(
      `На листе «${targetSheetName}» не найдена шапка таблицы с колонками «Дата» и «Смена».`
    );
  }

  const findCol = (patterns: string[], fallback = -1): number => {
    const idx = headers.findIndex((h) => patterns.some((p) => h.includes(p)));
    return idx !== -1 ? idx : fallback;
  };

  const colDate = findCol(['дата'], 0);
  const colShift = findCol(['смена'], 1);
  const colMachinist = findCol(['машинист'], 2);
  const colFiller = findCol(['наполнител'], 3);
  const colKu1 = findCol(['ввод ку 1', 'показания ку 1'], 4);
  const colKu2 = findCol(['ввод ку 2', 'показания ку 2'], 5);
  const colKu3 = findCol(['ввод ку 3', 'показания ку 3'], 6);
  const colKu1Delta = findCol(['наработка ску 1', 'наработка  ску 1'], 10);
  const colKu2Delta = findCol(['наработка ску 2', 'наработка  ску 2'], 11);
  const colKu3Delta = findCol(['наработка ску 3', 'наработка  ску 3'], 12);
  const colKuTotal = findCol(['наработка ску с начала месяца'], 13);
  const colElec = findCol(['показания счетчика эл', 'показания счётчика эл'], 14);
  const colElecConsumed = findCol(['расход счетчика эл', 'расход счётчика эл'], 15);
  const colVehicles = findCol(['заправлено автомоб', 'заправлено авто'], 17);
  const colCash = findCol(['реализовано наличк', 'наличк'], 18);
  const colBank = findCol(['реализовано банковск', 'банковск'], 19);
  const colFuel = findCol(['реализовано топлив', 'топливн'], 20);
  const colStmt = findCol(['ведомост'], 21);
  const colSoldTotal = findCol(['реализовано всего. м3', 'реализовано всего'], 22);
  const colUzgDirect = findCol(['узг прямой', 'узг'], 24);
  const colGasInShift = findCol(['поступило газа на вход'], 26);

  const entries: EquipmentShiftEntry[] = [];
  const seenIds = new Set<string>();
  const machinistSet = new Set<string>(currentSettings.machinists);
  const fillerSet = new Set<string>(currentSettings.fillers);
  let lastIsoDate: string | null = null;

  // Keep raw rows of the very first populated day so we can back-calculate a mid-month baseline
  let firstDayIso: string | null = null;
  const firstDayShiftRawRows: unknown[][] = [];
  let firstDayDailyRawRow: unknown[] | null = null;

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!Array.isArray(row) || row.length === 0) continue;

    const parsedDate = parseExcelDate(row[colDate]);
    if (parsedDate) lastIsoDate = parsedDate;
    const shiftRaw = normalizeText(row[colShift]);
    const kind = parseShiftKind(shiftRaw);

    if (kind === 'daily') {
      if (firstDayIso && lastIsoDate === firstDayIso && !firstDayDailyRawRow) {
        firstDayDailyRawRow = row;
      }
      continue;
    }

    if (!lastIsoDate || !kind) continue;

    const ku1ReadingMin = colKu1 >= 0 ? parseHoursMinutes(row[colKu1]) : null;
    const ku2ReadingMin = colKu2 >= 0 ? parseHoursMinutes(row[colKu2]) : null;
    const ku3ReadingMin = colKu3 >= 0 ? parseHoursMinutes(row[colKu3]) : null;
    const elecReading = colElec >= 0 ? parseLocalizedNumber(row[colElec]) : null;
    const vehiclesCountRaw = colVehicles >= 0 ? parseLocalizedNumber(row[colVehicles]) : null;
    const vehiclesCount = vehiclesCountRaw !== null ? Math.round(vehiclesCountRaw) : null;
    const soldCashM3 = colCash >= 0 ? parseLocalizedNumber(row[colCash]) : null;
    const soldBankM3 = colBank >= 0 ? parseLocalizedNumber(row[colBank]) : null;
    const soldFuelCardM3 = colFuel >= 0 ? parseLocalizedNumber(row[colFuel]) : null;
    const soldStatementM3 = colStmt >= 0 ? parseLocalizedNumber(row[colStmt]) : null;
    const uzgDirectM3 = colUzgDirect >= 0 ? parseLocalizedNumber(row[colUzgDirect]) : null;

    // Skip blank future template rows (e.g. rows with #ЗНАЧ! and no readings/sales)
    const hasAnyValue =
      ku1ReadingMin !== null ||
      ku2ReadingMin !== null ||
      ku3ReadingMin !== null ||
      elecReading !== null ||
      vehiclesCount !== null ||
      soldCashM3 !== null ||
      soldBankM3 !== null ||
      soldFuelCardM3 !== null ||
      soldStatementM3 !== null ||
      uzgDirectM3 !== null;
    if (!hasAnyValue) continue;

    const machinist = colMachinist >= 0 ? normalizeText(row[colMachinist]) : '';
    const filler = colFiller >= 0 ? normalizeText(row[colFiller]) : '';
    if (machinist) machinistSet.add(machinist);
    if (filler) fillerSet.add(filler);

    if (!firstDayIso) firstDayIso = lastIsoDate;
    if (lastIsoDate === firstDayIso) {
      firstDayShiftRawRows.push(row);
    }

    const baseId = `${lastIsoDate}_${kind === '00:00 - 08:00' ? '00-08' : kind}`;
    const id = seenIds.has(baseId) ? `${baseId}_${i}` : baseId;
    seenIds.add(id);

    entries.push({
      id,
      isoDate: lastIsoDate,
      shiftKind: kind,
      machinist,
      filler,
      ku1ReadingMin,
      ku2ReadingMin,
      ku3ReadingMin,
      elecReading,
      vehiclesCount,
      soldCashM3,
      soldBankM3,
      soldFuelCardM3: soldFuelCardM3 ?? 0,
      soldStatementM3: soldStatementM3 ?? 0,
      uzgDirectM3,
      realizationSource: 'manual',
    });
  }

  if (entries.length === 0) {
    throw new Error(
      `На листе «${targetSheetName}» не найдено ни одной заполненной сменной строки (день / ночь / 00:00 - 08:00).`
    );
  }

  // Auto-back-calculate baseline if the sheet starts mid-month and includes delta / сутки columns
  let baseline: EquipmentBaseline | null = null;
  const mult = detectedElecMultiplier ?? currentSettings.elecMultiplier ?? 200;
  if (firstDayIso && firstDayShiftRawRows.length > 0) {
    const firstRow = firstDayShiftRawRows[0];
    const rKu1 = entries[0].ku1ReadingMin;
    const rKu2 = entries[0].ku2ReadingMin;
    const rKu3 = entries[0].ku3ReadingMin;
    const rElec = entries[0].elecReading;
    const rUzg = entries[0].uzgDirectM3;

    const dKu1 = colKu1Delta >= 0 ? parseHoursMinutes(firstRow[colKu1Delta]) : null;
    const dKu2 = colKu2Delta >= 0 ? parseHoursMinutes(firstRow[colKu2Delta]) : null;
    const dKu3 = colKu3Delta >= 0 ? parseHoursMinutes(firstRow[colKu3Delta]) : null;
    const dElec = colElecConsumed >= 0 ? parseLocalizedNumber(firstRow[colElecConsumed]) : null;
    const dUzg = colGasInShift >= 0 ? parseLocalizedNumber(firstRow[colGasInShift]) : null;

    const prevKu1 = rKu1 !== null && dKu1 !== null && rKu1 >= dKu1 ? rKu1 - dKu1 : null;
    const prevKu2 = rKu2 !== null && dKu2 !== null && rKu2 >= dKu2 ? rKu2 - dKu2 : null;
    const prevKu3 = rKu3 !== null && dKu3 !== null && rKu3 >= dKu3 ? rKu3 - dKu3 : null;
    const prevElec =
      rElec !== null && dElec !== null && dElec >= 0 ? round3(rElec - dElec / mult) : null;
    const prevUzg = rUzg !== null && dUzg !== null && rUzg >= dUzg ? round2(rUzg - dUzg) : null;

    if (prevKu1 !== null || prevElec !== null || prevUzg !== null) {
      let cumKuTotalMin = 0;
      let cumColNMin = 0;
      let cumElecKwh = 0;
      let cumVehicles = 0;
      let cumSoldCashM3 = 0;
      let cumSoldBankM3 = 0;
      let cumSoldFuelCardM3 = 0;
      let cumSoldTotalM3 = 0;
      let cumGasInM3 = 0;

      if (!firstDayIso.endsWith('-01') && firstDayDailyRawRow) {
        const dayKuSum = firstDayShiftRawRows.reduce(
          (acc, r) => acc + (colKuTotal >= 0 ? (parseHoursMinutes(r[colKuTotal]) ?? 0) : 0),
          0
        );
        const dayElecSum = firstDayShiftRawRows.reduce(
          (acc, r) => acc + (colElecConsumed >= 0 ? (parseLocalizedNumber(r[colElecConsumed]) ?? 0) : 0),
          0
        );
        const dayVehSum = firstDayShiftRawRows.reduce(
          (acc, r) => acc + (colVehicles >= 0 ? (parseLocalizedNumber(r[colVehicles]) ?? 0) : 0),
          0
        );
        const dayCashSum = firstDayShiftRawRows.reduce(
          (acc, r) => acc + (colCash >= 0 ? (parseLocalizedNumber(r[colCash]) ?? 0) : 0),
          0
        );
        const dayBankSum = firstDayShiftRawRows.reduce(
          (acc, r) => acc + (colBank >= 0 ? (parseLocalizedNumber(r[colBank]) ?? 0) : 0),
          0
        );
        const dayFuelSum = firstDayShiftRawRows.reduce(
          (acc, r) => acc + (colFuel >= 0 ? (parseLocalizedNumber(r[colFuel]) ?? 0) : 0),
          0
        );
        const daySoldSum = firstDayShiftRawRows.reduce(
          (acc, r) => acc + (colSoldTotal >= 0 ? (parseLocalizedNumber(r[colSoldTotal]) ?? 0) : 0),
          0
        );
        const dayGasSum = firstDayShiftRawRows.reduce(
          (acc, r) => acc + (colGasInShift >= 0 ? (parseLocalizedNumber(r[colGasInShift]) ?? 0) : 0),
          0
        );

        const dailyKuCum = colKu1Delta >= 0 ? parseHoursMinutes(firstDayDailyRawRow[colKu1Delta]) : null;
        const dailyColN = colKuTotal >= 0 ? parseHoursMinutes(firstDayDailyRawRow[colKuTotal]) : null;
        const dailyElec = colElecConsumed >= 0 ? parseLocalizedNumber(firstDayDailyRawRow[colElecConsumed]) : null;
        const dailyVeh = colVehicles >= 0 ? parseLocalizedNumber(firstDayDailyRawRow[colVehicles]) : null;
        const dailyCash = colCash >= 0 ? parseLocalizedNumber(firstDayDailyRawRow[colCash]) : null;
        const dailyBank = colBank >= 0 ? parseLocalizedNumber(firstDayDailyRawRow[colBank]) : null;
        const dailyFuel = colFuel >= 0 ? parseLocalizedNumber(firstDayDailyRawRow[colFuel]) : null;
        const dailySold = colSoldTotal >= 0 ? parseLocalizedNumber(firstDayDailyRawRow[colSoldTotal]) : null;
        const dailyGas = colGasInShift >= 0 ? parseLocalizedNumber(firstDayDailyRawRow[colGasInShift]) : null;

        if (dailyKuCum !== null && dailyKuCum >= dayKuSum) cumKuTotalMin = dailyKuCum - dayKuSum;
        if (dailyColN !== null && dailyKuCum !== null && dailyColN >= dailyKuCum) {
          cumColNMin = dailyColN - dailyKuCum;
        }
        if (dailyElec !== null && dailyElec >= dayElecSum) cumElecKwh = round2(dailyElec - dayElecSum);
        if (dailyVeh !== null && dailyVeh >= dayVehSum) cumVehicles = Math.round(dailyVeh - dayVehSum);
        if (dailyCash !== null && dailyCash >= dayCashSum) cumSoldCashM3 = round2(dailyCash - dayCashSum);
        if (dailyBank !== null && dailyBank >= dayBankSum) cumSoldBankM3 = round2(dailyBank - dayBankSum);
        if (dailyFuel !== null && dailyFuel >= dayFuelSum) cumSoldFuelCardM3 = round2(dailyFuel - dayFuelSum);
        if (dailySold !== null && dailySold >= daySoldSum) cumSoldTotalM3 = round2(dailySold - daySoldSum);
        if (dailyGas !== null && dailyGas >= dayGasSum) cumGasInM3 = round2(dailyGas - dayGasSum);
      }

      baseline = {
        monthKey: firstDayIso.slice(0, 7),
        prevKu1ReadingMin: prevKu1,
        prevKu2ReadingMin: prevKu2,
        prevKu3ReadingMin: prevKu3,
        prevElecReading: prevElec,
        prevUzgDirectM3: prevUzg,
        cumKuTotalMin,
        cumColNMin,
        cumElecKwh,
        cumVehicles,
        cumSoldCashM3,
        cumSoldBankM3,
        cumSoldFuelCardM3,
        cumSoldTotalM3,
        cumGasInM3,
      };
    }
  }

  return {
    entries,
    baseline,
    detectedElecMultiplier,
    sheetName: targetSheetName,
    machinists: Array.from(machinistSet).sort((a, b) => a.localeCompare(b, 'ru')),
    fillers: Array.from(fillerSet).sort((a, b) => a.localeCompare(b, 'ru')),
  };
}

function canonicalShiftId(isoDate: string, shiftKind: EquipmentShiftKind): string {
  return `${isoDate}_${shiftKind === '00:00 - 08:00' ? '00-08' : shiftKind}`;
}

function sanitizeFiniteNumber(value: unknown, integer = false): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : parseLocalizedNumber(value);
  if (num === null || !Number.isFinite(num)) return null;
  return integer ? Math.round(num) : num;
}

function entryHasAnyReadings(e: EquipmentShiftEntry): boolean {
  return (
    e.ku1ReadingMin !== null ||
    e.ku2ReadingMin !== null ||
    e.ku3ReadingMin !== null ||
    e.elecReading !== null ||
    e.vehiclesCount !== null ||
    e.soldCashM3 !== null ||
    e.soldBankM3 !== null ||
    (e.soldFuelCardM3 !== null && e.soldFuelCardM3 !== 0) ||
    (e.soldStatementM3 !== null && e.soldStatementM3 !== 0) ||
    e.uzgDirectM3 !== null
  );
}

function sanitizeBaseline(raw: unknown): EquipmentBaseline | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  const monthKey = typeof b.monthKey === 'string' ? b.monthKey.trim() : '';
  if (!/^\d{4}-\d{2}$/.test(monthKey)) return null;

  return {
    monthKey,
    prevKu1ReadingMin: sanitizeFiniteNumber(b.prevKu1ReadingMin, true),
    prevKu2ReadingMin: sanitizeFiniteNumber(b.prevKu2ReadingMin, true),
    prevKu3ReadingMin: sanitizeFiniteNumber(b.prevKu3ReadingMin, true),
    prevElecReading: sanitizeFiniteNumber(b.prevElecReading, false),
    prevUzgDirectM3: sanitizeFiniteNumber(b.prevUzgDirectM3, false),
    cumKuTotalMin: sanitizeFiniteNumber(b.cumKuTotalMin, true) ?? 0,
    cumColNMin: sanitizeFiniteNumber(b.cumColNMin, true) ?? 0,
    cumElecKwh: sanitizeFiniteNumber(b.cumElecKwh, false) ?? 0,
    cumVehicles: sanitizeFiniteNumber(b.cumVehicles, true) ?? 0,
    cumSoldCashM3: sanitizeFiniteNumber(b.cumSoldCashM3, false) ?? 0,
    cumSoldBankM3: sanitizeFiniteNumber(b.cumSoldBankM3, false) ?? 0,
    cumSoldFuelCardM3: sanitizeFiniteNumber(b.cumSoldFuelCardM3, false) ?? 0,
    cumSoldTotalM3: sanitizeFiniteNumber(b.cumSoldTotalM3, false) ?? 0,
    cumGasInM3: sanitizeFiniteNumber(b.cumGasInM3, false) ?? 0,
  };
}

function normalizeJsonShiftKind(raw: unknown): EquipmentShiftKind | null {
  if (raw === '00:00 - 08:00' || raw === 'day' || raw === 'night') return raw;
  const parsed = parseShiftKind(normalizeText(raw));
  return parsed && parsed !== 'daily' ? parsed : null;
}

/**
 * Parses a prepared JSON journal file (full EquipmentJournalDocument,
 * `{ entries, baseline?, settings? }`, or bare `EquipmentShiftEntry[]`).
 */
export function parseEquipmentJournalJson(
  text: string,
  currentSettings: EquipmentSettings,
  fileName = 'JSON'
): ExcelImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('Файл не является корректным JSON. Проверьте синтаксис файла.');
  }

  let rawEntries: unknown[] = [];
  let rawBaseline: unknown = null;
  let detectedElecMultiplier: number | null = null;
  const machinistSet = new Set<string>(currentSettings.machinists);
  const fillerSet = new Set<string>(currentSettings.fillers);

  if (Array.isArray(parsed)) {
    rawEntries = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (!Array.isArray(obj.entries)) {
      throw new Error('В JSON-файле не найден массив смен "entries".');
    }
    rawEntries = obj.entries;
    rawBaseline = obj.baseline ?? null;
    if (obj.settings && typeof obj.settings === 'object') {
      const s = obj.settings as Record<string, unknown>;
      const mult = sanitizeFiniteNumber(s.elecMultiplier, false);
      if (mult !== null && mult > 0 && mult <= 100_000) {
        detectedElecMultiplier = mult;
      }
      if (Array.isArray(s.machinists)) {
        for (const m of s.machinists) {
          const clean = normalizeText(m);
          if (clean) machinistSet.add(clean);
        }
      }
      if (Array.isArray(s.fillers)) {
        for (const f of s.fillers) {
          const clean = normalizeText(f);
          if (clean) fillerSet.add(clean);
        }
      }
    }
  } else {
    throw new Error('Ожидается JSON-объект с полем "entries" или массив смен.');
  }

  const byKey = new Map<string, EquipmentShiftEntry>();

  for (const item of rawEntries) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const isoDateRaw = typeof row.isoDate === 'string' ? row.isoDate.trim() : '';
    const isoDate = /^\d{4}-\d{2}-\d{2}$/.test(isoDateRaw)
      ? isoDateRaw
      : parseExcelDate(row.isoDate);
    const shiftKind = normalizeJsonShiftKind(row.shiftKind);
    if (!isoDate || !shiftKind) continue;

    const machinist = normalizeText(row.machinist);
    const filler = normalizeText(row.filler);
    if (machinist) machinistSet.add(machinist);
    if (filler) fillerSet.add(filler);

    const ku1ReadingMin =
      typeof row.ku1ReadingMin === 'string'
        ? parseHoursMinutes(row.ku1ReadingMin)
        : sanitizeFiniteNumber(row.ku1ReadingMin, true);
    const ku2ReadingMin =
      typeof row.ku2ReadingMin === 'string'
        ? parseHoursMinutes(row.ku2ReadingMin)
        : sanitizeFiniteNumber(row.ku2ReadingMin, true);
    const ku3ReadingMin =
      typeof row.ku3ReadingMin === 'string'
        ? parseHoursMinutes(row.ku3ReadingMin)
        : sanitizeFiniteNumber(row.ku3ReadingMin, true);

    const entry: EquipmentShiftEntry = {
      id: canonicalShiftId(isoDate, shiftKind),
      isoDate,
      shiftKind,
      machinist,
      filler,
      ku1ReadingMin,
      ku2ReadingMin,
      ku3ReadingMin,
      elecReading: sanitizeFiniteNumber(row.elecReading, false),
      vehiclesCount: sanitizeFiniteNumber(row.vehiclesCount, true),
      soldCashM3: sanitizeFiniteNumber(row.soldCashM3, false),
      soldBankM3: sanitizeFiniteNumber(row.soldBankM3, false),
      soldFuelCardM3: sanitizeFiniteNumber(row.soldFuelCardM3, false) ?? 0,
      soldStatementM3: sanitizeFiniteNumber(row.soldStatementM3, false) ?? 0,
      uzgDirectM3: sanitizeFiniteNumber(row.uzgDirectM3, false),
      realizationSource: row.realizationSource === 'shelf' ? 'shelf' : 'manual',
      ...(typeof row.realizationSyncedAt === 'string'
        ? { realizationSyncedAt: row.realizationSyncedAt }
        : {}),
    };

    const key = `${isoDate}__${shiftKind}`;
    const existing = byKey.get(key);
    if (!existing || (!entryHasAnyReadings(existing) && entryHasAnyReadings(entry))) {
      byKey.set(key, entry);
    }
  }

  const entries = sortEntries(Array.from(byKey.values()));
  if (entries.length === 0) {
    throw new Error('В JSON-файле не найдено ни одной корректной смены (isoDate + shiftKind).');
  }

  return {
    entries,
    baseline: sanitizeBaseline(rawBaseline),
    detectedElecMultiplier,
    sheetName: fileName,
    machinists: Array.from(machinistSet).sort((a, b) => a.localeCompare(b, 'ru')),
    fillers: Array.from(fillerSet).sort((a, b) => a.localeCompare(b, 'ru')),
  };
}

/**
 * Merges or replaces journal entries safely without duplicates by (isoDate, shiftKind).
 * Automatically preserves or replaces the mid-month baseline depending on which dataset starts earlier.
 */
export function mergeEquipmentJournals(
  existing: EquipmentJournalDocument,
  incoming: ExcelImportResult,
  mode: EquipmentImportMode,
  fileName: string
): { nextDoc: EquipmentJournalDocument; stats: EquipmentMergeStats } {
  const dismissedMachSet = new Set(
    (existing.settings.dismissedMachinists || []).map((n) => n.trim().toLowerCase())
  );
  const dismissedFillSet = new Set(
    (existing.settings.dismissedFillers || []).map((n) => n.trim().toLowerCase())
  );

  const dedupeActive = (list: string[], dismissedSet: Set<string>): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of list) {
      const clean = raw.trim().replace(/\s+/g, ' ');
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (dismissedSet.has(key) || seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
    }
    return out.sort((a, b) => a.localeCompare(b, 'ru'));
  };

  const machinists = dedupeActive(
    [...existing.settings.machinists, ...incoming.machinists],
    dismissedMachSet
  );

  const fillers = dedupeActive(
    [...existing.settings.fillers, ...incoming.fillers],
    dismissedFillSet
  );

  if (mode === 'replace') {
    const dedup = new Map<string, EquipmentShiftEntry>();
    for (const e of incoming.entries) {
      const key = `${e.isoDate}__${e.shiftKind}`;
      const normalized: EquipmentShiftEntry = {
        ...e,
        id: canonicalShiftId(e.isoDate, e.shiftKind),
      };
      if (!dedup.has(key)) {
        dedup.set(key, normalized);
      }
    }
    const sortedEntries = sortEntries(Array.from(dedup.values()));
    return {
      nextDoc: {
        ...existing,
        sourceLabel: fileName,
        baseline: incoming.baseline,
        settings: {
          ...existing.settings,
          elecMultiplier: incoming.detectedElecMultiplier ?? existing.settings.elecMultiplier,
          machinists,
          fillers,
        },
        entries: sortedEntries,
      },
      stats: {
        added: sortedEntries.length,
        updated: 0,
        skippedDuplicates: 0,
        total: sortedEntries.length,
      },
    };
  }

  // Merge without duplicates by (isoDate, shiftKind)
  const existingSorted = sortEntries(existing.entries);
  const incomingSorted = sortEntries(incoming.entries);
  const existingMinDate = existingSorted[0]?.isoDate ?? null;
  const incomingMinDate = incomingSorted[0]?.isoDate ?? null;

  const byKey = new Map<string, EquipmentShiftEntry>();
  for (const e of existingSorted) {
    const key = `${e.isoDate}__${e.shiftKind}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        ...e,
        id: canonicalShiftId(e.isoDate, e.shiftKind),
      });
    }
  }

  let added = 0;
  let updated = 0;
  let skippedDuplicates = 0;

  for (const raw of incomingSorted) {
    const key = `${raw.isoDate}__${raw.shiftKind}`;
    const normalized: EquipmentShiftEntry = {
      ...raw,
      id: canonicalShiftId(raw.isoDate, raw.shiftKind),
    };
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, normalized);
      added++;
    } else if (!entryHasAnyReadings(prev) && entryHasAnyReadings(normalized)) {
      byKey.set(key, normalized);
      updated++;
    } else {
      skippedDuplicates++;
    }
  }

  const mergedEntries = sortEntries(Array.from(byKey.values()));

  // Choose baseline corresponding to whichever dataset starts earliest
  let nextBaseline: EquipmentBaseline | null = existing.baseline;
  if (!existingMinDate) {
    nextBaseline = incoming.baseline;
  } else if (incomingMinDate && incomingMinDate < existingMinDate) {
    nextBaseline = incoming.baseline;
  } else if (incomingMinDate && incomingMinDate === existingMinDate) {
    nextBaseline = existing.baseline ?? incoming.baseline;
  }

  const firstIso = mergedEntries[0]?.isoDate;
  const lastIso = mergedEntries[mergedEntries.length - 1]?.isoDate;
  const sourceLabel =
    firstIso && lastIso
      ? `Исторические данные АГНКС (${isoToRuDate(firstIso)} – ${isoToRuDate(lastIso)})`
      : fileName;

  return {
    nextDoc: {
      ...existing,
      sourceLabel,
      baseline: nextBaseline,
      settings: {
        ...existing.settings,
        elecMultiplier: incoming.detectedElecMultiplier ?? existing.settings.elecMultiplier,
        machinists,
        fillers,
      },
      entries: mergedEntries,
    },
    stats: {
      added,
      updated,
      skippedDuplicates,
      total: mergedEntries.length,
    },
  };
}

/**
 * Exports the equipment journal to a familiar Excel workbook (.xlsx)
 * with two sheets: «Журнал показателей» (including real Excel formulas!)
 * and «Служебный» (storing the electricity multiplier in D2).
 */
export function exportEquipmentToXlsx(
  doc: EquipmentJournalDocument,
  monthFilter?: string | null
): void {
  const allRows = computeEquipmentRows(doc);
  const rows = monthFilter
    ? allRows.filter((r) => r.monthKey === monthFilter)
    : allRows;

  const headers = [
    'Дата',
    'Смена',
    'Фамилия машиниста',
    'Фамилия наполнителя',
    'Ввод КУ 1, ч',
    'Ввод КУ 2, ч',
    'Ввод КУ 3, ч',
    'Наработка СКУ 1 за смену., ч',
    'Наработка СКУ 2 за смену., ч',
    'Наработка СКУ 3 за смену., ч',
    'Наработка СКУ с начала месяца., ч',
    'Показания счетчика эл.эн. кВч',
    'Расход счетчика эл.эн. кВч',
    'Расход АГНКС с начала месяца кВч',
    'Заправлено автомобилей., ед',
    'реализовано наличка. м3',
    'реализовано банковская. м3',
    'реализовано топливная, м3',
    'Ведомость м3',
    'реализовано всего. м3',
    'УЗГ прямой м3',
    'Поступило газа на вход АГНКС смена',
    'Поступило газа с начала месяца',
    'УРЭ кВт/ч.м.3',
    'Производительность станции м3/ч',
    'Расбаланс, м3',
    'Расбаланс, %',
  ];

  const aoa: (string | number | { f: string; v?: number | string })[][] = [headers];

  rows.forEach((r, idx) => {
    const excelRow = idx + 2; // 1-indexed, header is row 1
    if (r.rowType === 'shift') {
      aoa.push([
        r.dateRu,
        shiftKindLabel(r.entry.shiftKind),
        r.entry.machinist,
        r.entry.filler,
        formatMeterHM(r.entry.ku1ReadingMin),
        formatMeterHM(r.entry.ku2ReadingMin),
        formatMeterHM(r.entry.ku3ReadingMin),
        formatDurationHMS(r.ku1DeltaMin),
        formatDurationHMS(r.ku2DeltaMin),
        formatDurationHMS(r.ku3DeltaMin),
        formatDurationHMS(r.kuTotalShiftMin),
        r.entry.elecReading ?? '',
        r.elecConsumedKwh,
        '',
        r.entry.vehiclesCount ?? '',
        r.entry.soldCashM3 ?? '',
        r.entry.soldBankM3 ?? '',
        r.entry.soldFuelCardM3 ?? '',
        r.entry.soldStatementM3 ?? '',
        { f: `SUM(P${excelRow}:S${excelRow})`, v: r.soldTotalM3 },
        r.entry.uzgDirectM3 ?? '',
        r.gasInShiftM3,
        r.gasInMonthM3,
        { f: `IFERROR(M${excelRow}/T${excelRow},0)`, v: r.ureKwhPerM3 },
        r.productivityM3PerH,
        { f: `V${excelRow}-T${excelRow}`, v: r.imbalanceM3 },
        { f: `IFERROR(Z${excelRow}/T${excelRow},0)`, v: r.imbalancePct },
      ]);
    } else {
      aoa.push([
        r.dateRu,
        'сутки',
        '',
        '',
        '',
        '',
        '',
        formatDurationHMS(r.kuMonthCumMin),
        '',
        '',
        formatDurationHMS(r.colNMin),
        r.elecLastReading ?? '',
        r.elecMonthKwh,
        { f: `M${excelRow}`, v: r.elecMonthKwh },
        r.vehiclesMonth,
        r.soldCashMonthM3,
        r.soldBankMonthM3,
        r.soldFuelCardMonthM3,
        '',
        r.soldTotalMonthM3,
        '',
        r.gasInMonthM3,
        { f: `V${excelRow}`, v: r.gasInMonthM3 },
        { f: `IFERROR(M${excelRow}/T${excelRow},0)`, v: r.ureKwhPerM3 },
        r.productivityM3PerH,
        { f: `V${excelRow}-T${excelRow}`, v: r.imbalanceM3 },
        { f: `IFERROR(Z${excelRow}/T${excelRow},0)`, v: r.imbalancePct },
      ]);
    }
  });

  const wsJournal = XLSX.utils.aoa_to_sheet(aoa);
  wsJournal['!cols'] = [
    { wch: 11 },
    { wch: 14 },
    { wch: 16 },
    { wch: 16 },
    { wch: 11 },
    { wch: 11 },
    { wch: 11 },
    { wch: 12 },
    { wch: 12 },
    { wch: 12 },
    { wch: 13 },
    { wch: 13 },
    { wch: 12 },
    { wch: 13 },
    { wch: 10 },
    { wch: 12 },
    { wch: 12 },
    { wch: 11 },
    { wch: 11 },
    { wch: 13 },
    { wch: 13 },
    { wch: 12 },
    { wch: 13 },
    { wch: 9 },
    { wch: 10 },
    { wch: 11 },
    { wch: 10 },
  ];

  // Format percent column AA (col index 26)
  for (let r = 2; r <= aoa.length; r++) {
    const cellRef = `AA${r}`;
    if (wsJournal[cellRef]) {
      wsJournal[cellRef].z = '0.0%';
    }
  }

  const wsService = XLSX.utils.aoa_to_sheet([
    ['Параметр', 'Описание', 'Ед. изм.', 'Значение'],
    ['Коэффициент трансформации', 'Множитель счётчика электроэнергии (D2)', 'к-т', doc.settings.elecMultiplier],
    ['Порог светофора расбаланса', 'Зелёный сигнал при значении <= порога', 'м3', doc.settings.imbalanceGreenMaxM3],
  ]);
  wsService['!cols'] = [{ wch: 28 }, { wch: 42 }, { wch: 10 }, { wch: 14 }];

  const allShifts: EquipmentShiftKind[] = ['00:00 - 08:00', 'day', 'night'];
  const wsMoto = buildMotoWorksheet(rows, allShifts);
  const wsKso = buildKsoWorksheet(rows, allShifts);
  const wsBalance = buildBalanceWorksheet(rows, allShifts);

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsJournal, 'Журнал показателей');
  XLSX.utils.book_append_sheet(wb, wsMoto, 'Моточасы');
  XLSX.utils.book_append_sheet(wb, wsBalance, 'Баланс газа');
  XLSX.utils.book_append_sheet(wb, wsKso, 'КСО');
  if (Array.isArray(doc.downtimes) && doc.downtimes.length > 0) {
    XLSX.utils.book_append_sheet(wb, buildDowntimesWorksheet(doc.downtimes), 'Простои');
  }
  XLSX.utils.book_append_sheet(wb, wsService, 'Служебный');

  const suffix = monthFilter || new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Журнал_показателей_АГНКС_${suffix}.xlsx`);
}

function buildMotoWorksheet(
  rows: ReturnType<typeof computeEquipmentRows>,
  selectedShifts: EquipmentShiftKind[]
): XLSX.WorkSheet {
  const tree = buildPivotTree(rows, selectedShifts);
  const aoa: (string | number)[][] = [
    [
      'Месяц / Дата',
      'СКУ 1 за смену., ч',
      'Наработка СКУ 2 за смену., ч',
      'Сумма по полю Наработка СКУ 3 за смену., ч',
      'Среднее по полю Производительность станции м3/ч',
    ],
  ];

  for (const year of tree.years) {
    for (const month of year.months) {
      aoa.push([
        `${month.monthShort} ${year.year}`,
        formatDurationHMS(month.agg.ku1Min) || '0:00:00',
        formatDurationHMS(month.agg.ku2Min) || '0:00:00',
        formatDurationHMS(month.agg.ku3Min) || '0:00:00',
        Number(month.agg.avgProductivity.toFixed(2)),
      ]);
      for (const day of month.days) {
        aoa.push([
          `  ${day.dayLabel}`,
          formatDurationHMS(day.agg.ku1Min) || '0:00:00',
          formatDurationHMS(day.agg.ku2Min) || '0:00:00',
          formatDurationHMS(day.agg.ku3Min) || '0:00:00',
          Number(day.agg.avgProductivity.toFixed(2)),
        ]);
      }
    }
  }

  aoa.push([
    'Общий итог',
    formatDurationHMS(tree.grandTotal.ku1Min) || '0:00:00',
    formatDurationHMS(tree.grandTotal.ku2Min) || '0:00:00',
    formatDurationHMS(tree.grandTotal.ku3Min) || '0:00:00',
    Number(tree.grandTotal.avgProductivity.toFixed(2)),
  ]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 16 }, { wch: 18 }, { wch: 20 }, { wch: 22 }, { wch: 24 }];
  return ws;
}

function buildKsoWorksheet(
  rows: ReturnType<typeof computeEquipmentRows>,
  selectedShifts: EquipmentShiftKind[]
): XLSX.WorkSheet {
  const tree = buildPivotTree(rows, selectedShifts);
  const aoa: (string | number)[][] = [
    [
      'Месяц',
      'Реализовано всего м3',
      'Поступило газа на вход АГНКС',
      'Расбалансс, м3',
      'Заправлено автомобилей., ед.',
      'Сумма по полю Наработка СКУ 1 за смену., ч',
      'Сумма по полю Наработка СКУ 2 за смену., ч',
      'Сумма по полю Наработка СКУ 3 за смену., ч',
      'Сумма по полю Расход счетчика эл.эн.',
    ],
  ];

  for (const year of tree.years) {
    aoa.push([
      year.year,
      Math.round(year.agg.soldM3),
      Math.round(year.agg.gasInM3),
      Math.round(year.agg.imbalanceM3),
      Math.round(year.agg.vehicles),
      formatDurationHMS(year.agg.ku1Min) || '0:00:00',
      formatDurationHMS(year.agg.ku2Min) || '0:00:00',
      formatDurationHMS(year.agg.ku3Min) || '0:00:00',
      Math.round(year.agg.elecKwh),
    ]);
    for (const month of year.months) {
      aoa.push([
        `  ${month.monthShort}`,
        Math.round(month.agg.soldM3),
        Math.round(month.agg.gasInM3),
        Math.round(month.agg.imbalanceM3),
        Math.round(month.agg.vehicles),
        formatDurationHMS(month.agg.ku1Min) || '0:00:00',
        formatDurationHMS(month.agg.ku2Min) || '0:00:00',
        formatDurationHMS(month.agg.ku3Min) || '0:00:00',
        Math.round(month.agg.elecKwh),
      ]);
      for (const day of month.days) {
        aoa.push([
          `    ${day.dayLabel}`,
          Math.round(day.agg.soldM3),
          Math.round(day.agg.gasInM3),
          Math.round(day.agg.imbalanceM3),
          Math.round(day.agg.vehicles),
          formatDurationHMS(day.agg.ku1Min) || '0:00:00',
          formatDurationHMS(day.agg.ku2Min) || '0:00:00',
          formatDurationHMS(day.agg.ku3Min) || '0:00:00',
          Math.round(day.agg.elecKwh),
        ]);
      }
    }
  }

  aoa.push([
    'Общий итог',
    Math.round(tree.grandTotal.soldM3),
    Math.round(tree.grandTotal.gasInM3),
    Math.round(tree.grandTotal.imbalanceM3),
    Math.round(tree.grandTotal.vehicles),
    formatDurationHMS(tree.grandTotal.ku1Min) || '0:00:00',
    formatDurationHMS(tree.grandTotal.ku2Min) || '0:00:00',
    formatDurationHMS(tree.grandTotal.ku3Min) || '0:00:00',
    Math.round(tree.grandTotal.elecKwh),
  ]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [
    { wch: 15 },
    { wch: 16 },
    { wch: 18 },
    { wch: 14 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
  ];
  return ws;
}

function buildBalanceWorksheet(
  rows: ReturnType<typeof computeEquipmentRows>,
  selectedShifts: EquipmentShiftKind[]
): XLSX.WorkSheet {
  const tree = buildPivotTree(rows, selectedShifts);
  const aoa: (string | number)[][] = [
    [
      'Даты',
      'реализовано всего. м3',
      'Поступило газа на вход АГНКС',
      'Расбаланс+-, м3',
      'Заправлено автомобилей',
      'На 1 авто м3',
    ],
  ];

  for (const year of tree.years) {
    aoa.push([year.year, '', '', '', '', '']);
    for (const month of year.months) {
      aoa.push([`  ${month.monthShort}`, '', '', '', '', '']);
      for (const day of month.days) {
        aoa.push([
          `    ${day.dayLabel}`,
          Math.round(day.agg.soldM3),
          Math.round(day.agg.gasInM3),
          Math.round(day.agg.imbalanceM3),
          Math.round(day.agg.vehicles),
          day.agg.imbalancePerVehicle !== null
            ? Number(day.agg.imbalancePerVehicle.toFixed(2))
            : '',
        ]);
      }
      aoa.push([
        `  ${month.monthShort} Итог`,
        Math.round(month.agg.soldM3),
        Math.round(month.agg.gasInM3),
        Math.round(month.agg.imbalanceM3),
        Math.round(month.agg.vehicles),
        month.agg.imbalancePerVehicle !== null
          ? Number(month.agg.imbalancePerVehicle.toFixed(2))
          : '',
      ]);
    }
    aoa.push([
      `${year.year} Итог`,
      Math.round(year.agg.soldM3),
      Math.round(year.agg.gasInM3),
      Math.round(year.agg.imbalanceM3),
      Math.round(year.agg.vehicles),
      year.agg.imbalancePerVehicle !== null
        ? Number(year.agg.imbalancePerVehicle.toFixed(2))
        : '',
    ]);
  }

  aoa.push([
    'Общий итог',
    Math.round(tree.grandTotal.soldM3),
    Math.round(tree.grandTotal.gasInM3),
    Math.round(tree.grandTotal.imbalanceM3),
    Math.round(tree.grandTotal.vehicles),
    tree.grandTotal.imbalancePerVehicle !== null
      ? Number(tree.grandTotal.imbalancePerVehicle.toFixed(2))
      : '',
  ]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 16 }, { wch: 18 }, { wch: 20 }, { wch: 15 }, { wch: 18 }, { wch: 14 }];
  return ws;
}

export function exportPivotSheetToXlsx(
  doc: EquipmentJournalDocument,
  sheet: 'moto' | 'kso' | 'balance',
  selectedShifts: EquipmentShiftKind[]
): void {
  const rows = computeEquipmentRows(doc);
  const wb = XLSX.utils.book_new();
  const sheetTitle =
    sheet === 'moto' ? 'Моточасы' : sheet === 'kso' ? 'КСО' : 'Баланс газа';
  const ws =
    sheet === 'moto'
      ? buildMotoWorksheet(rows, selectedShifts)
      : sheet === 'kso'
        ? buildKsoWorksheet(rows, selectedShifts)
        : buildBalanceWorksheet(rows, selectedShifts);

  XLSX.utils.book_append_sheet(wb, ws, sheetTitle);
  const today = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `${sheetTitle.replace(/\s+/g, '_')}_АГНКС_${today}.xlsx`);
}

export function exportDensityControlToXlsx(
  doc: EquipmentJournalDocument,
  monthFilter?: string | null
): void {
  const dc = doc.densityControl || createDefaultDensityControlState();
  const wb = XLSX.utils.book_new();

  // Sheet 1: Operational Control Measurements
  const measRows = computeMeasurementRows(dc).filter((r) =>
    monthFilter ? r.entry.endIsoDate.slice(0, 7) === monthFilter : true
  );
  const measAoa: (string | number | null)[][] = [
    [
      '№',
      'Начало',
      'Конец',
      'Источник',
      'Реализация по кассе, м³',
      'Плотность на колонке',
      'УЗГ нач',
      'УЗГ кон',
      'Поступило, м³',
      'Плотность реальная',
      'Разбаланс, м³',
      '% потерь',
      'Статус',
      'На компе реализации',
      'Выставили после',
      'Примечание',
    ],
  ];
  measRows.forEach(({ entry, metrics }, idx) => {
    measAoa.push([
      idx + 1,
      `${isoToRuDate(entry.startIsoDate)} ${entry.startTime}`,
      `${isoToRuDate(entry.endIsoDate)} ${entry.endTime}`,
      entry.realizationSource === 'shelf'
        ? 'Shelf'
        : entry.realizationSource === 'journal'
          ? 'Журнал'
          : 'Вручную',
      entry.soldM3,
      entry.dispenserDensity,
      entry.uzgStartM3,
      entry.uzgEndM3,
      metrics.receivedM3,
      metrics.realDensity,
      metrics.imbalanceM3,
      metrics.lossPct,
      trafficLightLabelRu(metrics.trafficLight),
      metrics.recommendedDensity,
      entry.appliedNewDensity ?? null,
      entry.note || '',
    ]);
  });
  const wsMeas = XLSX.utils.aoa_to_sheet(measAoa);
  wsMeas['!cols'] = [
    { wch: 5 },
    { wch: 17 },
    { wch: 17 },
    { wch: 10 },
    { wch: 18 },
    { wch: 16 },
    { wch: 13 },
    { wch: 13 },
    { wch: 14 },
    { wch: 16 },
    { wch: 14 },
    { wch: 10 },
    { wch: 12 },
    { wch: 16 },
    { wch: 14 },
    { wch: 24 },
  ];
  XLSX.utils.book_append_sheet(wb, wsMeas, 'Контрольные замеры');

  // Sheet 2: Shift-by-Shift Density Control
  const computed = computeEquipmentRows(doc);
  const shiftRows = computeShiftDensityRows(
    computed,
    doc.baseline,
    dc,
    doc.settings.shelfConfig
  ).filter((r) => (monthFilter ? r.monthKey === monthFilter : true));

  const shiftAoa: (string | number | null)[][] = [
    [
      'Дата',
      'Смена',
      'Машинист',
      'Реализация по кассе, м³',
      'Плотность на колонке',
      'УЗГ нач',
      'УЗГ кон',
      'Поступило, м³',
      'Плотность реальная',
      'Разбаланс, м³',
      '% потерь',
      'Статус',
      'На компе реализации',
    ],
  ];
  for (const sr of shiftRows) {
    shiftAoa.push([
      sr.dateRu,
      sr.shiftLabel,
      sr.machinist,
      sr.soldM3,
      sr.dispenserDensity,
      sr.uzgStartM3,
      sr.uzgEndM3,
      sr.metrics.receivedM3,
      sr.metrics.realDensity,
      sr.metrics.imbalanceM3,
      sr.metrics.lossPct,
      trafficLightLabelRu(sr.metrics.trafficLight),
      sr.metrics.recommendedDensity,
    ]);
  }
  const wsShift = XLSX.utils.aoa_to_sheet(shiftAoa);
  wsShift['!cols'] = [
    { wch: 12 },
    { wch: 14 },
    { wch: 18 },
    { wch: 18 },
    { wch: 16 },
    { wch: 13 },
    { wch: 13 },
    { wch: 14 },
    { wch: 16 },
    { wch: 14 },
    { wch: 10 },
    { wch: 12 },
    { wch: 16 },
  ];
  XLSX.utils.book_append_sheet(wb, wsShift, 'Сменный контроль');

  const today = new Date().toISOString().slice(0, 10);
  const suffix = monthFilter ? `_${monthFilter}` : `_${today}`;
  XLSX.writeFile(wb, `Контроль_плотности_АГНКС${suffix}.xlsx`);
}

function buildDowntimesWorksheet(entries: EquipmentDowntimeEntry[]): XLSX.WorkSheet {
  const aoa: (string | number)[][] = [
    [
      'Дата и время начала простоя',
      'Дата и время конца простоя',
      'Продолжительность простоя (авторасчет)',
      'Причина простоя',
      'Мероприятия по устранению',
      'ФИО Машиниста',
      'Наработка КУ-1 на момент поломки',
      'Наработка КУ 2 на момент поломки',
      'Наработка КУ 3 на момент поломки',
    ],
  ];

  let totalMin = 0;
  for (const e of entries) {
    const durMin = computeDowntimeDurationMin(e);
    if (durMin !== null) totalMin += durMin;
    aoa.push([
      formatDowntimeDateTimeRu(e.startIsoDate, e.startTime),
      formatDowntimeDateTimeRu(e.endIsoDate, e.endTime),
      formatDowntimeDurationHMS(durMin),
      e.reason,
      e.actions,
      e.machinist,
      e.ku1Hours,
      e.ku2Hours,
      e.ku3Hours,
    ]);
  }

  aoa.push([
    'Итого',
    `${entries.length} зап.`,
    formatDowntimeDurationHMS(totalMin),
    '',
    '',
    '',
    '',
    '',
    '',
  ]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [
    { wch: 18 },
    { wch: 18 },
    { wch: 16 },
    { wch: 38 },
    { wch: 38 },
    { wch: 26 },
    { wch: 16 },
    { wch: 16 },
    { wch: 16 },
  ];
  return ws;
}

export function exportDowntimesToXlsx(entries: EquipmentDowntimeEntry[]): void {
  const wb = XLSX.utils.book_new();
  const ws = buildDowntimesWorksheet(entries);
  XLSX.utils.book_append_sheet(wb, ws, 'Простои');
  const today = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Простои_АГНКС_${today}.xlsx`);
}
