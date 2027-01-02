import {
  BehaviorFlagCode,
  CardBehaviorAnomaly,
  CardBehaviorSummary,
  CardStatus,
  EnrichedReceipt,
  RiskFlag,
  ShiftType,
} from '../types/audit';
import { formatDurationSec } from './formatters';

export interface StationShiftMeta {
  shiftKey: string;
  shiftType: ShiftType;
  fillerName: string | null;
}

export interface CardBehaviorAnalysisResult {
  byCard: Map<string, CardBehaviorSummary>;
  receiptFlags: Map<string, RiskFlag[]>;
  anomalyReceiptIds: Set<string>;
}

const BEHAVIOR_FLAG_CODES = new Set<string>([
  'behavior_time',
  'behavior_frequency',
  'behavior_cashier',
  'behavior_payment',
]);

export function isBehaviorFlagCode(code: string): code is BehaviorFlagCode {
  return BEHAVIOR_FLAG_CODES.has(code);
}

function circularHourDist(a: number, b: number): number {
  const diff = Math.abs(a - b) % 24;
  return diff > 12 ? 24 - diff : diff;
}

function circularMeanHour(hours: number[]): number {
  if (hours.length === 0) return 0;
  let sx = 0;
  let sy = 0;
  for (const h of hours) {
    const rad = (h / 24) * 2 * Math.PI;
    sx += Math.cos(rad);
    sy += Math.sin(rad);
  }
  let ang = Math.atan2(sy, sx);
  if (ang < 0) ang += 2 * Math.PI;
  return (ang / (2 * Math.PI)) * 24;
}

function formatHourDecimal(h: number): string {
  const norm = ((h % 24) + 24) % 24;
  const totalMin = Math.round(norm * 60) % (24 * 60);
  const hh = Math.floor(totalMin / 60);
  const mm = totalMin % 60;
  return `${hh < 10 ? '0' : ''}${hh}:${mm < 10 ? '0' : ''}${mm}`;
}

