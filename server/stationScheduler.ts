import fs from 'node:fs';
import path from 'node:path';
import type { EquipmentDowntimeEntry, EquipmentJournalDocument, EquipmentShiftEntry } from '../src/modules/equipment/types.ts';
import type { ShiftRecord, ShelfSyncSettings } from '../src/types/audit.ts';
import { computeEquipmentRows, formatRuNum, formatRuPercent, isoToRuDate } from '../src/modules/equipment/formulaEngine.ts';
import { computeStationMaintenance } from '../src/modules/equipment/maintenanceEngine.ts';
import { computeDensityMetrics, DEFAULT_DENSITY_CONTROL_SETTINGS, DEFAULT_DISPENSER_DENSITY } from '../src/modules/equipment/densityEngine.ts';
import {
  computeDowntimeDurationMin,
  detectDowntimeEquipmentUnit,
  formatDowntimeDurationHMS,
  sortDowntimeEntries,
} from '../src/modules/equipment/downtimeEngine.ts';
import { parseShelfCsvArrayBuffer } from '../src/lib/csvParser.ts';
import { runAuditAnalysis } from '../src/lib/auditEngine.ts';
import { buildShiftIntervalMs } from '../src/lib/xlsmParser.ts';
import { parseTimeToMinutes } from '../src/lib/formatters.ts';
import { CardsAuditStore } from './cardsStore.ts';
import { getOperatorEditWindow, readEquipmentJournalFromDisk } from './equipmentRouter.ts';
import {
  fetchShelfReportCsv,
  getShelfCredentials,
  getValidatedShelfBaseUrl,
  validateShelfReportRequest,
} from './shelfSession.ts';
import { ActivityLogStore } from './activityLog.ts';
import { normalizeSkuConfigServer, pollConfiguredSkuUnits } from './skuClient.ts';
import { SkuTelemetryStore } from './skuStore.ts';

const TELEGRAM_API_ORIGIN = 'https://api.telegram.org';

export interface DigestShiftSummary {
  id: string;
  isoDate: string;
  dateRu: string;
  shiftKind: string;
  shiftLabel: string;
  status: 'filled' | 'partial' | 'empty';
  machinist: string;
  filler: string;
  soldTotalM3: number;
  vehiclesCount: number;
  gasInShiftM3: number;
  elecConsumedKwh: number;
  ureKwhPerM3: number;
  imbalanceM3: number;
  imbalancePct: number;
  imbalanceSignal: 'green' | 'red';
  warningsCount: number;
  realizationSource: string;
}

export interface StationShiftDigest {
  generatedAt: string;
  serverTodayIso: string;
  yesterdayIso: string;
  equipment: {
    hasJournal: boolean;
    recentShifts: DigestShiftSummary[];
    missingRecentShifts: string[];
    last24hSoldM3: number;
    last24hVehicles: number;
    last24hImbalanceM3: number;
    last24hAvgUre: number;
    monthSoldM3: number;
    monthImbalanceM3: number;
    monthImbalanceSignal: 'green' | 'red';
  };
  cards: {
    hasReport: boolean;
    reportFileName: string | null;
    reportPeriodRaw: string | null;
    lastSyncedAt: string | null;
    lastSyncError: string | null;
    totalReceipts: number;
    totalDiscount: number;
    flaggedCardsCount: number;
    highRiskCardsCount: number;
    rapidRepeatEventsCount: number;
    cashExactDiscountCount: number;
    riskDiscountSum: number;
    matchedReceiptsPct: number;
    topFlaggedCards: {
      cardNumber: string;
      status: string;
      totalSwipes: number;
      rapidRepeatCount: number;
      cashExactDiscountCount: number;
      totalDiscount: number;
      topFillerName: string | null;
      riskLevel: string;
      reasonSummary: string;
    }[];
  };
  maintenance: {
    enabled: boolean;
    intervalHours: number;
    warnBeforeHours: number;
    overdueCount: number;
    soonCount: number;
    units: {
      unit: 'KU1' | 'KU2' | 'KU3';
      label: string;
      currentHours: number | null;
      nextToHours: number | null;
      remainingHours: number | null;
      progressPct: number;
      status: 'ok' | 'soon' | 'overdue' | 'unknown';
      lastToDateIso: string | null;
      lastToReason: string | null;
      predictedDateIso: string | null;
    }[];
  };
  density: {
    currentDispenserDensity: number;
    measurementsCount: number;
    latestDateRu: string | null;
    latestRealDensity: number | null;
    latestRecommendedDensity: number | null;
    latestLossPct: number | null;
    trafficLight: 'green' | 'yellow' | 'red' | 'neutral';
  };
  downtimes: {
    totalCount30d: number;
    criticalCount30d: number;
    totalHours30d: number;
    recent: {
      id: string;
      dateRu: string;
      unitTag: string;
      reason: string;
      severity: string;
      durationLabel: string;
    }[];
  };
  cashier: {
    todayCount: number;
    todayTotal: number;
    yesterdayTotal: number;
    monthCount: number;
    monthTotal: number;
    recent: {
      id: string;
      handoverDate: string;
      dateRu: string;
      cashierName: string;
      safeBagNumber: string;
      totalAmount: number;
      zDiscrepancy: number | null;
    }[];
  };
  telegram: {
    configured: boolean;
    enabled: boolean;
    lastSentAt: string | null;
  };
  scheduler: {
    schedule: string;
    lastServerSyncAt: string | null;
    lastServerSyncError: string | null;
  };
}

