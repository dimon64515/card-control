import {
  EquipmentShiftKind,
  ParsedShelfShiftData,
  PaymentBucketKey,
  ShelfPaymentMappingRules,
  ShelfRealizationConfig,
  ShelfRealizationParseResult,
  ShelfReportsDiscovery,
} from './types';
import { addDaysIso, parseLocalizedNumber } from './formulaEngine';

export interface ShelfShiftWindow {
  isoDate: string;
  shiftKind: EquipmentShiftKind;
  dateBegin: string;
  timeBegin: string;
  dateEnd: string;
  timeEnd: string;
}

export interface ShelfShiftRawBundle {
  window: ShelfShiftWindow;
  reportCode: string;
  product?: string;
  encoding: 'UTF-8' | 'Windows-1251';
  saleFileName: string;
  saleCsv: string;
  checkAvgFileName: string;
  checkAvgCsv: string;
  docSummCsv?: string;
}

function decodeCsvBuffer(buffer: ArrayBuffer): { text: string; encoding: 'UTF-8' | 'Windows-1251' } {
  const bytes = new Uint8Array(buffer);
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'UTF-8' };
  }
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (/[А-Яа-яЁё]/.test(utf8) || !bytes.some((b) => b >= 0x80)) {
      return { text: utf8, encoding: 'UTF-8' };
    }
  } catch {
    // Fall back to Windows-1251
  }
  return { text: new TextDecoder('windows-1251').decode(bytes), encoding: 'Windows-1251' };
}

function parseCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function detectDelimiter(line: string): string {
  const semis = (line.match(/;/g) || []).length;
  const commas = (line.match(/,/g) || []).length;
  const tabs = (line.match(/\t/g) || []).length;
  return tabs > semis && tabs > commas ? '\t' : semis >= commas ? ';' : ',';
}

export function parseTimeToMinutes(hhmm: string, fallback: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return fallback;
  return Number(m[1]) * 60 + Number(m[2]);
}

export const DEFAULT_DAY_START_TIME = '08:10';
export const DEFAULT_NIGHT_START_TIME = '20:10';

