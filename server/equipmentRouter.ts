import express from 'express';
import type { Request, Response, Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  decodeShelfTextBuffer,
  fetchShelfReportCsv,
  fetchShelfReportPageHtml,
  getActiveShelfSessionCookie,
  getShelfCredentials,
  getValidatedShelfBaseUrl,
  isSameOriginOrFetchHeader,
  validateShelfReportRequest,
} from './shelfSession.ts';
import { AuthStore } from './authStore.ts';
import { ActivityLogStore } from './activityLog.ts';
import {
  AuthenticatedRequest,
  createAuthMiddleware,
  getClientIp,
} from './authRouter.ts';

const MAX_JOURNAL_JSON_BYTES = 20 * 1024 * 1024; // 20 MB (~25+ years of shifts)
const BACKUP_FILE_RE =
  /^equipment-journal_(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})_(auto|manual|pre-restore|pre-import)\.json$/;

interface SelectOption {
  value: string;
  label: string;
}

interface BackupConfig {
  enabled: boolean;
  minIntervalMinutes: number;
  maxBackups: number;
}

type BackupReason = 'auto' | 'manual' | 'pre-restore' | 'pre-import';

export interface BackupListItem {
  fileName: string;
  createdAt: string;
  sizeBytes: number;
  shiftCount: number | null;
  reason: BackupReason;
}

interface RawShiftEntry {
  id: string;
  isoDate: string;
  shiftKind: string;
  machinist?: string;
  filler?: string;
  ku1ReadingMin?: number | null;
  ku2ReadingMin?: number | null;
  ku3ReadingMin?: number | null;
  elecReading?: number | null;
  vehiclesCount?: number | null;
  soldCashM3?: number | null;
  soldBankM3?: number | null;
  soldFuelCardM3?: number | null;
  soldStatementM3?: number | null;
  uzgDirectM3?: number | null;
  realizationSource?: string;
  realizationSyncedAt?: string;
}

const TRACKED_SHIFT_FIELDS: { key: keyof RawShiftEntry; label: string; isMeter?: boolean }[] = [
  { key: 'machinist', label: 'Машинист' },
  { key: 'filler', label: 'Наполнитель' },
  { key: 'ku1ReadingMin', label: 'КУ1', isMeter: true },
  { key: 'ku2ReadingMin', label: 'КУ2', isMeter: true },
  { key: 'ku3ReadingMin', label: 'КУ3', isMeter: true },
  { key: 'elecReading', label: 'Эл.эн.' },
  { key: 'vehiclesCount', label: 'Авто' },
  { key: 'soldCashM3', label: 'Наличка м³' },
  { key: 'soldBankM3', label: 'Банк м³' },
  { key: 'soldFuelCardM3', label: 'Топливная м³' },
  { key: 'soldStatementM3', label: 'Ведомость м³' },
  { key: 'uzgDirectM3', label: 'УЗГ м³' },
];

export interface OperatorEditWindow {
  todayIso: string;
  yesterdayIso: string;
  tomorrowIso: string;
  allowPrevNight: boolean;
  prevNightUntilHour: number;
  serverHour: number;
}

const PREV_NIGHT_UNTIL_HOUR = 10;