export function getTelegramConfig(): { token: string; chatId: string } | null {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!token || !chatId) return null;
  // Basic token sanity check (numeric bot id + colon + secret)
  if (!/^\d{5,15}:[A-Za-z0-9_-]{20,80}$/.test(token)) return null;
  if (!/^-?\d{4,20}$/.test(chatId)) return null;
  return { token, chatId };
}

function toLocalIsoDate(d: Date): string {
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function resolveShelfSyncRangeServer(settings: ShelfSyncSettings): {
  dateBegin: string;
  timeBegin: string;
  dateEnd: string;
  timeEnd: string;
} {
  const now = new Date();
  const today = toLocalIsoDate(now);
  const shiftDays = (delta: number): string => {
    const dt = new Date(now);
    dt.setDate(dt.getDate() + delta);
    return toLocalIsoDate(dt);
  };

  switch (settings.preset) {
    case 'today':
      return { dateBegin: today, timeBegin: '00:00', dateEnd: today, timeEnd: '23:59' };
    case 'yesterday': {
      const y = shiftDays(-1);
      return { dateBegin: y, timeBegin: '00:00', dateEnd: y, timeEnd: '23:59' };
    }
    case '14d':
      return { dateBegin: shiftDays(-13), timeBegin: '00:00', dateEnd: today, timeEnd: '23:59' };
    case 'month': {
      const ms = new Date(now.getFullYear(), now.getMonth(), 1);
      return { dateBegin: toLocalIsoDate(ms), timeBegin: '00:00', dateEnd: today, timeEnd: '23:59' };
    }
    case 'custom':
      return {
        dateBegin: settings.customDateBegin || shiftDays(-6),
        timeBegin: settings.customTimeBegin || '00:00',
        dateEnd: settings.customDateEnd || today,
        timeEnd: settings.customTimeEnd || '23:59',
      };
    case '7d':
    default:
      return { dateBegin: shiftDays(-6), timeBegin: '00:00', dateEnd: today, timeEnd: '23:59' };
  }
}

function buildShiftsFromEquipmentJournal(
  doc: EquipmentJournalDocument | null,
  dayStartTime: string,
  nightStartTime: string
): ShiftRecord[] {
  if (!doc || !Array.isArray(doc.entries)) return [];
  const dayStartMin = parseTimeToMinutes(dayStartTime, 8 * 60);
  const nightStartMin = parseTimeToMinutes(nightStartTime, 20 * 60);
  const shifts: ShiftRecord[] = [];

  for (const e of doc.entries) {
    const fillerName = (e.filler || '').trim();
    if (!fillerName) continue;
    const parts = e.isoDate.split('-').map(Number);
    if (parts.length !== 3) continue;
    const shiftRaw = e.shiftKind === 'day' ? 'день' : e.shiftKind === 'night' ? 'ночь' : e.shiftKind;
    const interval = buildShiftIntervalMs(
      parts[0],
      parts[1],
      parts[2],
      shiftRaw,
      dayStartMin,
      nightStartMin
    );
    if (!interval) continue;
    shifts.push({
      id: `eq_${e.id}`,
      dateStr: isoToRuDate(e.isoDate),
      isoDate: e.isoDate,
      shiftRaw,
      shiftType: interval.shiftType,
      startMs: interval.startMs,
      endMs: interval.endMs,
      priority: interval.priority,
      fillerName,
      machinistName: (e.machinist || '').trim(),
      source: 'equipment',
    });
  }
  return shifts;
}

function classifyShiftCompleteness(entry: EquipmentShiftEntry, soldTotalM3: number): 'filled' | 'partial' | 'empty' {
  const hasMeters =
    entry.elecReading !== null ||
    entry.uzgDirectM3 !== null ||
    entry.ku1ReadingMin !== null ||
    entry.ku2ReadingMin !== null ||
    entry.ku3ReadingMin !== null;
  const hasRealization = soldTotalM3 > 0 || (entry.vehiclesCount ?? 0) > 0;
  const hasStaff = Boolean(entry.machinist?.trim() || entry.filler?.trim());
  if (hasMeters && hasRealization) return 'filled';
  if (hasMeters || hasRealization || hasStaff) return 'partial';
  return 'empty';
}

export function buildShiftDigest(rootDir: string, cardsStore: CardsAuditStore): StationShiftDigest {
  const win = getOperatorEditWindow();
  const cardsState = cardsStore.load();
  const rawJournal = readEquipmentJournalFromDisk(rootDir) as EquipmentJournalDocument | null;

  const recentShifts: DigestShiftSummary[] = [];
  const missingRecentShifts: string[] = [];
  let last24hSoldM3 = 0;
  let last24hVehicles = 0;
  let last24hImbalanceM3 = 0;
  let last24hElec = 0;
  let monthSoldM3 = 0;
  let monthImbalanceM3 = 0;
  let monthImbalanceSignal: 'green' | 'red' = 'green';

  if (rawJournal && Array.isArray(rawJournal.entries) && rawJournal.entries.length > 0) {
    const computed = computeEquipmentRows(rawJournal);
    const shiftRows = computed.filter((r) => r.rowType === 'shift');
    const dailyRows = computed.filter((r) => r.rowType === 'daily');

    // Take the latest 6 shifts chronologically reversed (most recent first)
    const latestShifts = shiftRows.slice(-6).reverse();
    for (const sr of latestShifts) {
      recentShifts.push({
        id: sr.id,
        isoDate: sr.isoDate,
        dateRu: sr.dateRu,
        shiftKind: sr.entry.shiftKind,
        shiftLabel: sr.shiftLabel,
        status: classifyShiftCompleteness(sr.entry, sr.soldTotalM3),
        machinist: sr.entry.machinist || '',
        filler: sr.entry.filler || '',
        soldTotalM3: sr.soldTotalM3,
        vehiclesCount: sr.entry.vehiclesCount ?? 0,
        gasInShiftM3: sr.gasInShiftM3,
        elecConsumedKwh: sr.elecConsumedKwh,
        ureKwhPerM3: sr.ureKwhPerM3,
        imbalanceM3: sr.imbalanceM3,
        imbalancePct: sr.imbalancePct,
        imbalanceSignal: sr.imbalanceSignal,
        warningsCount: sr.warnings.length,
        realizationSource: sr.entry.realizationSource || 'manual',
      });
    }

    // Check expected recent completed shifts: yesterday day & night, and today day (if hour >= 20)
    const findShift = (iso: string, kind: string) =>
      shiftRows.find((r) => r.isoDate === iso && r.entry.shiftKind === kind);

    const expectedChecks: { iso: string; kind: 'day' | 'night'; label: string }[] = [
      { iso: win.yesterdayIso, kind: 'day', label: `${isoToRuDate(win.yesterdayIso)} (день)` },
      { iso: win.yesterdayIso, kind: 'night', label: `${isoToRuDate(win.yesterdayIso)} (ночь)` },
    ];
    if (win.serverHour >= 20) {
      expectedChecks.push({ iso: win.todayIso, kind: 'day', label: `${isoToRuDate(win.todayIso)} (день)` });
    }
    for (const chk of expectedChecks) {
      const found = findShift(chk.iso, chk.kind);
      if (!found || classifyShiftCompleteness(found.entry, found.soldTotalM3) !== 'filled') {
        missingRecentShifts.push(chk.label);
      }
    }

    // Last 2 filled shifts = 24h operational summary
    const lastTwoFilled = shiftRows
      .filter((r) => classifyShiftCompleteness(r.entry, r.soldTotalM3) !== 'empty')
      .slice(-2);
    for (const sr of lastTwoFilled) {
      last24hSoldM3 += sr.soldTotalM3;
      last24hVehicles += sr.entry.vehiclesCount ?? 0;
      last24hImbalanceM3 += sr.imbalanceM3;
      last24hElec += sr.elecConsumedKwh;
    }

    const latestDaily = dailyRows[dailyRows.length - 1];
    if (latestDaily) {
      monthSoldM3 = latestDaily.soldTotalMonthM3;
      monthImbalanceM3 = latestDaily.imbalanceM3;
      monthImbalanceSignal = latestDaily.imbalanceSignal;
    }
  }

  const last24hAvgUre = last24hSoldM3 > 0 ? Math.round((last24hElec / last24hSoldM3) * 1000) / 1000 : 0;

  // Cards analysis summary
  const activeReport =
    cardsState.reports.find((r) => r.id === cardsState.activeReportId) || cardsState.reports[0] || null;

  let cardsBlock: StationShiftDigest['cards'] = {
    hasReport: false,
    reportFileName: null,
    reportPeriodRaw: null,
    lastSyncedAt: cardsState.shelfSync.lastSyncedAt || cardsState.lastServerSyncAt,
    lastSyncError: cardsState.lastServerSyncError,
    totalReceipts: 0,
    totalDiscount: 0,
    flaggedCardsCount: 0,
    highRiskCardsCount: 0,
    rapidRepeatEventsCount: 0,
    cashExactDiscountCount: 0,
    riskDiscountSum: 0,
    matchedReceiptsPct: 0,
    topFlaggedCards: [],
  };

  if (activeReport) {
    const eqShifts = buildShiftsFromEquipmentJournal(
      rawJournal,
      cardsState.rules.dayStartTime,
      cardsState.rules.nightStartTime
    );
    const analysis = runAuditAnalysis(activeReport, eqShifts, cardsState.cardProfiles, cardsState.rules);
    const topFlaggedCards = analysis.cards
      .filter((c) => c.riskLevel === 'high' || c.riskLevel === 'medium')
      .slice(0, 6)
      .map((c) => ({
        cardNumber: c.cardNumber,
        status: c.status,
        totalSwipes: c.totalSwipes,
        rapidRepeatCount: c.rapidRepeatCount,
        cashExactDiscountCount: c.cashExactDiscountCount,
        totalDiscount: Math.round(c.totalDiscount * 100) / 100,
        topFillerName: c.topFillerName,
        riskLevel: c.riskLevel,
        reasonSummary: c.flags.map((f) => f.label).slice(0, 2).join(', ') || 'Повышенный риск',
      }));

    cardsBlock = {
      hasReport: true,
      reportFileName: activeReport.fileName,
      reportPeriodRaw: activeReport.metadata.periodRaw || null,
      lastSyncedAt: cardsState.shelfSync.lastSyncedAt || cardsState.lastServerSyncAt,
      lastSyncError: cardsState.lastServerSyncError,
      totalReceipts: analysis.kpis.totalReceipts,
      totalDiscount: Math.round(analysis.kpis.totalDiscount * 100) / 100,
      flaggedCardsCount: analysis.kpis.flaggedCardsCount,
      highRiskCardsCount: analysis.kpis.highRiskCardsCount,
      rapidRepeatEventsCount: analysis.kpis.rapidRepeatEventsCount,
      cashExactDiscountCount: analysis.kpis.cashExactDiscountCount,
      riskDiscountSum: Math.round(analysis.kpis.riskDiscountSum * 100) / 100,
      matchedReceiptsPct: Math.round(analysis.kpis.matchedReceiptsPct),
      topFlaggedCards,
    };
  }

  const tgCfg = getTelegramConfig();

  // 1. Compressor scheduled maintenance (ТО)
  const maint = computeStationMaintenance(rawJournal, win.todayIso);
  const maintenanceBlock: StationShiftDigest['maintenance'] = {
    enabled: maint.enabled,
    intervalHours: maint.intervalHours,
    warnBeforeHours: maint.warnBeforeHours,
    overdueCount: maint.overdueCount,
    soonCount: maint.soonCount,
    units: maint.units.map((u) => ({
      unit: u.unitId.toUpperCase() as 'KU1' | 'KU2' | 'KU3',
      label: u.unitLabel,
      currentHours: u.currentHours,
      nextToHours: u.nextToAtHours,
      remainingHours: u.hoursRemaining,
      progressPct: u.progressPct,
      status: u.status,
      lastToDateIso: u.lastToDateIso,
      lastToReason: u.lastToLabel,
      predictedDateIso: u.estimatedDateIso,
    })),
  };

  // 2. Density control summary
  const dc = rawJournal?.densityControl;
  const dcSettings = dc?.settings ?? DEFAULT_DENSITY_CONTROL_SETTINGS;
  const currentDispenserDensity =
    typeof dc?.currentDispenserDensity === 'number' && Number.isFinite(dc.currentDispenserDensity)
      ? dc.currentDispenserDensity
      : DEFAULT_DISPENSER_DENSITY;
  const dcMeasurements = Array.isArray(dc?.measurements) ? [...dc.measurements] : [];
  dcMeasurements.sort((a, b) => (b.endIsoDate || b.startIsoDate).localeCompare(a.endIsoDate || a.startIsoDate));
  const latestMeasure = dcMeasurements[0] ?? null;
  const latestMeasureMetrics = latestMeasure
    ? computeDensityMetrics(
        {
          uzgStartM3: latestMeasure.uzgStartM3,
          uzgEndM3: latestMeasure.uzgEndM3,
          soldM3: latestMeasure.soldM3,
          dispenserDensity: latestMeasure.dispenserDensity,
        },
        dcSettings
      )
    : null;
  const densityBlock: StationShiftDigest['density'] = {
    currentDispenserDensity,
    measurementsCount: dcMeasurements.length,
    latestDateRu: latestMeasure ? isoToRuDate(latestMeasure.endIsoDate || latestMeasure.startIsoDate) : null,
    latestRealDensity: latestMeasureMetrics?.realDensity ?? null,
    latestRecommendedDensity: latestMeasureMetrics?.recommendedDensity ?? null,
    latestLossPct: latestMeasureMetrics?.lossPct ?? null,
    trafficLight: latestMeasureMetrics?.trafficLight ?? 'neutral',
  };

  // 3. Downtimes 30d summary & recent entries
  const dtList: EquipmentDowntimeEntry[] = Array.isArray(rawJournal?.downtimes)
    ? sortDowntimeEntries(rawJournal.downtimes)
    : [];
  const dtCutoffDate = new Date();
  dtCutoffDate.setDate(dtCutoffDate.getDate() - 30);
  const dtCutoffIso = toLocalIsoDate(dtCutoffDate);
  let totalCount30d = 0;
  let criticalCount30d = 0;
  let totalMin30d = 0;
  for (const d of dtList) {
    const refIso = d.startIsoDate || d.endIsoDate || '';
    if (refIso >= dtCutoffIso) {
      totalCount30d += 1;
      if (d.isCritical) criticalCount30d += 1;
      const dur = computeDowntimeDurationMin(d);
      if (dur !== null && dur > 0) totalMin30d += dur;
    }
  }
  const downtimesBlock: StationShiftDigest['downtimes'] = {
    totalCount30d,
    criticalCount30d,
    totalHours30d: Math.round((totalMin30d / 60) * 10) / 10,
    recent: dtList
      .slice(-5)
      .reverse()
      .map((d) => ({
        id: d.id,
        dateRu: isoToRuDate(d.startIsoDate || d.endIsoDate || ''),
        unitTag: detectDowntimeEquipmentUnit(d).toUpperCase(),
        reason: d.reason || 'Простой',
        severity: d.isCritical ? 'critical' : 'normal',
        durationLabel: formatDowntimeDurationHMS(computeDowntimeDurationMin(d)),
      })),
  };

  // 4. Cashier safe-bag receipts summary
  const cashierBlock: StationShiftDigest['cashier'] = {
    todayCount: 0,
    todayTotal: 0,
    yesterdayTotal: 0,
    monthCount: 0,
    monthTotal: 0,
    recent: [],
  };
  try {
    const cashierFile = path.join(rootDir, 'data', 'cashier-receipts.json');
    if (fs.existsSync(cashierFile)) {
      const parsedCashier = JSON.parse(fs.readFileSync(cashierFile, 'utf-8')) as {
        receipts?: {
          id?: string;
          handoverDate?: string;
          cashierName?: string;
          safeBagNumber?: string;
          totalAmount?: number;
          zReports?: { exactAmount?: number; roundedAmount?: number }[];
          createdAt?: string;
        }[];
      };
      const receipts = Array.isArray(parsedCashier?.receipts) ? parsedCashier.receipts : [];
      const monthPrefix = win.todayIso.slice(0, 7);
      for (const r of receipts) {
        const dt = String(r.handoverDate || '');
        const amt = typeof r.totalAmount === 'number' && Number.isFinite(r.totalAmount) ? r.totalAmount : 0;
        if (dt === win.todayIso) {
          cashierBlock.todayCount += 1;
          cashierBlock.todayTotal += amt;
        } else if (dt === win.yesterdayIso) {
          cashierBlock.yesterdayTotal += amt;
        }
        if (dt.startsWith(monthPrefix)) {
          cashierBlock.monthCount += 1;
          cashierBlock.monthTotal += amt;
        }
      }
      const sortedReceipts = [...receipts].sort((a, b) =>
        String(b.handoverDate || b.createdAt || '').localeCompare(String(a.handoverDate || a.createdAt || ''))
      );
      cashierBlock.recent = sortedReceipts.slice(0, 5).map((r) => {
        const amt = typeof r.totalAmount === 'number' && Number.isFinite(r.totalAmount) ? r.totalAmount : 0;
        const zRows = Array.isArray(r.zReports) ? r.zReports : [];
        const zSum = zRows.reduce(
          (acc, z) => acc + (typeof z.roundedAmount === 'number' ? z.roundedAmount : typeof z.exactAmount === 'number' ? z.exactAmount : 0),
          0
        );
        return {
          id: String(r.id || ''),
          handoverDate: String(r.handoverDate || ''),
          dateRu: isoToRuDate(String(r.handoverDate || '')),
          cashierName: String(r.cashierName || '—'),
          safeBagNumber: String(r.safeBagNumber || '—'),
          totalAmount: Math.round(amt * 100) / 100,
          zDiscrepancy: zRows.length > 0 && zSum > 0 ? Math.round((amt - zSum) * 100) / 100 : null,
        };
      });
    }
  } catch {
    // ignore corrupt/missing cashier file
  }

  return {
    generatedAt: new Date().toISOString(),
    serverTodayIso: win.todayIso,
    yesterdayIso: win.yesterdayIso,
    equipment: {
      hasJournal: Boolean(rawJournal && Array.isArray(rawJournal.entries) && rawJournal.entries.length > 0),
      recentShifts,
      missingRecentShifts,
      last24hSoldM3: Math.round(last24hSoldM3 * 100) / 100,
      last24hVehicles,
      last24hImbalanceM3: Math.round(last24hImbalanceM3 * 100) / 100,
      last24hAvgUre,
      monthSoldM3: Math.round(monthSoldM3 * 100) / 100,
      monthImbalanceM3: Math.round(monthImbalanceM3 * 100) / 100,
      monthImbalanceSignal,
    },
    cards: cardsBlock,
    maintenance: maintenanceBlock,
    density: densityBlock,
    downtimes: downtimesBlock,
    cashier: cashierBlock,
    telegram: {
      configured: Boolean(tgCfg),
      enabled: cardsState.telegramDigestEnabled,
      lastSentAt: cardsState.lastTelegramSentAt,
    },
    scheduler: {
      schedule: cardsState.shelfSync.schedule,
      lastServerSyncAt: cardsState.lastServerSyncAt,
      lastServerSyncError: cardsState.lastServerSyncError,
    },
  };
}

export function formatTelegramDigestText(digest: StationShiftDigest): string {
  const lines: string[] = [];
  lines.push(`АГНКС «Лимон» — Сводка за смену (${isoToRuDate(digest.serverTodayIso)})`);
  lines.push('');

  if (digest.equipment.hasJournal) {
    const latest = digest.equipment.recentShifts[0];
    lines.push('ОБОРУДОВАНИЕ (последние 2 смены):');
    lines.push(`• Реализовано: ${formatRuNum(digest.equipment.last24hSoldM3, 1)} м³ (${digest.equipment.last24hVehicles} авто)`);
    lines.push(`• УРЭ: ${formatRuNum(digest.equipment.last24hAvgUre, 3)} кВт·ч/м³`);
    lines.push(
      `• Расбаланс (мес.): ${formatRuNum(Math.round(digest.equipment.monthImbalanceM3), 0)} м³ (${digest.equipment.monthImbalanceSignal === 'green' ? 'НОРМА' : 'ВНИМАНИЕ'})`
    );
    if (latest) {
      lines.push(
        `• Крайняя смена: ${latest.dateRu} (${latest.shiftLabel}) — ${latest.status === 'filled' ? 'заполнена' : latest.status === 'partial' ? 'частично' : 'пустая'}, ${formatRuNum(latest.soldTotalM3, 1)} м³, расб. ${formatRuPercent(latest.imbalancePct)}`
      );
    }
    if (digest.equipment.missingRecentShifts.length > 0) {
      lines.push(`! Не заполнены смены: ${digest.equipment.missingRecentShifts.join(', ')}`);
    }
  } else {
    lines.push('ОБОРУДОВАНИЕ: журнал показателей ещё не заполнен.');
  }

  lines.push('');
  if (digest.cards.hasReport) {
    lines.push('ДИСКОНТНЫЕ КАРТЫ:');
    lines.push(`• Проведений: ${digest.cards.totalReceipts}, скидка: ${Math.round(digest.cards.totalDiscount)} ₽`);
    lines.push(
      `• Быстрые повторы: ${digest.cards.rapidRepeatEventsCount} | Нал. ~5%: ${digest.cards.cashExactDiscountCount} | Карт риска: ${digest.cards.highRiskCardsCount}`
    );
    if (digest.cards.topFlaggedCards.length > 0) {
      lines.push('• Топ подозрительных карт:');
      for (const c of digest.cards.topFlaggedCards.slice(0, 3)) {
        lines.push(
          `  - ${c.cardNumber} (${c.totalSwipes} раз, ${c.topFillerName || 'без табеля'}): ${c.reasonSummary}`
        );
      }
    } else {
      lines.push('• Критичных аномалий не выявлено.');
    }
  } else {
    lines.push('ДИСКОНТНЫЕ КАРТЫ: отчёт Shelf ещё не загружен.');
  }

  return lines.join('\n').slice(0, 3900);
}

export async function sendTelegramDigestNow(
  rootDir: string,
  cardsStore: CardsAuditStore
): Promise<{ ok: boolean; error?: string }> {
  const cfg = getTelegramConfig();
  if (!cfg) {
    return {
      ok: false,
      error: 'Telegram не настроен. Укажите TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID в файле .env.',
    };
  }

  const digest = buildShiftDigest(rootDir, cardsStore);
  const text = formatTelegramDigestText(digest);
  const endpoint = new URL(`/bot${cfg.token}/sendMessage`, TELEGRAM_API_ORIGIN);
  if (endpoint.origin !== TELEGRAM_API_ORIGIN) {
    return { ok: false, error: 'Недопустимый адрес Telegram API.' };
  }

  try {
    const res = await fetch(endpoint.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: cfg.chatId,
        text,
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { description?: string };
      return {
        ok: false,
        error: errBody.description
          ? `Telegram API: ${errBody.description}`
          : `Ошибка Telegram API (HTTP ${res.status})`,
      };
    }
    cardsStore.save({ lastTelegramSentAt: new Date().toISOString() });
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Не удалось подключиться к api.telegram.org.',
    };
  }
}

