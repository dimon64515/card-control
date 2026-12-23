import * as XLSX from 'xlsx';
import {
  EquipmentBaseline,
  EquipmentJournalDocument,
  EquipmentSettings,
  EquipmentShiftEntry,
  EquipmentShiftKind,
} from './types';
import {
  computeEquipmentRows,
  formatDurationHMS,
  formatMeterHM,
  parseHoursMinutes,
  parseLocalizedNumber,
  shiftKindLabel,
} from './formulaEngine';
import { buildPivotTree } from './pivotEngine';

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

export interface ExcelImportResult {
  entries: EquipmentShiftEntry[];
  baseline: EquipmentBaseline | null;
  detectedElecMultiplier: number | null;
  sheetName: string;
  machinists: string[];
  fillers: string[];
}

export function importEquipmentFromWorkbook(
  buffer: ArrayBuffer,
  currentSettings: EquipmentSettings
): ExcelImportResult {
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
  let detectedElecMultiplier: number | null = null;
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
  const targetSheetName =
    wb.SheetNames.find((s) => s.toLowerCase().includes('журнал показателей')) ||
    wb.SheetNames.find((s) => s.toLowerCase().includes('журнал')) ||
    wb.SheetNames[0];

  const sheet = wb.Sheets[targetSheetName];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: true,
    defval: '',
  });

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
  const colElec = findCol(['показания счетчика эл', 'показания счётчика эл'], 14);
  const colVehicles = findCol(['заправлено автомоб', 'заправлено авто'], 17);
  const colCash = findCol(['реализовано наличк', 'наличк'], 18);
  const colBank = findCol(['реализовано банковск', 'банковск'], 19);
  const colFuel = findCol(['реализовано топлив', 'топливн'], 20);
  const colStmt = findCol(['ведомост'], 21);
  const colUzgDirect = findCol(['узг прямой', 'узг'], 24);

  const entries: EquipmentShiftEntry[] = [];
  const machinistSet = new Set<string>(currentSettings.machinists);
  const fillerSet = new Set<string>(currentSettings.fillers);
  let lastIsoDate: string | null = null;

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!Array.isArray(row) || row.length === 0) continue;

    const parsedDate = parseExcelDate(row[colDate]);
    if (parsedDate) lastIsoDate = parsedDate;
    const shiftRaw = normalizeText(row[colShift]);
    const kind = parseShiftKind(shiftRaw);

    if (kind === 'daily') {
      continue;
    }

    if (!lastIsoDate || !kind) continue;

    const machinist = colMachinist >= 0 ? normalizeText(row[colMachinist]) : '';
    const filler = colFiller >= 0 ? normalizeText(row[colFiller]) : '';
    if (machinist) machinistSet.add(machinist);
    if (filler) fillerSet.add(filler);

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

    const id = `${lastIsoDate}_${kind === '00:00 - 08:00' ? '00-08' : kind}_${i}`;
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
      soldFuelCardM3,
      soldStatementM3,
      uzgDirectM3,
      realizationSource: 'manual',
    });
  }

  if (entries.length === 0) {
    throw new Error(
      `На листе «${targetSheetName}» не найдено ни одной сменной строки (день / ночь / 00:00 - 08:00).`
    );
  }

  return {
    entries,
    baseline: null,
    detectedElecMultiplier,
    sheetName: targetSheetName,
    machinists: Array.from(machinistSet).sort((a, b) => a.localeCompare(b, 'ru')),
    fillers: Array.from(fillerSet).sort((a, b) => a.localeCompare(b, 'ru')),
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
