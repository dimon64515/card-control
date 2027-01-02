import { AuditRules, CardProfile, ReportDataset, ShelfSyncSettings } from '../types/audit';
import { authFetch } from './authClient';

export interface CardsAuditServerState {
  version: number;
  updatedAt: string;
  rules: AuditRules;
  cardProfiles: Record<string, CardProfile>;
  shelfSync: ShelfSyncSettings;
  activeReportId: string | null;
  reports: ReportDataset[];
  telegramDigestEnabled: boolean;
  lastServerSyncAt: string | null;
  lastServerSyncError: string | null;
  lastTelegramSentAt: string | null;
  lastTelegramSlot: string | null;
}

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
  maintenance?: {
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
  density?: {
    currentDispenserDensity: number;
    measurementsCount: number;
    latestDateRu: string | null;
    latestRealDensity: number | null;
    latestRecommendedDensity: number | null;
    latestLossPct: number | null;
    trafficLight: 'green' | 'yellow' | 'red' | 'neutral';
  };
  downtimes?: {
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
  cashier?: {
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

export async function loadCardsStateFromServer(): Promise<{
  exists: boolean;
  state: CardsAuditServerState;
  telegramConfigured: boolean;
}> {
  const res = await authFetch('/api/cards/state', { cache: 'no-store' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.state) {
    throw new Error(json.error || 'Не удалось загрузить серверное состояние контроля карт.');
  }
  return {
    exists: Boolean(json.exists),
    state: json.state as CardsAuditServerState,
    telegramConfigured: Boolean(json.telegramConfigured),
  };
}

export async function saveCardsStateToServer(
  patch: Partial<{
    rules: AuditRules;
    cardProfiles: Record<string, CardProfile>;
    shelfSync: ShelfSyncSettings;
    reports: ReportDataset[];
    activeReportId: string | null;
    telegramDigestEnabled: boolean;
  }>
): Promise<{ updatedAt: string }> {
  const res = await authFetch('/api/cards/state', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.error || 'Не удалось сохранить состояние контроля карт на сервер.');
  }
  return { updatedAt: String(json.updatedAt || new Date().toISOString()) };
}

export async function triggerServerCardsSync(): Promise<{
  state: CardsAuditServerState;
  fileName?: string;
  receiptsCount?: number;
}> {
  const res = await authFetch('/api/cards/sync-now', { method: 'POST' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.state) {
    throw new Error(json.error || 'Не удалось выполнить серверную выгрузку из Shelf.');
  }
  return {
    state: json.state as CardsAuditServerState,
    fileName: typeof json.fileName === 'string' ? json.fileName : undefined,
    receiptsCount: typeof json.receiptsCount === 'number' ? json.receiptsCount : undefined,
  };
}

export async function fetchStationDigest(): Promise<StationShiftDigest> {
  const res = await authFetch('/api/digest', { cache: 'no-store' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.digest) {
    throw new Error(json.error || 'Не удалось загрузить сводку за смену.');
  }
  return json.digest as StationShiftDigest;
}

export async function sendTelegramDigestTest(): Promise<{ sentAt: string }> {
  const res = await authFetch('/api/digest/telegram-test', { method: 'POST' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.error || 'Не удалось отправить сводку в Telegram.');
  }
  return { sentAt: String(json.sentAt || new Date().toISOString()) };
}
