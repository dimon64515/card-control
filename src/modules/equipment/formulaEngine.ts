import {
  CellWarning,
  ComputedDailyRow,
  ComputedEquipmentRow,
  ComputedShiftRow,
  EquipmentBaseline,
  EquipmentJournalDocument,
  EquipmentShiftEntry,
  EquipmentShiftKind,
} from './types';

const SHIFT_ORDER: Record<EquipmentShiftKind, number> = {
  '00:00 - 08:00': 0,
  day: 1,
  night: 2,
};

export function shiftKindLabel(kind: EquipmentShiftKind): string {
  if (kind === 'day') return 'день';
  if (kind === 'night') return 'ночь';
  return '00:00 - 08:00';
}

export function isoToRuDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

export function getMonthKey(isoDate: string): string {
  return isoDate.slice(0, 7);
}

export function formatMonthLabelRu(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const months = [
    'Январь',
    'Февраль',
    'Март',
    'Апрель',
    'Май',
    'Июнь',
    'Июль',
    'Август',
    'Сентябрь',
    'Октябрь',
    'Ноябрь',
    'Декабрь',
  ];
  const mIdx = Number(mStr) - 1;
  if (mIdx >= 0 && mIdx < 12) {
    return `${months[mIdx]} ${yStr}`;
  }
  return monthKey;
}

export const THOUSANDS_SEP = '\u202F';

export function groupIntegerDigits(intStr: string): string {
  return intStr.replace(/\B(?=(\d{3})+(?!\d))/g, THOUSANDS_SEP);
}

/**
 * Parses compressor operating hours strings like "13472:11", "13 472:11", "14524:7", "13472:11:00",
 * or Excel numeric day-fractions into integer total minutes.
 */
export function parseHoursMinutes(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    // In Excel, duration in days (e.g. 561.341 days = 13472h 11m)
    return Math.round(raw * 24 * 60);
  }
  const str = String(raw).replace(/[\s\u00A0\u202F\u2009]+/g, '').trim();
  if (!str) return null;

  // Match HHHHH:MM or HHHHH:MM:SS (allow 1-digit minutes like "14524:7" and ":60" rollover like "13366:60" from Excel)
  const colonMatch = /^(\d{1,6})[:.;](\d{1,2})(?::(\d{1,2}))?$/.exec(str);
  if (colonMatch) {
    const h = Number(colonMatch[1]);
    const m = Number(colonMatch[2]);
    const s = colonMatch[3] ? Number(colonMatch[3]) : 0;
    if (!Number.isFinite(h) || !Number.isFinite(m) || m > 60) return null;
    return h * 60 + m + (s >= 30 ? 1 : 0);
  }

  // Fallback decimal hours if user enters "13472"
  const numVal = Number(str.replace(',', '.'));
  if (Number.isFinite(numVal) && numVal > 0) {
    return Math.round(numVal * 60);
  }
  return null;
}

/** Formats integer minutes as HHHHH:MM (input display, like 13472:11 or 13 472:11) */
export function formatMeterHM(totalMin: number | null, groupHours = false): string {
  if (totalMin === null || !Number.isFinite(totalMin)) return '';
  const sign = totalMin < 0 ? '-' : '';
  const abs = Math.round(Math.abs(totalMin));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  const hStr = groupHours ? groupIntegerDigits(String(h)) : String(h);
  return `${sign}${hStr}:${m < 10 ? `0${m}` : m}`;
}

/** Formats integer minutes as H:MM:00 (calculated duration display, like 8:25:00 or 1 245:51:00) */
export function formatDurationHMS(totalMin: number | null, groupHours = false): string {
  if (totalMin === null || !Number.isFinite(totalMin)) return '';
  const sign = totalMin < 0 ? '-' : '';
  const abs = Math.round(Math.abs(totalMin));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  const hStr = groupHours ? groupIntegerDigits(String(h)) : String(h);
  return `${sign}${hStr}:${m < 10 ? `0${m}` : m}:00`;
}

