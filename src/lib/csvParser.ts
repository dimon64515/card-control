import { PaymentType, Receipt, ReportDataset, ReportMetadata } from '../types/audit';
import { parseShelfDateTimeToUtcMs } from './formatters';

function decodeCsvBuffer(buffer: ArrayBuffer): { text: string; encoding: 'UTF-8' | 'Windows-1251' } {
  const bytes = new Uint8Array(buffer);
  // Check UTF-8 BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return {
      text: new TextDecoder('utf-8').decode(bytes.subarray(3)),
      encoding: 'UTF-8',
    };
  }

  try {
    const utf8Text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    // Double check it contains valid Cyrillic or ASCII and wasn't accidentally Latin-1
    if (/[А-Яа-яЁё]/.test(utf8Text) || !bytes.some((b) => b >= 0x80)) {
      return { text: utf8Text, encoding: 'UTF-8' };
    }
  } catch {
    // Not valid UTF-8 -> fall through to Windows-1251
  }

  const win1251Text = new TextDecoder('windows-1251').decode(bytes);
  return { text: win1251Text, encoding: 'Windows-1251' };
}

function parseSemicolonLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseNum(raw: string | undefined): number {
  if (!raw) return 0;
  const normalized = raw.replace(/\s+/g, '').replace(',', '.');
  const val = Number(normalized);
  return Number.isFinite(val) ? val : 0;
}

function normalizePaymentType(raw: string): PaymentType {
  const lower = raw.toLowerCase();
  if (lower.includes('нал')) return 'cash';
  if (lower.includes('б/н') || lower.includes('карт') || lower.includes('безнал')) return 'card';
  return 'other';
}