export function subtractOneMinute(hhmm: string, fallback = '08:09'): string {
  const mins = parseTimeToMinutes(hhmm, -1);
  if (mins < 0) return fallback;
  const prev = (mins - 1 + 1440) % 1440;
  const h = Math.floor(prev / 60);
  const m = prev % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function addOneMinute(hhmm: string, fallback = '20:11'): string {
  const mins = parseTimeToMinutes(hhmm, -1);
  if (mins < 0) return fallback;
  const next = (mins + 1) % 1440;
  const h = Math.floor(next / 60);
  const m = next % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Shelf ignores seconds in the time filter and includes the whole minute of `time-end`
 * (time-end=20:10 -> "20:10:59"), while `time-begin` starts at the beginning of its minute.
 * Reference journal numbers match the real station shifts (e.g. 08:10..20:10), so:
 *   day   = [dayStart .. nightStart]            (both minutes inclusive)
 *   night = [nightStart+1min .. dayStart-1min]  (next day) — no overlap with day
 */
export function getShiftWindowBounds(
  isoDate: string,
  shiftKind: EquipmentShiftKind,
  config: ShelfRealizationConfig
): ShelfShiftWindow {
  const dayStart = config.dayStartTime || DEFAULT_DAY_START_TIME;
  const nightStart = config.nightStartTime || DEFAULT_NIGHT_START_TIME;

  if (shiftKind === '00:00 - 08:00') {
    return {
      isoDate,
      shiftKind,
      dateBegin: isoDate,
      timeBegin: '00:00',
      dateEnd: isoDate,
      timeEnd: subtractOneMinute(dayStart, '08:09'),
    };
  }
  if (shiftKind === 'day') {
    return {
      isoDate,
      shiftKind,
      dateBegin: isoDate,
      timeBegin: dayStart,
      dateEnd: isoDate,
      timeEnd: nightStart,
    };
  }
  return {
    isoDate,
    shiftKind: 'night',
    dateBegin: isoDate,
    timeBegin: addOneMinute(nightStart, '20:11'),
    dateEnd: addDaysIso(isoDate, 1),
    timeEnd: subtractOneMinute(dayStart, '08:09'),
  };
}

function toUtcMinutes(isoDate: string, hhmm: string): number {
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(ms)) return 0;
  return Math.floor(ms / 60_000) + parseTimeToMinutes(hhmm, 0);
}

/**
 * Splits a user-selected date/time range into exact Shelf shift windows.
 * Day window ends at nightStart minute (see getShiftWindowBounds); night starts one minute later,
 * so the two windows never overlap while matching the reported station shift numbers.
 */
export function buildShiftWindowsForRequest(params: {
  dateBegin: string;
  timeBegin: string;
  dateEnd: string;
  timeEnd: string;
  config: ShelfRealizationConfig;
  preset?: { isoDate: string; shiftKind?: EquipmentShiftKind } | null;
}): ShelfShiftWindow[] {
  const { dateBegin, timeBegin, dateEnd, timeEnd, config, preset } = params;
  const dayStartMin = parseTimeToMinutes(config.dayStartTime || DEFAULT_DAY_START_TIME, 8 * 60 + 10);
  const nightStartMin = parseTimeToMinutes(config.nightStartTime || DEFAULT_NIGHT_START_TIME, 20 * 60 + 10);

  // Full day(s) range (00:00 .. 23:59) -> generate all station shifts per calendar date
  if (timeBegin === '00:00' && timeEnd === '23:59') {
    const windows: ShelfShiftWindow[] = [];
    // Early-morning hours of dateBegin (00:00..dayStart-1) belong to the previous date's night shift
    // (on the 1st of a month they form the dedicated "00:00 - 08:00" shift instead).
    if (!dateBegin.endsWith('-01')) {
      windows.push(getShiftWindowBounds(addDaysIso(dateBegin, -1), 'night', config));
    }
    let cur = dateBegin;
    for (let guard = 0; guard < 31 && cur <= dateEnd; guard++) {
      if (cur.endsWith('-01')) {
        windows.push(getShiftWindowBounds(cur, '00:00 - 08:00', config));
      }
      windows.push(getShiftWindowBounds(cur, 'day', config));
      windows.push(getShiftWindowBounds(cur, 'night', config));
      cur = addDaysIso(cur, 1);
    }
    return windows;
  }

  const startTotalMin = toUtcMinutes(dateBegin, timeBegin);
  const endTotalMin = toUtcMinutes(dateEnd, timeEnd);
  const durationMin = endTotalMin - startTotalMin;

  // Single shift window (<= 16 hours)
  if (durationMin <= 16 * 60) {
    if (preset?.isoDate && preset.shiftKind) {
      const expected = getShiftWindowBounds(preset.isoDate, preset.shiftKind, config);
      if (
        expected.dateBegin === dateBegin &&
        expected.dateEnd === dateEnd
      ) {
        return [
          {
            isoDate: preset.isoDate,
            shiftKind: preset.shiftKind,
            dateBegin,
            timeBegin,
            dateEnd,
            timeEnd,
          },
        ];
      }
    }
    const inferred = assignTimestampToShift(
      dateBegin,
      parseTimeToMinutes(timeBegin, dayStartMin),
      dayStartMin,
      nightStartMin
    );
    return [
      {
        isoDate: inferred.isoDate,
        shiftKind: inferred.shiftKind,
        dateBegin,
        timeBegin,
        dateEnd,
        timeEnd,
      },
    ];
  }

  // Custom multi-shift span (> 16 hours) -> collect every shift whose midpoint falls inside range
  const windows: ShelfShiftWindow[] = [];
  let cur = addDaysIso(dateBegin, -1);
  const stopDate = addDaysIso(dateEnd, 1);
  for (let guard = 0; guard < 35 && cur <= stopDate; guard++) {
    const candidates: EquipmentShiftKind[] = cur.endsWith('-01')
      ? ['00:00 - 08:00', 'day', 'night']
      : ['day', 'night'];

    for (const kind of candidates) {
      const w = getShiftWindowBounds(cur, kind, config);
      const wStart = toUtcMinutes(w.dateBegin, w.timeBegin);
      const wEnd = toUtcMinutes(w.dateEnd, w.timeEnd);
      const mid = (wStart + wEnd) / 2;
      if (mid >= startTotalMin && mid <= endTotalMin) {
        windows.push(w);
      }
    }
    cur = addDaysIso(cur, 1);
  }

  if (windows.length === 0) {
    const inferred = assignTimestampToShift(
      dateBegin,
      parseTimeToMinutes(timeBegin, dayStartMin),
      dayStartMin,
      nightStartMin
    );
    return [
      {
        isoDate: inferred.isoDate,
        shiftKind: inferred.shiftKind,
        dateBegin,
        timeBegin,
        dateEnd,
        timeEnd,
      },
    ];
  }

  return windows;
}

function parseDateTime(raw: string): { isoDate: string; minutesOfDay: number } | null {
  const s = raw.trim();
  // YYYY.MM.DD HH:MM(:SS) or YYYY-MM-DD HH:MM(:SS)
  let m = /^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/.exec(s);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const h = m[4] ? Number(m[4]) : 12;
    const mi = m[5] ? Number(m[5]) : 0;
    return {
      isoDate: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
      minutesOfDay: h * 60 + mi,
    };
  }
  // DD.MM.YYYY HH:MM(:SS)
  m = /^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{2,4})(?:\s+(\d{1,2}):(\d{2}))?/.exec(s);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    const h = m[4] ? Number(m[4]) : 12;
    const mi = m[5] ? Number(m[5]) : 0;
    return {
      isoDate: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
      minutesOfDay: h * 60 + mi,
    };
  }
  return null;
}