export function parseLocalizedNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const cleaned = String(raw).replace(/[\s\u00A0\u202F\u2009]+/g, '').replace(',', '.').trim();
  if (!cleaned) return null;
  const val = Number(cleaned);
  return Number.isFinite(val) ? val : null;
}

export function formatRuNum(val: number | null | undefined, decimals = 2, trimZero = false): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '';
  const safeVal = Object.is(val, -0) ? 0 : val;
  const isNeg = safeVal < 0;
  const fixed = Math.abs(safeVal).toFixed(decimals);
  const [intPart, fracPart] = fixed.split('.');
  const groupedInt = groupIntegerDigits(intPart);
  let outFrac = fracPart ?? '';
  if (trimZero && outFrac) {
    outFrac = outFrac.replace(/0+$/, '');
  }
  const sign = isNeg && (groupedInt !== '0' || outFrac.length > 0) ? '-' : '';
  return outFrac ? `${sign}${groupedInt},${outFrac}` : `${sign}${groupedInt}`;
}

export function formatRuInt(val: number | null | undefined, signed = false): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '';
  const rounded = Math.round(val);
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  const prefix = normalized < 0 ? '-' : signed && normalized > 0 ? '+' : '';
  return `${prefix}${groupIntegerDigits(String(Math.abs(normalized)))}`;
}

export function formatRuPercent(ratio: number): string {
  if (!Number.isFinite(ratio)) return '0,0%';
  return `${(ratio * 100).toFixed(1).replace('.', ',')}%`;
}