function formatLocalIsoDate(d: Date): string {
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function getServerTodayIso(): string {
  return formatLocalIsoDate(new Date());
}

export function getOperatorEditWindow(now = new Date()): OperatorEditWindow {
  const todayIso = formatLocalIsoDate(now);
  const yest = new Date(now);
  yest.setDate(yest.getDate() - 1);
  const yesterdayIso = formatLocalIsoDate(yest);
  const tom = new Date(now);
  tom.setDate(tom.getDate() + 1);
  const tomorrowIso = formatLocalIsoDate(tom);
  const serverHour = now.getHours();
  return {
    todayIso,
    yesterdayIso,
    tomorrowIso,
    allowPrevNight: serverHour < PREV_NIGHT_UNTIL_HOUR,
    prevNightUntilHour: PREV_NIGHT_UNTIL_HOUR,
    serverHour,
  };
}

export function isShiftEditableByOperator(
  isoDate: string,
  shiftKind: string,
  win: OperatorEditWindow
): boolean {
  if (isoDate === win.todayIso) return true;
  if (win.allowPrevNight && isoDate === win.yesterdayIso && shiftKind === 'night') return true;
  return false;
}

const MAX_AUTO_GAP_DAYS = 366;

const RAW_SHIFT_ORDER: Record<string, number> = {
  '00:00 - 08:00': 0,
  day: 1,
  night: 2,
};

function addDaysIsoServer(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function hasShiftEntryDataServer(entry: RawShiftEntry): boolean {
  return (
    (typeof entry.machinist === 'string' && entry.machinist.trim().length > 0) ||
    (typeof entry.filler === 'string' && entry.filler.trim().length > 0) ||
    (entry.ku1ReadingMin !== null && entry.ku1ReadingMin !== undefined) ||
    (entry.ku2ReadingMin !== null && entry.ku2ReadingMin !== undefined) ||
    (entry.ku3ReadingMin !== null && entry.ku3ReadingMin !== undefined) ||
    (entry.elecReading !== null && entry.elecReading !== undefined) ||
    (entry.vehiclesCount !== null && entry.vehiclesCount !== undefined) ||
    (entry.soldCashM3 !== null && entry.soldCashM3 !== undefined) ||
    (entry.soldBankM3 !== null && entry.soldBankM3 !== undefined) ||
    (entry.soldFuelCardM3 !== null && entry.soldFuelCardM3 !== undefined) ||
    (entry.soldStatementM3 !== null && entry.soldStatementM3 !== undefined) ||
    (entry.uzgDirectM3 !== null && entry.uzgDirectM3 !== undefined)
  );
}

function createEmptyDayShiftsServer(isoDate: string): RawShiftEntry[] {
  const kinds: string[] = isoDate.endsWith('-01')
    ? ['00:00 - 08:00', 'day', 'night']
    : ['day', 'night'];
  return kinds.map((k) => ({
    id: `${isoDate}_${k === '00:00 - 08:00' ? '00-08' : k}`,
    isoDate,
    shiftKind: k,
    machinist: '',
    filler: '',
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

function sortRawEntriesServer(entries: RawShiftEntry[]): RawShiftEntry[] {
  return [...entries].sort((a, b) => {
    if (a.isoDate !== b.isoDate) return a.isoDate.localeCompare(b.isoDate);
    return (RAW_SHIFT_ORDER[a.shiftKind] ?? 9) - (RAW_SHIFT_ORDER[b.shiftKind] ?? 9);
  });
}

function getMaxIsoDateServer(entries: RawShiftEntry[]): string {
  let maxIso = '';
  for (const e of entries) {
    if (e && typeof e.isoDate === 'string' && (!maxIso || e.isoDate > maxIso)) {
      maxIso = e.isoDate;
    }
  }
  return maxIso;
}

function fillMissingDaysBeforeServer(entries: RawShiftEntry[], targetIso: string): void {
  const prevMaxIso = getMaxIsoDateServer(entries);
  if (!prevMaxIso || prevMaxIso >= targetIso) return;
  const existingDates = new Set(entries.map((e) => e.isoDate));
  let cursor = addDaysIsoServer(prevMaxIso, 1);
  let guard = 0;
  while (cursor < targetIso && guard < MAX_AUTO_GAP_DAYS) {
    if (!existingDates.has(cursor)) {
      entries.push(...createEmptyDayShiftsServer(cursor));
      existingDates.add(cursor);
    }
    cursor = addDaysIsoServer(cursor, 1);
    guard += 1;
  }
}

function getExternalBackupDir(): string | null {
  const raw = (process.env.EXTERNAL_BACKUP_DIR || '').trim();
  if (!raw) return null;
  return path.resolve(raw);
}

export function readEquipmentJournalFromDisk(rootDir: string): Record<string, unknown> | null {
  const journalFilePath = path.join(rootDir, 'data', 'equipment-journal.json');
  if (!fs.existsSync(journalFilePath)) return null;
  try {
    const stat = fs.statSync(journalFilePath);
    if (!stat.isFile() || stat.size > MAX_JOURNAL_JSON_BYTES) return null;
    return JSON.parse(fs.readFileSync(journalFilePath, 'utf-8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function isoToRu(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

function shiftLabelRu(kind: string): string {
  if (kind === 'day') return 'день';
  if (kind === 'night') return 'ночь';
  return kind;
}

function formatMeterValue(val: unknown): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
  const h = Math.floor(val / 60);
  const m = Math.abs(Math.round(val % 60));
  return `${h}:${String(m).padStart(2, '0')}`;
}

function formatFieldVal(val: unknown, isMeter?: boolean): string {
  if (val === null || val === undefined || val === '') return '—';
  if (isMeter) return formatMeterValue(val);
  return String(val);
}

function normalizeEntryComparable(e: RawShiftEntry): string {
  return JSON.stringify({
    id: e.id,
    isoDate: e.isoDate,
    shiftKind: e.shiftKind,
    machinist: e.machinist ?? '',
    filler: e.filler ?? '',
    ku1ReadingMin: e.ku1ReadingMin ?? null,
    ku2ReadingMin: e.ku2ReadingMin ?? null,
    ku3ReadingMin: e.ku3ReadingMin ?? null,
    elecReading: e.elecReading ?? null,
    vehiclesCount: e.vehiclesCount ?? null,
    soldCashM3: e.soldCashM3 ?? null,
    soldBankM3: e.soldBankM3 ?? null,
    soldFuelCardM3: e.soldFuelCardM3 ?? null,
    soldStatementM3: e.soldStatementM3 ?? null,
    uzgDirectM3: e.uzgDirectM3 ?? null,
  });
}

function normalizeLegacyShelfConfigServer(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const cfg = { ...(raw as Record<string, unknown>) };
  const wasLegacyReport = cfg.reportCode === 'ReportSale' || cfg.reportCode === '';
  if (wasLegacyReport) {
    cfg.reportCode = 'ReportSaleReturn';
    cfg.reportLabel = 'Реализация товара (ReportSaleReturn)';
  }
  if (!cfg.productCode) {
    cfg.productCode = '-1';
  }
  if (cfg.paymentMapping && typeof cfg.paymentMapping === 'object' && !Array.isArray(cfg.paymentMapping)) {
    const pm = { ...(cfg.paymentMapping as Record<string, unknown>) };
    if (Array.isArray(pm.bank)) {
      const bankList = pm.bank.filter((v): v is string => typeof v === 'string');
      if (bankList.includes('б/н') || bankList.includes('карт')) {
        const cleaned = bankList.filter((kw) => kw !== 'б/н' && kw !== 'карт');
        if (!cleaned.includes('б/н карта')) cleaned.unshift('б/н карта');
        pm.bank = cleaned;
      }
    }
    if (Array.isArray(pm.fuelCard)) {
      const fcList = pm.fuelCard.filter((v): v is string => typeof v === 'string');
      if (!fcList.includes('топ.карт') && !fcList.includes('б/н топ.карта')) {
        pm.fuelCard = ['б/н топ.карта', 'топ.карт', ...fcList];
      }
    }
    cfg.paymentMapping = pm;
  }
  return cfg;
}

function coreSettingsComparable(settings: unknown): string {
  if (!settings || typeof settings !== 'object') return '{}';
  const s = settings as Record<string, unknown>;
  return JSON.stringify({
    elecMultiplier: s.elecMultiplier,
    dailyColNMode: s.dailyColNMode,
    imbalanceGreenMaxM3: s.imbalanceGreenMaxM3,
    shelfConfig: normalizeLegacyShelfConfigServer(s.shelfConfig),
    backupConfig: s.backupConfig,
  });
}

function formatOperatorWindowRu(win: OperatorEditWindow): string {
  if (win.allowPrevNight) {
    return `${isoToRu(win.todayIso)} и ночную смену ${isoToRu(win.yesterdayIso)} (до ${win.prevNightUntilHour}:00)`;
  }
  return isoToRu(win.todayIso);
}

function validateOperatorJournalMutation(
  existingDoc: Record<string, unknown> | null,
  incomingDoc: Record<string, unknown>,
  win: OperatorEditWindow
): string | null {
  const existingEntries = Array.isArray(existingDoc?.entries)
    ? (existingDoc.entries as RawShiftEntry[])
    : [];
  const incomingEntries = Array.isArray(incomingDoc.entries)
    ? (incomingDoc.entries as RawShiftEntry[])
    : [];

  if (existingDoc) {
    if (
      coreSettingsComparable(existingDoc.settings) !==
      coreSettingsComparable(incomingDoc.settings)
    ) {
      return 'Оператор не может изменять служебные настройки журнала.';
    }
    if (
      JSON.stringify(existingDoc.baseline ?? null) !==
      JSON.stringify(incomingDoc.baseline ?? null)
    ) {
      return 'Оператор не может изменять базовые остатки журнала.';
    }
  }

  const existingById = new Map<string, RawShiftEntry>();
  for (const e of existingEntries) {
    if (e && typeof e.id === 'string') existingById.set(e.id, e);
  }
  const incomingById = new Map<string, RawShiftEntry>();
  for (const e of incomingEntries) {
    if (e && typeof e.id === 'string') incomingById.set(e.id, e);
  }

  // Verify no existing entry was deleted, and only allowed window entries were modified
  for (const [id, oldEntry] of existingById.entries()) {
    const newEntry = incomingById.get(id);
    if (!newEntry) {
      return `Оператор не может удалять смены из журнала (${isoToRu(oldEntry.isoDate)}).`;
    }
    if (!isShiftEditableByOperator(oldEntry.isoDate, oldEntry.shiftKind, win)) {
      if (normalizeEntryComparable(oldEntry) !== normalizeEntryComparable(newEntry)) {
        return `Оператор может редактировать только ${formatOperatorWindowRu(win)}. Изменение за ${isoToRu(oldEntry.isoDate)} (${shiftLabelRu(oldEntry.shiftKind)}) запрещено.`;
      }
    }
  }

  // Verify no new entry outside allowed window was added, except strictly empty
  // gap-filler days between previous max date and today, or an empty trailing tomorrow row.
  const prevMaxIso = getMaxIsoDateServer(existingEntries);
  for (const [id, newEntry] of incomingById.entries()) {
    if (!existingById.has(id) && !isShiftEditableByOperator(newEntry.isoDate, newEntry.shiftKind, win)) {
      const isEmptyPlaceholder = !hasShiftEntryDataServer(newEntry);
      const isGapFillUpToToday =
        isEmptyPlaceholder &&
        prevMaxIso !== '' &&
        newEntry.isoDate > prevMaxIso &&
        newEntry.isoDate <= win.todayIso;
      const isAutoTrailingTomorrow =
        isEmptyPlaceholder && newEntry.isoDate === win.tomorrowIso;
      if (!isGapFillUpToToday && !isAutoTrailingTomorrow) {
        return `Оператор может добавлять или редактировать только смены за ${formatOperatorWindowRu(win)}.`;
      }
    }
  }

  return null;
}

function summarizeJournalDiff(
  existingDoc: Record<string, unknown> | null,
  incomingDoc: Record<string, unknown>,
  isPreImport: boolean
): { action: string; summary: string; details?: string } | null {
  const oldEntries = Array.isArray(existingDoc?.entries)
    ? (existingDoc.entries as RawShiftEntry[])
    : [];
  const newEntries = Array.isArray(incomingDoc.entries)
    ? (incomingDoc.entries as RawShiftEntry[])
    : [];

  if (isPreImport) {
    const label =
      typeof incomingDoc.sourceLabel === 'string' ? incomingDoc.sourceLabel : 'Excel/CSV';
    return {
      action: 'journal_import',
      summary: `Импорт журнала показателей из «${label}» (${newEntries.length} смен)`,
      details: `Было смен: ${oldEntries.length} → Стало смен: ${newEntries.length}`,
    };
  }

  if (oldEntries.length > 0 && newEntries.length === 0) {
    return {
      action: 'journal_clear',
      summary: `Полная очистка журнала показателей (удалено ${oldEntries.length} смен)`,
    };
  }

  const oldMap = new Map<string, RawShiftEntry>();
  for (const e of oldEntries) oldMap.set(e.id, e);
  const newMap = new Map<string, RawShiftEntry>();
  for (const e of newEntries) newMap.set(e.id, e);

  const addedDates = new Set<string>();
  const removedDates = new Set<string>();
  const fieldChanges: string[] = [];

  for (const [id, ne] of newMap.entries()) {
    if (!oldMap.has(id)) {
      addedDates.add(ne.isoDate);
    }
  }
  for (const [id, oe] of oldMap.entries()) {
    if (!newMap.has(id)) {
      removedDates.add(oe.isoDate);
    }
  }

  for (const [id, ne] of newMap.entries()) {
    const oe = oldMap.get(id);
    if (!oe) continue;
    const diffs: string[] = [];
    for (const f of TRACKED_SHIFT_FIELDS) {
      const a = oe[f.key] ?? null;
      const b = ne[f.key] ?? null;
      if (a !== b) {
        diffs.push(
          `${f.label}: ${formatFieldVal(a, f.isMeter)} → ${formatFieldVal(b, f.isMeter)}`
        );
      }
    }
    if (diffs.length > 0) {
      fieldChanges.push(`${isoToRu(ne.isoDate)} (${shiftLabelRu(ne.shiftKind)}): ${diffs.join(', ')}`);
    }
  }

  const settingsChanged =
    existingDoc &&
    JSON.stringify(existingDoc.settings ?? null) !== JSON.stringify(incomingDoc.settings ?? null);

  if (removedDates.size > 0 && addedDates.size === 0 && fieldChanges.length === 0) {
    const datesStr = Array.from(removedDates).sort().map(isoToRu).join(', ');
    return {
      action: 'journal_delete_day',
      summary: `Удалены сутки из журнала показателей: ${datesStr}`,
    };
  }

  if (addedDates.size > 0 && removedDates.size === 0 && fieldChanges.length === 0) {
    const datesStr = Array.from(addedDates).sort().map(isoToRu).join(', ');
    return {
      action: 'journal_add_day',
      summary: `Добавлены сутки в журнал показателей: ${datesStr}`,
    };
  }

  if (fieldChanges.length > 0) {
    const first = fieldChanges[0];
    const summary =
      fieldChanges.length === 1
        ? `Изменены показатели — ${first}`
        : `Изменены показатели по ${fieldChanges.length} сменам`;
    return {
      action: 'journal_edit',
      summary: summary.slice(0, 480),
      details: fieldChanges.slice(0, 15).join('\n'),
    };
  }

  if (settingsChanged) {
    return {
      action: 'journal_settings',
      summary: 'Изменены служебные параметры или справочники персонала журнала оборудования',
    };
  }

  if (addedDates.size > 0 || removedDates.size > 0) {
    return {
      action: 'journal_update',
      summary: `Обновлён журнал показателей (добавлено дат: ${addedDates.size}, удалено дат: ${removedDates.size})`,
    };
  }

  return null;
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseSelectOptions(html: string, fieldName: string): SelectOption[] {
  const selectRe = new RegExp(
    `<select[^>]*\\bname=["']${fieldName}["'][^>]*>([\\s\\S]*?)<\\/select>`,
    'i'
  );
  const selectMatch = selectRe.exec(html);
  if (!selectMatch) return [];

  const body = selectMatch[1];
  const optionRe = /<option[^>]*\bvalue=["']([^"']*)["'][^>]*>([\s\S]*?)<\/option>/gi;
  const options: SelectOption[] = [];
  const seen = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = optionRe.exec(body)) !== null) {
    const value = decodeHtmlEntities(m[1]);
    const label = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, ' '));
    if (!value || (fieldName === 'report' && value === 'no') || seen.has(value)) continue;
    seen.add(value);
    options.push({ value, label: label || value });
  }
  return options;
}

function isValidJournalPayload(body: unknown): body is Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const obj = body as Record<string, unknown>;
  if (!Array.isArray(obj.entries)) return false;
  if (!obj.settings || typeof obj.settings !== 'object') return false;
  if (obj.entries.length > 100_000) return false;
  return true;
}

function extractBackupConfig(body: Record<string, unknown>): BackupConfig {
  const settings = body.settings as Record<string, unknown> | undefined;
  const raw = settings?.backupConfig as Record<string, unknown> | undefined;
  const enabled = typeof raw?.enabled === 'boolean' ? raw.enabled : true;
  const minIntervalRaw = Number(raw?.minIntervalMinutes);
  const minIntervalMinutes =
    Number.isFinite(minIntervalRaw) && minIntervalRaw >= 0 && minIntervalRaw <= 10_080
      ? Math.round(minIntervalRaw)
      : 30;
  const maxRaw = Number(raw?.maxBackups);
  const maxBackups =
    Number.isFinite(maxRaw) && maxRaw >= 3 && maxRaw <= 200 ? Math.round(maxRaw) : 30;
  return { enabled, minIntervalMinutes, maxBackups };
}

function formatBackupTimestamp(d: Date): string {
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(
    d.getHours()
  )}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

function listBackupFiles(backupsDir: string): BackupListItem[] {
  if (!fs.existsSync(backupsDir)) return [];
  const names = fs.readdirSync(backupsDir);
  const items: BackupListItem[] = [];

  for (const fileName of names) {
    const match = BACKUP_FILE_RE.exec(fileName);
    if (!match) continue;
    const fullPath = path.join(backupsDir, fileName);
    try {
      const stat = fs.statSync(fullPath);
      if (!stat.isFile()) continue;
      let shiftCount: number | null = null;
      try {
        const raw = fs.readFileSync(fullPath, 'utf-8');
        const parsed = JSON.parse(raw) as { entries?: unknown[] };
        if (Array.isArray(parsed.entries)) {
          shiftCount = parsed.entries.length;
        }
      } catch {
        shiftCount = null;
      }
      items.push({
        fileName,
        createdAt: stat.mtime.toISOString(),
        sizeBytes: stat.size,
        shiftCount,
        reason: match[2] as BackupReason,
      });
    } catch {
      // Skip unreadable entries
    }
  }

  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return items;
}

function pruneOldBackups(backupsDir: string, maxBackups: number): void {
  const all = listBackupFiles(backupsDir);
  if (all.length <= maxBackups) return;
  const toDelete = all.slice(maxBackups);
  for (const item of toDelete) {
    try {
      fs.unlinkSync(path.join(backupsDir, item.fileName));
    } catch {
      // Ignore cleanup error
    }
  }
}

function createBackupFromDiskFile(
  journalFilePath: string,
  backupsDir: string,
  reason: BackupReason,
  maxBackups: number
): BackupListItem | null {
  if (!fs.existsSync(journalFilePath)) return null;
  fs.mkdirSync(backupsDir, { recursive: true });
  const now = new Date();
  let fileName = `equipment-journal_${formatBackupTimestamp(now)}_${reason}.json`;
  let targetPath = path.join(backupsDir, fileName);
  if (fs.existsSync(targetPath)) {
    const nextSec = new Date(now.getTime() + 1000);
    fileName = `equipment-journal_${formatBackupTimestamp(nextSec)}_${reason}.json`;
    targetPath = path.join(backupsDir, fileName);
  }
  fs.copyFileSync(journalFilePath, targetPath);
  pruneOldBackups(backupsDir, maxBackups);

  // Optional mirror to external folder configured strictly via EXTERNAL_BACKUP_DIR in .env
  const externalDir = getExternalBackupDir();
  if (externalDir) {
    try {
      fs.mkdirSync(externalDir, { recursive: true });
      const extTarget = path.join(externalDir, fileName);
      fs.copyFileSync(journalFilePath, extTarget);
      pruneOldBackups(externalDir, maxBackups);
    } catch {
      // Non-blocking: USB/network drive may be temporarily disconnected
    }
  }

  const stat = fs.statSync(targetPath);
  let shiftCount: number | null = null;
  try {
    const parsed = JSON.parse(fs.readFileSync(targetPath, 'utf-8')) as { entries?: unknown[] };
    if (Array.isArray(parsed.entries)) shiftCount = parsed.entries.length;
  } catch {
    shiftCount = null;
  }
  return {
    fileName,
    createdAt: stat.mtime.toISOString(),
    sizeBytes: stat.size,
    shiftCount,
    reason,
  };
}

function shouldCreateAutoBackup(backupsDir: string, minIntervalMinutes: number): boolean {
  if (minIntervalMinutes <= 0) return true;
  const existing = listBackupFiles(backupsDir);
  if (existing.length === 0) return true;
  const latestMs = new Date(existing[0].createdAt).getTime();
  if (!Number.isFinite(latestMs)) return true;
  return Date.now() - latestMs >= minIntervalMinutes * 60_000;
}

export function createEquipmentRouter(
  rootDir: string,
  authStore: AuthStore,
  activityLog: ActivityLogStore
): Router {
  const router = express.Router();
  const { resolveActorOrOperator, requireRole } = createAuthMiddleware(authStore);
  const dataDir = path.join(rootDir, 'data');
  const backupsDir = path.join(dataDir, 'equipment-backups');
  const journalFilePath = path.join(dataDir, 'equipment-journal.json');

  router.use(express.json({ limit: '20mb' }));
  router.use(resolveActorOrOperator);

  // Load saved local equipment journal JSON
  router.get('/journal', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const operatorWindow = getOperatorEditWindow();
    const serverTodayIso = operatorWindow.todayIso;
    try {
      if (!fs.existsSync(journalFilePath)) {
        res.status(200).json({ exists: false, data: null, serverTodayIso, operatorWindow });
        return;
      }
      const stat = fs.statSync(journalFilePath);
      if (!stat.isFile() || stat.size > MAX_JOURNAL_JSON_BYTES) {
        res.status(413).json({ error: 'Локальный файл журнала превышает допустимый размер.' });
        return;
      }
      const raw = fs.readFileSync(journalFilePath, 'utf-8');
      const parsed = JSON.parse(raw);
      res.status(200).json({
        exists: true,
        updatedAt: typeof parsed?.updatedAt === 'string' ? parsed.updatedAt : stat.mtime.toISOString(),
        serverTodayIso,
        operatorWindow,
        data: parsed,
      });
    } catch {
      res.status(500).json({ error: 'Не удалось прочитать локальный файл журнала оборудования.' });
    }
  });

  // Atomic single-shift upsert/patch (prevents lost updates between Operator and Manager PCs)
  router.patch('/shift', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    const rawEntry = req.body?.entry;
    if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
      res.status(400).json({ error: 'Некорректные данные смены.' });
      return;
    }

    const isoDate = typeof rawEntry.isoDate === 'string' ? rawEntry.isoDate.trim() : '';
    const shiftKind = typeof rawEntry.shiftKind === 'string' ? rawEntry.shiftKind.trim() : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
      res.status(400).json({ error: 'Некорректная дата смены (ожидается YYYY-MM-DD).' });
      return;
    }
    if (shiftKind !== '00:00 - 08:00' && shiftKind !== 'day' && shiftKind !== 'night') {
      res.status(400).json({ error: 'Некорректный тип смены.' });
      return;
    }

    const actor = (req as AuthenticatedRequest).authUser!;
    const operatorWindow = getOperatorEditWindow();
    if (actor.role === 'operator' && !isShiftEditableByOperator(isoDate, shiftKind, operatorWindow)) {
      res.status(403).json({
        error: `Оператор может редактировать только ${formatOperatorWindowRu(operatorWindow)}. Изменение за ${isoToRu(isoDate)} (${shiftLabelRu(shiftKind)}) запрещено.`,
      });
      return;
    }

    const sanitizedNum = (v: unknown): number | null => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? n : null;
    };

    const id =
      typeof rawEntry.id === 'string' && rawEntry.id.trim()
        ? rawEntry.id.trim().slice(0, 64)
        : `${isoDate}_${shiftKind === '00:00 - 08:00' ? '00-08' : shiftKind}`;

    const cleanEntry: RawShiftEntry = {
      id,
      isoDate,
      shiftKind,
      machinist: typeof rawEntry.machinist === 'string' ? rawEntry.machinist.trim().slice(0, 80) : '',
      filler: typeof rawEntry.filler === 'string' ? rawEntry.filler.trim().slice(0, 80) : '',
      ku1ReadingMin: sanitizedNum(rawEntry.ku1ReadingMin),
      ku2ReadingMin: sanitizedNum(rawEntry.ku2ReadingMin),
      ku3ReadingMin: sanitizedNum(rawEntry.ku3ReadingMin),
      elecReading: sanitizedNum(rawEntry.elecReading),
      vehiclesCount: sanitizedNum(rawEntry.vehiclesCount),
      soldCashM3: sanitizedNum(rawEntry.soldCashM3),
      soldBankM3: sanitizedNum(rawEntry.soldBankM3),
      soldFuelCardM3: sanitizedNum(rawEntry.soldFuelCardM3),
      soldStatementM3: sanitizedNum(rawEntry.soldStatementM3),
      uzgDirectM3: sanitizedNum(rawEntry.uzgDirectM3),
      realizationSource: rawEntry.realizationSource === 'shelf' ? 'shelf' : 'manual',
      realizationSyncedAt:
        typeof rawEntry.realizationSyncedAt === 'string'
          ? rawEntry.realizationSyncedAt.slice(0, 40)
          : undefined,
    };

    try {
      fs.mkdirSync(dataDir, { recursive: true });
      let existingDoc: Record<string, unknown> | null = null;
      if (fs.existsSync(journalFilePath)) {
        existingDoc = JSON.parse(fs.readFileSync(journalFilePath, 'utf-8')) as Record<
          string,
          unknown
        >;
      }

      const baseDoc: Record<string, unknown> = existingDoc
        ? { ...existingDoc }
        : {
            version: 1,
            updatedAt: new Date().toISOString(),
            baseline: null,
            settings:
              req.body?.defaultSettings && typeof req.body.defaultSettings === 'object'
                ? req.body.defaultSettings
                : {
                    elecMultiplier: 200,
                    dailyColNMode: 'excel_exact',
                    imbalanceGreenMaxM3: -250,
                    machinists: [],
                    fillers: [],
                  },
            entries: [],
          };

      const oldEntries = Array.isArray(baseDoc.entries)
        ? (baseDoc.entries as RawShiftEntry[])
        : [];
      const nextEntries = [...oldEntries];
      const existingIdx = nextEntries.findIndex(
        (e) => e.id === cleanEntry.id || (e.isoDate === isoDate && e.shiftKind === shiftKind)
      );

      const prevEntry = existingIdx >= 0 ? nextEntries[existingIdx] : null;
      if (existingIdx >= 0) {
        nextEntries[existingIdx] = { ...nextEntries[existingIdx], ...cleanEntry };
      } else {
        // Ensure no skipped dates exist before this new date, and create full day structure
        const hasAnyForDate = nextEntries.some((e) => e.isoDate === isoDate);
        if (!hasAnyForDate && req.body?.createDayIfMissing !== false) {
          fillMissingDaysBeforeServer(nextEntries, isoDate);
          const dayShifts = createEmptyDayShiftsServer(isoDate);
          for (const s of dayShifts) {
            if (s.shiftKind === shiftKind) {
              nextEntries.push(cleanEntry);
            } else {
              nextEntries.push(s);
            }
          }
        } else {
          nextEntries.push(cleanEntry);
        }
      }

      // Auto-append an empty next day when the chronologically latest existing day is filled
      const maxIsoAfterUpsert = getMaxIsoDateServer(nextEntries);
      if (isoDate === maxIsoAfterUpsert && hasShiftEntryDataServer(cleanEntry)) {
        const nextEmptyIso = addDaysIsoServer(isoDate, 1);
        if (!nextEntries.some((e) => e.isoDate === nextEmptyIso)) {
          nextEntries.push(...createEmptyDayShiftsServer(nextEmptyIso));
        }
      }

      const sortedNextEntries = sortRawEntriesServer(nextEntries);

      // Auto-register a newly typed surname ONLY if it actually changed on this shift
      // and is NOT in the dismissed archive (so editing old shifts never resurrects fired staff).
      const settingsObj =
        baseDoc.settings && typeof baseDoc.settings === 'object'
          ? { ...(baseDoc.settings as Record<string, unknown>) }
          : {};
      const normKey = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
      const dismissedMachSet = new Set(
        (Array.isArray(settingsObj.dismissedMachinists)
          ? (settingsObj.dismissedMachinists as string[])
          : []
        ).map(normKey)
      );
      const dismissedFillSet = new Set(
        (Array.isArray(settingsObj.dismissedFillers)
          ? (settingsObj.dismissedFillers as string[])
          : []
        ).map(normKey)
      );

      if (
        cleanEntry.machinist &&
        (!prevEntry || normKey(prevEntry.machinist || '') !== normKey(cleanEntry.machinist))
      ) {
        const key = normKey(cleanEntry.machinist);
        const list = Array.isArray(settingsObj.machinists) ? [...(settingsObj.machinists as string[])] : [];
        if (!dismissedMachSet.has(key) && !list.some((n) => normKey(n) === key)) {
          list.push(cleanEntry.machinist);
          list.sort((a, b) => a.localeCompare(b, 'ru'));
          settingsObj.machinists = list;
        }
      }
      if (
        cleanEntry.filler &&
        (!prevEntry || normKey(prevEntry.filler || '') !== normKey(cleanEntry.filler))
      ) {
        const key = normKey(cleanEntry.filler);
        const list = Array.isArray(settingsObj.fillers) ? [...(settingsObj.fillers as string[])] : [];
        if (!dismissedFillSet.has(key) && !list.some((n) => normKey(n) === key)) {
          list.push(cleanEntry.filler);
          list.sort((a, b) => a.localeCompare(b, 'ru'));
          settingsObj.fillers = list;
        }
      }

      const payload: Record<string, unknown> = {
        ...baseDoc,
        settings: settingsObj,
        entries: sortedNextEntries,
        updatedAt: new Date().toISOString(),
      };

      const backupCfg = extractBackupConfig(payload);
      let backupCreated: string | null = null;
      if (
        fs.existsSync(journalFilePath) &&
        backupCfg.enabled &&
        shouldCreateAutoBackup(backupsDir, backupCfg.minIntervalMinutes)
      ) {
        const created = createBackupFromDiskFile(
          journalFilePath,
          backupsDir,
          'auto',
          backupCfg.maxBackups
        );
        backupCreated = created?.fileName ?? null;
      }

      const serialized = JSON.stringify(payload);
      if (Buffer.byteLength(serialized, 'utf-8') > MAX_JOURNAL_JSON_BYTES) {
        res.status(413).json({ error: 'Размер данных журнала превышает 20 МБ.' });
        return;
      }
      const tmpPath = `${journalFilePath}.tmp`;
      fs.writeFileSync(tmpPath, serialized, 'utf-8');
      fs.renameSync(tmpPath, journalFilePath);

      const diff = summarizeJournalDiff(existingDoc, payload, false);
      if (diff) {
        activityLog.append({
          userId: actor.id,
          username: actor.username,
          displayName: actor.displayName,
          role: actor.role,
          module: 'equipment',
          action: diff.action,
          summary: diff.summary,
          details: diff.details,
          ip: getClientIp(req),
        });
      }

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        updatedAt: payload.updatedAt,
        entry: cleanEntry,
        data: payload,
        backupCreated,
        serverTodayIso: operatorWindow.todayIso,
        operatorWindow,
      });
    } catch {
      res.status(500).json({ error: 'Не удалось сохранить смену на диск.' });
    }
  });

  // Save equipment journal JSON atomically to disk (+ RBAC enforcement + conflict check + audit diff log + auto backups)
  router.put('/journal', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    if (!isValidJournalPayload(req.body)) {
      res.status(400).json({ error: 'Некорректная структура данных журнала оборудования.' });
      return;
    }

    const actor = (req as AuthenticatedRequest).authUser!;
    const forceReason =
      req.query.backupReason === 'pre-import' ? ('pre-import' as const) : null;
    const forceOverwrite = req.query.force === '1' && actor.role !== 'operator';
    const expectedUpdatedAt =
      typeof req.headers['x-expected-updated-at'] === 'string'
        ? req.headers['x-expected-updated-at'].trim()
        : '';
    const operatorWindow = getOperatorEditWindow();
    const todayIso = operatorWindow.todayIso;

    if (actor.role === 'operator' && forceReason === 'pre-import') {
      res.status(403).json({
        error: 'Импорт Excel доступен только ролям «Начальник» и «Админ».',
      });
      return;
    }

    let existingDoc: Record<string, unknown> | null = null;
    if (fs.existsSync(journalFilePath)) {
      try {
        existingDoc = JSON.parse(fs.readFileSync(journalFilePath, 'utf-8')) as Record<
          string,
          unknown
        >;
      } catch {
        existingDoc = null;
      }
    }

    // Optimistic concurrency check: prevent silent overwrite when two PCs edit simultaneously
    const existingUpdatedAt =
      typeof existingDoc?.updatedAt === 'string' ? existingDoc.updatedAt : '';
    if (
      expectedUpdatedAt &&
      existingUpdatedAt &&
      existingUpdatedAt !== expectedUpdatedAt &&
      !forceOverwrite &&
      forceReason !== 'pre-import'
    ) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(409).json({
        error: 'Журнал был обновлён с другого компьютера. Загрузите свежую версию перед сохранением.',
        conflict: true,
        latestUpdatedAt: existingUpdatedAt,
        latestData: existingDoc,
        serverTodayIso: todayIso,
        operatorWindow,
      });
      return;
    }

    // Strict server-side RBAC: Operator may ONLY edit/add shifts in the allowed edit window
    if (actor.role === 'operator') {
      const violation = validateOperatorJournalMutation(existingDoc, req.body, operatorWindow);
      if (violation) {
        res.status(403).json({ error: violation });
        return;
      }
    }

    // Clearing the entire journal is restricted to Admin / Manager (already blocked for Operator above)
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const backupCfg = extractBackupConfig(req.body);

      let backupCreated: string | null = null;
      if (fs.existsSync(journalFilePath)) {
        if (forceReason) {
          const created = createBackupFromDiskFile(
            journalFilePath,
            backupsDir,
            forceReason,
            backupCfg.maxBackups
          );
          backupCreated = created?.fileName ?? null;
        } else if (
          backupCfg.enabled &&
          shouldCreateAutoBackup(backupsDir, backupCfg.minIntervalMinutes)
        ) {
          const created = createBackupFromDiskFile(
            journalFilePath,
            backupsDir,
            'auto',
            backupCfg.maxBackups
          );
          backupCreated = created?.fileName ?? null;
        }
      }

      const payload = {
        ...req.body,
        updatedAt: new Date().toISOString(),
      };
      const serialized = JSON.stringify(payload);
      if (Buffer.byteLength(serialized, 'utf-8') > MAX_JOURNAL_JSON_BYTES) {
        res.status(413).json({ error: 'Размер данных журнала превышает 20 МБ.' });
        return;
      }
      const tmpPath = `${journalFilePath}.tmp`;
      fs.writeFileSync(tmpPath, serialized, 'utf-8');
      fs.renameSync(tmpPath, journalFilePath);

      const diff = summarizeJournalDiff(existingDoc, req.body, forceReason === 'pre-import');
      if (diff) {
        activityLog.append({
          userId: actor.id,
          username: actor.username,
          displayName: actor.displayName,
          role: actor.role,
          module: 'equipment',
          action: diff.action,
          summary: diff.summary,
          details: diff.details,
          ip: getClientIp(req),
        });
      }

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        updatedAt: payload.updatedAt,
        backupCreated,
        serverTodayIso: todayIso,
        operatorWindow,
      });
    } catch {
      res.status(500).json({ error: 'Не удалось сохранить журнал оборудования на диск.' });
    }
  });

  // Sync hired / dismissed machinists & fillers from Shift Schedule module into Equipment settings
  router.post('/personnel-sync', requireRole('admin', 'manager'), (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    const toCleanArr = (v: unknown): string[] =>
      Array.isArray(v)
        ? v
            .filter((x): x is string => typeof x === 'string')
            .map((x) => x.trim().replace(/\s+/g, ' ').slice(0, 80))
            .filter(Boolean)
        : [];

    const addMachinists = toCleanArr(req.body?.addMachinists);
    const dismissMachinists = toCleanArr(req.body?.dismissMachinists);
    const addFillers = toCleanArr(req.body?.addFillers);
    const dismissFillers = toCleanArr(req.body?.dismissFillers);

    if (
      addMachinists.length === 0 &&
      dismissMachinists.length === 0 &&
      addFillers.length === 0 &&
      dismissFillers.length === 0
    ) {
      res.status(200).json({ ok: true, changed: false });
      return;
    }

    try {
      if (!fs.existsSync(journalFilePath)) {
        res.status(200).json({ ok: true, changed: false });
        return;
      }

      const existingDoc = JSON.parse(fs.readFileSync(journalFilePath, 'utf-8')) as Record<
        string,
        unknown
      >;
      const settingsObj =
        existingDoc.settings && typeof existingDoc.settings === 'object'
          ? { ...(existingDoc.settings as Record<string, unknown>) }
          : {};

      const normKey = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
      const applyDiff = (
        activeRaw: unknown,
        dismissedRaw: unknown,
        toAdd: string[],
        toDismiss: string[]
      ) => {
        const active = Array.isArray(activeRaw)
          ? [...(activeRaw as string[])].filter((x): x is string => typeof x === 'string')
          : [];
        const dismissed = Array.isArray(dismissedRaw)
          ? [...(dismissedRaw as string[])].filter((x): x is string => typeof x === 'string')
          : [];

        // Match dismissed names by exact short name OR unique surname match
        for (const rem of toDismiss) {
          const remKey = normKey(rem);
          const remSurname = remKey.split(' ')[0] || '';
          let matchedIdx = active.findIndex((n) => normKey(n) === remKey);
          if (matchedIdx < 0 && remSurname) {
            const surnameMatches = active
              .map((n, i) => ({ n, i }))
              .filter((x) => normKey(x.n).split(' ')[0] === remSurname);
            if (surnameMatches.length === 1) {
              matchedIdx = surnameMatches[0].i;
            }
          }
          if (matchedIdx >= 0) {
            const removedName = active[matchedIdx];
            active.splice(matchedIdx, 1);
            if (!dismissed.some((n) => normKey(n) === normKey(removedName))) {
              dismissed.push(removedName);
            }
          } else if (!dismissed.some((n) => normKey(n) === remKey)) {
            dismissed.push(rem);
          }
        }

        for (const add of toAdd) {
          const addKey = normKey(add);
          if (!active.some((n) => normKey(n) === addKey)) {
            active.push(add);
          }
          for (let i = dismissed.length - 1; i >= 0; i--) {
            if (normKey(dismissed[i]) === addKey) {
              dismissed.splice(i, 1);
            }
          }
        }

        active.sort((a, b) => a.localeCompare(b, 'ru'));
        dismissed.sort((a, b) => a.localeCompare(b, 'ru'));
        return { active, dismissed };
      };

      const machRes = applyDiff(
        settingsObj.machinists,
        settingsObj.dismissedMachinists,
        addMachinists,
        dismissMachinists
      );
      const fillRes = applyDiff(
        settingsObj.fillers,
        settingsObj.dismissedFillers,
        addFillers,
        dismissFillers
      );

      settingsObj.machinists = machRes.active;
      settingsObj.dismissedMachinists = machRes.dismissed;
      settingsObj.fillers = fillRes.active;
      settingsObj.dismissedFillers = fillRes.dismissed;

      const payload = {
        ...existingDoc,
        settings: settingsObj,
        updatedAt: new Date().toISOString(),
      };

      const tmpPath = `${journalFilePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf-8');
      fs.renameSync(tmpPath, journalFilePath);

      const actor = (req as AuthenticatedRequest).authUser!;
      const parts: string[] = [];
      if (addMachinists.length) parts.push(`приняты маш.: ${addMachinists.join(', ')}`);
      if (dismissMachinists.length) parts.push(`уволены маш.: ${dismissMachinists.join(', ')}`);
      if (addFillers.length) parts.push(`приняты наполн.: ${addFillers.join(', ')}`);
      if (dismissFillers.length) parts.push(`уволены наполн.: ${dismissFillers.join(', ')}`);
      activityLog.append({
        userId: actor.id,
        username: actor.username,
        displayName: actor.displayName,
        role: actor.role,
        module: 'equipment',
        action: 'personnel_sync',
        summary: `Обновлён справочник персонала из графика сменности`,
        details: parts.join('; '),
        ip: getClientIp(req),
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ ok: true, changed: true, updatedAt: payload.updatedAt, data: payload });
    } catch {
      res.status(500).json({ error: 'Не удалось синхронизировать справочник персонала.' });
    }
  });

  // List available JSON backups (Admin / Manager)
  router.get('/backups', requireRole('admin', 'manager'), (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const backups = listBackupFiles(backupsDir);
      let currentSizeBytes = 0;
      if (fs.existsSync(journalFilePath)) {
        currentSizeBytes = fs.statSync(journalFilePath).size;
      }
      const externalDir = getExternalBackupDir();
      let externalBackupAvailable = false;
      if (externalDir) {
        try {
          externalBackupAvailable = fs.existsSync(externalDir) && fs.statSync(externalDir).isDirectory();
        } catch {
          externalBackupAvailable = false;
        }
      }
      res.status(200).json({
        backups,
        currentSizeBytes,
        externalBackupConfigured: Boolean(externalDir),
        externalBackupAvailable,
      });
    } catch {
      res.status(500).json({ error: 'Не удалось получить список резервных копий.' });
    }
  });

  // Create an immediate manual backup (Admin / Manager)
  router.post('/backups', requireRole('admin', 'manager'), (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }
    const actor = (req as AuthenticatedRequest).authUser!;
    try {
      const maxBackupsRaw = Number(req.body?.maxBackups);
      const maxBackups =
        Number.isFinite(maxBackupsRaw) && maxBackupsRaw >= 3 && maxBackupsRaw <= 200
          ? Math.round(maxBackupsRaw)
          : 30;
      const reason: BackupReason =
        req.body?.reason === 'pre-import' ? 'pre-import' : 'manual';

      if (!fs.existsSync(journalFilePath) && isValidJournalPayload(req.body?.doc)) {
        fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(journalFilePath, JSON.stringify(req.body.doc), 'utf-8');
      }

      const created = createBackupFromDiskFile(journalFilePath, backupsDir, reason, maxBackups);
      if (!created) {
        res.status(404).json({
          error: 'Файл журнала на сервере ещё не создан. Сохраните данные, чтобы сделать копию.',
        });
        return;
      }
      activityLog.append({
        userId: actor.id,
        username: actor.username,
        displayName: actor.displayName,
        role: actor.role,
        module: 'equipment',
        action: 'backup_create',
        summary: `Создана резервная копия журнала: ${created.fileName}`,
        ip: getClientIp(req),
      });
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ ok: true, backup: created });
    } catch {
      res.status(500).json({ error: 'Не удалось создать резервную копию журнала.' });
    }
  });

  // Restore journal from a specific backup (Admin / Manager)
  router.post('/backups/restore', requireRole('admin', 'manager'), (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }
    const actor = (req as AuthenticatedRequest).authUser!;
    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : '';
    if (!BACKUP_FILE_RE.test(fileName)) {
      res.status(400).json({ error: 'Некорректное имя файла резервной копии.' });
      return;
    }
    const resolvedBackupsDir = path.resolve(backupsDir);
    const sourcePath = path.resolve(resolvedBackupsDir, fileName);
    if (!sourcePath.startsWith(resolvedBackupsDir + path.sep) || !fs.existsSync(sourcePath)) {
      res.status(404).json({ error: 'Указанная резервная копия не найдена.' });
      return;
    }

    try {
      const raw = fs.readFileSync(sourcePath, 'utf-8');
      const parsed = JSON.parse(raw);
      if (!isValidJournalPayload(parsed)) {
        res.status(400).json({ error: 'Файл резервной копии повреждён.' });
        return;
      }

      if (fs.existsSync(journalFilePath)) {
        createBackupFromDiskFile(journalFilePath, backupsDir, 'pre-restore', 50);
      }

      fs.mkdirSync(dataDir, { recursive: true });
      const tmpPath = `${journalFilePath}.tmp`;
      fs.writeFileSync(tmpPath, raw, 'utf-8');
      fs.renameSync(tmpPath, journalFilePath);

      activityLog.append({
        userId: actor.id,
        username: actor.username,
        displayName: actor.displayName,
        role: actor.role,
        module: 'equipment',
        action: 'backup_restore',
        summary: `Журнал восстановлен из резервной копии ${fileName}`,
        ip: getClientIp(req),
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ ok: true, data: parsed });
    } catch {
      res.status(500).json({ error: 'Не удалось восстановить журнал из резервной копии.' });
    }
  });

  // Download a backup JSON file (Admin / Manager)
  router.get(
    '/backups/:fileName/download',
    requireRole('admin', 'manager'),
    (req: Request, res: Response) => {
      const fileName =
        typeof req.params.fileName === 'string' ? req.params.fileName.trim() : '';
      if (!BACKUP_FILE_RE.test(fileName)) {
        res.status(400).json({ error: 'Некорректное имя файла резервной копии.' });
        return;
      }
      const resolvedBackupsDir = path.resolve(backupsDir);
      const sourcePath = path.resolve(resolvedBackupsDir, fileName);
      if (!sourcePath.startsWith(resolvedBackupsDir + path.sep) || !fs.existsSync(sourcePath)) {
        res.status(404).json({ error: 'Файл резервной копии не найден.' });
        return;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(sourcePath);
    }
  );

  // Delete a specific backup file (Admin only)
  router.delete(
    '/backups/:fileName',
    requireRole('admin'),
    (req: Request, res: Response) => {
      if (!isSameOriginOrFetchHeader(req)) {
        res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
        return;
      }
      const actor = (req as AuthenticatedRequest).authUser!;
      const fileName =
        typeof req.params.fileName === 'string' ? req.params.fileName.trim() : '';
      if (!BACKUP_FILE_RE.test(fileName)) {
        res.status(400).json({ error: 'Некорректное имя файла резервной копии.' });
        return;
      }
      const resolvedBackupsDir = path.resolve(backupsDir);
      const targetPath = path.resolve(resolvedBackupsDir, fileName);
      if (!targetPath.startsWith(resolvedBackupsDir + path.sep) || !fs.existsSync(targetPath)) {
        res.status(404).json({ error: 'Файл резервной копии не найден.' });
        return;
      }
      try {
        fs.unlinkSync(targetPath);
        activityLog.append({
          userId: actor.id,
          username: actor.username,
          displayName: actor.displayName,
          role: actor.role,
          module: 'equipment',
          action: 'backup_delete',
          summary: `Удалена резервная копия ${fileName}`,
          ip: getClientIp(req),
        });
        res.status(200).json({ ok: true });
      } catch {
        res.status(500).json({ error: 'Не удалось удалить файл резервной копии.' });
      }
    }
  );

  // Discover available report types & payment filters from Shelf /report page (Admin / Manager)
  router.get(
    '/shelf/reports',
    requireRole('admin', 'manager'),
    async (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!getShelfCredentials()) {
        res.status(400).json({
          error: 'Учётные данные Shelf не настроены в файле .env (SHELF_LOGIN / SHELF_PASSWORD).',
        });
        return;
      }

      try {
        const baseUrl = getValidatedShelfBaseUrl();
        const html = await fetchShelfReportPageHtml(baseUrl, true);
        const reports = parseSelectOptions(html, 'report');
        const payments = parseSelectOptions(html, 'payment');
        const products = parseSelectOptions(html, 'product');

        res.status(200).json({
          reports,
          payments,
          products,
        });
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.name === 'TimeoutError' || err.name === 'AbortError'
              ? 'Превышено время ожидания ответа от Shelf GasStation (25 сек).'
              : err.message
            : 'Ошибка при получении списка отчётов из Shelf.';
        res.status(502).json({ error: msg });
      }
    }
  );

  // Download realization/shift CSV report from Shelf (Operators restricted to today + yesterday night until 10:00)
  router.post('/shelf/realization', async (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    const actor = (req as AuthenticatedRequest).authUser!;
    const win = getOperatorEditWindow();

    let baseUrl: string;
    let params;
    try {
      baseUrl = getValidatedShelfBaseUrl();
      params = validateShelfReportRequest(req.body, 'ReportSaleReturn');
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Некорректные параметры запроса реализации.',
      });
      return;
    }

    if (actor.role === 'operator') {
      const isToday = params.dateBegin === win.todayIso && params.dateEnd === win.todayIso;
      const isTodayNight =
        params.dateBegin === win.todayIso && params.dateEnd === win.tomorrowIso;
      const isPrevNight =
        win.allowPrevNight &&
        params.dateBegin === win.yesterdayIso &&
        (params.dateEnd === win.todayIso || params.dateEnd === win.yesterdayIso);

      if (!isToday && !isTodayNight && !isPrevNight) {
        res.status(403).json({
          error: `Оператор может выгружать реализацию из Shelf только за ${formatOperatorWindowRu(win)}.`,
        });
        return;
      }
    }

    try {
      const { buffer, fileName } = await fetchShelfReportCsv(baseUrl, params, true);
      activityLog.append({
        userId: actor.id,
        username: actor.username,
        displayName: actor.displayName,
        role: actor.role,
        module: 'equipment',
        action: 'shelf_realization_sync',
        summary: `Выгружена реализация из Shelf за ${isoToRu(params.dateBegin)}–${isoToRu(params.dateEnd)} (${params.reportCode})`,
        ip: getClientIp(req),
      });
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Shelf-Filename', encodeURIComponent(fileName));
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(buffer);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.name === 'TimeoutError' || err.name === 'AbortError'
            ? 'Превышено время ожидания ответа от Shelf GasStation (25 сек).'
            : err.message
          : 'Ошибка при загрузке отчёта реализации из Shelf.';
      res.status(502).json({ error: msg });
    }
  });

  // Combined shift realization bundle: ReportSaleReturn (m3 by payment type) + ReportCheckAverage (vehicles count)
  router.post('/shelf/shift-realization', async (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    const actor = (req as AuthenticatedRequest).authUser!;
    const win = getOperatorEditWindow();

    let baseUrl: string;
    let params;
    try {
      baseUrl = getValidatedShelfBaseUrl();
      params = validateShelfReportRequest(req.body, 'ReportSaleReturn');
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Некорректные параметры запроса реализации.',
      });
      return;
    }

    if (actor.role === 'operator') {
      const isToday = params.dateBegin === win.todayIso && params.dateEnd === win.todayIso;
      const isTodayNight =
        params.dateBegin === win.todayIso && params.dateEnd === win.tomorrowIso;
      const isPrevNight =
        win.allowPrevNight &&
        params.dateBegin === win.yesterdayIso &&
        (params.dateEnd === win.todayIso || params.dateEnd === win.yesterdayIso);

      if (!isToday && !isTodayNight && !isPrevNight) {
        res.status(403).json({
          error: `Оператор может выгружать реализацию из Shelf только за ${formatOperatorWindowRu(win)}.`,
        });
        return;
      }
    }

    try {
      // Warm session cookie once, then query Shelf SEQUENTIALLY to avoid concurrent session races on Shelf v1.42
      await getActiveShelfSessionCookie(baseUrl, false);

      const saleRes = await fetchShelfReportCsv(baseUrl, params, true);
      const saleDecoded = decodeShelfTextBuffer(new Uint8Array(saleRes.buffer));

      let checkAvgFileName = '';
      let checkAvgCsv = '';
      try {
        const checkAvgRes = await fetchShelfReportCsv(
          baseUrl,
          {
            ...params,
            reportCode: 'ReportCheckAverage',
            product: '-1',
            document: '-1',
            payment: '-1',
            format: '1',
          },
          true
        );
        checkAvgFileName = checkAvgRes.fileName;
        checkAvgCsv = decodeShelfTextBuffer(new Uint8Array(checkAvgRes.buffer)).text;
      } catch {
        // Fallback below via ReportDocumentSumm
      }

      // Optional backup for exact vehicle count if ReportCheckAverage returned no date data rows
      let docSummCsv = '';
      if (!checkAvgCsv || !/^"20\d{2}\.\d{2}\.\d{2}";/m.test(checkAvgCsv)) {
        try {
          const docSummRes = await fetchShelfReportCsv(
            baseUrl,
            {
              ...params,
              reportCode: 'ReportDocumentSumm',
              product: '-1',
              document: '-1',
              payment: '-1',
              format: '1',
            },
            true
          );
          docSummCsv = decodeShelfTextBuffer(new Uint8Array(docSummRes.buffer)).text;
        } catch {
          // Ignore fallback failure
        }
      }

      activityLog.append({
        userId: actor.id,
        username: actor.username,
        displayName: actor.displayName,
        role: actor.role,
        module: 'equipment',
        action: 'shelf_realization_sync',
        summary: `Выгружена реализация из Shelf за ${isoToRu(params.dateBegin)} ${params.timeBegin}–${isoToRu(params.dateEnd)} ${params.timeEnd} (${params.reportCode}, product=${params.product})`,
        ip: getClientIp(req),
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        reportCode: params.reportCode,
        product: params.product,
        encoding: saleDecoded.encoding,
        saleFileName: saleRes.fileName,
        saleCsv: saleDecoded.text,
        checkAvgFileName,
        checkAvgCsv,
        docSummCsv,
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.name === 'TimeoutError' || err.name === 'AbortError'
            ? 'Превышено время ожидания ответа от Shelf GasStation (25 сек).'
            : err.message
          : 'Ошибка при загрузке реализации из Shelf.';
      res.status(502).json({ error: msg });
    }
  });

  return router;
}