export function classifyPaymentType(
  rawPayment: string,
  rules: ShelfPaymentMappingRules
): PaymentBucketKey | null {
  const lower = rawPayment.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!lower) return null;

  // Check fuel cards & statements before generic bank/cash so "б/н топ.карта" doesn't hit generic bank rules
  const order: PaymentBucketKey[] = ['fuelCard', 'statement', 'cash', 'bank'];
  for (const key of order) {
    const keywords = rules[key] || [];
    if (keywords.some((kw) => kw.trim() && lower.includes(kw.trim().toLowerCase()))) {
      return key;
    }
  }
  return null;
}

function assignTimestampToShift(
  isoDate: string,
  minutesOfDay: number,
  dayStartMin: number,
  nightStartMin: number
): { isoDate: string; shiftKind: EquipmentShiftKind } {
  if (minutesOfDay >= dayStartMin && minutesOfDay < nightStartMin) {
    return { isoDate, shiftKind: 'day' };
  }
  if (minutesOfDay >= nightStartMin) {
    return { isoDate, shiftKind: 'night' };
  }
  // Early morning 00:00 .. dayStartMin:
  // On 1st of month -> explicit '00:00 - 08:00' shift!
  // On other days -> belongs to previous date's night shift!
  if (isoDate.endsWith('-01')) {
    return { isoDate, shiftKind: '00:00 - 08:00' };
  }
  return { isoDate: addDaysIso(isoDate, -1), shiftKind: 'night' };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Parses Shelf `ReportCheckAverage` («Средний чек») CSV to get exact vehicle/receipt count («Заправлено авто»).
 * Header structure:
 *   Row 6: "Дата";"Продажа";;"Сумма";;"Средний чек";;
 *   Row 7: ;"Клиент";"Всего";"Клиент";"Всего";"Клиент";"Всего";
 *   Row N: "Всего";"198";"928";...
 */
export function parseShelfCheckAverageCsvText(text: string): number {
  const rawLines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  let headerIdx = -1;
  let delimiter = ';';
  let saleColIdx = 1;

  for (let i = 0; i < Math.min(rawLines.length, 25); i++) {
    const line = rawLines[i].trim();
    if (!line) continue;
    const delim = detectDelimiter(line);
    const cells = parseCsvLine(line, delim).map((c) => c.toLowerCase().replace(/\s+/g, ' ').trim());
    const dateIdx = cells.findIndex((c) => c === 'дата');
    const saleIdx = cells.findIndex((c) => c.includes('продаж'));
    if (dateIdx !== -1 && saleIdx !== -1) {
      headerIdx = i;
      delimiter = delim;
      saleColIdx = saleIdx;
      break;
    }
  }

  if (headerIdx === -1) return 0;

  let totalChecksCol = saleColIdx + 1;
  let dataStartIdx = headerIdx + 1;

  if (headerIdx + 1 < rawLines.length) {
    const subCells = parseCsvLine(rawLines[headerIdx + 1], delimiter).map((c) =>
      c.toLowerCase().replace(/\s+/g, ' ').trim()
    );
    if (subCells.some((c) => c === 'всего' || c === 'клиент')) {
      dataStartIdx = headerIdx + 2;
      if (subCells[saleColIdx] === 'всего') {
        totalChecksCol = saleColIdx;
      } else if (subCells[saleColIdx + 1] === 'всего') {
        totalChecksCol = saleColIdx + 1;
      }
    }
  }

  let dateRowsSum = 0;
  for (let i = dataStartIdx; i < rawLines.length; i++) {
    const line = rawLines[i].trim();
    if (!line) continue;
    const cells = parseCsvLine(line, delimiter);
    const firstLower = (cells[0] || '').toLowerCase().trim();
    const val = parseLocalizedNumber(cells[totalChecksCol]);
    if (val === null || val < 0) continue;

    if (
      firstLower.startsWith('всего') ||
      firstLower.startsWith('итого') ||
      firstLower.startsWith('total')
    ) {
      return Math.round(val);
    }
    dateRowsSum += Math.round(val);
  }

  return dateRowsSum;
}

/**
 * Backup vehicle-count parser for Shelf `ReportDocumentSumm` («Документы сводный»).
 * Header: "№";"Продавец";"Тип";"Кол-во";"Сумма";...
 * Row:    "1";"ООО 'Дездело'";"продажа";"928";"592589.39";...
 */
export function parseShelfDocumentSummChecks(text: string): number {
  if (!text) return 0;
  const rawLines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  let headerIdx = -1;
  let delimiter = ';';
  let colType = -1;
  let colQty = -1;

  for (let i = 0; i < Math.min(rawLines.length, 25); i++) {
    const line = rawLines[i].trim();
    if (!line) continue;
    const delim = detectDelimiter(line);
    const cells = parseCsvLine(line, delim).map((c) => c.toLowerCase().replace(/\s+/g, ' ').trim());
    const tIdx = cells.findIndex((c) => c === 'тип');
    const qIdx = cells.findIndex((c) => c === 'кол-во' || c === 'количество');
    if (tIdx !== -1 && qIdx !== -1) {
      headerIdx = i;
      delimiter = delim;
      colType = tIdx;
      colQty = qIdx;
      break;
    }
  }

  if (headerIdx === -1) return 0;

  let total = 0;
  for (let i = headerIdx + 1; i < rawLines.length; i++) {
    const line = rawLines[i].trim();
    if (!line) continue;
    const cells = parseCsvLine(line, delimiter);
    const docType = (cells[colType] || '').toLowerCase().trim();
    if (docType.includes('продаж')) {
      const n = parseLocalizedNumber(cells[colQty]);
      if (n !== null && n > 0) total += Math.round(n);
    }
  }
  return total;
}

export function extractShelfReportPeriodLine(csvText: string): string | null {
  if (!csvText) return null;
  const lines = csvText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').slice(0, 8);
  for (const line of lines) {
    const clean = line.replace(/;+/g, '').replace(/^"+|"+$/g, '').trim();
    if (clean.toLowerCase().includes('параметры отчета') || clean.toLowerCase().includes('период:')) {
      return clean;
    }
  }
  return null;
}

export function summarizeShelfBundleDiagnostics(bundle: ShelfShiftRawBundle): string {
  const periodLine = extractShelfReportPeriodLine(bundle.saleCsv);
  const nonEmptySale = bundle.saleCsv
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean).length;
  const nonEmptyCheck = bundle.checkAvgCsv
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean).length;

  const parts = [
    `${bundle.window.dateBegin} ${bundle.window.timeBegin}–${bundle.window.dateEnd} ${bundle.window.timeEnd}`,
    `${bundle.reportCode} (product=${bundle.product ?? '-1'}, строк: ${nonEmptySale})`,
    `ReportCheckAverage (строк: ${nonEmptyCheck})`,
  ];
  if (periodLine) parts.push(periodLine);
  return parts.join(' · ');
}

