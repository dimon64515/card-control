import {
  AuditAnalysis,
  AuditRules,
  CardProfile,
  CardStatus,
  CardSummary,
  DailySeriesPoint,
  EnrichedReceipt,
  FillerSummary,
  HourlySeriesPoint,
  Receipt,
  ReportDataset,
  RiskFlag,
  RiskLevel,
  ShiftRecord,
  ShiftSummary,
  ShiftType,
} from '../types/audit';
import {
  formatDurationSec,
  isoToRuDate,
  parseTimeToMinutes,
  toIsoDateFromUtcMs,
} from './formatters';
import { recalcShiftBoundaries } from './xlsmParser';
import { runCardBehaviorAnalysis } from './cardBehaviorAnalyzer';

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_MS = 60 * 1000;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function isHourInRange(hour: number, startHour: number, endHour: number): boolean {
  if (startHour === endHour) return false;
  if (startHour < endHour) {
    return hour >= startHour && hour < endHour;
  }
  // Wraps across midnight, e.g. 22 -> 6
  return hour >= startHour || hour < endHour;
}

function getFallbackShiftWindow(
  timestampMs: number,
  dayStartMin: number,
  nightStartMin: number
): {
  shiftKey: string;
  isoDate: string;
  dateStr: string;
  shiftType: ShiftType;
  shiftLabel: string;
  startMs: number;
  endMs: number;
} {
  const d = new Date(timestampMs);
  const minuteOfDay = d.getUTCHours() * 60 + d.getUTCMinutes();
  const dateBaseMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0);

  if (minuteOfDay >= dayStartMin && minuteOfDay < nightStartMin) {
    const isoDate = toIsoDateFromUtcMs(dateBaseMs);
    return {
      shiftKey: `auto_${isoDate}_day`,
      isoDate,
      dateStr: isoToRuDate(isoDate),
      shiftType: 'day',
      shiftLabel: 'день',
      startMs: dateBaseMs + dayStartMin * MIN_MS,
      endMs: dateBaseMs + nightStartMin * MIN_MS,
    };
  }

  if (minuteOfDay >= nightStartMin) {
    const isoDate = toIsoDateFromUtcMs(dateBaseMs);
    return {
      shiftKey: `auto_${isoDate}_night`,
      isoDate,
      dateStr: isoToRuDate(isoDate),
      shiftType: 'night',
      shiftLabel: 'ночь',
      startMs: dateBaseMs + nightStartMin * MIN_MS,
      endMs: dateBaseMs + DAY_MS + dayStartMin * MIN_MS,
    };
  }

  // Before dayStartMin -> belongs to previous calendar date's night shift
  const prevBaseMs = dateBaseMs - DAY_MS;
  const isoDate = toIsoDateFromUtcMs(prevBaseMs);
  return {
    shiftKey: `auto_${isoDate}_night`,
    isoDate,
    dateStr: isoToRuDate(isoDate),
    shiftType: 'night',
    shiftLabel: 'ночь',
    startMs: prevBaseMs + nightStartMin * MIN_MS,
    endMs: dateBaseMs + dayStartMin * MIN_MS,
  };
}

function findMatchingShift(timestampMs: number, shifts: ShiftRecord[]): ShiftRecord | null {
  let best: ShiftRecord | null = null;
  for (let i = 0; i < shifts.length; i++) {
    const s = shifts[i];
    if (timestampMs >= s.startMs && timestampMs < s.endMs) {
      if (!best || s.priority > best.priority) {
        best = s;
      }
    }
  }
  return best;
}

function checkCashExactDiscount(r: Receipt, toleranceRub: number): boolean {
  if (r.paymentType !== 'cash') return false;
  if (r.change <= 0.05 || r.estimatedDiscount <= 0.05) return false;
  return Math.abs(r.change - r.estimatedDiscount) <= toleranceRub;
}

