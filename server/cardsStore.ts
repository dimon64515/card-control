import fs from 'node:fs';
import path from 'node:path';
import type {
  AuditRules,
  CardProfile,
  ReportDataset,
  ShelfSyncSettings,
} from '../src/types/audit.ts';

const MAX_CARDS_JSON_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_STORED_REPORTS = 12;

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

function localIsoDate(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const SERVER_DEFAULT_RULES: AuditRules = {
  dayStartTime: '08:00',
  nightStartTime: '20:00',
  maxSwipesPerShift: 3,
  maxSwipesPerDay: 4,
  minIntervalMinutes: 15,
  cashChangeToleranceRub: 1.0,
  enableCashDiscountRule: true,
  cashRuleOnlyRepeatedCards: true,
  minSwipesForConcentration: 4,
  operatorConcentrationPct: 75,
  fillerDeviationPct: 140,
  deepNightStartHour: 0,
  deepNightEndHour: 6,
  minDeepNightSwipes: 2,
};

export function createDefaultShelfSync(): ShelfSyncSettings {
  return {
    schedule: 'shift',
    preset: '7d',
    customDateBegin: localIsoDate(-6),
    customTimeBegin: '00:00',
    customDateEnd: localIsoDate(0),
    customTimeEnd: '23:59',
    autoReloadTimesheet: true,
    lastSyncedAt: null,
  };
}

export function createDefaultCardsState(): CardsAuditServerState {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    rules: { ...SERVER_DEFAULT_RULES },
    cardProfiles: {},
    shelfSync: createDefaultShelfSync(),
    activeReportId: null,
    reports: [],
    telegramDigestEnabled: true,
    lastServerSyncAt: null,
    lastServerSyncError: null,
    lastTelegramSentAt: null,
    lastTelegramSlot: null,
  };
}

export class CardsAuditStore {
  private readonly dataDir: string;
  private readonly filePath: string;

  constructor(rootDir: string) {
    this.dataDir = path.join(rootDir, 'data');
    this.filePath = path.join(this.dataDir, 'cards-audit.json');
  }

  exists(): boolean {
    return fs.existsSync(this.filePath);
  }

  load(): CardsAuditServerState {
    const defaults = createDefaultCardsState();
    if (!fs.existsSync(this.filePath)) {
      return defaults;
    }
    try {
      const stat = fs.statSync(this.filePath);
      if (!stat.isFile() || stat.size > MAX_CARDS_JSON_BYTES) {
        return defaults;
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Partial<CardsAuditServerState>;
      const reports = Array.isArray(raw.reports) ? raw.reports.slice(0, MAX_STORED_REPORTS) : [];
      const activeReportId =
        typeof raw.activeReportId === 'string' && reports.some((r) => r.id === raw.activeReportId)
          ? raw.activeReportId
          : reports[0]?.id ?? null;

      return {
        version: typeof raw.version === 'number' ? raw.version : 1,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : defaults.updatedAt,
        rules: { ...SERVER_DEFAULT_RULES, ...(raw.rules || {}) },
        cardProfiles:
          raw.cardProfiles && typeof raw.cardProfiles === 'object' && !Array.isArray(raw.cardProfiles)
            ? raw.cardProfiles
            : {},
        shelfSync: { ...createDefaultShelfSync(), ...(raw.shelfSync || {}) },
        activeReportId,
        reports,
        telegramDigestEnabled:
          typeof raw.telegramDigestEnabled === 'boolean' ? raw.telegramDigestEnabled : true,
        lastServerSyncAt: typeof raw.lastServerSyncAt === 'string' ? raw.lastServerSyncAt : null,
        lastServerSyncError:
          typeof raw.lastServerSyncError === 'string' ? raw.lastServerSyncError : null,
        lastTelegramSentAt:
          typeof raw.lastTelegramSentAt === 'string' ? raw.lastTelegramSentAt : null,
        lastTelegramSlot: typeof raw.lastTelegramSlot === 'string' ? raw.lastTelegramSlot : null,
      };
    } catch {
      return defaults;
    }
  }

  save(patch: Partial<CardsAuditServerState>): CardsAuditServerState {
    const current = this.load();
    const nextReports = Array.isArray(patch.reports)
      ? patch.reports.slice(0, MAX_STORED_REPORTS)
      : current.reports;

    let nextActiveId =
      patch.activeReportId !== undefined ? patch.activeReportId : current.activeReportId;
    if (nextActiveId && !nextReports.some((r) => r.id === nextActiveId)) {
      nextActiveId = nextReports[0]?.id ?? null;
    }

    const next: CardsAuditServerState = {
      ...current,
      ...patch,
      rules: patch.rules ? { ...SERVER_DEFAULT_RULES, ...patch.rules } : current.rules,
      cardProfiles: patch.cardProfiles !== undefined ? patch.cardProfiles : current.cardProfiles,
      shelfSync: patch.shelfSync
        ? { ...createDefaultShelfSync(), ...current.shelfSync, ...patch.shelfSync }
        : current.shelfSync,
      reports: nextReports,
      activeReportId: nextActiveId,
      updatedAt: new Date().toISOString(),
    };

    const serialized = JSON.stringify(next);
    if (Buffer.byteLength(serialized, 'utf-8') > MAX_CARDS_JSON_BYTES) {
      throw new Error('Размер хранилища отчётов по картам превышает 25 МБ.');
    }

    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, serialized, 'utf-8');
    fs.renameSync(tmpPath, this.filePath);
    return next;
  }

  upsertReport(report: ReportDataset): CardsAuditServerState {
    const current = this.load();
    const withoutDup = current.reports.filter(
      (r) =>
        r.id !== report.id &&
        !(
          r.fileName === report.fileName &&
          r.metadata.periodRaw === report.metadata.periodRaw &&
          r.receipts.length === report.receipts.length
        )
    );
    const reports = [report, ...withoutDup].slice(0, MAX_STORED_REPORTS);
    return this.save({
      reports,
      activeReportId: report.id,
      shelfSync: {
        ...current.shelfSync,
        lastSyncedAt: new Date().toISOString(),
      },
      lastServerSyncAt: new Date().toISOString(),
      lastServerSyncError: null,
    });
  }
}