/**
 * Checks whether a CSV text is Shelf GasStation `ReportSaleReturn` («Реализация товара»)
 * with the 4-row multi-level horizontal payment breakdown header.
 */
function detectSaleReturnHeader(rawLines: string[]): {
  topHeaderIdx: number;
  paymentRowIdx: number;
  subHeaderIdx: number;
  delimiter: string;
  colType: number;
  colName: number;
  colUnit: number;
  colReturnQty: number;
  paymentCols: { colIdx: number; label: string }[];
} | null {
  for (let i = 0; i < Math.min(rawLines.length, 30); i++) {
    const line = rawLines[i].trim();
    if (!line) continue;
    const delim = detectDelimiter(line);
    const topCells = parseCsvLine(line, delim).map((c) =>
      c.toLowerCase().replace(/\s+/g, ' ').trim()
    );
    const colType = topCells.findIndex((c) => c.includes('тип товара'));
    const colSale = topCells.findIndex((c) => c.includes('продаж'));
    if (colType === -1 || colSale === -1) continue;

    const colName = topCells.findIndex((c) => c.includes('наименован'));
    const colUnit = topCells.findIndex((c) => c === 'ед.' || c === 'ед' || c.startsWith('ед.'));
    const colReturn = topCells.findIndex((c) => c.includes('возврат'));

    // Find subheader row with repeated "Кол-во" / "Сумма"
    let subHeaderIdx = -1;
    let paymentRowIdx = -1;
    for (let j = i + 1; j <= Math.min(i + 5, rawLines.length - 1); j++) {
      const subCells = parseCsvLine(rawLines[j], delim).map((c) =>
        c.toLowerCase().replace(/\s+/g, ' ').trim()
      );
      const qtyCount = subCells.filter((c) => c === 'кол-во' || c === 'количество').length;
      if (qtyCount >= 2) {
        subHeaderIdx = j;
        paymentRowIdx = j - 1;
        break;
      }
    }

    if (subHeaderIdx === -1 || paymentRowIdx <= i) continue;

    const paymentLabelCells = parseCsvLine(rawLines[paymentRowIdx], delim);
    const subHeaderCells = parseCsvLine(rawLines[subHeaderIdx], delim).map((c) =>
      c.toLowerCase().replace(/\s+/g, ' ').trim()
    );

    const stopCol = colReturn > colSale ? colReturn : paymentLabelCells.length;
    const paymentCols: { colIdx: number; label: string }[] = [];

    for (let c = colSale + 2; c < stopCol; c++) {
      const label = (paymentLabelCells[c] || '').replace(/\s+/g, ' ').trim();
      const sub = subHeaderCells[c] || '';
      if (!label) continue;
      if (sub.includes('кол') || !sub) {
        paymentCols.push({ colIdx: c, label });
      }
    }

    if (paymentCols.length > 0) {
      return {
        topHeaderIdx: i,
        paymentRowIdx,
        subHeaderIdx,
        delimiter: delim,
        colType,
        colName,
        colUnit,
        colReturnQty: colReturn,
        paymentCols,
      };
    }
  }
  return null;
}