export function runAuditAnalysis(
  report: ReportDataset,
  rawShifts: ShiftRecord[],
  cardProfiles: Record<string, CardProfile>,
  rules: AuditRules
): AuditAnalysis {
  const dayStartMin = parseTimeToMinutes(rules.dayStartTime, 8 * 60);
  const nightStartMin = parseTimeToMinutes(rules.nightStartTime, 20 * 60);

  // Recalculate XLSM shift intervals using active rule boundaries
  const effectiveShifts = recalcShiftBoundaries(rawShifts, rules);

  // Step 1: Map each receipt to shift & filler + compute per-card gaps and counts
  const cardTotalCountMap = new Map<string, number>();
  const cardShiftCountMap = new Map<string, number>(); // card__shiftKey -> count
  const cardDayCountMap = new Map<string, number>(); // card__isoDate -> count
  const cardDeepNightCountMap = new Map<string, number>();
  const cardFillerCountsMap = new Map<string, Map<string, number>>();
  const stationUniqueFillers = new Set<string>();

  const shiftMetaMap = new Map<
    string,
    {
      shiftKey: string;
      isoDate: string;
      dateStr: string;
      shiftType: ShiftType;
      shiftLabel: string;
      startMs: number;
      endMs: number;
      fillerName: string | null;
      machinistName: string | null;
      matchedFromTimesheet: boolean;
    }
  >();

  interface PrelimReceipt {
    receipt: Receipt;
    shiftKey: string;
    shiftDateStr: string;
    shiftIsoDate: string;
    receiptIsoDate: string;
    shiftType: ShiftType;
    shiftLabel: string;
    fillerName: string | null;
    machinistName: string | null;
    matchedFromTimesheet: boolean;
    prevCardGapSec: number | null;
    isRapidRepeat: boolean;
    isCashExactDiscount: boolean;
    isDeepNight: boolean;
    cardStatus: CardStatus;
  }

  const lastCardTsMap = new Map<string, number>();
  const prelimList: PrelimReceipt[] = [];

  for (const receipt of report.receipts) {
    const matched = findMatchingShift(receipt.timestampMs, effectiveShifts);
    let shiftKey: string;
    let shiftIsoDate: string;
    let shiftDateStr: string;
    let shiftType: ShiftType;
    let shiftLabel: string;
    let startMs: number;
    let endMs: number;
    let fillerName: string | null = null;
    let machinistName: string | null = null;
    let matchedFromTimesheet = false;

    if (matched) {
      shiftKey = matched.id;
      shiftIsoDate = matched.isoDate;
      shiftDateStr = matched.dateStr;
      shiftType = matched.shiftType;
      shiftLabel = matched.shiftRaw;
      startMs = matched.startMs;
      endMs = matched.endMs;
      fillerName = matched.fillerName;
      machinistName = matched.machinistName || null;
      matchedFromTimesheet = true;
      stationUniqueFillers.add(matched.fillerName);
    } else {
      const fb = getFallbackShiftWindow(receipt.timestampMs, dayStartMin, nightStartMin);
      shiftKey = fb.shiftKey;
      shiftIsoDate = fb.isoDate;
      shiftDateStr = fb.dateStr;
      shiftType = fb.shiftType;
      shiftLabel = fb.shiftLabel;
      startMs = fb.startMs;
      endMs = fb.endMs;
    }

    if (!shiftMetaMap.has(shiftKey)) {
      shiftMetaMap.set(shiftKey, {
        shiftKey,
        isoDate: shiftIsoDate,
        dateStr: shiftDateStr,
        shiftType,
        shiftLabel,
        startMs,
        endMs,
        fillerName,
        machinistName,
        matchedFromTimesheet,
      });
    }

    const receiptIsoDate = toIsoDateFromUtcMs(receipt.timestampMs);
    const hour = new Date(receipt.timestampMs).getUTCHours();
    const isDeepNight = isHourInRange(hour, rules.deepNightStartHour, rules.deepNightEndHour);
    const isCashExactDiscount = checkCashExactDiscount(receipt, rules.cashChangeToleranceRub);

    const prevTs = lastCardTsMap.get(receipt.cardNumber);
    const prevCardGapSec =
      prevTs !== undefined ? Math.max(0, Math.round((receipt.timestampMs - prevTs) / 1000)) : null;
    lastCardTsMap.set(receipt.cardNumber, receipt.timestampMs);

    const isRapidRepeat =
      prevCardGapSec !== null && prevCardGapSec <= rules.minIntervalMinutes * 60;

    const cardStatus: CardStatus = cardProfiles[receipt.cardNumber]?.status ?? 'normal';

    cardTotalCountMap.set(receipt.cardNumber, (cardTotalCountMap.get(receipt.cardNumber) ?? 0) + 1);
    const csKey = `${receipt.cardNumber}__${shiftKey}`;
    cardShiftCountMap.set(csKey, (cardShiftCountMap.get(csKey) ?? 0) + 1);
    const cdKey = `${receipt.cardNumber}__${receiptIsoDate}`;
    cardDayCountMap.set(cdKey, (cardDayCountMap.get(cdKey) ?? 0) + 1);

    if (isDeepNight) {
      cardDeepNightCountMap.set(
        receipt.cardNumber,
        (cardDeepNightCountMap.get(receipt.cardNumber) ?? 0) + 1
      );
    }

    if (fillerName) {
      let fm = cardFillerCountsMap.get(receipt.cardNumber);
      if (!fm) {
        fm = new Map();
        cardFillerCountsMap.set(receipt.cardNumber, fm);
      }
      fm.set(fillerName, (fm.get(fillerName) ?? 0) + 1);
    }

    prelimList.push({
      receipt,
      shiftKey,
      shiftDateStr,
      shiftIsoDate,
      receiptIsoDate,
      shiftType,
      shiftLabel,
      fillerName,
      machinistName,
      matchedFromTimesheet,
      prevCardGapSec,
      isRapidRepeat,
      isCashExactDiscount,
      isDeepNight,
      cardStatus,
    });
  }

  // Step 2: Determine card-level operator concentration before enriching receipts
  const cardConcentrationMap = new Map<
    string,
    { topFillerName: string | null; topFillerSharePct: number; isConcentrated: boolean; assignedTotal: number }
  >();

  for (const [cardNum, fillerMap] of cardFillerCountsMap.entries()) {
    let assignedTotal = 0;
    let topName: string | null = null;
    let topCount = 0;
    for (const [fn, cnt] of fillerMap.entries()) {
      assignedTotal += cnt;
      if (cnt > topCount) {
        topCount = cnt;
        topName = fn;
      }
    }
    const sharePct = assignedTotal > 0 ? (topCount / assignedTotal) * 100 : 0;
    const isConcentrated =
      stationUniqueFillers.size >= 2 &&
      assignedTotal >= rules.minSwipesForConcentration &&
      sharePct >= rules.operatorConcentrationPct;

    cardConcentrationMap.set(cardNum, {
      topFillerName: topName,
      topFillerSharePct: sharePct,
      isConcentrated,
      assignedTotal,
    });
  }

  // Step 3: Build EnrichedReceipts with exact flags & rapid repeat pairs
  const enrichedReceipts: EnrichedReceipt[] = [];
  const lastEnrichedByCard = new Map<string, EnrichedReceipt>();
  const rapidRepeatPairs: AuditAnalysis['rapidRepeatPairs'] = [];

  for (const item of prelimList) {
    const { receipt, cardStatus } = item;
    const flags: RiskFlag[] = [];

    if (cardStatus !== 'whitelist') {
      if (cardStatus === 'abuse') {
        flags.push({
          code: 'manual_abuse',
          label: 'Подтверждённое нарушение',
          detail: cardProfiles[receipt.cardNumber]?.comment || 'Карта помечена вручную как нарушение',
          severity: 'high',
        });
      } else if (cardStatus === 'watch') {
        flags.push({
          code: 'manual_watch',
          label: 'Под наблюдением',
          detail: cardProfiles[receipt.cardNumber]?.comment || 'Карта на контроле',
          severity: 'medium',
        });
      }

      if (item.isRapidRepeat && item.prevCardGapSec !== null) {
        flags.push({
          code: 'rapid_repeat',
          label: 'Быстрый повтор',
          detail: `Повтор через ${formatDurationSec(item.prevCardGapSec)} (порог ≤ ${rules.minIntervalMinutes} мин)`,
          severity: 'high',
        });
      }

      const shiftSwipes = cardShiftCountMap.get(`${receipt.cardNumber}__${item.shiftKey}`) ?? 1;
      if (shiftSwipes >= rules.maxSwipesPerShift) {
        flags.push({
          code: 'shift_repeat',
          label: 'Повторы за смену',
          detail: `${shiftSwipes} провед. за смену (порог ≥ ${rules.maxSwipesPerShift})`,
          severity: shiftSwipes >= rules.maxSwipesPerShift + 2 ? 'high' : 'medium',
        });
      }

      const daySwipes = cardDayCountMap.get(`${receipt.cardNumber}__${item.receiptIsoDate}`) ?? 1;
      if (daySwipes >= rules.maxSwipesPerDay) {
        flags.push({
          code: 'day_repeat',
          label: 'Повторы за сутки',
          detail: `${daySwipes} провед. за ${isoToRuDate(item.receiptIsoDate)} (порог ≥ ${rules.maxSwipesPerDay})`,
          severity: daySwipes >= rules.maxSwipesPerDay + 3 ? 'high' : 'medium',
        });
      }

      const cardTotal = cardTotalCountMap.get(receipt.cardNumber) ?? 1;
      if (
        rules.enableCashDiscountRule &&
        item.isCashExactDiscount &&
        (!rules.cashRuleOnlyRepeatedCards || cardTotal >= 2)
      ) {
        flags.push({
          code: 'cash_discount_change',
          label: 'Наличные: сдача = скидке 5%',
          detail: `Сдача ${receipt.change.toFixed(2)} ₽ при расчётной скидке ${receipt.estimatedDiscount.toFixed(2)} ₽`,
          severity: shiftSwipes >= rules.maxSwipesPerShift || item.isRapidRepeat ? 'high' : 'medium',
        });
      }

      const conc = cardConcentrationMap.get(receipt.cardNumber);
      if (conc?.isConcentrated && conc.topFillerName === item.fillerName) {
        flags.push({
          code: 'operator_concentration',
          label: 'Привязка к наполнителю',
          detail: `${Math.round(conc.topFillerSharePct)}% проведений карты у ${conc.topFillerName}`,
          severity: 'high',
        });
      }

      const nightSwipes = cardDeepNightCountMap.get(receipt.cardNumber) ?? 0;
      if (item.isDeepNight && nightSwipes >= rules.minDeepNightSwipes) {
        flags.push({
          code: 'night_burst',
          label: 'Ночная серия',
          detail: `${nightSwipes} ночных провед. (${pad2(rules.deepNightStartHour)}:00–${pad2(rules.deepNightEndHour)}:00)`,
          severity: 'medium',
        });
      }
    }

    let riskLevel: RiskLevel = 'none';
    if (cardStatus === 'whitelist') {
      riskLevel = 'whitelist';
    } else if (flags.some((f) => f.severity === 'high')) {
      riskLevel = 'high';
    } else if (flags.length > 0) {
      riskLevel = 'medium';
    }

    const enriched: EnrichedReceipt = {
      ...receipt,
      shiftKey: item.shiftKey,
      shiftDateStr: item.shiftDateStr,
      shiftType: item.shiftType,
      shiftLabel: item.shiftLabel,
      fillerName: item.fillerName,
      machinistName: item.machinistName,
      matchedFromTimesheet: item.matchedFromTimesheet,
      prevCardGapSec: item.prevCardGapSec,
      isRapidRepeat: item.isRapidRepeat,
      isCashExactDiscount: item.isCashExactDiscount,
      isDeepNight: item.isDeepNight,
      isBehaviorAnomaly: false,
      cardStatus,
      flags,
      riskLevel,
    };

    const prevEnriched = lastEnrichedByCard.get(receipt.cardNumber);
    if (prevEnriched && item.isRapidRepeat && item.prevCardGapSec !== null && cardStatus !== 'whitelist') {
      rapidRepeatPairs.push({
        id: `${prevEnriched.id}__${enriched.id}`,
        cardNumber: receipt.cardNumber,
        cardStatus,
        prevReceipt: prevEnriched,
        currReceipt: enriched,
        gapSec: item.prevCardGapSec,
      });
    }
    lastEnrichedByCard.set(receipt.cardNumber, enriched);
    enrichedReceipts.push(enriched);
  }

  rapidRepeatPairs.sort((a, b) => a.gapSec - b.gapSec);

  // Step 3b: Smart automatic behavioral analysis per card (atypical time, frequency, payment, cross-cashier)
  const cardStatusByNumber = new Map<string, CardStatus>();
  const concentratedFillerByCard = new Map<string, string | null>();
  for (const r of enrichedReceipts) {
    if (!cardStatusByNumber.has(r.cardNumber)) {
      cardStatusByNumber.set(r.cardNumber, r.cardStatus);
    }
  }
  for (const [cardNum, conc] of cardConcentrationMap.entries()) {
    if (conc.isConcentrated && conc.topFillerName) {
      concentratedFillerByCard.set(cardNum, conc.topFillerName);
    }
  }

  const stationShiftsMeta = Array.from(shiftMetaMap.values()).map((m) => ({
    shiftKey: m.shiftKey,
    shiftType: m.shiftType,
    fillerName: m.fillerName,
  }));

  const behaviorResult = runCardBehaviorAnalysis(
    enrichedReceipts,
    stationShiftsMeta,
    cardStatusByNumber,
    concentratedFillerByCard
  );

  for (const r of enrichedReceipts) {
    const bFlags = behaviorResult.receiptFlags.get(r.id);
    if (bFlags && bFlags.length > 0 && r.cardStatus !== 'whitelist') {
      r.isBehaviorAnomaly = true;
      for (const bf of bFlags) {
        if (!r.flags.some((f) => f.code === bf.code)) {
          r.flags.push(bf);
        }
      }
      if (r.flags.some((f) => f.severity === 'high')) {
        r.riskLevel = 'high';
      } else if (r.riskLevel === 'none') {
        r.riskLevel = 'medium';
      }
    }
  }

  // Step 4: Aggregate Cards
  const cardReceiptsMap = new Map<string, EnrichedReceipt[]>();
  for (const r of enrichedReceipts) {
    let arr = cardReceiptsMap.get(r.cardNumber);
    if (!arr) {
      arr = [];
      cardReceiptsMap.set(r.cardNumber, arr);
    }
    arr.push(r);
  }

  const cards: CardSummary[] = [];
  for (const [cardNumber, list] of cardReceiptsMap.entries()) {
    const profile = cardProfiles[cardNumber];
    const status: CardStatus = profile?.status ?? 'normal';
    const comment = profile?.comment ?? '';

    let cashSwipes = 0;
    let cardPaymentSwipes = 0;
    let cashExactDiscountCount = 0;
    let totalAmount = 0;
    let totalDiscount = 0;
    let minGapSec: number | null = null;
    let rapidRepeatCount = 0;
    let deepNightSwipes = 0;

    const shiftCounts = new Map<string, number>();
    const dayCounts = new Map<string, number>();
    const fillerCounts = new Map<string, number>();
    const uniqueFlagsMap = new Map<string, RiskFlag>();

    for (const r of list) {
      if (r.paymentType === 'cash') cashSwipes++;
      else if (r.paymentType === 'card') cardPaymentSwipes++;
      if (r.isCashExactDiscount) cashExactDiscountCount++;
      totalAmount += r.amount;
      totalDiscount += r.estimatedDiscount;

      if (r.prevCardGapSec !== null) {
        if (minGapSec === null || r.prevCardGapSec < minGapSec) {
          minGapSec = r.prevCardGapSec;
        }
      }
      if (r.isRapidRepeat) rapidRepeatCount++;
      if (r.isDeepNight) deepNightSwipes++;

      shiftCounts.set(r.shiftKey, (shiftCounts.get(r.shiftKey) ?? 0) + 1);
      const isoDay = toIsoDateFromUtcMs(r.timestampMs);
      dayCounts.set(isoDay, (dayCounts.get(isoDay) ?? 0) + 1);
      if (r.fillerName) {
        fillerCounts.set(r.fillerName, (fillerCounts.get(r.fillerName) ?? 0) + 1);
      }

      for (const f of r.flags) {
        const existing = uniqueFlagsMap.get(f.code);
        if (!existing || (f.severity === 'high' && existing.severity !== 'high')) {
          uniqueFlagsMap.set(f.code, f);
        }
      }
    }

    let maxSwipesInShift = 0;
    for (const c of shiftCounts.values()) if (c > maxSwipesInShift) maxSwipesInShift = c;
    let maxSwipesInDay = 0;
    for (const c of dayCounts.values()) if (c > maxSwipesInDay) maxSwipesInDay = c;

    let assignedTotal = 0;
    for (const c of fillerCounts.values()) assignedTotal += c;
    const fillerBreakdown = Array.from(fillerCounts.entries())
      .map(([fillerName, count]) => ({
        fillerName,
        count,
        sharePct: assignedTotal > 0 ? (count / assignedTotal) * 100 : 0,
      }))
      .sort((a, b) => b.count - a.count);

    const topFillerName = fillerBreakdown[0]?.fillerName ?? null;
    const topFillerSharePct = fillerBreakdown[0]?.sharePct ?? 0;

    const behavior = behaviorResult.byCard.get(cardNumber) ?? null;
    if (behavior && behavior.anomalies.length > 0 && status !== 'whitelist') {
      for (const anom of behavior.anomalies) {
        const flag: RiskFlag = {
          code: anom.code,
          label: anom.label,
          detail: anom.detail,
          severity: anom.severity,
        };
        const existing = uniqueFlagsMap.get(flag.code);
        if (!existing || (flag.severity === 'high' && existing.severity !== 'high')) {
          uniqueFlagsMap.set(flag.code, flag);
        }
      }
    }

    const flags = Array.from(uniqueFlagsMap.values());

    let riskScore = 0;
    let riskLevel: RiskLevel = 'none';

    if (status === 'whitelist') {
      riskLevel = 'whitelist';
      riskScore = -1;
    } else {
      if (status === 'abuse') riskScore += 100;
      if (status === 'watch') riskScore += 35;
      if (rapidRepeatCount > 0) riskScore += 35 + Math.min(rapidRepeatCount * 8, 40);
      if (maxSwipesInShift >= rules.maxSwipesPerShift) {
        riskScore += 25 + Math.min((maxSwipesInShift - rules.maxSwipesPerShift) * 6, 30);
      }
      if (maxSwipesInDay >= rules.maxSwipesPerDay) {
        riskScore += 15 + Math.min((maxSwipesInDay - rules.maxSwipesPerDay) * 4, 20);
      }
      if (flags.some((f) => f.code === 'operator_concentration')) riskScore += 35;
      if (flags.some((f) => f.code === 'cash_discount_change')) {
        riskScore += 15 + Math.min(cashExactDiscountCount * 2, 20);
      }
      if (flags.some((f) => f.code === 'night_burst')) riskScore += 12;

      const bTime = flags.find((f) => f.code === 'behavior_time');
      if (bTime) riskScore += 18;
      const bFreq = flags.find((f) => f.code === 'behavior_frequency');
      if (bFreq) riskScore += bFreq.severity === 'high' ? 32 : 20;
      const bPay = flags.find((f) => f.code === 'behavior_payment');
      if (bPay) riskScore += bPay.severity === 'high' ? 28 : 18;
      const bCashier = flags.find((f) => f.code === 'behavior_cashier');
      if (bCashier) riskScore += 32;

      if (flags.some((f) => f.severity === 'high') || riskScore >= 55) {
        riskLevel = 'high';
      } else if (flags.length > 0 || riskScore >= 20) {
        riskLevel = 'medium';
      }
    }

    cards.push({
      cardNumber,
      status,
      comment,
      totalSwipes: list.length,
      cashSwipes,
      cardPaymentSwipes,
      cashSharePct: list.length > 0 ? (cashSwipes / list.length) * 100 : 0,
      cashExactDiscountCount,
      totalAmount,
      totalDiscount,
      maxSwipesInShift,
      maxSwipesInDay,
      uniqueShiftsCount: shiftCounts.size,
      uniqueDaysCount: dayCounts.size,
      minGapSec,
      rapidRepeatCount,
      deepNightSwipes,
      topFillerName,
      topFillerSharePct,
      assignedFillersCount: fillerCounts.size,
      fillerBreakdown,
      flags,
      behavior,
      riskScore,
      riskLevel,
      firstSeenMs: list[0].timestampMs,
      lastSeenMs: list[list.length - 1].timestampMs,
    });
  }

  cards.sort((a, b) => b.riskScore - a.riskScore || b.totalSwipes - a.totalSwipes);

  // Step 5: Aggregate Shifts
  const shiftReceiptsMap = new Map<string, EnrichedReceipt[]>();
  for (const r of enrichedReceipts) {
    let arr = shiftReceiptsMap.get(r.shiftKey);
    if (!arr) {
      arr = [];
      shiftReceiptsMap.set(r.shiftKey, arr);
    }
    arr.push(r);
  }

  const shifts: ShiftSummary[] = [];
  for (const [shiftKey, list] of shiftReceiptsMap.entries()) {
    const meta = shiftMetaMap.get(shiftKey)!;
    const uniqueCards = new Map<string, number>();
    let rapidRepeatCount = 0;
    let cashSwipesCount = 0;
    let cashExactDiscountCount = 0;
    let flaggedReceiptsCount = 0;
    let totalAmount = 0;
    let totalDiscount = 0;
    let hasHigh = false;

    for (const r of list) {
      uniqueCards.set(r.cardNumber, (uniqueCards.get(r.cardNumber) ?? 0) + 1);
      if (r.isRapidRepeat && r.cardStatus !== 'whitelist') rapidRepeatCount++;
      if (r.paymentType === 'cash') cashSwipesCount++;
      if (r.isCashExactDiscount) cashExactDiscountCount++;
      if (r.riskLevel === 'high' || r.riskLevel === 'medium') flaggedReceiptsCount++;
      if (r.riskLevel === 'high') hasHigh = true;
      totalAmount += r.amount;
      totalDiscount += r.estimatedDiscount;
    }

    let topCardNumber: string | null = null;
    let topCardCount = 0;
    for (const [cn, cnt] of uniqueCards.entries()) {
      if (cnt > topCardCount) {
        topCardCount = cnt;
        topCardNumber = cn;
      }
    }

    const repeatSwipesCount = Math.max(0, list.length - uniqueCards.size);
    const repeatRatio = uniqueCards.size > 0 ? list.length / uniqueCards.size : 0;

    let riskLevel: RiskLevel = 'none';
    if (hasHigh || rapidRepeatCount >= 2) riskLevel = 'high';
    else if (flaggedReceiptsCount > 0) riskLevel = 'medium';

    shifts.push({
      shiftKey,
      dateStr: meta.dateStr,
      isoDate: meta.isoDate,
      shiftType: meta.shiftType,
      shiftLabel: meta.shiftLabel,
      startMs: meta.startMs,
      endMs: meta.endMs,
      fillerName: meta.fillerName,
      machinistName: meta.machinistName,
      matchedFromTimesheet: meta.matchedFromTimesheet,
      receiptCount: list.length,
      uniqueCardsCount: uniqueCards.size,
      repeatSwipesCount,
      repeatRatio,
      rapidRepeatCount,
      cashSwipesCount,
      cashExactDiscountCount,
      flaggedReceiptsCount,
      totalAmount,
      totalDiscount,
      topCardNumber,
      topCardCount,
      riskLevel,
    });
  }

  shifts.sort((a, b) => a.startMs - b.startMs);

  // Step 6: Aggregate Fillers
  const UNASSIGNED_LABEL = 'Не привязано (нет в табеле)';
  const fillerReceiptsMap = new Map<string, EnrichedReceipt[]>();
  const fillerShiftsMap = new Map<string, ShiftSummary[]>();

  for (const s of shifts) {
    const key = s.fillerName || UNASSIGNED_LABEL;
    let sArr = fillerShiftsMap.get(key);
    if (!sArr) {
      sArr = [];
      fillerShiftsMap.set(key, sArr);
    }
    sArr.push(s);
  }

  for (const r of enrichedReceipts) {
    const key = r.fillerName || UNASSIGNED_LABEL;
    let rArr = fillerReceiptsMap.get(key);
    if (!rArr) {
      rArr = [];
      fillerReceiptsMap.set(key, rArr);
    }
    rArr.push(r);
  }

  const avgReceiptsPerShift =
    shifts.length > 0 ? enrichedReceipts.length / shifts.length : 0;

  const fillers: FillerSummary[] = [];
  for (const [fillerName, rList] of fillerReceiptsMap.entries()) {
    const isUnassignedBucket = fillerName === UNASSIGNED_LABEL;
    const fShifts = fillerShiftsMap.get(fillerName) ?? [];
    const dayShiftsCount = fShifts.filter((s) => s.shiftType === 'day').length;
    const nightShiftsCount = fShifts.filter((s) => s.shiftType === 'night').length;
    const customShiftsCount = fShifts.filter((s) => s.shiftType === 'custom').length;

    const cardAgg = new Map<string, { count: number; discount: number; status: CardStatus }>();
    let rapidRepeatCount = 0;
    let cashSwipesCount = 0;
    let cashExactDiscountCount = 0;
    let flaggedReceiptsCount = 0;
    let totalAmount = 0;
    let totalDiscount = 0;
    let hasHigh = false;

    for (const r of rList) {
      const prev = cardAgg.get(r.cardNumber);
      if (prev) {
        prev.count++;
        prev.discount += r.estimatedDiscount;
      } else {
        cardAgg.set(r.cardNumber, {
          count: 1,
          discount: r.estimatedDiscount,
          status: r.cardStatus,
        });
      }
      if (r.isRapidRepeat && r.cardStatus !== 'whitelist') rapidRepeatCount++;
      if (r.paymentType === 'cash') cashSwipesCount++;
      if (r.isCashExactDiscount) cashExactDiscountCount++;
      if (r.riskLevel === 'high' || r.riskLevel === 'medium') flaggedReceiptsCount++;
      if (r.riskLevel === 'high') hasHigh = true;
      totalAmount += r.amount;
      totalDiscount += r.estimatedDiscount;
    }

    const topCards = Array.from(cardAgg.entries())
      .map(([cardNumber, val]) => ({
        cardNumber,
        count: val.count,
        status: val.status,
        discount: val.discount,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);

    const fAvgPerShift = fShifts.length > 0 ? rList.length / fShifts.length : 0;
    const deviationFromAvgPct =
      !isUnassignedBucket && avgReceiptsPerShift > 0
        ? (fAvgPerShift / avgReceiptsPerShift) * 100
        : null;

    const isElevated =
      deviationFromAvgPct !== null && deviationFromAvgPct >= rules.fillerDeviationPct;

    let riskLevel: RiskLevel = 'none';
    if (hasHigh || isElevated) riskLevel = 'high';
    else if (flaggedReceiptsCount > 0) riskLevel = 'medium';

    fillers.push({
      fillerName,
      isUnassignedBucket,
      shiftsCount: fShifts.length,
      dayShiftsCount,
      nightShiftsCount,
      customShiftsCount,
      receiptCount: rList.length,
      avgReceiptsPerShift: fAvgPerShift,
      deviationFromAvgPct,
      uniqueCardsCount: cardAgg.size,
      repeatRatio: cardAgg.size > 0 ? rList.length / cardAgg.size : 0,
      rapidRepeatCount,
      cashSwipesCount,
      cashExactDiscountCount,
      cashExactDiscountSharePct:
        cashSwipesCount > 0 ? (cashExactDiscountCount / cashSwipesCount) * 100 : 0,
      flaggedReceiptsCount,
      totalAmount,
      totalDiscount,
      topCards,
      shifts: fShifts,
      isElevated,
      riskLevel,
    });
  }

  fillers.sort((a, b) => {
    if (a.isUnassignedBucket !== b.isUnassignedBucket) {
      return a.isUnassignedBucket ? 1 : -1;
    }
    return b.flaggedReceiptsCount - a.flaggedReceiptsCount || b.receiptCount - a.receiptCount;
  });

  // Step 7: Daily & Hourly time series
  const dailyMap = new Map<string, DailySeriesPoint>();
  const hourlySeries: HourlySeriesPoint[] = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    hourLabel: `${pad2(hour)}:00`,
    totalCount: 0,
    flaggedCount: 0,
    cashExactCount: 0,
  }));

  for (const r of enrichedReceipts) {
    const isoDate = toIsoDateFromUtcMs(r.timestampMs);
    let dp = dailyMap.get(isoDate);
    if (!dp) {
      const parts = isoDate.split('-');
      dp = {
        isoDate,
        dateLabel: `${parts[2]}.${parts[1]}`,
        dayCount: 0,
        nightCount: 0,
        flaggedCount: 0,
        totalCount: 0,
        discountSum: 0,
      };
      dailyMap.set(isoDate, dp);
    }
    dp.totalCount++;
    dp.discountSum += r.estimatedDiscount;
    if (r.shiftType === 'day') dp.dayCount++;
    else dp.nightCount++;
    if (r.riskLevel === 'high' || r.riskLevel === 'medium') dp.flaggedCount++;

    const h = new Date(r.timestampMs).getUTCHours();
    hourlySeries[h].totalCount++;
    if (r.riskLevel === 'high' || r.riskLevel === 'medium') hourlySeries[h].flaggedCount++;
    if (r.isCashExactDiscount) hourlySeries[h].cashExactCount++;
  }

  const dailySeries = Array.from(dailyMap.values()).sort((a, b) =>
    a.isoDate.localeCompare(b.isoDate)
  );

  // Step 8: Overall KPIs
  let totalAmount = 0;
  let totalDiscount = 0;
  let matchedReceiptsCount = 0;
  let flaggedReceiptsCount = 0;
  let cashExactDiscountCount = 0;
  let riskDiscountSum = 0;

  for (const r of enrichedReceipts) {
    totalAmount += r.amount;
    totalDiscount += r.estimatedDiscount;
    if (r.matchedFromTimesheet) matchedReceiptsCount++;
    if (r.isCashExactDiscount) cashExactDiscountCount++;
    if (r.riskLevel === 'high' || r.riskLevel === 'medium') {
      flaggedReceiptsCount++;
      riskDiscountSum += r.estimatedDiscount;
    }
  }

  const flaggedCardsCount = cards.filter(
    (c) => c.riskLevel === 'high' || c.riskLevel === 'medium'
  ).length;
  const highRiskCardsCount = cards.filter((c) => c.riskLevel === 'high').length;
  const behaviorAnomalyCardsCount = cards.filter((c) => c.behavior?.hasAnomaly).length;
  const whitelistedCardsCount = cards.filter((c) => c.status === 'whitelist').length;

  return {
    kpis: {
      totalReceipts: enrichedReceipts.length,
      totalAmount,
      totalDiscount,
      reportedTotalDiscount: report.metadata.reportedTotalDiscount,
      uniqueCardsCount: cards.length,
      matchedReceiptsCount,
      matchedReceiptsPct:
        enrichedReceipts.length > 0 ? (matchedReceiptsCount / enrichedReceipts.length) * 100 : 0,
      flaggedReceiptsCount,
      flaggedCardsCount,
      highRiskCardsCount,
      behaviorAnomalyCardsCount,
      rapidRepeatEventsCount: rapidRepeatPairs.length,
      cashExactDiscountCount,
      riskDiscountSum,
      whitelistedCardsCount,
      avgReceiptsPerShift,
    },
    receipts: enrichedReceipts,
    cards,
    fillers,
    shifts,
    dailySeries,
    hourlySeries,
    rapidRepeatPairs,
  };
}
