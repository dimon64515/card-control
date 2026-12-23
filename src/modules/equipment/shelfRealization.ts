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

function parseTimeToMinutes(hhmm: string, fallback: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return fallback;
  return Number(m[1]) * 60 + Number(m[2]);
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

  // Check fuel cards & statements before generic bank/cash so "топливная карта" doesn't hit "карта"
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
 * Smart parser for Shelf GasStation realization CSV reports.
 * Handles both:
 * 1) Receipt-level reports (date/time + volume m3 + payment type per receipt)
 * 2) Summary/shift reports (payment type + count + volume m3 for a requested shift)
 */
export function parseShelfRealizationCsv(
  buffer: ArrayBuffer,
  config: ShelfRealizationConfig,
  fallbackTarget?: { isoDate: string; shiftKind: EquipmentShiftKind }
): ShelfRealizationParseResult {
  const { text, encoding } = decodeCsvBuffer(buffer);
  const rawLines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');

  let headerIdx = -1;
  let delimiter = ';';
  let headers: string[] = [];

  for (let i = 0; i < Math.min(rawLines.length, 40); i++) {
    const line = rawLines[i].trim();
    if (!line) continue;
    const semis = (line.match(/;/g) || []).length;
    const commas = (line.match(/,/g) || []).length;
    const tabs = (line.match(/\t/g) || []).length;
    const delim = tabs > semis && tabs > commas ? '\t' : semis >= commas ? ';' : ',';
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
      'Не удалось определить шапку CSV-отчёта реализации Shelf (ожидаются столбцы вида оплаты и объёма/количества м³). Проверьте выбранный отчёт.'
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

    // Skip refunds/cancellations if docType explicitly says возврат/отмена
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
      reportCode: params.reportCode,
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