/**
 * Parses Shelf `ReportSaleReturn` («Реализация товара») CSV text into shift payment volumes (m³).
 */
export function parseShelfSaleReturnCsvText(
  text: string,
  config: ShelfRealizationConfig,
  target: { isoDate: string; shiftKind: EquipmentShiftKind },
  vehiclesCount = 0,
  encoding: 'UTF-8' | 'Windows-1251' = 'Windows-1251'
): ShelfRealizationParseResult | null {
  const rawLines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const meta = detectSaleReturnHeader(rawLines);
  if (!meta) return null;

  const bucket: ParsedShelfShiftData = {
    isoDate: target.isoDate,
    shiftKind: target.shiftKind,
    vehiclesCount: Math.max(0, Math.round(vehiclesCount)),
    soldCashM3: 0,
    soldBankM3: 0,
    soldFuelCardM3: 0,
    soldStatementM3: 0,
    unmatchedPayments: {},
    rowCount: 0,
  };

  const unmatchedSet = new Set<string>();
  const warnings: string[] = [];
  let totalReturnQty = 0;

  for (let i = meta.subHeaderIdx + 1; i < rawLines.length; i++) {
    const line = rawLines[i].trim();
    if (!line) continue;
    const cells = parseCsvLine(line, meta.delimiter);
    const firstLower = (cells[0] || '').toLowerCase().trim();
    if (
      firstLower.startsWith('всего') ||
      firstLower.startsWith('итого') ||
      firstLower.startsWith('total')
    ) {
      continue;
    }

    // Filter to gaseous fuel (м3 / КПГ / Метан) if non-fuel shop rows are present
    const unitLower = meta.colUnit >= 0 ? (cells[meta.colUnit] || '').toLowerCase().trim() : '';
    const typeLower = (cells[meta.colType] || '').toLowerCase().trim();
    const nameLower = meta.colName >= 0 ? (cells[meta.colName] || '').toLowerCase().trim() : '';

    const isGasRow =
      unitLower.includes('м3') ||
      unitLower.includes('м³') ||
      unitLower.includes('m3') ||
      unitLower.includes('куб') ||
      typeLower.includes('газообраз') ||
      nameLower.includes('кпг') ||
      nameLower.includes('метан');

    if (unitLower && !isGasRow) {
      continue;
    }

    bucket.rowCount += 1;

    for (const pCol of meta.paymentCols) {
      const vol = parseLocalizedNumber(cells[pCol.colIdx]);
      if (vol === null || vol <= 0) continue;

      const paymentKey = classifyPaymentType(pCol.label, config.paymentMapping);
      if (paymentKey === 'cash') {
        bucket.soldCashM3 = round2(bucket.soldCashM3 + vol);
      } else if (paymentKey === 'bank') {
        bucket.soldBankM3 = round2(bucket.soldBankM3 + vol);
      } else if (paymentKey === 'fuelCard') {
        bucket.soldFuelCardM3 = round2(bucket.soldFuelCardM3 + vol);
      } else if (paymentKey === 'statement') {
        bucket.soldStatementM3 = round2(bucket.soldStatementM3 + vol);
      } else {
        unmatchedSet.add(pCol.label);
        if (!bucket.unmatchedPayments[pCol.label]) {
          bucket.unmatchedPayments[pCol.label] = { count: 0, volumeM3: 0 };
        }
        bucket.unmatchedPayments[pCol.label].volumeM3 = round2(
          bucket.unmatchedPayments[pCol.label].volumeM3 + vol
        );
      }
    }

    if (meta.colReturnQty >= 0) {
      const retVol = parseLocalizedNumber(cells[meta.colReturnQty]);
      if (retVol !== null && retVol > 0) {
        totalReturnQty = round2(totalReturnQty + retVol);
      }
    }
  }

  if (totalReturnQty > 0) {
    warnings.push(
      `В отчёте Shelf за ${target.isoDate} зафиксирован возврат товара: ${totalReturnQty} м³.`
    );
  }

  if (unmatchedSet.size > 0) {
    warnings.push(
      `Обнаружены несопоставленные виды оплаты: ${Array.from(unmatchedSet).join(', ')}. Назначьте для них колонку ниже или оставьте без привязки (как «Прочее»).`
    );
  }

  const totalVolume =
    bucket.soldCashM3 +
    bucket.soldBankM3 +
    bucket.soldFuelCardM3 +
    bucket.soldStatementM3 +
    Object.values(bucket.unmatchedPayments).reduce((acc, item) => acc + item.volumeM3, 0);

  const hasData = totalVolume > 0 || bucket.vehiclesCount > 0;

  return {
    mode: 'summary',
    encoding,
    totalRowsParsed: bucket.rowCount,
    detectedColumns: meta.paymentCols.map((p) => p.label),
    shifts: hasData ? [bucket] : [],
    unmatchedLabels: Array.from(unmatchedSet),
    warnings,
  };
}