function formatReceiptHm(timestampMs: number): string {
  const d = new Date(timestampMs);
  const hh = d.getUTCHours();
  const mm = d.getUTCMinutes();
  return `${hh < 10 ? '0' : ''}${hh}:${mm < 10 ? '0' : ''}${mm}`;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function binomialUpperTail(n: number, k: number, p: number): number {
  if (k <= 0) return 1;
  if (k > n) return 0;
  const clampedP = Math.min(0.999999, Math.max(0.000001, p));
  const logP = Math.log(clampedP);
  const logQ = Math.log(1 - clampedP);
  const logFact: number[] = new Array(n + 1);
  logFact[0] = 0;
  for (let i = 1; i <= n; i++) {
    logFact[i] = logFact[i - 1] + Math.log(i);
  }
  let sum = 0;
  for (let i = k; i <= n; i++) {
    const logTerm = logFact[n] - logFact[i] - logFact[n - i] + i * logP + (n - i) * logQ;
    sum += Math.exp(logTerm);
  }
  return Math.min(1, sum);
}

interface TimeHabitResult {
  clusters: number[]; // sorted 0..24
  hasStrongHabit: boolean;
  outlierReceipts: EnrichedReceipt[];
}

function detectTimeHabit(receipts: EnrichedReceipt[]): TimeHabitResult {
  if (receipts.length < 4) {
    return { clusters: [], hasStrongHabit: false, outlierReceipts: [] };
  }

  const hours = receipts.map((r) => {
    const d = new Date(r.timestampMs);
    return d.getUTCHours() + d.getUTCMinutes() / 60;
  });

  // Step 1: Locate primary habitual time window (tight +-2.0h)
  let bestC1 = 0;
  let bestCount1 = -1;
  let bestSq1 = Infinity;
  for (let h = 0; h < 24; h += 0.5) {
    let cnt = 0;
    let sq = 0;
    for (const x of hours) {
      const dist = circularHourDist(x, h);
      if (dist <= 2.0) {
        cnt++;
        sq += dist * dist;
      }
    }
    if (cnt > bestCount1 || (cnt === bestCount1 && sq < bestSq1)) {
      bestCount1 = cnt;
      bestSq1 = sq;
      bestC1 = h;
    }
  }

  const inC1Hours = hours.filter((x) => circularHourDist(x, bestC1) <= 2.25);
  if (inC1Hours.length < 3) {
    return { clusters: [], hasStrongHabit: false, outlierReceipts: [] };
  }
  const mu1 = circularMeanHour(inC1Hours);

  // Check if a genuine second habitual time window exists (bimodal commuters, e.g. 06:00 & 17:00)
  const clusters: number[] = [mu1];
  const remaining = hours.filter((x) => circularHourDist(x, mu1) > 2.5);
  if (remaining.length >= 3 && remaining.length / receipts.length >= 0.3) {
    let bestC2 = 0;
    let bestCount2 = -1;
    let bestSq2 = Infinity;
    for (let h = 0; h < 24; h += 0.5) {
      // Must be clearly separated from primary cluster (>= 6.5h apart)
      if (circularHourDist(h, mu1) < 6.5) continue;
      let cnt = 0;
      let sq = 0;
      for (const x of remaining) {
        const dist = circularHourDist(x, h);
        if (dist <= 2.0) {
          cnt++;
          sq += dist * dist;
        }
      }
      if (cnt > bestCount2 || (cnt === bestCount2 && sq < bestSq2)) {
        bestCount2 = cnt;
        bestSq2 = sq;
        bestC2 = h;
      }
    }

    if (bestCount2 >= 3 && bestCount2 / receipts.length >= 0.3) {
      const inC2Hours = remaining.filter((x) => circularHourDist(x, bestC2) <= 2.25);
      const mu2 = circularMeanHour(inC2Hours);
      if (circularHourDist(mu1, mu2) >= 6.5) {
        clusters.push(mu2);
      }
    }
  }

  clusters.sort((a, b) => a - b);

  // Measure tightness and coverage of detected habitual windows
  const inHabitIndices: number[] = [];
  let sumSqSpread = 0;
  for (let i = 0; i < hours.length; i++) {
    const minDist = Math.min(...clusters.map((c) => circularHourDist(hours[i], c)));
    if (minDist <= 2.25) {
      inHabitIndices.push(i);
      sumSqSpread += minDist * minDist;
    }
  }

  const coverage = inHabitIndices.length / receipts.length;
  const rmsSpread =
    inHabitIndices.length > 0 ? Math.sqrt(sumSqSpread / inHabitIndices.length) : 99;
  const minRequiredInHabit = clusters.length === 1 ? 4 : 6;
  const minCoverage = clusters.length === 1 ? 0.72 : 0.8;

  const hasStrongHabit =
    inHabitIndices.length >= minRequiredInHabit &&
    coverage >= minCoverage &&
    rmsSpread <= 1.35;

  if (!hasStrongHabit) {
    return { clusters: [], hasStrongHabit: false, outlierReceipts: [] };
  }

  const inHabitShiftKinds = new Set(
    inHabitIndices.map((idx) => (receipts[idx].shiftType === 'day' ? 'day' : 'night'))
  );

  const outlierReceipts: EnrichedReceipt[] = [];
  for (let i = 0; i < receipts.length; i++) {
    const minDist = Math.min(...clusters.map((c) => circularHourDist(hours[i], c)));
    const r = receipts[i];
    const kind = r.shiftType === 'day' ? 'day' : 'night';
    const flipsShift = inHabitShiftKinds.size === 1 && !inHabitShiftKinds.has(kind);

    if (minDist >= 4.0 || (minDist >= 3.25 && flipsShift)) {
      outlierReceipts.push(r);
    }
  }

  const maxAllowedOutliers = Math.max(2, Math.floor(receipts.length * 0.25));
  if (outlierReceipts.length > maxAllowedOutliers) {
    return { clusters, hasStrongHabit, outlierReceipts: [] };
  }

  return { clusters, hasStrongHabit, outlierReceipts };
}

function buildHabitSummaryText(
  receipts: EnrichedReceipt[],
  timeHabit: TimeHabitResult,
  medianGapSec: number | null,
  uniqueShiftsCount: number,
  isSharedRelay: boolean,
  uniqueFillersCount: number
): string {
  if (isSharedRelay) {
    const avgPerShift = (receipts.length / Math.max(1, uniqueShiftsCount)).toFixed(1);
    return `Сквозная активность: ${receipts.length} чек. у ${uniqueFillersCount} кассиров (${avgPerShift}/см, день и ночь)`;
  }

  if (receipts.length < 4) {
    return `Мало данных для профиля поведения (${receipts.length} чек.)`;
  }

  const parts: string[] = [];

  // Cadence summary
  if (medianGapSec !== null && medianGapSec >= 18 * 3600 && medianGapSec <= 30 * 3600) {
    parts.push('~1 раз/сутки');
  } else if (medianGapSec !== null && medianGapSec >= 9 * 3600 && medianGapSec < 18 * 3600) {
    parts.push('~2 раза/сутки');
  } else if (uniqueShiftsCount >= 3) {
    const avgPerShift = receipts.length / uniqueShiftsCount;
    if (avgPerShift <= 1.15) {
      parts.push('1×/смену');
    } else {
      parts.push(`~${avgPerShift.toFixed(1)}×/смену`);
    }
  }

  // Time window summary
  if (timeHabit.hasStrongHabit && timeHabit.clusters.length > 0) {
    const windows = timeHabit.clusters.map(formatHourDecimal).join(' и ');
    parts.push(`около ${windows}`);
  } else {
    const dayCount = receipts.filter((r) => r.shiftType === 'day').length;
    const dayShare = dayCount / receipts.length;
    if (dayShare >= 0.85) parts.push('дневные смены');
    else if (dayShare <= 0.15) parts.push('ночные смены');
    else parts.push('разное время суток');
  }

  // Payment preference summary
  const cashCount = receipts.filter((r) => r.paymentType === 'cash').length;
  const cardCount = receipts.filter((r) => r.paymentType === 'card').length;
  if (cardCount / receipts.length >= 0.75) {
    parts.push('б/н');
  } else if (cashCount / receipts.length >= 0.75) {
    parts.push('наличные');
  }

  if (parts.length === 0) {
    return `${receipts.length} чек. за ${uniqueShiftsCount} см.`;
  }

  const joined = parts.join(' · ');
  return `Обычно: ${joined}`;
}

export function runCardBehaviorAnalysis(
  enrichedReceipts: EnrichedReceipt[],
  stationShifts: StationShiftMeta[],
  cardStatusByNumber: Map<string, CardStatus>,
  concentratedFillerByCard: Map<string, string | null>
): CardBehaviorAnalysisResult {
  const byCard = new Map<string, CardBehaviorSummary>();
  const receiptFlags = new Map<string, RiskFlag[]>();
  const anomalyReceiptIds = new Set<string>();

  // Station-wide shift counts by cashier & shift type (day vs night) for shift-normalized comparison
  const fillerShiftStats = new Map<string, { day: number; night: number; total: number }>();
  let totalDayShifts = 0;
  let totalNightShifts = 0;
  let totalAssignedShifts = 0;

  for (const s of stationShifts) {
    if (!s.fillerName) continue;
    totalAssignedShifts++;
    const isDay = s.shiftType === 'day';
    if (isDay) totalDayShifts++;
    else totalNightShifts++;

    const prev = fillerShiftStats.get(s.fillerName) ?? { day: 0, night: 0, total: 0 };
    if (isDay) prev.day++;
    else prev.night++;
    prev.total++;
    fillerShiftStats.set(s.fillerName, prev);
  }

  // Group receipts per card (already sorted chronologically)
  const receiptsByCard = new Map<string, EnrichedReceipt[]>();
  for (const r of enrichedReceipts) {
    let arr = receiptsByCard.get(r.cardNumber);
    if (!arr) {
      arr = [];
      receiptsByCard.set(r.cardNumber, arr);
    }
    arr.push(r);
  }

  const pushReceiptFlag = (receiptId: string, flag: RiskFlag) => {
    anomalyReceiptIds.add(receiptId);
    let arr = receiptFlags.get(receiptId);
    if (!arr) {
      arr = [];
      receiptFlags.set(receiptId, arr);
    }
    if (!arr.some((f) => f.code === flag.code)) {
      arr.push(flag);
    }
  };

  for (const [cardNumber, receipts] of receiptsByCard.entries()) {
    const status = cardStatusByNumber.get(cardNumber) ?? 'normal';
    const isWhitelisted = status === 'whitelist';

    const shiftGroups = new Map<string, EnrichedReceipt[]>();
    for (const r of receipts) {
      let arr = shiftGroups.get(r.shiftKey);
      if (!arr) {
        arr = [];
        shiftGroups.set(r.shiftKey, arr);
      }
      arr.push(r);
    }

    const gapsSec = receipts
      .map((r) => r.prevCardGapSec)
      .filter((g): g is number => g !== null);
    const medianGapSec = gapsSec.length >= 2 ? median(gapsSec) : null;

    const timeHabit = detectTimeHabit(receipts);

    const assignedReceipts = receipts.filter((r) => r.fillerName !== null);
    const byFiller = new Map<
      string,
      {
        receipts: EnrichedReceipt[];
        shiftKeys: Set<string>;
      }
    >();
    for (const r of assignedReceipts) {
      const fn = r.fillerName!;
      let entry = byFiller.get(fn);
      if (!entry) {
        entry = { receipts: [], shiftKeys: new Set() };
        byFiller.set(fn, entry);
      }
      entry.receipts.push(r);
      entry.shiftKeys.add(r.shiftKey);
    }

    const daySwipesCount = assignedReceipts.filter((r) => r.shiftType === 'day').length;
    const nightSwipesCount = assignedReceipts.length - daySwipesCount;

    const isSharedRelay =
      fillerShiftStats.size >= 3 &&
      byFiller.size >= 3 &&
      daySwipesCount >= 3 &&
      nightSwipesCount >= 3 &&
      totalAssignedShifts >= 6 &&
      shiftGroups.size / totalAssignedShifts >= 0.6 &&
      assignedReceipts.length / Math.max(1, shiftGroups.size) >= 2.5;

    const habitSummary = buildHabitSummaryText(
      receipts,
      timeHabit,
      medianGapSec,
      shiftGroups.size,
      isSharedRelay,
      byFiller.size
    );

    if (isWhitelisted || receipts.length < 4) {
      byCard.set(cardNumber, {
        habitSummary,
        typicalHours: timeHabit.clusters,
        medianGapSec,
        anomalies: [],
        anomalyReceiptIds: [],
        hasAnomaly: false,
      });
      continue;
    }

    const anomalies: CardBehaviorAnomaly[] = [];
    const cardAnomalyReceiptIds = new Set<string>();

    // 1. Atypical time of day vs card's own established schedule
    if (timeHabit.hasStrongHabit && timeHabit.outlierReceipts.length > 0) {
      const ids = timeHabit.outlierReceipts.map((r) => r.id);
      const windowsText = timeHabit.clusters.map(formatHourDecimal).join(' и ');
      const outlierTimes = timeHabit.outlierReceipts
        .slice(0, 3)
        .map((r) => formatReceiptHm(r.timestampMs))
        .join(', ');
      const extraSuffix =
        timeHabit.outlierReceipts.length > 3 ? ` (+${timeHabit.outlierReceipts.length - 3})` : '';

      const outlierFillers = new Set(
        timeHabit.outlierReceipts.map((r) => r.fillerName).filter((f): f is string => Boolean(f))
      );
      const singleFillerNote =
        outlierFillers.size === 1 && byFiller.size >= 2
          ? ` у ${Array.from(outlierFillers)[0]}`
          : '';

      const detail = `Обычно около ${windowsText} · нетипично: ${outlierTimes}${extraSuffix}${singleFillerNote}`;
      const anomaly: CardBehaviorAnomaly = {
        code: 'behavior_time',
        label: 'Нетипичное время',
        detail,
        severity: 'medium',
        receiptIds: ids,
        suspectFillerName:
          outlierFillers.size === 1 && byFiller.size >= 2 ? Array.from(outlierFillers)[0] : null,
      };
      anomalies.push(anomaly);
      for (const id of ids) {
        cardAnomalyReceiptIds.add(id);
        pushReceiptFlag(id, {
          code: 'behavior_time',
          label: anomaly.label,
          detail: `Обычно около ${windowsText}`,
          severity: anomaly.severity,
        });
      }
    }

    // 2. Atypical frequency / personal rhythm break
    const perShiftCounts = Array.from(shiftGroups.values()).map((arr) => arr.length);
    const medianPerShift = median(perShiftCounts);
    if (!isSharedRelay && shiftGroups.size >= 3 && medianPerShift <= 1) {
      const burstShiftReceipts: EnrichedReceipt[] = [];
      let burstShiftsCount = 0;
      let maxInBurstShift = 0;

      for (const arr of shiftGroups.values()) {
        if (arr.length >= 3) {
          burstShiftsCount++;
          if (arr.length > maxInBurstShift) maxInBurstShift = arr.length;
          burstShiftReceipts.push(...arr);
        } else if (arr.length === 2 && medianGapSec !== null && medianGapSec >= 16 * 3600) {
          const innerGapSec = Math.max(0, Math.round((arr[1].timestampMs - arr[0].timestampMs) / 1000));
          if (innerGapSec <= 3 * 3600) {
            burstShiftsCount++;
            if (arr.length > maxInBurstShift) maxInBurstShift = arr.length;
            burstShiftReceipts.push(arr[1]);
          }
        }
      }

      // Cross-shift unexpected short interval for a ~1x/day card (e.g. 06:17 -> 10:20 vs 24h norm)
      const shortCrossShiftReceipts: EnrichedReceipt[] = [];
      if (medianGapSec !== null && medianGapSec >= 18 * 3600) {
        for (const r of receipts) {
          if (
            r.prevCardGapSec !== null &&
            r.prevCardGapSec <= 4.5 * 3600 &&
            r.prevCardGapSec < medianGapSec * 0.25
          ) {
            shortCrossShiftReceipts.push(r);
          }
        }
      }

      const freqReceiptMap = new Map<string, EnrichedReceipt>();
      for (const r of burstShiftReceipts) freqReceiptMap.set(r.id, r);
      for (const r of shortCrossShiftReceipts) freqReceiptMap.set(r.id, r);

      const maxAllowedBurstShifts = Math.max(2, Math.floor(shiftGroups.size * 0.35));
      if (freqReceiptMap.size > 0 && burstShiftsCount <= maxAllowedBurstShifts) {
        const freqList = Array.from(freqReceiptMap.values());
        const ids = freqList.map((r) => r.id);
        const minGap = gapsSec.length > 0 ? Math.min(...gapsSec) : null;
        const rhythmStr =
          medianGapSec !== null && medianGapSec >= 18 * 3600
            ? 'обычно 1×/сутки'
            : 'обычно 1×/смену';

        const detailParts = [rhythmStr];
        if (maxInBurstShift >= 3) {
          detailParts.push(`всплеск до ${maxInBurstShift}× за смену`);
        } else if (minGap !== null) {
          detailParts.push(`повтор через ${formatDurationSec(minGap)}`);
        }

        const severity: 'medium' | 'high' =
          maxInBurstShift >= 3 || burstShiftsCount >= 2 ? 'high' : 'medium';

        const anomaly: CardBehaviorAnomaly = {
          code: 'behavior_frequency',
          label: 'Сбой частоты',
          detail: detailParts.join(' · '),
          severity,
          receiptIds: ids,
          suspectFillerName: null,
        };
        anomalies.push(anomaly);
        for (const id of ids) {
          cardAnomalyReceiptIds.add(id);
          pushReceiptFlag(id, {
            code: 'behavior_frequency',
            label: anomaly.label,
            detail: anomaly.detail,
            severity: anomaly.severity,
          });
        }
      }
    }

    // 3. Atypical payment switch (normally bank card, suddenly cash with exact 5% discount change)
    const cardPayCount = receipts.filter((r) => r.paymentType === 'card').length;
    const cash5Receipts = receipts.filter((r) => r.isCashExactDiscount);
    if (
      receipts.length >= 5 &&
      cardPayCount / receipts.length >= 0.75 &&
      cash5Receipts.length >= 1 &&
      cash5Receipts.length <= 2
    ) {
      const ids = cash5Receipts.map((r) => r.id);
      const bankPct = Math.round((cardPayCount / receipts.length) * 100);
      const cashFillers = new Set(
        cash5Receipts.map((r) => r.fillerName).filter((f): f is string => Boolean(f))
      );
      const fillerNote =
        cashFillers.size === 1 && byFiller.size >= 2 ? ` у ${Array.from(cashFillers)[0]}` : '';
      const severity: 'medium' | 'high' = cash5Receipts.length >= 2 ? 'high' : 'medium';

      const anomaly: CardBehaviorAnomaly = {
        code: 'behavior_payment',
        label: 'Нетипичные наличные',
        detail: `Обычно б/н (${bankPct}%) · ${cash5Receipts.length}× нал. со сдачей 5%${fillerNote}`,
        severity,
        receiptIds: ids,
        suspectFillerName:
          cashFillers.size === 1 && byFiller.size >= 2 ? Array.from(cashFillers)[0] : null,
      };
      anomalies.push(anomaly);
      for (const id of ids) {
        cardAnomalyReceiptIds.add(id);
        pushReceiptFlag(id, {
          code: 'behavior_payment',
          label: anomaly.label,
          detail: anomaly.detail,
          severity: anomaly.severity,
        });
      }
    }

    // 4. Cross-cashier behavioral anomalies (different frequency / atypical swipes by cashier / relay card)
    if (fillerShiftStats.size >= 2 && assignedReceipts.length >= 4) {
      if (isSharedRelay) {
        const avgPerShift = (assignedReceipts.length / Math.max(1, shiftGroups.size)).toFixed(1);
        const anomaly: CardBehaviorAnomaly = {
          code: 'behavior_cashier',
          label: 'Сквозная карта',
          detail: `${assignedReceipts.length} чек. у ${byFiller.size} кассиров (${avgPerShift}/см, день и ночь)`,
          severity: 'high',
          receiptIds: [],
          suspectFillerName: null,
        };
        anomalies.push(anomaly);
      } else {
        const existingConcFiller = concentratedFillerByCard.get(cardNumber) ?? null;
        let cashierAnomalyAdded = false;

        // 4a. All/most behavioral anomalies (time/freq/payment) concentrated under ONE cashier
        if (cardAnomalyReceiptIds.size >= 2 && byFiller.size >= 2) {
          let bestFiller: string | null = null;
          let bestAnomCount = 0;
          let bestAnomIds: string[] = [];

          for (const [fn, info] of byFiller.entries()) {
            const matched = info.receipts.filter((r) => cardAnomalyReceiptIds.has(r.id));
            if (matched.length > bestAnomCount) {
              bestAnomCount = matched.length;
              bestFiller = fn;
              bestAnomIds = matched.map((r) => r.id);
            }
          }

          if (
            bestFiller &&
            bestAnomCount >= 2 &&
            bestAnomCount / cardAnomalyReceiptIds.size >= 0.8 &&
            (byFiller.get(bestFiller)?.receipts.length ?? 0) < assignedReceipts.length
          ) {
            const anomaly: CardBehaviorAnomaly = {
              code: 'behavior_cashier',
              label: 'Аномалия у кассира',
              detail: `Все нетипичные проводки (${bestAnomCount} из ${cardAnomalyReceiptIds.size}) — у ${bestFiller}`,
              severity: 'high',
              receiptIds: bestAnomIds,
              suspectFillerName: bestFiller,
            };
            anomalies.push(anomaly);
            for (const id of bestAnomIds) {
              pushReceiptFlag(id, {
                code: 'behavior_cashier',
                label: anomaly.label,
                detail: anomaly.detail,
                severity: anomaly.severity,
              });
            }
            cashierAnomalyAdded = true;
          }
        }

        // 4b. Repeats/bursts happen ONLY under one cashier (e.g. >= 2.0/shift vs <= 1.15/shift at others)
        if (!cashierAnomalyAdded && byFiller.size >= 2) {
          let bestBurstFiller: string | null = null;
          let bestBurstRate = 0;
          let bestOtherRate = 0;
          let bestBurstReceipts: EnrichedReceipt[] = [];

          for (const [fn, info] of byFiller.entries()) {
            const rateF = info.receipts.length / Math.max(1, info.shiftKeys.size);
            const otherCount = assignedReceipts.length - info.receipts.length;
            let otherShifts = 0;
            for (const [otherFn, otherInfo] of byFiller.entries()) {
              if (otherFn !== fn) otherShifts += otherInfo.shiftKeys.size;
            }
            const otherRate = otherShifts > 0 ? otherCount / otherShifts : 0;

            if (
              info.receipts.length >= 3 &&
              rateF >= 2.0 &&
              otherShifts >= 2 &&
              otherRate <= 1.15 &&
              rateF > bestBurstRate
            ) {
              bestBurstFiller = fn;
              bestBurstRate = rateF;
              bestOtherRate = otherRate;
              bestBurstReceipts = info.receipts;
            }
          }

          if (bestBurstFiller) {
            const ids = bestBurstReceipts.map((r) => r.id);
            const anomaly: CardBehaviorAnomaly = {
              code: 'behavior_cashier',
              label: 'Частота у кассира',
              detail: `У ${bestBurstFiller} ${bestBurstRate.toFixed(1)}×/см против ${bestOtherRate.toFixed(1)}×/см у остальных`,
              severity: 'high',
              receiptIds: ids,
              suspectFillerName: bestBurstFiller,
            };
            anomalies.push(anomaly);
            for (const id of ids) {
              cardAnomalyReceiptIds.add(id);
              pushReceiptFlag(id, {
                code: 'behavior_cashier',
                label: anomaly.label,
                detail: anomaly.detail,
                severity: anomaly.severity,
              });
            }
            cashierAnomalyAdded = true;
          }
        }

        // 4c. Shift-normalized statistical frequency skew across cashiers (accounts for day/night shifts)
        if (!cashierAnomalyAdded) {
          let bestSkewFiller: string | null = null;
          let bestRatio = 0;
          let bestObserved = 0;
          let bestExpected = 0;
          let bestReceipts: EnrichedReceipt[] = [];

          for (const [fn, info] of byFiller.entries()) {
            // Avoid duplicating exact same single-filler finding if operator_concentration already fired for this cashier
            if (existingConcFiller === fn) continue;

            const st = fillerShiftStats.get(fn);
            if (!st) continue;
            const expDay = totalDayShifts > 0 ? daySwipesCount * (st.day / totalDayShifts) : 0;
            const expNight =
              totalNightShifts > 0 ? nightSwipesCount * (st.night / totalNightShifts) : 0;
            const expected = expDay + expNight;
            if (expected <= 0) continue;

            const ratio = info.receipts.length / expected;
            const p = expected / assignedReceipts.length;
            const pVal = binomialUpperTail(assignedReceipts.length, info.receipts.length, p);

            if (info.receipts.length >= 4 && ratio >= 2.2 && pVal <= 0.02 && ratio > bestRatio) {
              bestSkewFiller = fn;
              bestRatio = ratio;
              bestObserved = info.receipts.length;
              bestExpected = expected;
              bestReceipts = info.receipts;
            }
          }

          if (bestSkewFiller) {
            const ids = bestReceipts.map((r) => r.id);
            const anomaly: CardBehaviorAnomaly = {
              code: 'behavior_cashier',
              label: 'Перекос по кассиру',
              detail: `У ${bestSkewFiller} ${bestObserved} чек. при норме ~${bestExpected.toFixed(1)} (в ${bestRatio.toFixed(1)}× чаще)`,
              severity: 'high',
              receiptIds: ids,
              suspectFillerName: bestSkewFiller,
            };
            anomalies.push(anomaly);
            for (const id of ids) {
              cardAnomalyReceiptIds.add(id);
              pushReceiptFlag(id, {
                code: 'behavior_cashier',
                label: anomaly.label,
                detail: anomaly.detail,
                severity: anomaly.severity,
              });
            }
          }
        }
      }
    }

    byCard.set(cardNumber, {
      habitSummary,
      typicalHours: timeHabit.clusters,
      medianGapSec,
      anomalies,
      anomalyReceiptIds: Array.from(cardAnomalyReceiptIds),
      hasAnomaly: anomalies.length > 0,
    });
  }

  return {
    byCard,
    receiptFlags,
    anomalyReceiptIds,
  };
}