export function parseShelfCsvArrayBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  options?: { isPreloaded?: boolean; id?: string }
): ReportDataset {
  const { text, encoding } = decodeCsvBuffer(buffer);
  const rawLines = text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n');

  let reportName = 'Документы по дисконтным картам';
  let generatedAt = '';
  let generatedBy = '';
  let periodRaw = '';
  let reportedTotalAmount: number | null = null;
  let reportedTotalDiscount: number | null = null;

  // Detect delimiter from header or data
  let headerRowIdx = -1;
  let delimiter = ';';

  for (let i = 0; i < Math.min(rawLines.length, 30); i++) {
    const line = rawLines[i].trim();
    if (!line) continue;

    if (line.includes('Наименование отчета:')) {
      const m = /Наименование отчета:\s*([^";]+)/i.exec(line);
      if (m) reportName = m[1].trim();
    } else if (line.includes('Дата и время формирования отчета:')) {
      const m = /Дата и время формирования отчета:\s*([^";]+)/i.exec(line);
      if (m) generatedAt = m[1].trim();
    } else if (line.includes('Пользователь, сформировавший отчет:')) {
      const m = /Пользователь, сформировавший отчет:\s*([^";]+)/i.exec(line);
      if (m) generatedBy = m[1].trim();
    } else if (line.includes('Параметры отчета:')) {
      const m = /Параметры отчета:\s*([^";]+)/i.exec(line);
      if (m) periodRaw = m[1].trim();
    }

    const lower = line.toLowerCase();
    if (lower.includes('дата движения') && lower.includes('сумма')) {
      headerRowIdx = i;
      const semis = (line.match(/;/g) || []).length;
      const commas = (line.match(/,/g) || []).length;
      delimiter = semis >= commas ? ';' : ',';
      break;
    }
  }

  if (headerRowIdx === -1) {
    throw new Error(
      'Не удалось найти заголовок таблицы Shelf GasStation (ожидаются колонки «Дата движения», «Сумма», «Дополнительно»). Проверьте формат CSV.'
    );
  }

  const headers = parseSemicolonLine(rawLines[headerRowIdx], delimiter).map((h) =>
    h.toLowerCase().replace(/\s+/g, ' ').trim()
  );

  const findCol = (patterns: string[], fallbackIdx: number): number => {
    const idx = headers.findIndex((h) => patterns.some((p) => h.includes(p)));
    return idx !== -1 ? idx : fallbackIdx;
  };

  const colRowNum = findCol(['№', 'n'], 0);
  const colDocType = findCol(['тип документа'], 1);
  const colDocNum = findCol(['номер'], 2);
  const colDocDate = findCol(['дата документа'], 3);
  const colMoveDate = findCol(['дата движения'], 4);
  const colSeller = findCol(['продавец'], 5);
  const colAmount = headers.findIndex((h) => h === 'сумма' || (h.includes('сумма') && !h.includes('платежа')));
  const colVat = findCol(['ндс'], 7);
  const colPayAmount = findCol(['сумма платежа'], 8);
  const colChange = findCol(['сдача'], 9);
  const colPayType = findCol(['тип платежа'], 10);
  const colCard = findCol(['дополнительно', 'карта', 'дисконт'], 11);
  const colProduct = findCol(['товар'], 12);

  const amountIdx = colAmount !== -1 ? colAmount : 6;
  const receipts: Receipt[] = [];

  for (let i = headerRowIdx + 1; i < rawLines.length; i++) {
    const line = rawLines[i].trim();
    if (!line) continue;

    const cells = parseSemicolonLine(line, delimiter);
    const firstCell = (cells[0] || '').toLowerCase();

    if (firstCell.startsWith('всего') || firstCell.startsWith('итого')) {
      const totalVal = parseNum(cells[amountIdx]);
      if (totalVal > 0) reportedTotalAmount = totalVal;
      const joined = cells.join(' ');
      const discMatch = /Скидка всего:\s*([\d\s.,]+)/i.exec(joined);
      if (discMatch) {
        reportedTotalDiscount = parseNum(discMatch[1]);
      }
      continue;
    }

    const moveDateStr = cells[colMoveDate] || '';
    const timestampMs = parseShelfDateTimeToUtcMs(moveDateStr);
    if (timestampMs === null) continue;

    const amount = parseNum(cells[amountIdx]);
    const vat = parseNum(cells[colVat]);
    const paymentAmount = parseNum(cells[colPayAmount]);
    const change = parseNum(cells[colChange]);
    const paymentTypeRaw = cells[colPayType] || '';
    const cardNumber = (cells[colCard] || '').replace(/\s+/g, '') || 'БЕЗ НОМЕРА';
    const docNumber = cells[colDocNum] || String(i);
    const rowNumber = parseInt(cells[colRowNum] || String(receipts.length + 1), 10) || receipts.length + 1;

    // Shelf GasStation applies a 5% discount: amount = preDiscount * 0.95 -> discount = amount / 0.95 - amount
    const estimatedDiscount = Math.round(((amount / 0.95) - amount) * 100) / 100;

    receipts.push({
      id: `${docNumber}_${timestampMs}_${rowNumber}`,
      rowNumber,
      docType: cells[colDocType] || 'продажа',
      docNumber,
      docDate: cells[colDocDate] || '',
      movementDateStr: moveDateStr,
      timestampMs,
      seller: cells[colSeller] || '',
      amount,
      vat,
      paymentAmount,
      change,
      paymentTypeRaw,
      paymentType: normalizePaymentType(paymentTypeRaw),
      cardNumber,
      product: cells[colProduct] || '',
      estimatedDiscount,
    });
  }

  if (receipts.length === 0) {
    throw new Error('В выбранном CSV-файле не найдено ни одной строки с операциями.');
  }

  receipts.sort((a, b) => a.timestampMs - b.timestampMs || a.rowNumber - b.rowNumber);

  const periodStartMs = receipts[0].timestampMs;
  const periodEndMs = receipts[receipts.length - 1].timestampMs;

  const metadata: ReportMetadata = {
    reportName,
    generatedAt,
    generatedBy,
    periodRaw,
    periodStartMs,
    periodEndMs,
    reportedTotalAmount,
    reportedTotalDiscount,
    encodingUsed: encoding,
  };

  return {
    id: options?.id || `rep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    fileName,
    importedAt: new Date().toISOString(),
    isPreloaded: options?.isPreloaded,
    metadata,
    receipts,
  };
}