/**
 * Smart parser for Shelf GasStation realization CSV reports (from raw ArrayBuffer or text).
 * Automatically handles:
 * 1) Shelf `ReportSaleReturn` («Реализация товара») 4-row multi-level header format
 * 2) Receipt-level reports (date/time + volume m3 + payment type per receipt)
 * 3) Generic summary/shift reports (payment type + count + volume m3)
 */
export function parseShelfRealizationCsvText(
  text: string,
  config: ShelfRealizationConfig,
  fallbackTarget?: { isoDate: string; shiftKind: EquipmentShiftKind },
  options?: { encoding?: 'UTF-8' | 'Windows-1251'; vehiclesCountOverride?: number }
): ShelfRealizationParseResult {
  const encoding = options?.encoding || 'Windows-1251';

  // Primary path: real Shelf `ReportSaleReturn` («Реализация товара») multi-row pivot format
  if (fallbackTarget) {
    const saleReturnParsed = parseShelfSaleReturnCsvText(
      text,
      config,
      fallbackTarget,
      options?.vehiclesCountOverride ?? 0,
      encoding
    );
    if (saleReturnParsed) {
      return saleReturnParsed;
    }
  }

  const rawLines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');

  let headerIdx = -1;
  let delimiter = ';';
  let headers: string[] = [];

  for (let i = 0; i < Math.min(rawLines.length, 40); i++) {
    const line = rawLines[i].trim();
    if (!line) continue;
    const delim = detectDelimiter(line);
    const cells = parseCsvLine(line, delim).map((c) => c.toLowerCase().replace(/\s+/g, ' ').trim());
    if (cells.length < 3) continue;

    const hasPaymentOrQty =
      cells.some(
        (c) =>
          c.includes('оплат') ||
          c.includes('платеж') ||
          c.includes('платёж') ||
          c.includes('вид расч')
      ) ||
      cells.some(
        (c) =>
          c.includes('кол-во') ||
          c.includes('количество') ||
          c.includes('объем') ||
          c.includes('объём') ||
          c.includes('литр') ||
          c.includes('м3') ||
          c.includes('отпущено')
      );

    if (hasPaymentOrQty) {
      headerIdx = i;
      delimiter = delim;
      headers = cells;
      break;
    }
  }

  if (headerIdx === -1) {
    throw new Error(
      'Не удалось определить шапку CSV-отчёта реализации Shelf. Рекомендуемый код отчёта — ReportSaleReturn («Реализация товара»).'
    );
  }

  const findCol = (patterns: string[]): number =>
    headers.findIndex((h) => patterns.some((p) => h.includes(p)));

  const colDate = findCol([
    'дата движения',
    'дата и время',
    'дата/время',
    'время',
    'дата документа',
    'дата',
  ]);
  const colPayment = findCol([
    'тип платежа',
    'вид платежа',
    'вид оплаты',
    'тип оплаты',
    'оплата',
    'платеж',
    'платёж',
    'расчет',
    'расчёт',
  ]);
  const colVolume = findCol([
    'объем',
    'объём',
    'отпущено',
    'реализовано',
    'м3',
    'литр',
    'количество',
    'кол-во',
  ]);
  const colCount = findCol(['чеков', 'заправок', 'транзакц', 'авто', 'операций', 'кол-во чек']);
  const colDocType = findCol(['тип документа', 'операция']);

  if (colVolume === -1) {
    throw new Error(
      `В CSV-отчёте не найдена колонка объёма реализации (м³ / количество). Обнаруженные колонки: ${headers.join(', ')}.`
    );
  }

  const dayStartMin = parseTimeToMinutes(config.dayStartTime, 8 * 60);
  const nightStartMin = parseTimeToMinutes(config.nightStartTime, 20 * 60);

  const buckets = new Map<string, ParsedShelfShiftData>();
  const unmatchedSet = new Set<string>();
  const warnings: string[] = [];
  let totalRowsParsed = 0;
  let rowsWithTimestamp = 0;

  const ensureBucket = (isoDate: string, shiftKind: EquipmentShiftKind): ParsedShelfShiftData => {
    const key = `${isoDate}__${shiftKind}`;
    let b = buckets.get(key);
    if (!b) {
      b = {
        isoDate,
        shiftKind,
        vehiclesCount: 0,
        soldCashM3: 0,
        soldBankM3: 0,
        soldFuelCardM3: 0,
        soldStatementM3: 0,
        unmatchedPayments: {},
        rowCount: 0,
      };
      buckets.set(key, b);
    }
    return b;
  };

  for (let i = headerIdx + 1; i < rawLines.length; i++) {
    const line = rawLines[i].trim();
    if (!line) continue;
    const cells = parseCsvLine(line, delimiter);
    const firstLower = (cells[0] || '').toLowerCase();
    if (
      firstLower.startsWith('всего') ||
      firstLower.startsWith('итого') ||
      firstLower.startsWith('total')
    ) {
      continue;
    }

    if (colDocType >= 0) {
      const dt = (cells[colDocType] || '').toLowerCase();
      if (dt.includes('возврат') || dt.includes('отмен') || dt.includes('аннул')) {
        continue;
      }
    }

    const vol = parseLocalizedNumber(cells[colVolume]);
    if (vol === null || vol <= 0) continue;

    const paymentRaw = colPayment >= 0 ? (cells[colPayment] || '').trim() : 'Наличные';
    const dtParsed = colDate >= 0 ? parseDateTime(cells[colDate] || '') : null;

    let target: { isoDate: string; shiftKind: EquipmentShiftKind } | null = null;
    if (dtParsed) {
      rowsWithTimestamp++;
      target = assignTimestampToShift(
        dtParsed.isoDate,
        dtParsed.minutesOfDay,
        dayStartMin,
        nightStartMin
      );
    } else if (fallbackTarget) {
      target = fallbackTarget;
    }

    if (!target) continue;

    const bucket = ensureBucket(target.isoDate, target.shiftKind);
    const countVal =
      colCount >= 0 ? Math.max(0, Math.round(parseLocalizedNumber(cells[colCount]) ?? 1)) : 1;

    bucket.vehiclesCount += countVal;
    bucket.rowCount += 1;
    totalRowsParsed += 1;

    const paymentKey = classifyPaymentType(paymentRaw, config.paymentMapping);
    if (paymentKey === 'cash') bucket.soldCashM3 = round2(bucket.soldCashM3 + vol);
    else if (paymentKey === 'bank') bucket.soldBankM3 = round2(bucket.soldBankM3 + vol);
    else if (paymentKey === 'fuelCard') bucket.soldFuelCardM3 = round2(bucket.soldFuelCardM3 + vol);
    else if (paymentKey === 'statement') bucket.soldStatementM3 = round2(bucket.soldStatementM3 + vol);
    else {
      const label = paymentRaw || 'Без указания вида оплаты';
      unmatchedSet.add(label);
      if (!bucket.unmatchedPayments[label]) {
        bucket.unmatchedPayments[label] = { count: 0, volumeM3: 0 };
      }
      bucket.unmatchedPayments[label].count += countVal;
      bucket.unmatchedPayments[label].volumeM3 = round2(
        bucket.unmatchedPayments[label].volumeM3 + vol
      );
    }
  }

  const mode: 'receipts' | 'summary' = rowsWithTimestamp > 0 ? 'receipts' : 'summary';

  if (
    mode === 'summary' &&
    options?.vehiclesCountOverride !== undefined &&
    buckets.size === 1
  ) {
    const only = Array.from(buckets.values())[0];
    only.vehiclesCount = Math.max(0, Math.round(options.vehiclesCountOverride));
  }

  if (totalRowsParsed === 0) {
    warnings.push(
      'В загруженном отчёте не найдено строк с положительным объёмом реализации (м³) за указанный период.'
    );
  }
  if (unmatchedSet.size > 0) {
    warnings.push(
      `Обнаружены несопоставленные виды оплаты: ${Array.from(unmatchedSet).join(', ')}. Назначьте для них колонку в окне ниже или в «Служебных параметрах».`
    );
  }

  const shifts = Array.from(buckets.values()).sort((a, b) => {
    if (a.isoDate !== b.isoDate) return a.isoDate.localeCompare(b.isoDate);
    const order = { '00:00 - 08:00': 0, day: 1, night: 2 };
    return order[a.shiftKind] - order[b.shiftKind];
  });

  return {
    mode,
    encoding,
    totalRowsParsed,
    detectedColumns: headers,
    shifts,
    unmatchedLabels: Array.from(unmatchedSet),
    warnings,
  };
}