export async function runServerShelfCardsSync(
  cardsStore: CardsAuditStore,
  activityLog: ActivityLogStore,
  sourceLabel: 'auto' | 'manual' = 'auto'
): Promise<{ ok: boolean; fileName?: string; receiptsCount?: number; error?: string }> {
  if (!getShelfCredentials()) {
    return { ok: false, error: 'Учётные данные Shelf не настроены в .env.' };
  }

  const state = cardsStore.load();
  const range = resolveShelfSyncRangeServer(state.shelfSync);

  try {
    const baseUrl = getValidatedShelfBaseUrl();
    const params = validateShelfReportRequest(
      {
        dateBegin: range.dateBegin,
        timeBegin: range.timeBegin,
        dateEnd: range.dateEnd,
        timeEnd: range.timeEnd,
        product: '-1',
        document: '-1',
        payment: '-1',
      },
      'ReportDocumentDiscard'
    );
    const { buffer, fileName } = await fetchShelfReportCsv(baseUrl, params, true);
    const arrayBuffer = buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength
    ) as ArrayBuffer;
    const dataset = parseShelfCsvArrayBuffer(arrayBuffer, fileName);
    cardsStore.upsertReport(dataset);

    activityLog.append({
      userId: 'system_scheduler',
      username: 'system',
      displayName: sourceLabel === 'auto' ? 'Планировщик сервера' : 'Серверная синхронизация',
      role: 'system',
      module: 'cards',
      action: 'shelf_cards_auto_sync',
      summary: `Фоновая выгрузка карт из Shelf (${range.dateBegin}–${range.dateEnd}, ${dataset.receipts.length} чеков)`,
      details: `Файл: ${fileName}`,
    });

    return { ok: true, fileName, receiptsCount: dataset.receipts.length };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Ошибка фоновой выгрузки Shelf.';
    cardsStore.save({ lastServerSyncError: msg });
    return { ok: false, error: msg };
  }
}

