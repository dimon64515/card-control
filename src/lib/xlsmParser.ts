import * as XLSX from 'xlsx';
import { AuditRules, ShiftRecord, ShiftType, TimesheetState } from '../types/audit';
import { isoToRuDate, parseTimeToMinutes } from './formatters';

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function parseExcelDateCell(value: unknown): { year: number; month: number; day: number } | null {
  if (value === null || value === undefined || value === '') return null;

  if (typeof value === 'number' && Number.isFinite(value) && value > 20000 && value < 100000) {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return { year: parsed.y, month: parsed.m, day: parsed.d };
    }
  }

  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return {
      year: value.getFullYear(),
      month: value.getMonth() + 1,
      day: value.getDate(),
    };
  }

  const str = String(value).trim();
  // DD.MM.YYYY or DD/MM/YYYY or DD-MM-YYYY
  let m = /^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{2,4})/.exec(str);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    let year = Number(m[3]);
    if (year < 100) year += 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { year, month, day };
    }
  }

  // YYYY-MM-DD or YYYY.MM.DD
  m = /^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/.exec(str);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { year, month, day };
    }
  }

  return null;
}

function cleanPersonName(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\s+/g, ' ').trim();
}

export function buildShiftIntervalMs(
  year: number,
  month: number,
  day: number,
  shiftRaw: string,
  dayStartMin: number,
  nightStartMin: number
): { shiftType: ShiftType; startMs: number; endMs: number; priority: number } | null {
  const lower = shiftRaw.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!lower) return null;

  // Skip summary rows like "сутки", "итого", "всего"
  if (lower.includes('сутки') || lower.includes('итог') || lower.includes('всего')) {
    return null;
  }

  const baseDateMs = Date.UTC(year, month - 1, day, 0, 0, 0);
  const MIN_MS = 60 * 1000;
  const DAY_MS = 24 * 60 * MIN_MS;

  // Explicit time range like "00:00 - 08:00" or "00:00-08:00" (e.g. 01.11.2026)
  const rangeMatch = /(\d{1,2}):(\d{2})\s*[-–—]\s*(\d{1,2}):(\d{2})/.exec(lower);
  if (rangeMatch) {
    const startMin = Number(rangeMatch[1]) * 60 + Number(rangeMatch[2]);
    const endMin = Number(rangeMatch[3]) * 60 + Number(rangeMatch[4]);
    const startMs = baseDateMs + startMin * MIN_MS;
    const endMs =
      endMin > startMin
        ? baseDateMs + endMin * MIN_MS
        : baseDateMs + DAY_MS + endMin * MIN_MS;
    return {
      shiftType: 'custom',
      startMs,
      endMs,
      priority: 2, // Overrides overnight carryover from previous date's night shift
    };
  }

  // Morning / Day shift: 08:00 - 19:59:59 (i.e. [dayStartMin, nightStartMin))
  if (lower.includes('день') || lower.includes('днев') || lower.includes('утро')) {
    return {
      shiftType: 'day',
      startMs: baseDateMs + dayStartMin * MIN_MS,
      endMs: baseDateMs + nightStartMin * MIN_MS,
      priority: 1,
    };
  }

  // Night shift: 20:00 (or 19:59) through next morning 07:59:59 ([nightStartMin, nextDay dayStartMin))
  if (lower.includes('ноч')) {
    return {
      shiftType: 'night',
      startMs: baseDateMs + nightStartMin * MIN_MS,
      endMs: baseDateMs + DAY_MS + dayStartMin * MIN_MS,
      priority: 1,
    };
  }

  return null;
}

export function recalcShiftBoundaries(shifts: ShiftRecord[], rules: AuditRules): ShiftRecord[] {
  const dayStartMin = parseTimeToMinutes(rules.dayStartTime, 8 * 60);
  const nightStartMin = parseTimeToMinutes(rules.nightStartTime, 20 * 60);

  return shifts.map((s) => {
    const parts = s.isoDate.split('-').map(Number);
    if (parts.length !== 3) return s;
    const [year, month, day] = parts;
    const updated = buildShiftIntervalMs(year, month, day, s.shiftRaw, dayStartMin, nightStartMin);
    if (!updated) return s;
    return {
      ...s,
      shiftType: updated.shiftType,
      startMs: updated.startMs,
      endMs: updated.endMs,
      priority: updated.priority,
    };
  });
}