export function parseShelfRealizationCsv(
  buffer: ArrayBuffer,
  config: ShelfRealizationConfig,
  fallbackTarget?: { isoDate: string; shiftKind: EquipmentShiftKind }
): ShelfRealizationParseResult {
  const { text, encoding } = decodeCsvBuffer(buffer);
  return parseShelfRealizationCsvText(text, config, fallbackTarget, { encoding });
}

/**
 * Parses an array of fetched Shelf shift bundles (each containing ReportSaleReturn + ReportCheckAverage)
 * into a unified ShelfRealizationParseResult ready for preview or instant application.
 */
export function parseShelfShiftBundles(
  bundles: ShelfShiftRawBundle[],
  config: ShelfRealizationConfig
): ShelfRealizationParseResult {
  const shifts: ParsedShelfShiftData[] = [];
  const unmatchedSet = new Set<string>();
  const warnings: string[] = [];
  let totalRowsParsed = 0;
  let detectedColumns: string[] = [];
  let encoding: 'UTF-8' | 'Windows-1251' = 'Windows-1251';

  for (const bundle of bundles) {
    encoding = bundle.encoding;
    let vehiclesCount = parseShelfCheckAverageCsvText(bundle.checkAvgCsv);
    if (vehiclesCount === 0 && bundle.docSummCsv) {
      vehiclesCount = parseShelfDocumentSummChecks(bundle.docSummCsv);
    }
    const parsed = parseShelfRealizationCsvText(
      bundle.saleCsv,
      config,
      { isoDate: bundle.window.isoDate, shiftKind: bundle.window.shiftKind },
      { encoding: bundle.encoding, vehiclesCountOverride: vehiclesCount }
    );

    totalRowsParsed += parsed.totalRowsParsed;
    if (parsed.detectedColumns.length > 0) {
      detectedColumns = parsed.detectedColumns;
    }
    for (const label of parsed.unmatchedLabels) {
      unmatchedSet.add(label);
    }
    for (const w of parsed.warnings) {
      if (!warnings.includes(w)) warnings.push(w);
    }
    for (const s of parsed.shifts) {
      shifts.push(s);
    }
  }

  shifts.sort((a, b) => {
    if (a.isoDate !== b.isoDate) return a.isoDate.localeCompare(b.isoDate);
    const order = { '00:00 - 08:00': 0, day: 1, night: 2 };
    return order[a.shiftKind] - order[b.shiftKind];
  });

  return {
    mode: 'summary',
    encoding,
    totalRowsParsed,
    detectedColumns,
    shifts,
    unmatchedLabels: Array.from(unmatchedSet),
    warnings,
  };
}