export function sortEntries(entries: EquipmentShiftEntry[]): EquipmentShiftEntry[] {
  return [...entries].sort((a, b) => {
    if (a.isoDate !== b.isoDate) return a.isoDate.localeCompare(b.isoDate);
    return SHIFT_ORDER[a.shiftKind] - SHIFT_ORDER[b.shiftKind];
  });
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function evaluateSignal(imbalanceM3: number, greenMaxM3: number): 'green' | 'red' {
  return imbalanceM3 <= greenMaxM3 ? 'green' : 'red';
}

/**
 * Pure deterministic calculation engine mirroring the exact formulas of
 * «ЖурналПоказателей» without Excel's #ЗНАЧ! errors on blank rows.
 */
export function computeEquipmentRows(doc: EquipmentJournalDocument): ComputedEquipmentRow[] {
  const sorted = sortEntries(doc.entries);
  if (sorted.length === 0) return [];

  const { settings, baseline } = doc;
  const mult = Number.isFinite(settings.elecMultiplier) && settings.elecMultiplier > 0
    ? settings.elecMultiplier
    : 200;
  const greenMax = Number.isFinite(settings.imbalanceGreenMaxM3)
    ? settings.imbalanceGreenMaxM3
    : -250;

  // Group shifts by isoDate in chronological order
  const dayMap = new Map<string, EquipmentShiftEntry[]>();
  for (const entry of sorted) {
    const list = dayMap.get(entry.isoDate);
    if (list) list.push(entry);
    else dayMap.set(entry.isoDate, [entry]);
  }
  const dates = Array.from(dayMap.keys()).sort();

  const result: ComputedEquipmentRow[] = [];

  // Running physical meter state (persists across month boundaries!)
  let prevKu1: number | null = baseline?.prevKu1ReadingMin ?? null;
  let prevKu2: number | null = baseline?.prevKu2ReadingMin ?? null;
  let prevKu3: number | null = baseline?.prevKu3ReadingMin ?? null;
  let prevElec: number | null = baseline?.prevElecReading ?? null;
  let prevUzg: number | null = baseline?.prevUzgDirectM3 ?? null;

  // Monthly cumulative accumulators (reset on new month!)
  let activeMonthKey = '';
  let monthKuCumMin = 0; // Col K on сутки
  let monthColNMin = 0; // Col N on сутки (excel_exact)
  let monthElecKwh = 0; // Col P on сутки
  let monthVehicles = 0; // Col R on сутки
  let monthCashM3 = 0; // Col S on сутки
  let monthBankM3 = 0; // Col T on сутки
  let monthFuelM3 = 0; // Col U on сутки
  let monthSoldTotalM3 = 0; // Col W on сутки
  let monthGasInM3 = 0; // Col AA / AB

  const applyBaselineIfMatching = (mKey: string, b: EquipmentBaseline | null) => {
    if (b && b.monthKey === mKey) {
      monthKuCumMin = b.cumKuTotalMin;
      monthColNMin = b.cumColNMin;
      monthElecKwh = b.cumElecKwh;
      monthVehicles = b.cumVehicles;
      monthCashM3 = b.cumSoldCashM3;
      monthBankM3 = b.cumSoldBankM3;
      monthFuelM3 = b.cumSoldFuelCardM3;
      monthSoldTotalM3 = b.cumSoldTotalM3;
      monthGasInM3 = b.cumGasInM3;
    } else {
      monthKuCumMin = 0;
      monthColNMin = 0;
      monthElecKwh = 0;
      monthVehicles = 0;
      monthCashM3 = 0;
      monthBankM3 = 0;
      monthFuelM3 = 0;
      monthSoldTotalM3 = 0;
      monthGasInM3 = 0;
    }
  };

  for (const isoDate of dates) {
    const mKey = getMonthKey(isoDate);
    const isFirstOfMonth = isoDate.endsWith('-01');
    const dateRu = isoToRuDate(isoDate);

    if (mKey !== activeMonthKey) {
      activeMonthKey = mKey;
      applyBaselineIfMatching(mKey, baseline);
    }

    const dayShifts = dayMap.get(isoDate) || [];

    // Daily accumulators for analytics & daily summary
    let dailyKu1Min = 0;
    let dailyKu2Min = 0;
    let dailyKu3Min = 0;
    let dailyKuSumMin = 0;
    let dailyElecKwh = 0;
    let dailyVehicles = 0;
    let dailySoldM3 = 0;
    let dailyGasInM3 = 0;
    let lastDayElecReading: number | null = null;
    let firstShiftColNOfMonthStart = 0;

    dayShifts.forEach((entry, sIdx) => {
      const warnings: CellWarning[] = [];
      const formulas: Record<string, string> = {};

      // Compressor deltas (skip сутки rows automatically because we only iterate shift entries!)
      let ku1DeltaMin: number | null = null;
      if (entry.ku1ReadingMin !== null && entry.ku1ReadingMin > 0) {
        if (prevKu1 !== null) {
          const diff = entry.ku1ReadingMin - prevKu1;
          if (diff < 0) {
            warnings.push({
              field: 'ku1ReadingMin',
              message: `Показание КУ 1 (${formatMeterHM(entry.ku1ReadingMin)}) меньше предыдущего (${formatMeterHM(prevKu1)})`,
            });
            ku1DeltaMin = 0;
          } else {
            ku1DeltaMin = diff;
          }
          formulas.ku1DeltaMin = `КУ 1: ${formatMeterHM(entry.ku1ReadingMin)} − ${formatMeterHM(prevKu1)} = ${formatDurationHMS(ku1DeltaMin)}`;
        } else {
          ku1DeltaMin = 0;
          formulas.ku1DeltaMin = `Первая запись КУ 1 (${formatMeterHM(entry.ku1ReadingMin)}) — нет предыдущего показания`;
        }
        prevKu1 = entry.ku1ReadingMin;
      }

      let ku2DeltaMin: number | null = null;
      if (entry.ku2ReadingMin !== null && entry.ku2ReadingMin > 0) {
        if (prevKu2 !== null) {
          const diff = entry.ku2ReadingMin - prevKu2;
          if (diff < 0) {
            warnings.push({
              field: 'ku2ReadingMin',
              message: `Показание КУ 2 (${formatMeterHM(entry.ku2ReadingMin)}) меньше предыдущего (${formatMeterHM(prevKu2)})`,
            });
            ku2DeltaMin = 0;
          } else {
            ku2DeltaMin = diff;
          }
          formulas.ku2DeltaMin = `КУ 2: ${formatMeterHM(entry.ku2ReadingMin)} − ${formatMeterHM(prevKu2)} = ${formatDurationHMS(ku2DeltaMin)}`;
        } else {
          ku2DeltaMin = 0;
          formulas.ku2DeltaMin = `Первая запись КУ 2 (${formatMeterHM(entry.ku2ReadingMin)}) — нет предыдущего показания`;
        }
        prevKu2 = entry.ku2ReadingMin;
      }

      let ku3DeltaMin: number | null = null;
      if (entry.ku3ReadingMin !== null && entry.ku3ReadingMin > 0) {
        if (prevKu3 !== null) {
          const diff = entry.ku3ReadingMin - prevKu3;
          if (diff < 0) {
            warnings.push({
              field: 'ku3ReadingMin',
              message: `Показание КУ 3 (${formatMeterHM(entry.ku3ReadingMin)}) меньше предыдущего (${formatMeterHM(prevKu3)})`,
            });
            ku3DeltaMin = 0;
          } else {
            ku3DeltaMin = diff;
          }
          formulas.ku3DeltaMin = `КУ 3: ${formatMeterHM(entry.ku3ReadingMin)} − ${formatMeterHM(prevKu3)} = ${formatDurationHMS(ku3DeltaMin)}`;
        } else {
          ku3DeltaMin = 0;
          formulas.ku3DeltaMin = `Первая запись КУ 3 (${formatMeterHM(entry.ku3ReadingMin)}) — нет предыдущего показания`;
        }
        prevKu3 = entry.ku3ReadingMin;
      }

      const hasAnyKu = ku1DeltaMin !== null || ku2DeltaMin !== null || ku3DeltaMin !== null;
      const kuTotalShiftMin = hasAnyKu
        ? (ku1DeltaMin ?? 0) + (ku2DeltaMin ?? 0) + (ku3DeltaMin ?? 0)
        : null;
      if (kuTotalShiftMin !== null) {
        formulas.kuTotalShiftMin = `Сумма СКУ 1+2+3 = ${formatDurationHMS(ku1DeltaMin ?? 0)} + ${formatDurationHMS(ku2DeltaMin ?? 0)} + ${formatDurationHMS(ku3DeltaMin ?? 0)} = ${formatDurationHMS(kuTotalShiftMin)}`;
      }
      if (isFirstOfMonth && sIdx === 0) {
        firstShiftColNOfMonthStart = kuTotalShiftMin ?? 0;
      }

      // Electricity consumption: =IF(O<0.001, 0, (O_curr - O_prev) * mult)
      let elecConsumedKwh = 0;
      if (entry.elecReading !== null && entry.elecReading >= 0.001) {
        if (prevElec !== null) {
          const delta = entry.elecReading - prevElec;
          if (delta < 0) {
            warnings.push({
              field: 'elecReading',
              message: `Показание электросчётчика (${formatRuNum(entry.elecReading, 3)}) меньше предыдущего (${formatRuNum(prevElec, 3)})`,
            });
            elecConsumedKwh = 0;
          } else {
            elecConsumedKwh = round2(delta * mult);
          }
          formulas.elecConsumedKwh = `(${formatRuNum(entry.elecReading, 3)} − ${formatRuNum(prevElec, 3)}) × ${mult} = ${formatRuNum(elecConsumedKwh, 2)} кВт·ч`;
        } else {
          formulas.elecConsumedKwh = `Первая запись счётчика (${formatRuNum(entry.elecReading, 3)})`;
        }
        prevElec = entry.elecReading;
        lastDayElecReading = entry.elecReading;
      } else {
        formulas.elecConsumedKwh = `Показание счётчика не введено → 0,00 кВт·ч`;
      }

      // Gas realization total: =SUM(S:V)
      const cash = entry.soldCashM3 ?? 0;
      const bank = entry.soldBankM3 ?? 0;
      const fuel = entry.soldFuelCardM3 ?? 0;
      const stmt = entry.soldStatementM3 ?? 0;
      const soldTotalM3 = round2(cash + bank + fuel + stmt);
      formulas.soldTotalM3 = `${formatRuNum(cash, 2)} + ${formatRuNum(bank, 2)} + ${formatRuNum(fuel, 2)} + ${formatRuNum(stmt, 2)} = ${formatRuNum(soldTotalM3, 2)} м³`;

      // UZG gas input: =IF(Y - Y_prev < 1, 0, Y - Y_prev)
      let gasInShiftM3 = 0;
      if (entry.uzgDirectM3 !== null && entry.uzgDirectM3 > 0) {
        const currUzg = entry.uzgDirectM3;
        if (prevUzg !== null) {
          const diff = currUzg - prevUzg;
          if (diff < 0) {
            warnings.push({
              field: 'uzgDirectM3',
              message: `Показание УЗГ (${formatRuNum(currUzg, 1)}) меньше предыдущего (${formatRuNum(prevUzg, 1)})`,
            });
            gasInShiftM3 = 0;
          } else if (diff >= 1) {
            gasInShiftM3 = round2(diff);
          }
          formulas.gasInShiftM3 = `УЗГ: ${formatRuNum(currUzg, 1)} − ${formatRuNum(prevUzg, 1)} = ${formatRuNum(gasInShiftM3, 1)} м³`;
        } else {
          formulas.gasInShiftM3 = `Первая запись УЗГ (${formatRuNum(currUzg, 1)})`;
        }
        prevUzg = currUzg;
      } else {
        formulas.gasInShiftM3 = `Показание УЗГ не введено → 0,0 м³`;
      }

      const prevMonthGasIn = monthGasInM3;
      monthGasInM3 = round2(monthGasInM3 + gasInShiftM3);
      formulas.gasInMonthM3 = `${formatRuNum(prevMonthGasIn, 1)} + ${formatRuNum(gasInShiftM3, 1)} = ${formatRuNum(monthGasInM3, 1)} м³`;

      // URE: =IFERROR(P/W, 0)
      const ureKwhPerM3 = soldTotalM3 > 0 ? round3(elecConsumedKwh / soldTotalM3) : 0;
      formulas.ureKwhPerM3 =
        soldTotalM3 > 0
          ? `${formatRuNum(elecConsumedKwh, 2)} / ${formatRuNum(soldTotalM3, 2)} = ${formatRuNum(ureKwhPerM3, 3)} кВт·ч/м³`
          : `Нет реализации → 0,000`;

      // Productivity: =IFERROR(W / (N_hours), 0)
      const shiftHours = (kuTotalShiftMin ?? 0) / 60;
      const productivityM3PerH = shiftHours > 0 ? Math.round(soldTotalM3 / shiftHours) : 0;
      formulas.productivityM3PerH =
        shiftHours > 0
          ? `${formatRuNum(soldTotalM3, 2)} / ${formatRuNum(shiftHours, 2)} ч = ${productivityM3PerH} м³/ч`
          : `Нет наработки СКУ → 0 м³/ч`;

      // Imbalance: AE = AA - W, AF = AE / W
      const imbalanceM3 = round2(gasInShiftM3 - soldTotalM3);
      const imbalancePct = soldTotalM3 > 0 ? imbalanceM3 / soldTotalM3 : 0;
      formulas.imbalanceM3 = `${formatRuNum(gasInShiftM3, 1)} − ${formatRuNum(soldTotalM3, 2)} = ${formatRuNum(Math.round(imbalanceM3), 0)} м³`;
      formulas.imbalancePct =
        soldTotalM3 > 0
          ? `${formatRuNum(imbalanceM3, 1)} / ${formatRuNum(soldTotalM3, 2)} = ${formatRuPercent(imbalancePct)}`
          : `0,0%`;

      // Accumulate into daily & monthly totals
      dailyKu1Min += ku1DeltaMin ?? 0;
      dailyKu2Min += ku2DeltaMin ?? 0;
      dailyKu3Min += ku3DeltaMin ?? 0;
      dailyKuSumMin += kuTotalShiftMin ?? 0;
      dailyElecKwh = round2(dailyElecKwh + elecConsumedKwh);
      dailyVehicles += entry.vehiclesCount ?? 0;
      dailySoldM3 = round2(dailySoldM3 + soldTotalM3);
      dailyGasInM3 = round2(dailyGasInM3 + gasInShiftM3);

      monthKuCumMin += kuTotalShiftMin ?? 0;
      monthElecKwh = round2(monthElecKwh + elecConsumedKwh);
      monthVehicles += entry.vehiclesCount ?? 0;
      monthCashM3 = round2(monthCashM3 + cash);
      monthBankM3 = round2(monthBankM3 + bank);
      monthFuelM3 = round2(monthFuelM3 + fuel);
      monthSoldTotalM3 = round2(monthSoldTotalM3 + soldTotalM3);

      const computedShift: ComputedShiftRow = {
        rowType: 'shift',
        id: entry.id,
        entry,
        isoDate,
        dateRu,
        monthKey: mKey,
        isFirstOfMonth,
        shiftLabel: shiftKindLabel(entry.shiftKind),
        ku1DeltaMin,
        ku2DeltaMin,
        ku3DeltaMin,
        kuTotalShiftMin,
        elecConsumedKwh,
        soldTotalM3,
        gasInShiftM3,
        gasInMonthM3: monthGasInM3,
        ureKwhPerM3,
        productivityM3PerH,
        imbalanceM3,
        imbalancePct,
        imbalanceSignal: evaluateSignal(imbalanceM3, greenMax),
        formulas,
        warnings,
      };
      result.push(computedShift);
    });

    // Build automatic «сутки» summary row right after all shifts of isoDate
    const prevColN = monthColNMin;
    if (isFirstOfMonth) {
      // Exact Excel formula on 01.MM сутки: =IF(K>0, K + N_first_shift, 0)
      monthColNMin = monthKuCumMin > 0 ? monthKuCumMin + firstShiftColNOfMonthStart : 0;
    } else {
      monthColNMin = monthKuCumMin > 0 ? monthKuCumMin + prevColN : 0;
    }

    const colNDisplayed =
      settings.dailyColNMode === 'excel_exact' ? monthColNMin : dailyKuSumMin;

    const dailyUre = monthSoldTotalM3 > 0 ? round3(monthElecKwh / monthSoldTotalM3) : 0;
    const monthHours = monthKuCumMin / 60;
    const dailyProd = monthHours > 0 ? Math.round(monthSoldTotalM3 / monthHours) : 0;
    const dailyImbalanceM3 = round2(monthGasInM3 - monthSoldTotalM3);
    const dailyImbalancePct = monthSoldTotalM3 > 0 ? dailyImbalanceM3 / monthSoldTotalM3 : 0;

    const dailyFormulas: Record<string, string> = {
      kuMonthCumMin: `Наработка СКУ 1+2+3 с начала месяца = ${formatDurationHMS(monthKuCumMin)} (за сутки: ${formatDurationHMS(dailyKuSumMin)})`,
      colNMin:
        settings.dailyColNMode === 'excel_exact'
          ? `Формула Excel (K_сутки + N_пред): ${formatDurationHMS(monthKuCumMin)} + ${formatDurationHMS(isFirstOfMonth ? firstShiftColNOfMonthStart : prevColN)} = ${formatDurationHMS(colNDisplayed)}`
          : `Чистая сумма наработки СКУ за сутки (${dateRu}) = ${formatDurationHMS(dailyKuSumMin)}`,
      elecMonthKwh: `Расход эл.эн. с начала месяца = ${formatRuNum(monthElecKwh, 2)} кВт·ч (за сутки: ${formatRuNum(dailyElecKwh, 2)})`,
      soldTotalMonthM3: `Реализовано с начала месяца = ${formatRuNum(monthSoldTotalM3, 2)} м³ (за сутки: ${formatRuNum(dailySoldM3, 2)})`,
      gasInMonthM3: `Поступило газа с начала месяца = ${formatRuNum(monthGasInM3, 0)} м³ (за сутки: ${formatRuNum(dailyGasInM3, 1)})`,
      ureKwhPerM3:
        monthSoldTotalM3 > 0
          ? `${formatRuNum(monthElecKwh, 2)} / ${formatRuNum(monthSoldTotalM3, 2)} = ${formatRuNum(dailyUre, 3)} кВт·ч/м³`
          : `0,000`,
      productivityM3PerH:
        monthHours > 0
          ? `${formatRuNum(monthSoldTotalM3, 2)} / ${formatRuNum(monthHours, 2)} ч = ${dailyProd} м³/ч`
          : `0 м³/ч`,
      imbalanceM3: `${formatRuNum(monthGasInM3, 0)} − ${formatRuNum(monthSoldTotalM3, 2)} = ${formatRuNum(Math.round(dailyImbalanceM3), 0)} м³`,
      imbalancePct:
        monthSoldTotalM3 > 0
          ? `${formatRuNum(dailyImbalanceM3, 1)} / ${formatRuNum(monthSoldTotalM3, 2)} = ${formatRuPercent(dailyImbalancePct)}`
          : `0,0%`,
    };

    const computedDaily: ComputedDailyRow = {
      rowType: 'daily',
      id: `${isoDate}_daily`,
      isoDate,
      dateRu,
      monthKey: mKey,
      isFirstOfMonth,
      kuMonthCumMin: monthKuCumMin,
      colNMin: colNDisplayed,
      dailyKuSumMin,
      elecLastReading: lastDayElecReading,
      elecMonthKwh: monthElecKwh,
      elecDailyKwh: dailyElecKwh,
      vehiclesMonth: monthVehicles,
      vehiclesDaily: dailyVehicles,
      soldCashMonthM3: monthCashM3,
      soldBankMonthM3: monthBankM3,
      soldFuelCardMonthM3: monthFuelM3,
      soldTotalMonthM3: monthSoldTotalM3,
      soldDailyM3: dailySoldM3,
      gasInMonthM3: monthGasInM3,
      gasInDailyM3: dailyGasInM3,
      ureKwhPerM3: dailyUre,
      productivityM3PerH: dailyProd,
      imbalanceM3: dailyImbalanceM3,
      imbalancePct: dailyImbalancePct,
      imbalanceSignal: evaluateSignal(dailyImbalanceM3, greenMax),
      ku1DailyMin: dailyKu1Min,
      ku2DailyMin: dailyKu2Min,
      ku3DailyMin: dailyKu3Min,
      formulas: dailyFormulas,
    };

    result.push(computedDaily);
  }

  return result;
}

export function addDaysIso(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function createDayShifts(
  isoDate: string,
  defaultMachinist = '',
  defaultFiller = ''
): EquipmentShiftEntry[] {
  const isFirst = isoDate.endsWith('-01');
  const kinds: EquipmentShiftKind[] = isFirst ? ['00:00 - 08:00', 'day', 'night'] : ['day', 'night'];
  return kinds.map((shiftKind) => ({
    id: `${isoDate}_${shiftKind === '00:00 - 08:00' ? '00-08' : shiftKind}`,
    isoDate,
    shiftKind,
    machinist: defaultMachinist,
    filler: defaultFiller,
    ku1ReadingMin: null,
    ku2ReadingMin: null,
    ku3ReadingMin: null,
    elecReading: null,
    vehiclesCount: null,
    soldCashM3: null,
    soldBankM3: null,
    soldFuelCardM3: null,
    soldStatementM3: null,
    uzgDirectM3: null,
    realizationSource: 'manual',
  }));
}

export function generateMonthShifts(year: number, month1Based: number): EquipmentShiftEntry[] {
  const daysInMonth = new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
  const mm = String(month1Based).padStart(2, '0');
  const entries: EquipmentShiftEntry[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dd = String(d).padStart(2, '0');
    entries.push(...createDayShifts(`${year}-${mm}-${dd}`));
  }
  return entries;
}

const MAX_AUTO_GAP_DAYS = 366;

export function hasShiftEntryData(entry: EquipmentShiftEntry): boolean {
  return (
    entry.machinist.trim().length > 0 ||
    entry.filler.trim().length > 0 ||
    entry.ku1ReadingMin !== null ||
    entry.ku2ReadingMin !== null ||
    entry.ku3ReadingMin !== null ||
    entry.elecReading !== null ||
    entry.vehiclesCount !== null ||
    entry.soldCashM3 !== null ||
    entry.soldBankM3 !== null ||
    entry.soldFuelCardM3 !== null ||
    entry.soldStatementM3 !== null ||
    entry.uzgDirectM3 !== null
  );
}

/**
 * Adds empty day rows for every missing calendar date between the latest
 * existing journal date and `targetIso` (inclusive), preventing skipped days.
 */
export function fillMissingDaysUpTo(
  entries: EquipmentShiftEntry[],
  targetIso: string
): { entries: EquipmentShiftEntry[]; addedDates: string[] } {
  const existingDates = new Set<string>();
  let maxIso = '';
  for (const e of entries) {
    existingDates.add(e.isoDate);
    if (!maxIso || e.isoDate > maxIso) {
      maxIso = e.isoDate;
    }
  }

  const addedEntries: EquipmentShiftEntry[] = [];
  const addedDates: string[] = [];

  if (maxIso && maxIso < targetIso) {
    let cursor = addDaysIso(maxIso, 1);
    let guard = 0;
    while (cursor <= targetIso && guard < MAX_AUTO_GAP_DAYS) {
      if (!existingDates.has(cursor)) {
        addedEntries.push(...createDayShifts(cursor, '', ''));
        addedDates.push(cursor);
        existingDates.add(cursor);
      }
      cursor = addDaysIso(cursor, 1);
      guard += 1;
    }
  } else if (!existingDates.has(targetIso)) {
    addedEntries.push(...createDayShifts(targetIso, '', ''));
    addedDates.push(targetIso);
  }

  if (addedEntries.length === 0) {
    return { entries, addedDates: [] };
  }

  return {
    entries: sortEntries([...entries, ...addedEntries]),
    addedDates,
  };
}

/**
 * If all shifts on the chronologically latest existing day in `entries` are filled
 * (at least day + night, and every shift on that date has data), automatically appends
 * the next empty calendar day so the journal always has a ready next day.
 */
export function ensureTrailingEmptyDayIfLastFilled(
  entries: EquipmentShiftEntry[],
  modifiedIsoDates?: string[]
): { entries: EquipmentShiftEntry[]; addedIsoDate: string | null } {
  if (entries.length === 0) return { entries, addedIsoDate: null };

  let maxIso = '';
  for (const e of entries) {
    if (!maxIso || e.isoDate > maxIso) {
      maxIso = e.isoDate;
    }
  }
  if (!maxIso) return { entries, addedIsoDate: null };

  if (modifiedIsoDates && !modifiedIsoDates.includes(maxIso)) {
    return { entries, addedIsoDate: null };
  }

  const lastDayEntries = entries.filter((e) => e.isoDate === maxIso);
  const hasFilledDay = lastDayEntries.some((e) => e.shiftKind === 'day' && hasShiftEntryData(e));
  const hasFilledNight = lastDayEntries.some((e) => e.shiftKind === 'night' && hasShiftEntryData(e));
  const allLastDayFilled =
    lastDayEntries.length > 0 &&
    hasFilledDay &&
    hasFilledNight &&
    lastDayEntries.every((e) => hasShiftEntryData(e));

  if (!allLastDayFilled) {
    return { entries, addedIsoDate: null };
  }

  const nextIso = addDaysIso(maxIso, 1);
  if (entries.some((e) => e.isoDate === nextIso)) {
    return { entries, addedIsoDate: null };
  }

  const nextDayShifts = createDayShifts(nextIso, '', '');
  return {
    entries: sortEntries([...entries, ...nextDayShifts]),
    addedIsoDate: nextIso,
  };
}