export function startStationBackgroundScheduler(
  rootDir: string,
  cardsStore: CardsAuditStore,
  activityLog: ActivityLogStore,
  skuStore?: SkuTelemetryStore
): () => void {
  let syncInProgress = false;
  let skuPollInProgress = false;
  let lastShiftSyncSlot = '';
  let lastIntervalSyncMs = 0;
  let lastSkuPollMs = 0;

  const tick = async () => {
    const now = new Date();
    const todayIso = toLocalIsoDate(now);
    const h = now.getHours();
    const m = now.getMinutes();

    // 1. Background Shelf Discount-Cards Auto-Sync
    const state = cardsStore.load();
    const schedule = state.shelfSync.schedule;
    if (!syncInProgress && schedule !== 'off' && getShelfCredentials()) {
      let shouldSync = false;
      let shiftSlot = '';

      if (schedule === '15m') {
        shouldSync = Date.now() - lastIntervalSyncMs >= 15 * 60_000;
      } else if (schedule === '60m') {
        shouldSync = Date.now() - lastIntervalSyncMs >= 60 * 60_000;
      } else if (schedule === 'shift') {
        // Trigger right after shift change: 08:05..08:12 and 20:05..20:12
        if ((h === 8 || h === 20) && m >= 5 && m <= 12) {
          shiftSlot = `${todayIso}_${h}`;
          shouldSync = shiftSlot !== lastShiftSyncSlot;
        }
      }

      if (shouldSync) {
        syncInProgress = true;
        if (shiftSlot) lastShiftSyncSlot = shiftSlot;
        lastIntervalSyncMs = Date.now();
        try {
          await runServerShelfCardsSync(cardsStore, activityLog, 'auto');
        } finally {
          syncInProgress = false;
        }
      }
    }

    // 2. Scheduled Telegram Shift Digest at 08:15 and 20:15 (after Shelf auto-sync)
    const tgCfg = getTelegramConfig();
    if (tgCfg && state.telegramDigestEnabled) {
      if ((h === 8 || h === 20) && m >= 15 && m <= 22) {
        const tgSlot = `${todayIso}_${h}`;
        if (state.lastTelegramSlot !== tgSlot) {
          cardsStore.save({ lastTelegramSlot: tgSlot });
          const res = await sendTelegramDigestNow(rootDir, cardsStore);
          if (res.ok) {
            activityLog.append({
              userId: 'system_scheduler',
              username: 'system',
              displayName: 'Планировщик сервера',
              role: 'system',
              module: 'system',
              action: 'telegram_digest_sent',
              summary: `Отправлена плановая сводка смены в Telegram (${h}:15)`,
            });
          }
        }
      }
    }

    // 3. Optional background SKU Compressor Polling (TCP :1966)
    if (skuStore && !skuPollInProgress) {
      try {
        const journal = readEquipmentJournalFromDisk(rootDir);
        const settingsObj =
          journal?.settings && typeof journal.settings === 'object'
            ? (journal.settings as Record<string, unknown>)
            : {};
        const skuCfg = normalizeSkuConfigServer(settingsObj.skuConfig);
        if (skuCfg.enabled && skuCfg.autoPollEnabled) {
          const intervalMs = Math.max(1, skuCfg.autoPollIntervalMin) * 60_000;
          if (Date.now() - lastSkuPollMs >= intervalMs) {
            skuPollInProgress = true;
            lastSkuPollMs = Date.now();
            try {
              const { results } = await pollConfiguredSkuUnits(skuCfg);
              skuStore.recordSnapshots(results, { markPoll: true });
            } finally {
              skuPollInProgress = false;
            }
          }
        }
      } catch {
        skuPollInProgress = false;
      }
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, 60_000);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return () => clearInterval(timer);
}