export async function discoverShelfReportsFromServer(): Promise<ShelfReportsDiscovery> {
  const { authFetch } = await import('../../lib/authClient');
  const res = await authFetch('/api/equipment/shelf/reports', {
    method: 'GET',
    cache: 'no-store',
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.error || `Не удалось получить список отчётов Shelf (HTTP ${res.status}).`);
  }
  return {
    reports: Array.isArray(json.reports) ? json.reports : [],
    payments: Array.isArray(json.payments) ? json.payments : [],
    products: Array.isArray(json.products) ? json.products : [],
  };
}

/**
 * Fetches both `ReportSaleReturn` (volumes m3 by payment type) and `ReportCheckAverage` (vehicles count)
 * for a single shift window in one server round-trip.
 */
export async function fetchShelfShiftRealizationFromServer(params: {
  window: ShelfShiftWindow;
  reportCode: string;
  product?: string;
  payment?: string;
}): Promise<ShelfShiftRawBundle> {
  const { authFetch } = await import('../../lib/authClient');
  const res = await authFetch('/api/equipment/shelf/shift-realization', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      reportCode: params.reportCode || 'ReportSaleReturn',
      dateBegin: params.window.dateBegin,
      timeBegin: params.window.timeBegin,
      dateEnd: params.window.dateEnd,
      timeEnd: params.window.timeEnd,
      product: params.product || '-1',
      document: '-1',
      payment: params.payment || '-1',
    }),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      typeof json?.error === 'string'
        ? json.error
        : `Ошибка загрузки реализации из Shelf (HTTP ${res.status}).`
    );
  }

  return {
    window: params.window,
    reportCode: typeof json.reportCode === 'string' ? json.reportCode : params.reportCode,
    product: typeof json.product === 'string' ? json.product : params.product || '-1',
    encoding: json.encoding === 'UTF-8' ? 'UTF-8' : 'Windows-1251',
    saleFileName: typeof json.saleFileName === 'string' ? json.saleFileName : 'ReportSaleReturn.csv',
    saleCsv: typeof json.saleCsv === 'string' ? json.saleCsv : '',
    checkAvgFileName:
      typeof json.checkAvgFileName === 'string' ? json.checkAvgFileName : 'ReportCheckAverage.csv',
    checkAvgCsv: typeof json.checkAvgCsv === 'string' ? json.checkAvgCsv : '',
    docSummCsv: typeof json.docSummCsv === 'string' ? json.docSummCsv : '',
  };
}

export async function fetchShelfRealizationCsvFromServer(params: {
  reportCode: string;
  dateBegin: string;
  timeBegin: string;
  dateEnd: string;
  timeEnd: string;
  product?: string;
  payment?: string;
}): Promise<{ buffer: ArrayBuffer; fileName: string }> {
  const { authFetch } = await import('../../lib/authClient');
  const res = await authFetch('/api/equipment/shelf/realization', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      reportCode: params.reportCode || 'ReportSaleReturn',
      dateBegin: params.dateBegin,
      timeBegin: params.timeBegin,
      dateEnd: params.dateEnd,
      timeEnd: params.timeEnd,
      product: params.product || '-1',
      document: '-1',
      payment: params.payment || '-1',
    }),
  });

  if (!res.ok) {
    let errMsg = `Ошибка загрузки отчёта реализации Shelf (HTTP ${res.status}).`;
    try {
      const json = await res.json();
      if (json?.error) errMsg = String(json.error);
    } catch {
      // ignore
    }
    throw new Error(errMsg);
  }

  const encodedName = res.headers.get('X-Shelf-Filename');
  const fileName = encodedName
    ? decodeURIComponent(encodedName)
    : `${params.reportCode}_${params.dateBegin}.csv`;
  const buffer = await res.arrayBuffer();
  return { buffer, fileName };
}