export function parseTimesheetFile(
  buffer: ArrayBuffer,
  fileName: string,
  rules: AuditRules,
  preferredSheetName?: string
): TimesheetState {
  const workbook = XLSX.read(buffer, {
    type: 'array',
    cellDates: false,
    cellNF: false,
    cellStyles: false,
  });

  const availableSheets = workbook.SheetNames;
  if (availableSheets.length === 0) {
    throw new Error('В файле Excel не найдено ни одного листа.');
  }

  const dayStartMin = parseTimeToMinutes(rules.dayStartTime, 8 * 60);
  const nightStartMin = parseTimeToMinutes(rules.nightStartTime, 20 * 60);

  const inspectSheet = (name: string) => {
    const sheet = workbook.Sheets[name];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: true,
      defval: '',
    });

    let headerRowIdx = -1;
    let colDate = -1;
    let colShift = -1;
    let colMachinist = -1;
    let colFiller = -1;

    for (let i = 0; i < Math.min(rows.length, 25); i++) {
      const row = rows[i];
      if (!Array.isArray(row)) continue;
      const normalized = row.map((cell) =>
        String(cell ?? '')
          .toLowerCase()
          .replace(/\s+/g, ' ')
          .trim()
      );

      const dIdx = normalized.findIndex((c) => c === 'дата' || c.startsWith('дата '));
      const sIdx = normalized.findIndex((c) => c === 'смена' || c.includes('смен'));
      const fIdx = normalized.findIndex(
        (c) => c.includes('наполнител') || c.includes('оператор') || c.includes('кассир')
      );
      const mIdx = normalized.findIndex((c) => c.includes('машинист'));

      if (dIdx !== -1 && sIdx !== -1 && fIdx !== -1) {
        headerRowIdx = i;
        colDate = dIdx;
        colShift = sIdx;
        colFiller = fIdx;
        colMachinist = mIdx;
        break;
      }
    }

    return { rows, headerRowIdx, colDate, colShift, colMachinist, colFiller };
  };

  let targetSheetName = preferredSheetName && availableSheets.includes(preferredSheetName)
    ? preferredSheetName
    : '';

  if (!targetSheetName) {
    // Prefer exact "Журнал показателей"
    const exactMatch = availableSheets.find((s) =>
      s.toLowerCase().includes('журнал показателей')
    );
    if (exactMatch) {
      targetSheetName = exactMatch;
    } else {
      // Otherwise pick first sheet that contains expected headers
      for (const sName of availableSheets) {
        const probe = inspectSheet(sName);
        if (probe.headerRowIdx !== -1) {
          targetSheetName = sName;
          break;
        }
      }
    }
  }

  if (!targetSheetName) {
    targetSheetName = availableSheets[0];
  }

  const parsedSheet = inspectSheet(targetSheetName);

  // Fallback to columns A, B, C, D if headers didn't match explicitly
  const startRow = parsedSheet.headerRowIdx !== -1 ? parsedSheet.headerRowIdx + 1 : 1;
  const colDate = parsedSheet.colDate !== -1 ? parsedSheet.colDate : 0;
  const colShift = parsedSheet.colShift !== -1 ? parsedSheet.colShift : 1;
  const colMachinist = parsedSheet.colMachinist !== -1 ? parsedSheet.colMachinist : 2;
  const colFiller = parsedSheet.colFiller !== -1 ? parsedSheet.colFiller : 3;

  const shifts: ShiftRecord[] = [];
  let dayShiftsCount = 0;
  let nightShiftsCount = 0;
  let customShiftsCount = 0;
  let skippedRowsCount = 0;
  let totalRowsScanned = 0;

  let lastValidDate: { year: number; month: number; day: number } | null = null;

  for (let i = startRow; i < parsedSheet.rows.length; i++) {
    const row = parsedSheet.rows[i];
    if (!Array.isArray(row) || row.length === 0) continue;

    const rawDate = row[colDate];
    const shiftRaw = cleanPersonName(row[colShift]);
    const fillerName = cleanPersonName(row[colFiller]);
    const machinistName = colMachinist >= 0 ? cleanPersonName(row[colMachinist]) : '';

    if (!rawDate && !shiftRaw && !fillerName) continue;
    totalRowsScanned++;

    const parsedDate = parseExcelDateCell(rawDate);
    if (parsedDate) {
      lastValidDate = parsedDate;
    }

    const effectiveDate = parsedDate || lastValidDate;
    if (!effectiveDate || !shiftRaw) {
      skippedRowsCount++;
      continue;
    }

    const interval = buildShiftIntervalMs(
      effectiveDate.year,
      effectiveDate.month,
      effectiveDate.day,
      shiftRaw,
      dayStartMin,
      nightStartMin
    );

    if (!interval || !fillerName) {
      skippedRowsCount++;
      continue;
    }

    const isoDate = `${effectiveDate.year}-${pad2(effectiveDate.month)}-${pad2(effectiveDate.day)}`;
    const dateStr = isoToRuDate(isoDate);

    if (interval.shiftType === 'day') dayShiftsCount++;
    else if (interval.shiftType === 'night') nightShiftsCount++;
    else customShiftsCount++;

    shifts.push({
      id: `${isoDate}_${interval.shiftType}_${interval.startMs}_${i}`,
      dateStr,
      isoDate,
      shiftRaw,
      shiftType: interval.shiftType,
      startMs: interval.startMs,
      endMs: interval.endMs,
      priority: interval.priority,
      fillerName,
      machinistName,
      source: 'xlsm',
    });
  }

  if (shifts.length === 0) {
    throw new Error(
      `На листе «${targetSheetName}» не найдено ни одной смены с заполненной датой, типом смены (день/ночь/00:00 - 08:00) и фамилией наполнителя.`
    );
  }

  shifts.sort((a, b) => a.startMs - b.startMs || b.priority - a.priority);

  return {
    fileName,
    importedAt: new Date().toISOString(),
    sheetName: targetSheetName,
    availableSheets,
    totalRowsScanned,
    dayShiftsCount,
    nightShiftsCount,
    customShiftsCount,
    skippedRowsCount,
    dateRangeStart: shifts[0].dateStr,
    dateRangeEnd: shifts[shifts.length - 1].dateStr,
    shifts,
  };
}
