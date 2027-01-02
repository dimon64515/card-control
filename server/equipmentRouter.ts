import express from 'express';
import type { Request, Response, Router } from 'express';
import crypto from 'node:crypto';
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
import { applyPendingJournalMigrations } from './journalMigrations.ts';
import { writeJsonAtomicSync } from './fileLock.ts';
import { getRequestClientId, stationLiveHub } from './liveEvents.ts';
import {
  buildFullStationSnapshot,
  createFullStationSnapshotFile,
  listStationSnapshots,
  resolveStationSnapshotPath,
} from './stationBackup.ts';
import {
  computeDensityMetrics,
  computeShiftDensityRows,
  createDefaultDensityControlState,
  DEFAULT_DENSITY_CONTROL_SETTINGS,
  DEFAULT_DISPENSER_DENSITY,
  sortDensityMeasurements,
  sortDispenserHistory,
} from '../src/modules/equipment/densityEngine.ts';
import { computeEquipmentRows } from '../src/modules/equipment/formulaEngine.ts';
import {
  extractShelfReportPeriodLine,
  parseShelfRealizationCsvText,
} from '../src/modules/equipment/shelfRealization.ts';
import { normalizeSkuConfigServer } from './skuClient.ts';
import {
  computeDowntimeDurationMin,
  createInitialDowntimeRecords,
  formatDowntimeDurationHMS,
  normalizeTimeHHMM,
  sortDowntimeEntries,
} from '../src/modules/equipment/downtimeEngine.ts';
import type {
  DensityControlSettings,
  DensityMeasurementEntry,
  DispenserDensityChange,
  EquipmentDensityControlState,
  EquipmentDowntimeEntry,
  EquipmentJournalDocument,
  ShelfRealizationConfig,
} from '../src/modules/equipment/types.ts';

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
  kuSource?: string;
  kuSyncedAt?: string;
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
  minEditableIso: string;
  maxEditableIso: string;
  windowDays: number;
  allowPrevNight: boolean;
  prevNightUntilHour: number;
  serverHour: number;
}

const PREV_NIGHT_UNTIL_HOUR = 10;
const OPERATOR_EDIT_WINDOW_DAYS = 3;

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
  const minDate = new Date(now);
  minDate.setDate(minDate.getDate() - OPERATOR_EDIT_WINDOW_DAYS);
  const minEditableIso = formatLocalIsoDate(minDate);
  const maxDate = new Date(now);
  maxDate.setDate(maxDate.getDate() + OPERATOR_EDIT_WINDOW_DAYS);
  const maxEditableIso = formatLocalIsoDate(maxDate);
  const serverHour = now.getHours();
  return {
    todayIso,
    yesterdayIso,
    tomorrowIso,
    minEditableIso,
    maxEditableIso,
    windowDays: OPERATOR_EDIT_WINDOW_DAYS,
    allowPrevNight: serverHour < PREV_NIGHT_UNTIL_HOUR,
    prevNightUntilHour: PREV_NIGHT_UNTIL_HOUR,
    serverHour,
  };
}

export function isShiftEditableByOperator(
  isoDate: string,
  _shiftKind: string,
  win: OperatorEditWindow
): boolean {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return false;
  const minIso = win.minEditableIso || addDaysIsoServer(win.todayIso, -OPERATOR_EDIT_WINDOW_DAYS);
  const maxIso = win.maxEditableIso || addDaysIsoServer(win.todayIso, OPERATOR_EDIT_WINDOW_DAYS);
  return isoDate >= minIso && isoDate <= maxIso;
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

function ensureTrailingEmptyDayIfLastFilledServer(entries: RawShiftEntry[]): {
  entries: RawShiftEntry[];
  addedIsoDate: string | null;
} {
  if (entries.length === 0) return { entries, addedIsoDate: null };
  const maxIso = getMaxIsoDateServer(entries);
  if (!maxIso) return { entries, addedIsoDate: null };

  const lastDayEntries = entries.filter((e) => e.isoDate === maxIso);
  const hasFilledDay = lastDayEntries.some(
    (e) => e.shiftKind === 'day' && hasShiftEntryDataServer(e)
  );
  const hasFilledNight = lastDayEntries.some(
    (e) => e.shiftKind === 'night' && hasShiftEntryDataServer(e)
  );
  const allLastDayFilled =
    lastDayEntries.length > 0 &&
    hasFilledDay &&
    hasFilledNight &&
    lastDayEntries.every((e) => hasShiftEntryDataServer(e));

  if (!allLastDayFilled) {
    return { entries, addedIsoDate: null };
  }

  const nextEmptyIso = addDaysIsoServer(maxIso, 1);
  if (entries.some((e) => e.isoDate === nextEmptyIso)) {
    return { entries, addedIsoDate: null };
  }

  return {
    entries: sortRawEntriesServer([...entries, ...createEmptyDayShiftsServer(nextEmptyIso)]),
    addedIsoDate: nextEmptyIso,
  };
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
    maintenanceConfig: s.maintenanceConfig,
    skuConfig: normalizeSkuConfigServer(s.skuConfig),
  });
}

function formatOperatorWindowRu(win: OperatorEditWindow): string {
  const minIso = win.minEditableIso || addDaysIsoServer(win.todayIso, -OPERATOR_EDIT_WINDOW_DAYS);
  const maxIso = win.maxEditableIso || addDaysIsoServer(win.todayIso, OPERATOR_EDIT_WINDOW_DAYS);
  const days = win.windowDays || OPERATOR_EDIT_WINDOW_DAYS;
  return `смены с ${isoToRu(minIso)} по ${isoToRu(maxIso)} (±${days} дня от текущей даты)`;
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
        isEmptyPlaceholder &&
        (newEntry.isoDate === win.tomorrowIso ||
          (prevMaxIso !== '' && newEntry.isoDate === addDaysIsoServer(prevMaxIso, 1)));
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

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function normalizeDensitySettingsServer(raw: unknown): Required<DensityControlSettings> {
  const s = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const num = (v: unknown, fb: number, min: number, max: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= min && n <= max ? n : fb;
  };
  return {
    targetCoeff: Math.round(num(s.targetCoeff, DEFAULT_DENSITY_CONTROL_SETTINGS.targetCoeff ?? 0.95, 0.5, 1.2) * 10000) / 10000,
    greenMinPct: Math.round(num(s.greenMinPct, DEFAULT_DENSITY_CONTROL_SETTINGS.greenMinPct, -30, 15) * 10) / 10,
    greenMaxPct: Math.round(num(s.greenMaxPct, DEFAULT_DENSITY_CONTROL_SETTINGS.greenMaxPct, -30, 15) * 10) / 10,
    yellowMarginPct: Math.round(num(s.yellowMarginPct, DEFAULT_DENSITY_CONTROL_SETTINGS.yellowMarginPct, 0.1, 15) * 10) / 10,
    minReliableVolumeM3: Math.round(num(s.minReliableVolumeM3, DEFAULT_DENSITY_CONTROL_SETTINGS.minReliableVolumeM3, 0, 50000)),
  };
}

function normalizeDensityControlServer(raw: unknown): EquipmentDensityControlState & {
  settings: Required<DensityControlSettings>;
} {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const settings = normalizeDensitySettingsServer(obj.settings);
  const rawCur = Number(obj.currentDispenserDensity);
  const currentDispenserDensity =
    Number.isFinite(rawCur) && rawCur >= 0.3 && rawCur <= 1.5
      ? Math.round(rawCur * 1000) / 1000
      : DEFAULT_DISPENSER_DENSITY;

  const dispenserHistory: DispenserDensityChange[] = Array.isArray(obj.dispenserHistory)
    ? (obj.dispenserHistory as unknown[])
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => {
          const d = Number(item.density);
          const isoDate = typeof item.isoDate === 'string' && ISO_DATE_RE.test(item.isoDate) ? item.isoDate : '';
          const timeHHMM = typeof item.timeHHMM === 'string' && HHMM_RE.test(item.timeHHMM) ? item.timeHHMM : '08:10';
          if (!isoDate || !Number.isFinite(d) || d < 0.3 || d > 1.5) return null;
          return {
            id: typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 64) : `dc_${crypto.randomUUID().slice(0, 10)}`,
            isoDate,
            timeHHMM,
            shiftKind:
              item.shiftKind === 'day' || item.shiftKind === 'night' || item.shiftKind === '00:00 - 08:00'
                ? item.shiftKind
                : undefined,
            density: Math.round(d * 1000) / 1000,
            note: typeof item.note === 'string' ? item.note.trim().slice(0, 200) : undefined,
            createdBy: typeof item.createdBy === 'string' ? item.createdBy.trim().slice(0, 80) : undefined,
            createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
          } as DispenserDensityChange;
        })
        .filter((x): x is DispenserDensityChange => x !== null)
    : [];

  const measurements: DensityMeasurementEntry[] = Array.isArray(obj.measurements)
    ? (obj.measurements as unknown[])
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => {
          const uzgStartM3 = Number(item.uzgStartM3);
          const uzgEndM3 = Number(item.uzgEndM3);
          const soldM3 = Number(item.soldM3);
          const dispenserDensity = Number(item.dispenserDensity);
          const startIsoDate = typeof item.startIsoDate === 'string' && ISO_DATE_RE.test(item.startIsoDate) ? item.startIsoDate : '';
          const endIsoDate = typeof item.endIsoDate === 'string' && ISO_DATE_RE.test(item.endIsoDate) ? item.endIsoDate : '';
          if (
            !startIsoDate ||
            !endIsoDate ||
            !Number.isFinite(uzgStartM3) ||
            !Number.isFinite(uzgEndM3) ||
            !Number.isFinite(soldM3) ||
            !Number.isFinite(dispenserDensity) ||
            dispenserDensity < 0.3 ||
            dispenserDensity > 1.5
          ) {
            return null;
          }
          const appliedRaw =
            item.appliedNewDensity !== null && item.appliedNewDensity !== undefined && item.appliedNewDensity !== ''
              ? Number(item.appliedNewDensity)
              : null;
          const appliedNewDensity =
            appliedRaw !== null && Number.isFinite(appliedRaw) && appliedRaw >= 0.3 && appliedRaw <= 1.5
              ? Math.round(appliedRaw * 1000) / 1000
              : null;
          const returnsRaw = Number(item.returnsM3);
          return {
            id: typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 64) : `dm_${crypto.randomUUID().slice(0, 10)}`,
            startIsoDate,
            startTime: typeof item.startTime === 'string' && HHMM_RE.test(item.startTime) ? item.startTime : '08:10',
            endIsoDate,
            endTime: typeof item.endTime === 'string' && HHMM_RE.test(item.endTime) ? item.endTime : '20:10',
            intervalMode:
              item.intervalMode === 'shift_start' ||
              item.intervalMode === 'prev_measurement' ||
              item.intervalMode === 'manual'
                ? item.intervalMode
                : 'manual',
            shiftRefId: typeof item.shiftRefId === 'string' ? item.shiftRefId.slice(0, 64) : undefined,
            uzgStartM3: Math.round(uzgStartM3 * 100) / 100,
            uzgEndM3: Math.round(uzgEndM3 * 100) / 100,
            soldM3: Math.round(soldM3 * 100) / 100,
            dispenserDensity: Math.round(dispenserDensity * 1000) / 1000,
            appliedNewDensity,
            realizationSource:
              item.realizationSource === 'shelf' || item.realizationSource === 'journal'
                ? item.realizationSource
                : 'manual',
            returnsM3: Number.isFinite(returnsRaw) && returnsRaw > 0 ? Math.round(returnsRaw * 100) / 100 : undefined,
            note: typeof item.note === 'string' ? item.note.trim().slice(0, 300) : undefined,
            createdBy: typeof item.createdBy === 'string' ? item.createdBy.trim().slice(0, 80) : undefined,
            createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
            updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : undefined,
          } as DensityMeasurementEntry;
        })
        .filter((x): x is DensityMeasurementEntry => x !== null)
    : [];

  return {
    settings,
    currentDispenserDensity,
    dispenserHistory: sortDispenserHistory(dispenserHistory),
    measurements: sortDensityMeasurements(measurements),
  };
}

/**
 * Prepares the journal document for the requesting actor.
 * For operators: computes recommendedDensity & trafficLight on the server for all measurements
 * and shift rows, then REDACTS `targetCoeff` so operators never see the target coefficient setting.
 */
export function prepareJournalDocForActor(
  rawDoc: Record<string, unknown>,
  role: string
): Record<string, unknown> {
  const dc = normalizeDensityControlServer(rawDoc.densityControl);
  if (role !== 'operator') {
    return {
      ...rawDoc,
      densityControl: dc,
    };
  }

  // Enrich measurements with server-computed recommendation & traffic light
  const enrichedMeasurements: DensityMeasurementEntry[] = dc.measurements.map((m) => {
    const computed = computeDensityMetrics(
      {
        uzgStartM3: m.uzgStartM3,
        uzgEndM3: m.uzgEndM3,
        soldM3: m.soldM3,
        dispenserDensity: m.dispenserDensity,
      },
      dc.settings
    );
    return {
      ...m,
      serverRecommendedDensity: computed.recommendedDensity,
      serverTrafficLight: computed.trafficLight,
    };
  });

  // Pre-compute shift-level recommendations & traffic lights for operators using server targetCoeff
  const serverShiftComputed: Record<
    string,
    { recommendedDensity: number | null; trafficLight: 'green' | 'yellow' | 'red' | 'neutral' }
  > = {};
  try {
    const docForCalc = {
      ...rawDoc,
      densityControl: dc,
    } as unknown as EquipmentJournalDocument;
    if (Array.isArray(docForCalc.entries) && docForCalc.entries.length > 0) {
      const computedRows = computeEquipmentRows(docForCalc);
      const shelfCfg = (docForCalc.settings?.shelfConfig || {
        dayStartTime: '08:10',
        nightStartTime: '20:10',
      }) as Pick<ShelfRealizationConfig, 'dayStartTime' | 'nightStartTime'>;
      const shiftDensityRows = computeShiftDensityRows(
        computedRows,
        docForCalc.baseline ?? null,
        dc,
        shelfCfg
      );
      for (const sr of shiftDensityRows) {
        serverShiftComputed[sr.shiftId] = {
          recommendedDensity: sr.metrics.recommendedDensity,
          trafficLight: sr.metrics.trafficLight,
        };
      }
    }
  } catch {
    // Non-fatal fallback
  }

  const { targetCoeff: _redacted, ...safeSettings } = dc.settings;
  void _redacted;

  return {
    ...rawDoc,
    densityControl: {
      settings: safeSettings,
      currentDispenserDensity: dc.currentDispenserDensity,
      dispenserHistory: dc.dispenserHistory,
      measurements: enrichedMeasurements,
      serverShiftComputed,
    },
  };
}

function isDensityDateAllowedForOperator(isoDate: string, win: OperatorEditWindow): boolean {
  return isShiftEditableByOperator(isoDate, 'day', win);
}

function sanitizeDowntimeItemServer(raw: unknown): EquipmentDowntimeEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const startIsoRaw = typeof obj.startIsoDate === 'string' ? obj.startIsoDate.trim() : '';
  const endIsoRaw = typeof obj.endIsoDate === 'string' ? obj.endIsoDate.trim() : '';
  const startIsoDate = ISO_DATE_RE.test(startIsoRaw) ? startIsoRaw : '';
  const endIsoDate = ISO_DATE_RE.test(endIsoRaw) ? endIsoRaw : '';
  const startTime = startIsoDate ? normalizeTimeHHMM(String(obj.startTime ?? '')) || '00:00' : '';
  const endTime = endIsoDate ? normalizeTimeHHMM(String(obj.endTime ?? '')) || '00:00' : '';
  const reason = typeof obj.reason === 'string' ? obj.reason.trim().slice(0, 500) : '';
  const actions = typeof obj.actions === 'string' ? obj.actions.trim().slice(0, 500) : '';
  const machinist = typeof obj.machinist === 'string' ? obj.machinist.trim().slice(0, 160) : '';
  const ku1Hours = typeof obj.ku1Hours === 'string' ? obj.ku1Hours.trim().slice(0, 40) : '';
  const ku2Hours = typeof obj.ku2Hours === 'string' ? obj.ku2Hours.trim().slice(0, 40) : '';
  const ku3Hours = typeof obj.ku3Hours === 'string' ? obj.ku3Hours.trim().slice(0, 40) : '';
  if (!reason && !actions && !startIsoDate && !endIsoDate) return null;

  const manualRaw =
    obj.manualDurationMin !== null && obj.manualDurationMin !== undefined && obj.manualDurationMin !== ''
      ? Number(obj.manualDurationMin)
      : null;
  const manualDurationMin =
    manualRaw !== null && Number.isFinite(manualRaw) && manualRaw >= 0 && manualRaw <= 525_600
      ? Math.round(manualRaw)
      : null;

  return {
    id:
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim().slice(0, 64)
        : `dt_${crypto.randomUUID().slice(0, 10)}`,
    startIsoDate,
    startTime,
    endIsoDate,
    endTime,
    ...(manualDurationMin !== null ? { manualDurationMin } : {}),
    reason,
    actions,
    machinist,
    ku1Hours,
    ku2Hours,
    ku3Hours,
    ...(obj.isCritical ? { isCritical: true } : {}),
    ...(typeof obj.createdBy === 'string' && obj.createdBy.trim()
      ? { createdBy: obj.createdBy.trim().slice(0, 80) }
      : {}),
    ...(typeof obj.createdAt === 'string' ? { createdAt: obj.createdAt } : {}),
    ...(typeof obj.updatedAt === 'string' ? { updatedAt: obj.updatedAt } : {}),
  };
}

function normalizeDowntimesServer(
  rawDoc: Record<string, unknown> | null | undefined
): { downtimes: EquipmentDowntimeEntry[]; downtimesSeeded: boolean; didSeed: boolean } {
  const alreadySeeded = Boolean(rawDoc?.downtimesSeeded);
  if (Array.isArray(rawDoc?.downtimes)) {
    const cleaned = (rawDoc.downtimes as unknown[])
      .map(sanitizeDowntimeItemServer)
      .filter((x): x is EquipmentDowntimeEntry => x !== null);
    return {
      downtimes: sortDowntimeEntries(cleaned),
      downtimesSeeded: true,
      didSeed: !alreadySeeded,
    };
  }
  if (alreadySeeded) {
    return { downtimes: [], downtimesSeeded: true, didSeed: false };
  }
  return {
    downtimes: createInitialDowntimeRecords(),
    downtimesSeeded: true,
    didSeed: true,
  };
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

  const loadOrInitDiskJournal = (): Record<string, unknown> => {
    if (fs.existsSync(journalFilePath)) {
      return JSON.parse(fs.readFileSync(journalFilePath, 'utf-8')) as Record<string, unknown>;
    }
    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      baseline: null,
      settings: {
        elecMultiplier: 200,
        dailyColNMode: 'excel_exact',
        imbalanceGreenMaxM3: -250,
        machinists: [],
        fillers: [],
      },
      entries: [],
      densityControl: createDefaultDensityControlState(),
      downtimes: createInitialDowntimeRecords(),
      downtimesSeeded: true,
    };
  };

  const writeDiskJournalAtomically = (
    payload: Record<string, unknown>,
    liveMeta?: { action?: string; summary?: string; actor?: string; clientId?: string | null }
  ): void => {
    fs.mkdirSync(dataDir, { recursive: true });
    const backupCfg = extractBackupConfig(payload);
    if (
      fs.existsSync(journalFilePath) &&
      backupCfg.enabled &&
      shouldCreateAutoBackup(backupsDir, backupCfg.minIntervalMinutes)
    ) {
      createBackupFromDiskFile(journalFilePath, backupsDir, 'auto', backupCfg.maxBackups);
    }
    writeJsonAtomicSync(journalFilePath, payload, { maxBytes: MAX_JOURNAL_JSON_BYTES });
    stationLiveHub.broadcast({
      module: 'equipment',
      action: liveMeta?.action || 'journal_updated',
      summary: liveMeta?.summary || 'Журнал оборудования обновлён',
      actorName: liveMeta?.actor || 'Система',
      clientId: liveMeta?.clientId || undefined,
    });
  };

  // Load saved local equipment journal JSON
  router.get('/journal', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const actor = (req as AuthenticatedRequest).authUser!;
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
      let parsed = JSON.parse(raw) as Record<string, unknown>;
      let mutated = false;
      if (Array.isArray(parsed.entries) && parsed.entries.length > 0) {
        const migrated = applyPendingJournalMigrations<RawShiftEntry>(
          parsed,
          hasShiftEntryDataServer,
          sortRawEntriesServer
        );
        if (migrated.changed) {
          if (migrated.mergedCount > 0) {
            const backupCfg = extractBackupConfig(parsed);
            createBackupFromDiskFile(journalFilePath, backupsDir, 'pre-import', backupCfg.maxBackups);
          }
          parsed = migrated.doc;
          mutated = true;
        }
        const ensured = ensureTrailingEmptyDayIfLastFilledServer(
          parsed.entries as RawShiftEntry[]
        );
        if (ensured.addedIsoDate) {
          parsed = {
            ...parsed,
            entries: ensured.entries,
            updatedAt: new Date().toISOString(),
          };
          mutated = true;
        }
      }
      const normDowntimes = normalizeDowntimesServer(parsed);
      if (normDowntimes.didSeed || !Array.isArray(parsed.downtimes)) {
        parsed = {
          ...parsed,
          downtimes: normDowntimes.downtimes,
          downtimesSeeded: true,
        };
        mutated = true;
      }
      if (mutated) {
        try {
          writeJsonAtomicSync(journalFilePath, parsed, { maxBytes: MAX_JOURNAL_JSON_BYTES });
        } catch {
          // ignore size overflow during background auto-migration
        }
      }
      const safeData = prepareJournalDocForActor(parsed, actor.role);
      res.status(200).json({
        exists: true,
        updatedAt: typeof parsed?.updatedAt === 'string' ? parsed.updatedAt : stat.mtime.toISOString(),
        serverTodayIso,
        operatorWindow,
        data: safeData,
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
      kuSource:
        rawEntry.kuSource === 'sku_live' || rawEntry.kuSource === 'sku_csv'
          ? rawEntry.kuSource
          : rawEntry.kuSource === 'manual'
            ? 'manual'
            : undefined,
      kuSyncedAt:
        typeof rawEntry.kuSyncedAt === 'string'
          ? rawEntry.kuSyncedAt.slice(0, 40)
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

      // Auto-append an empty next day when all shifts on the chronologically latest day are filled
      const ensuredNext = ensureTrailingEmptyDayIfLastFilledServer(nextEntries);
      const sortedNextEntries = sortRawEntriesServer(ensuredNext.entries);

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

      try {
        writeJsonAtomicSync(journalFilePath, payload, { maxBytes: MAX_JOURNAL_JSON_BYTES });
      } catch {
        res.status(413).json({ error: 'Размер данных журнала превышает 20 МБ.' });
        return;
      }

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

      stationLiveHub.broadcast({
        module: 'equipment',
        action: 'shift_updated',
        summary: diff?.summary || `Обновлена смена ${isoToRu(cleanEntry.isoDate)}`,
        actorName: actor.displayName,
        clientId: getRequestClientId(req),
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        updatedAt: payload.updatedAt,
        entry: cleanEntry,
        data: prepareJournalDocForActor(payload, actor.role),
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

      // Preserve server-owned densityControl & downtimes when operator saves journal or legacy payload omits them
      const existingDensity = normalizeDensityControlServer(existingDoc?.densityControl);
      const nextDensity =
        actor.role === 'operator'
          ? existingDensity
          : req.body.densityControl
            ? normalizeDensityControlServer(req.body.densityControl)
            : existingDensity;

      const existingDowntimes = normalizeDowntimesServer(existingDoc);
      const nextDowntimes =
        actor.role === 'operator'
          ? existingDowntimes.downtimes
          : Array.isArray(req.body.downtimes)
            ? normalizeDowntimesServer(req.body).downtimes
            : existingDowntimes.downtimes;

      const payload = {
        ...req.body,
        densityControl: nextDensity,
        downtimes: nextDowntimes,
        downtimesSeeded: true,
        updatedAt: new Date().toISOString(),
      };
      try {
        writeJsonAtomicSync(journalFilePath, payload, { maxBytes: MAX_JOURNAL_JSON_BYTES });
      } catch {
        res.status(413).json({ error: 'Размер данных журнала превышает 20 МБ.' });
        return;
      }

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

      stationLiveHub.broadcast({
        module: 'equipment',
        action: 'journal_saved',
        summary: diff?.summary || 'Журнал оборудования обновлён',
        actorName: actor.displayName,
        clientId: getRequestClientId(req),
      });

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

  // Unified full-station snapshots (equipment + shift-schedule + cashier + cards; never exports users.json)
  router.get(
    '/station-backups',
    requireRole('admin', 'manager'),
    (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const snapshots = listStationSnapshots(rootDir);
        res.status(200).json({
          snapshots,
          externalBackupConfigured: Boolean(getExternalBackupDir()),
        });
      } catch {
        res.status(500).json({ error: 'Не удалось получить список полных снимков станции.' });
      }
    }
  );

  router.post(
    '/station-backups',
    requireRole('admin', 'manager'),
    (req: Request, res: Response) => {
      if (!isSameOriginOrFetchHeader(req)) {
        res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
        return;
      }
      const actor = (req as AuthenticatedRequest).authUser!;
      try {
        const created = createFullStationSnapshotFile(rootDir);
        activityLog.append({
          userId: actor.id,
          username: actor.username,
          displayName: actor.displayName,
          role: actor.role,
          module: 'system',
          action: 'station_snapshot_create',
          summary: `Создан полный снимок всей станции (${created.meta.fileName})`,
          details: `Модули: ${created.meta.modulesIncluded.join(', ')}, размер: ${Math.round(created.meta.sizeBytes / 1024)} КБ`,
          ip: getClientIp(req),
        });
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          ok: true,
          snapshot: created.meta,
          mirroredExternal: created.mirroredExternal,
          snapshots: listStationSnapshots(rootDir),
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Не удалось создать полный снимок станции.',
        });
      }
    }
  );

  router.get(
    '/station-backups/download-live',
    requireRole('admin', 'manager'),
    (_req: Request, res: Response) => {
      try {
        const snapshot = buildFullStationSnapshot(rootDir);
        const now = new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        const fileName = `station-snapshot_${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}.json`;
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.status(200).send(JSON.stringify(snapshot, null, 2));
      } catch {
        res.status(500).json({ error: 'Не удалось сформировать файл полного снимка станции.' });
      }
    }
  );

  router.get(
    '/station-backups/:fileName/download',
    requireRole('admin', 'manager'),
    (req: Request, res: Response) => {
      const rawName = String(req.params.fileName || '');
      const filePath = resolveStationSnapshotPath(rootDir, rawName);
      if (!filePath || !fs.existsSync(filePath)) {
        res.status(404).json({ error: 'Файл полного снимка станции не найден.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(filePath)}"`);
      res.sendFile(filePath);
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
      const minIso = win.minEditableIso || addDaysIsoServer(win.todayIso, -OPERATOR_EDIT_WINDOW_DAYS);
      const maxIso = win.maxEditableIso || addDaysIsoServer(win.todayIso, OPERATOR_EDIT_WINDOW_DAYS);
      const maxEndIso = addDaysIsoServer(maxIso, 1);
      const isAllowedRange =
        params.dateBegin >= minIso &&
        params.dateBegin <= maxIso &&
        params.dateEnd >= minIso &&
        params.dateEnd <= maxEndIso &&
        params.dateBegin <= params.dateEnd;

      if (!isAllowedRange) {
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
      const minIso = win.minEditableIso || addDaysIsoServer(win.todayIso, -OPERATOR_EDIT_WINDOW_DAYS);
      const maxIso = win.maxEditableIso || addDaysIsoServer(win.todayIso, OPERATOR_EDIT_WINDOW_DAYS);
      const maxEndIso = addDaysIsoServer(maxIso, 1);
      const isAllowedRange =
        params.dateBegin >= minIso &&
        params.dateBegin <= maxIso &&
        params.dateEnd >= minIso &&
        params.dateEnd <= maxEndIso &&
        params.dateBegin <= params.dateEnd;

      if (!isAllowedRange) {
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

  // ============================================================================
  // Density Control («Контроль плотности») atomic endpoints
  // ============================================================================

  // Live server-side calculation preview (computes recommendedDensity using server targetCoeff without leaking targetCoeff to operators)
  router.post('/density/preview', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }
    const uzgStartM3 = Number(req.body?.uzgStartM3);
    const uzgEndM3 = Number(req.body?.uzgEndM3);
    const soldM3 = Number(req.body?.soldM3);
    const dispenserDensity = Number(req.body?.dispenserDensity);

    try {
      const diskDoc = loadOrInitDiskJournal();
      const dc = normalizeDensityControlServer(diskDoc.densityControl);
      const metrics = computeDensityMetrics(
        {
          uzgStartM3: Number.isFinite(uzgStartM3) ? uzgStartM3 : null,
          uzgEndM3: Number.isFinite(uzgEndM3) ? uzgEndM3 : null,
          soldM3: Number.isFinite(soldM3) ? soldM3 : null,
          dispenserDensity: Number.isFinite(dispenserDensity) ? dispenserDensity : null,
        },
        dc.settings
      );
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ ok: true, metrics });
    } catch {
      res.status(500).json({ error: 'Не удалось выполнить расчёт плотности.' });
    }
  });

  // Pull FULL realization across ALL payment types from Shelf for an arbitrary measurement window
  router.post('/density/shelf-total', async (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    const actor = (req as AuthenticatedRequest).authUser!;
    const win = getOperatorEditWindow();

    let baseUrl: string;
    let params;
    let shelfConfig: ShelfRealizationConfig;
    try {
      const diskDoc = loadOrInitDiskJournal();
      const rawSettings = (diskDoc.settings || {}) as Record<string, unknown>;
      const rawShelf = (rawSettings.shelfConfig || {}) as Partial<ShelfRealizationConfig>;
      shelfConfig = {
        reportCode: rawShelf.reportCode || 'ReportSaleReturn',
        reportLabel: rawShelf.reportLabel || 'Реализация товара (ReportSaleReturn)',
        productCode: rawShelf.productCode || '-1',
        paymentCode: '-1',
        dayStartTime: rawShelf.dayStartTime || '08:10',
        nightStartTime: rawShelf.nightStartTime || '20:10',
        paymentMapping: rawShelf.paymentMapping || {
          cash: ['наличные', 'налич'],
          bank: ['б/н карта', 'банк', 'эквайр', 'терминал', 'сбп', 'безнал.карт'],
          fuelCard: ['б/н топ.карта', 'топ.карт', 'топлив', 'id-карта', 'смарт', 'тк', 'талон'],
          statement: ['б/н ведомость', 'ведомост', 'договор', 'контрагент', 'счет', 'счёт'],
        },
      };

      baseUrl = getValidatedShelfBaseUrl();
      params = validateShelfReportRequest(
        {
          reportCode: shelfConfig.reportCode,
          dateBegin: req.body?.dateBegin,
          timeBegin: req.body?.timeBegin,
          dateEnd: req.body?.dateEnd,
          timeEnd: req.body?.timeEnd,
          product: shelfConfig.productCode || '-1',
          document: '-1',
          payment: '-1',
        },
        'ReportSaleReturn'
      );
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Некорректные параметры периода для выгрузки Shelf.',
      });
      return;
    }

    if (actor.role === 'operator') {
      const beginOk = isDensityDateAllowedForOperator(params.dateBegin, win);
      const endOk = isDensityDateAllowedForOperator(params.dateEnd, win);
      if (!beginOk || !endOk) {
        res.status(403).json({
          error: `Оператор может выгружать реализацию для замера плотности только за текущую и вчерашнюю смену.`,
        });
        return;
      }
    }

    try {
      await getActiveShelfSessionCookie(baseUrl, false);
      const { buffer, fileName } = await fetchShelfReportCsv(baseUrl, params, true);
      const decoded = decodeShelfTextBuffer(new Uint8Array(buffer));

      const parsed = parseShelfRealizationCsvText(
        decoded.text,
        shelfConfig,
        { isoDate: params.dateBegin, shiftKind: 'day' },
        { encoding: decoded.encoding }
      );

      let cash = 0;
      let bank = 0;
      let fuelCard = 0;
      let statement = 0;
      let other = 0;
      for (const s of parsed.shifts) {
        cash += s.soldCashM3;
        bank += s.soldBankM3;
        fuelCard += s.soldFuelCardM3;
        statement += s.soldStatementM3;
        for (const u of Object.values(s.unmatchedPayments)) {
          other += u.volumeM3;
        }
      }

      // Extract returns quantity if warning reported it (or scan ReportSaleReturn directly)
      let returnsM3 = 0;
      for (const w of parsed.warnings) {
        const rm = /возврат товара:\s*([0-9.,]+)/i.exec(w);
        if (rm) {
          const val = Number(rm[1].replace(',', '.'));
          if (Number.isFinite(val) && val > 0) returnsM3 += val;
        }
      }

      const round2Local = (n: number) => Math.round(n * 100) / 100;
      const grossSoldM3 = round2Local(cash + bank + fuelCard + statement + other);
      const totalSoldM3 = round2Local(Math.max(0, grossSoldM3 - returnsM3));
      const periodLine = extractShelfReportPeriodLine(decoded.text);

      activityLog.append({
        userId: actor.id,
        username: actor.username,
        displayName: actor.displayName,
        role: actor.role,
        module: 'equipment',
        action: 'density_shelf_pull',
        summary: `Контроль плотности: выгружена реализация из Shelf (${isoToRu(params.dateBegin)} ${params.timeBegin}–${isoToRu(params.dateEnd)} ${params.timeEnd}) → ${totalSoldM3} м³`,
        ip: getClientIp(req),
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        totalSoldM3,
        grossSoldM3,
        returnsM3: round2Local(returnsM3),
        breakdown: {
          cash: round2Local(cash),
          bank: round2Local(bank),
          fuelCard: round2Local(fuelCard),
          statement: round2Local(statement),
          other: round2Local(other),
        },
        periodLine,
        fileName,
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

  // Create a new operational density measurement (Operators + Manager + Admin)
  router.post('/density/measurements', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    const actor = (req as AuthenticatedRequest).authUser!;
    const win = getOperatorEditWindow();
    const body = req.body || {};

    const startIsoDate = typeof body.startIsoDate === 'string' ? body.startIsoDate.trim() : '';
    const startTime = typeof body.startTime === 'string' ? body.startTime.trim() : '';
    const endIsoDate = typeof body.endIsoDate === 'string' ? body.endIsoDate.trim() : '';
    const endTime = typeof body.endTime === 'string' ? body.endTime.trim() : '';
    const uzgStartM3 = Number(body.uzgStartM3);
    const uzgEndM3 = Number(body.uzgEndM3);
    const soldM3 = Number(body.soldM3);
    const dispenserDensity = Number(body.dispenserDensity);
    const appliedRaw =
      body.appliedNewDensity !== null && body.appliedNewDensity !== undefined && body.appliedNewDensity !== ''
        ? Number(body.appliedNewDensity)
        : null;

    if (!ISO_DATE_RE.test(startIsoDate) || !ISO_DATE_RE.test(endIsoDate)) {
      res.status(400).json({ error: 'Укажите корректные даты начала и конца замера.' });
      return;
    }
    if (!HHMM_RE.test(startTime) || !HHMM_RE.test(endTime)) {
      res.status(400).json({ error: 'Укажите корректное время начала и конца замера (ЧЧ:ММ).' });
      return;
    }
    if (!Number.isFinite(uzgStartM3) || uzgStartM3 < 0 || !Number.isFinite(uzgEndM3) || uzgEndM3 <= uzgStartM3) {
      res.status(400).json({ error: 'Конечное показание УЗГ должно быть строго больше начального.' });
      return;
    }
    if (!Number.isFinite(soldM3) || soldM3 <= 0 || soldM3 > 500_000) {
      res.status(400).json({ error: 'Укажите корректную реализацию по кассе (м³ > 0).' });
      return;
    }
    if (!Number.isFinite(dispenserDensity) || dispenserDensity < 0.3 || dispenserDensity > 1.5) {
      res.status(400).json({ error: 'Плотность на колонке должна быть в диапазоне от 0,300 до 1,500 кг/м³.' });
      return;
    }
    if (appliedRaw !== null && (!Number.isFinite(appliedRaw) || appliedRaw < 0.3 || appliedRaw > 1.5)) {
      res.status(400).json({ error: 'Новая установленная плотность должна быть в диапазоне 0,300–1,500 кг/м³.' });
      return;
    }

    if (actor.role === 'operator') {
      if (!isDensityDateAllowedForOperator(endIsoDate, win)) {
        res.status(403).json({
          error: `Оператор может добавлять замеры плотности только за текущие и вчерашние сутки.`,
        });
        return;
      }
    }

    try {
      const diskDoc = loadOrInitDiskJournal();
      const dc = normalizeDensityControlServer(diskDoc.densityControl);
      const nowIso = new Date().toISOString();
      const appliedNewDensity = appliedRaw !== null ? Math.round(appliedRaw * 1000) / 1000 : null;

      const newEntry: DensityMeasurementEntry = {
        id: `dm_${crypto.randomUUID().slice(0, 10)}`,
        startIsoDate,
        startTime,
        endIsoDate,
        endTime,
        intervalMode:
          body.intervalMode === 'shift_start' ||
          body.intervalMode === 'prev_measurement' ||
          body.intervalMode === 'manual'
            ? body.intervalMode
            : 'shift_start',
        shiftRefId: typeof body.shiftRefId === 'string' ? body.shiftRefId.trim().slice(0, 64) : undefined,
        uzgStartM3: Math.round(uzgStartM3 * 100) / 100,
        uzgEndM3: Math.round(uzgEndM3 * 100) / 100,
        soldM3: Math.round(soldM3 * 100) / 100,
        dispenserDensity: Math.round(dispenserDensity * 1000) / 1000,
        appliedNewDensity,
        realizationSource:
          body.realizationSource === 'shelf' || body.realizationSource === 'journal'
            ? body.realizationSource
            : 'manual',
        returnsM3:
          Number.isFinite(Number(body.returnsM3)) && Number(body.returnsM3) > 0
            ? Math.round(Number(body.returnsM3) * 100) / 100
            : undefined,
        note: typeof body.note === 'string' ? body.note.trim().slice(0, 300) : undefined,
        createdBy: actor.displayName || actor.username,
        createdAt: nowIso,
      };

      const nextMeasurements = sortDensityMeasurements([...dc.measurements, newEntry]);
      let nextHistory = [...dc.dispenserHistory];
      let nextCurrentDensity = dc.currentDispenserDensity;

      if (appliedNewDensity !== null) {
        nextHistory = sortDispenserHistory([
          ...nextHistory,
          {
            id: `dc_${crypto.randomUUID().slice(0, 10)}`,
            isoDate: endIsoDate,
            timeHHMM: endTime,
            density: appliedNewDensity,
            note: newEntry.note ? `По замеру: ${newEntry.note}` : 'Выставлено по результатам замера',
            createdBy: actor.displayName || actor.username,
            createdAt: nowIso,
          },
        ]);
        const latestChange = nextHistory[nextHistory.length - 1];
        if (latestChange) nextCurrentDensity = latestChange.density;
      }

      const payload: Record<string, unknown> = {
        ...diskDoc,
        densityControl: {
          ...dc,
          currentDispenserDensity: nextCurrentDensity,
          dispenserHistory: nextHistory,
          measurements: nextMeasurements,
        },
        updatedAt: nowIso,
      };

      writeDiskJournalAtomically(payload);

      const calc = computeDensityMetrics(
        {
          uzgStartM3: newEntry.uzgStartM3,
          uzgEndM3: newEntry.uzgEndM3,
          soldM3: newEntry.soldM3,
          dispenserDensity: newEntry.dispenserDensity,
        },
        dc.settings
      );

      activityLog.append({
        userId: actor.id,
        username: actor.username,
        displayName: actor.displayName,
        role: actor.role,
        module: 'equipment',
        action: 'density_measurement_add',
        summary: `Замер плотности ${isoToRu(endIsoDate)} ${endTime}: поступило ${calc.receivedM3 ?? 0} м³, реал. ${newEntry.soldM3} м³, ρ=${calc.realDensity ?? '—'}, потери ${calc.lossPct ?? '—'}%`,
        details: appliedNewDensity !== null ? `Выставлена новая плотность на колонке: ${appliedNewDensity}` : undefined,
        ip: getClientIp(req),
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        updatedAt: nowIso,
        entry: newEntry,
        data: prepareJournalDocForActor(payload, actor.role),
        serverTodayIso: win.todayIso,
        operatorWindow: win,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Не удалось сохранить замер плотности.',
      });
    }
  });

  // Update an existing measurement (Manager/Admin: any; Operator: within edit window only)
  router.patch('/density/measurements/:id', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    const actor = (req as AuthenticatedRequest).authUser!;
    const win = getOperatorEditWindow();
    const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!id) {
      res.status(400).json({ error: 'Не указан идентификатор замера.' });
      return;
    }

    try {
      const diskDoc = loadOrInitDiskJournal();
      const dc = normalizeDensityControlServer(diskDoc.densityControl);
      const idx = dc.measurements.findIndex((m) => m.id === id);
      if (idx < 0) {
        res.status(404).json({ error: 'Замер плотности не найден.' });
        return;
      }

      const existing = dc.measurements[idx];
      if (actor.role === 'operator' && !isDensityDateAllowedForOperator(existing.endIsoDate, win)) {
        res.status(403).json({
          error: 'Оператор может редактировать только замеры за текущие и вчерашние сутки.',
        });
        return;
      }

      const body = req.body || {};
      const startIsoDate =
        typeof body.startIsoDate === 'string' && ISO_DATE_RE.test(body.startIsoDate.trim())
          ? body.startIsoDate.trim()
          : existing.startIsoDate;
      const startTime =
        typeof body.startTime === 'string' && HHMM_RE.test(body.startTime.trim())
          ? body.startTime.trim()
          : existing.startTime;
      const endIsoDate =
        typeof body.endIsoDate === 'string' && ISO_DATE_RE.test(body.endIsoDate.trim())
          ? body.endIsoDate.trim()
          : existing.endIsoDate;
      const endTime =
        typeof body.endTime === 'string' && HHMM_RE.test(body.endTime.trim())
          ? body.endTime.trim()
          : existing.endTime;
      const uzgStartM3 = body.uzgStartM3 !== undefined ? Number(body.uzgStartM3) : existing.uzgStartM3;
      const uzgEndM3 = body.uzgEndM3 !== undefined ? Number(body.uzgEndM3) : existing.uzgEndM3;
      const soldM3 = body.soldM3 !== undefined ? Number(body.soldM3) : existing.soldM3;
      const dispenserDensity =
        body.dispenserDensity !== undefined ? Number(body.dispenserDensity) : existing.dispenserDensity;

      if (!Number.isFinite(uzgStartM3) || uzgStartM3 < 0 || !Number.isFinite(uzgEndM3) || uzgEndM3 <= uzgStartM3) {
        res.status(400).json({ error: 'Конечное показание УЗГ должно быть больше начального.' });
        return;
      }
      if (!Number.isFinite(soldM3) || soldM3 <= 0) {
        res.status(400).json({ error: 'Укажите корректную реализацию (м³ > 0).' });
        return;
      }
      if (!Number.isFinite(dispenserDensity) || dispenserDensity < 0.3 || dispenserDensity > 1.5) {
        res.status(400).json({ error: 'Плотность на колонке должна быть в диапазоне 0,300–1,500.' });
        return;
      }

      const appliedRaw =
        body.appliedNewDensity === undefined
          ? existing.appliedNewDensity ?? null
          : body.appliedNewDensity === null || body.appliedNewDensity === ''
            ? null
            : Number(body.appliedNewDensity);
      if (appliedRaw !== null && (!Number.isFinite(appliedRaw) || appliedRaw < 0.3 || appliedRaw > 1.5)) {
        res.status(400).json({ error: 'Новая плотность должна быть в диапазоне 0,300–1,500.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const updated: DensityMeasurementEntry = {
        ...existing,
        startIsoDate,
        startTime,
        endIsoDate,
        endTime,
        uzgStartM3: Math.round(uzgStartM3 * 100) / 100,
        uzgEndM3: Math.round(uzgEndM3 * 100) / 100,
        soldM3: Math.round(soldM3 * 100) / 100,
        dispenserDensity: Math.round(dispenserDensity * 1000) / 1000,
        appliedNewDensity: appliedRaw !== null ? Math.round(appliedRaw * 1000) / 1000 : null,
        realizationSource:
          body.realizationSource === 'shelf' ||
          body.realizationSource === 'journal' ||
          body.realizationSource === 'manual'
            ? body.realizationSource
            : existing.realizationSource,
        note: body.note !== undefined ? String(body.note).trim().slice(0, 300) : existing.note,
        updatedAt: nowIso,
      };

      const nextMeasurements = [...dc.measurements];
      nextMeasurements[idx] = updated;

      const payload: Record<string, unknown> = {
        ...diskDoc,
        densityControl: {
          ...dc,
          measurements: sortDensityMeasurements(nextMeasurements),
        },
        updatedAt: nowIso,
      };

      writeDiskJournalAtomically(payload);

      activityLog.append({
        userId: actor.id,
        username: actor.username,
        displayName: actor.displayName,
        role: actor.role,
        module: 'equipment',
        action: 'density_measurement_edit',
        summary: `Изменён замер плотности за ${isoToRu(updated.endIsoDate)} ${updated.endTime}`,
        ip: getClientIp(req),
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        updatedAt: nowIso,
        data: prepareJournalDocForActor(payload, actor.role),
        serverTodayIso: win.todayIso,
        operatorWindow: win,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Не удалось обновить замер плотности.',
      });
    }
  });

  // Delete a density measurement (Manager / Admin ONLY)
  router.delete(
    '/density/measurements/:id',
    requireRole('admin', 'manager'),
    (req: Request, res: Response) => {
      if (!isSameOriginOrFetchHeader(req)) {
        res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
        return;
      }
      const actor = (req as AuthenticatedRequest).authUser!;
      const win = getOperatorEditWindow();
      const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';

      try {
        const diskDoc = loadOrInitDiskJournal();
        const dc = normalizeDensityControlServer(diskDoc.densityControl);
        const existing = dc.measurements.find((m) => m.id === id);
        if (!existing) {
          res.status(404).json({ error: 'Замер плотности не найден.' });
          return;
        }
        const nextMeasurements = dc.measurements.filter((m) => m.id !== id);
        const nowIso = new Date().toISOString();
        const payload: Record<string, unknown> = {
          ...diskDoc,
          densityControl: {
            ...dc,
            measurements: nextMeasurements,
          },
          updatedAt: nowIso,
        };
        writeDiskJournalAtomically(payload);

        activityLog.append({
          userId: actor.id,
          username: actor.username,
          displayName: actor.displayName,
          role: actor.role,
          module: 'equipment',
          action: 'density_measurement_delete',
          summary: `Удалён замер плотности за ${isoToRu(existing.endIsoDate)} ${existing.endTime}`,
          ip: getClientIp(req),
        });

        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          ok: true,
          updatedAt: nowIso,
          data: prepareJournalDocForActor(payload, actor.role),
          serverTodayIso: win.todayIso,
          operatorWindow: win,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Не удалось удалить замер плотности.',
        });
      }
    }
  );

  // Log a dispenser density change (Operators can log for current window; Manager/Admin can log for any date/shift)
  router.post('/density/dispenser-change', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    const actor = (req as AuthenticatedRequest).authUser!;
    const win = getOperatorEditWindow();
    const body = req.body || {};

    const isoDate = typeof body.isoDate === 'string' ? body.isoDate.trim() : '';
    const timeHHMM = typeof body.timeHHMM === 'string' ? body.timeHHMM.trim() : '';
    const density = Number(body.density);

    if (!ISO_DATE_RE.test(isoDate) || !HHMM_RE.test(timeHHMM)) {
      res.status(400).json({ error: 'Укажите корректные дату и время изменения плотности.' });
      return;
    }
    if (!Number.isFinite(density) || density < 0.3 || density > 1.5) {
      res.status(400).json({ error: 'Плотность на колонке должна быть в диапазоне 0,300–1,500 кг/м³.' });
      return;
    }
    if (actor.role === 'operator' && !isDensityDateAllowedForOperator(isoDate, win)) {
      res.status(403).json({
        error: 'Оператор может фиксировать смену плотности на колонке только за текущие и вчерашние сутки.',
      });
      return;
    }

    try {
      const diskDoc = loadOrInitDiskJournal();
      const dc = normalizeDensityControlServer(diskDoc.densityControl);
      const nowIso = new Date().toISOString();
      const roundedDensity = Math.round(density * 1000) / 1000;

      // Upsert if exact same date+time exists, otherwise append
      const filtered = dc.dispenserHistory.filter(
        (h) => !(h.isoDate === isoDate && h.timeHHMM === timeHHMM)
      );
      const newChange: DispenserDensityChange = {
        id: `dc_${crypto.randomUUID().slice(0, 10)}`,
        isoDate,
        timeHHMM,
        shiftKind:
          body.shiftKind === 'day' || body.shiftKind === 'night' || body.shiftKind === '00:00 - 08:00'
            ? body.shiftKind
            : undefined,
        density: roundedDensity,
        note: typeof body.note === 'string' ? body.note.trim().slice(0, 200) : undefined,
        createdBy: actor.displayName || actor.username,
        createdAt: nowIso,
      };

      const nextHistory = sortDispenserHistory([...filtered, newChange]);
      const latest = nextHistory[nextHistory.length - 1];
      const nextCurrent = latest ? latest.density : roundedDensity;

      const payload: Record<string, unknown> = {
        ...diskDoc,
        densityControl: {
          ...dc,
          currentDispenserDensity: nextCurrent,
          dispenserHistory: nextHistory,
        },
        updatedAt: nowIso,
      };

      writeDiskJournalAtomically(payload);

      activityLog.append({
        userId: actor.id,
        username: actor.username,
        displayName: actor.displayName,
        role: actor.role,
        module: 'equipment',
        action: 'density_dispenser_change',
        summary: `Установлена плотность на колонке ${roundedDensity.toFixed(3)} с ${isoToRu(isoDate)} ${timeHHMM}`,
        details: newChange.note,
        ip: getClientIp(req),
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        updatedAt: nowIso,
        change: newChange,
        data: prepareJournalDocForActor(payload, actor.role),
        serverTodayIso: win.todayIso,
        operatorWindow: win,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Не удалось сохранить изменение плотности на колонке.',
      });
    }
  });

  // Delete a dispenser density history entry (Manager / Admin ONLY)
  router.delete(
    '/density/dispenser-change/:id',
    requireRole('admin', 'manager'),
    (req: Request, res: Response) => {
      if (!isSameOriginOrFetchHeader(req)) {
        res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
        return;
      }
      const actor = (req as AuthenticatedRequest).authUser!;
      const win = getOperatorEditWindow();
      const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';

      try {
        const diskDoc = loadOrInitDiskJournal();
        const dc = normalizeDensityControlServer(diskDoc.densityControl);
        const existing = dc.dispenserHistory.find((h) => h.id === id);
        if (!existing) {
          res.status(404).json({ error: 'Запись истории плотности не найдена.' });
          return;
        }
        const nextHistory = dc.dispenserHistory.filter((h) => h.id !== id);
        const latest = nextHistory[nextHistory.length - 1];
        const nextCurrent = latest ? latest.density : dc.currentDispenserDensity;
        const nowIso = new Date().toISOString();

        const payload: Record<string, unknown> = {
          ...diskDoc,
          densityControl: {
            ...dc,
            currentDispenserDensity: nextCurrent,
            dispenserHistory: nextHistory,
          },
          updatedAt: nowIso,
        };
        writeDiskJournalAtomically(payload);

        activityLog.append({
          userId: actor.id,
          username: actor.username,
          displayName: actor.displayName,
          role: actor.role,
          module: 'equipment',
          action: 'density_dispenser_delete',
          summary: `Удалена запись плотности колонки (${existing.density.toFixed(3)} от ${isoToRu(existing.isoDate)} ${existing.timeHHMM})`,
          ip: getClientIp(req),
        });

        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          ok: true,
          updatedAt: nowIso,
          data: prepareJournalDocForActor(payload, actor.role),
          serverTodayIso: win.todayIso,
          operatorWindow: win,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Не удалось удалить запись истории плотности.',
        });
      }
    }
  );

  // Update manager-only density control settings (targetCoeff, traffic-light bounds, minReliableVolumeM3)
  router.put(
    '/density/settings',
    requireRole('admin', 'manager'),
    (req: Request, res: Response) => {
      if (!isSameOriginOrFetchHeader(req)) {
        res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
        return;
      }

      const actor = (req as AuthenticatedRequest).authUser!;
      const win = getOperatorEditWindow();
      const raw = req.body?.settings;
      if (!raw || typeof raw !== 'object') {
        res.status(400).json({ error: 'Некорректные параметры контроля плотности.' });
        return;
      }

      const targetCoeff = Number(raw.targetCoeff);
      const greenMinPct = Number(raw.greenMinPct);
      const greenMaxPct = Number(raw.greenMaxPct);
      const yellowMarginPct = Number(raw.yellowMarginPct);
      const minReliableVolumeM3 = Number(raw.minReliableVolumeM3);

      if (!Number.isFinite(targetCoeff) || targetCoeff < 0.5 || targetCoeff > 1.2) {
        res.status(400).json({ error: 'Целевой коэффициент должен быть в диапазоне от 0,50 до 1,20.' });
        return;
      }
      if (!Number.isFinite(greenMinPct) || !Number.isFinite(greenMaxPct) || greenMinPct > greenMaxPct) {
        res.status(400).json({ error: 'Нижняя граница зелёного коридора должна быть не больше верхней.' });
        return;
      }
      if (!Number.isFinite(yellowMarginPct) || yellowMarginPct < 0.1 || yellowMarginPct > 15) {
        res.status(400).json({ error: 'Допуск жёлтой зоны должен быть в диапазоне 0,1–15%.' });
        return;
      }
      if (!Number.isFinite(minReliableVolumeM3) || minReliableVolumeM3 < 0 || minReliableVolumeM3 > 50_000) {
        res.status(400).json({ error: 'Порог минимального объёма должен быть от 0 до 50 000 м³.' });
        return;
      }

      try {
        const diskDoc = loadOrInitDiskJournal();
        const dc = normalizeDensityControlServer(diskDoc.densityControl);
        const nextSettings: Required<DensityControlSettings> = {
          targetCoeff: Math.round(targetCoeff * 10000) / 10000,
          greenMinPct: Math.round(greenMinPct * 10) / 10,
          greenMaxPct: Math.round(greenMaxPct * 10) / 10,
          yellowMarginPct: Math.round(yellowMarginPct * 10) / 10,
          minReliableVolumeM3: Math.round(minReliableVolumeM3),
        };
        const nowIso = new Date().toISOString();

        const payload: Record<string, unknown> = {
          ...diskDoc,
          densityControl: {
            ...dc,
            settings: nextSettings,
          },
          updatedAt: nowIso,
        };

        writeDiskJournalAtomically(payload);

        activityLog.append({
          userId: actor.id,
          username: actor.username,
          displayName: actor.displayName,
          role: actor.role,
          module: 'equipment',
          action: 'density_settings_update',
          summary: `Обновлены параметры контроля плотности (к-т ${nextSettings.targetCoeff}, норма ${nextSettings.greenMinPct}%..${nextSettings.greenMaxPct}%)`,
          ip: getClientIp(req),
        });

        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          ok: true,
          updatedAt: nowIso,
          data: prepareJournalDocForActor(payload, actor.role),
          serverTodayIso: win.todayIso,
          operatorWindow: win,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Не удалось сохранить параметры контроля плотности.',
        });
      }
    }
  );

  // ============================================================================
  // Equipment Downtimes («Простои») atomic CRUD routes
  // ============================================================================

  // Add a new downtime record (Operator, Manager, Admin)
  router.post('/downtimes', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    const actor = (req as AuthenticatedRequest).authUser!;
    const win = getOperatorEditWindow();
    const body = req.body || {};

    const startIsoDate =
      typeof body.startIsoDate === 'string' && ISO_DATE_RE.test(body.startIsoDate.trim())
        ? body.startIsoDate.trim()
        : '';
    const endIsoDate =
      typeof body.endIsoDate === 'string' && ISO_DATE_RE.test(body.endIsoDate.trim())
        ? body.endIsoDate.trim()
        : '';
    const startTime = startIsoDate ? normalizeTimeHHMM(String(body.startTime ?? '')) || '00:00' : '';
    const endTime = endIsoDate ? normalizeTimeHHMM(String(body.endTime ?? '')) || '00:00' : '';
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
    const actions = typeof body.actions === 'string' ? body.actions.trim().slice(0, 500) : '';
    const machinist = typeof body.machinist === 'string' ? body.machinist.trim().slice(0, 160) : '';
    const ku1Hours = typeof body.ku1Hours === 'string' ? body.ku1Hours.trim().slice(0, 40) : '';
    const ku2Hours = typeof body.ku2Hours === 'string' ? body.ku2Hours.trim().slice(0, 40) : '';
    const ku3Hours = typeof body.ku3Hours === 'string' ? body.ku3Hours.trim().slice(0, 40) : '';

    if (!startIsoDate && !endIsoDate) {
      res.status(400).json({ error: 'Укажите хотя бы дату начала или дату окончания простоя.' });
      return;
    }
    if (!reason) {
      res.status(400).json({ error: 'Укажите причину простоя.' });
      return;
    }

    const refIso = startIsoDate || endIsoDate;
    if (actor.role === 'operator' && !isDensityDateAllowedForOperator(refIso, win)) {
      res.status(403).json({
        error: `Оператор может добавлять простои только в пределах окна редактирования (${formatOperatorWindowRu(win)}).`,
      });
      return;
    }

    const manualRaw =
      body.manualDurationMin !== null &&
      body.manualDurationMin !== undefined &&
      body.manualDurationMin !== ''
        ? Number(body.manualDurationMin)
        : null;
    const manualDurationMin =
      manualRaw !== null && Number.isFinite(manualRaw) && manualRaw >= 0 && manualRaw <= 525_600
        ? Math.round(manualRaw)
        : null;

    if (startIsoDate && endIsoDate) {
      const startKey = `${startIsoDate}T${startTime}`;
      const endKey = `${endIsoDate}T${endTime}`;
      if (endKey < startKey) {
        res.status(400).json({ error: 'Дата и время окончания простоя не могут быть раньше начала.' });
        return;
      }
    }

    try {
      const diskDoc = loadOrInitDiskJournal();
      const { downtimes } = normalizeDowntimesServer(diskDoc);
      const nowIso = new Date().toISOString();

      const newEntry: EquipmentDowntimeEntry = {
        id: `dt_${crypto.randomUUID().slice(0, 10)}`,
        startIsoDate,
        startTime,
        endIsoDate,
        endTime,
        ...(manualDurationMin !== null && (!startIsoDate || !endIsoDate) ? { manualDurationMin } : {}),
        reason,
        actions,
        machinist,
        ku1Hours,
        ku2Hours,
        ku3Hours,
        ...(body.isCritical ? { isCritical: true } : {}),
        createdBy: actor.displayName || actor.username,
        createdAt: nowIso,
      };

      const nextDowntimes = sortDowntimeEntries([...downtimes, newEntry]);
      const payload: Record<string, unknown> = {
        ...diskDoc,
        downtimes: nextDowntimes,
        downtimesSeeded: true,
        updatedAt: nowIso,
      };

      writeDiskJournalAtomically(payload);

      const durStr = formatDowntimeDurationHMS(computeDowntimeDurationMin(newEntry));
      activityLog.append({
        userId: actor.id,
        username: actor.username,
        displayName: actor.displayName,
        role: actor.role,
        module: 'equipment',
        action: 'downtime_add',
        summary: `Добавлен простой ${isoToRu(refIso)} (${durStr}): ${reason}`,
        details: actions ? `Мероприятия: ${actions}` : undefined,
        ip: getClientIp(req),
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        updatedAt: nowIso,
        entry: newEntry,
        data: prepareJournalDocForActor(payload, actor.role),
        serverTodayIso: win.todayIso,
        operatorWindow: win,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Не удалось сохранить запись о простое.',
      });
    }
  });

  // Update an existing downtime record (Manager/Admin: any; Operator: within edit window)
  router.patch('/downtimes/:id', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    const actor = (req as AuthenticatedRequest).authUser!;
    const win = getOperatorEditWindow();
    const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!id) {
      res.status(400).json({ error: 'Не указан идентификатор записи простоя.' });
      return;
    }

    try {
      const diskDoc = loadOrInitDiskJournal();
      const { downtimes } = normalizeDowntimesServer(diskDoc);
      const idx = downtimes.findIndex((d) => d.id === id);
      if (idx < 0) {
        res.status(404).json({ error: 'Запись о простое не найдена.' });
        return;
      }

      const existing = downtimes[idx];
      const existingRefIso = existing.startIsoDate || existing.endIsoDate;
      if (actor.role === 'operator' && !isDensityDateAllowedForOperator(existingRefIso, win)) {
        res.status(403).json({
          error: `Оператор может редактировать только простои за ${formatOperatorWindowRu(win)}.`,
        });
        return;
      }

      const body = req.body || {};
      const startIsoDate =
        body.startIsoDate !== undefined
          ? typeof body.startIsoDate === 'string' && ISO_DATE_RE.test(body.startIsoDate.trim())
            ? body.startIsoDate.trim()
            : ''
          : existing.startIsoDate;
      const endIsoDate =
        body.endIsoDate !== undefined
          ? typeof body.endIsoDate === 'string' && ISO_DATE_RE.test(body.endIsoDate.trim())
            ? body.endIsoDate.trim()
            : ''
          : existing.endIsoDate;
      const startTime = startIsoDate
        ? normalizeTimeHHMM(
            body.startTime !== undefined ? String(body.startTime) : existing.startTime
          ) || '00:00'
        : '';
      const endTime = endIsoDate
        ? normalizeTimeHHMM(body.endTime !== undefined ? String(body.endTime) : existing.endTime) ||
          '00:00'
        : '';

      const reason =
        body.reason !== undefined ? String(body.reason).trim().slice(0, 500) : existing.reason;
      const actions =
        body.actions !== undefined ? String(body.actions).trim().slice(0, 500) : existing.actions;
      const machinist =
        body.machinist !== undefined
          ? String(body.machinist).trim().slice(0, 160)
          : existing.machinist;
      const ku1Hours =
        body.ku1Hours !== undefined ? String(body.ku1Hours).trim().slice(0, 40) : existing.ku1Hours;
      const ku2Hours =
        body.ku2Hours !== undefined ? String(body.ku2Hours).trim().slice(0, 40) : existing.ku2Hours;
      const ku3Hours =
        body.ku3Hours !== undefined ? String(body.ku3Hours).trim().slice(0, 40) : existing.ku3Hours;

      if (!startIsoDate && !endIsoDate) {
        res.status(400).json({ error: 'Укажите хотя бы дату начала или дату окончания простоя.' });
        return;
      }
      if (!reason) {
        res.status(400).json({ error: 'Укажите причину простоя.' });
        return;
      }
      if (startIsoDate && endIsoDate && `${endIsoDate}T${endTime}` < `${startIsoDate}T${startTime}`) {
        res.status(400).json({ error: 'Дата и время окончания простоя не могут быть раньше начала.' });
        return;
      }

      const manualRaw =
        body.manualDurationMin === undefined
          ? existing.manualDurationMin ?? null
          : body.manualDurationMin === null || body.manualDurationMin === ''
            ? null
            : Number(body.manualDurationMin);
      const manualDurationMin =
        manualRaw !== null && Number.isFinite(manualRaw) && manualRaw >= 0 && manualRaw <= 525_600
          ? Math.round(manualRaw)
          : null;

      const isCritical =
        body.isCritical !== undefined ? Boolean(body.isCritical) : Boolean(existing.isCritical);

      const nowIso = new Date().toISOString();
      const updated: EquipmentDowntimeEntry = {
        ...existing,
        startIsoDate,
        startTime,
        endIsoDate,
        endTime,
        manualDurationMin:
          manualDurationMin !== null && (!startIsoDate || !endIsoDate)
            ? manualDurationMin
            : undefined,
        reason,
        actions,
        machinist,
        ku1Hours,
        ku2Hours,
        ku3Hours,
        isCritical: isCritical || undefined,
        updatedAt: nowIso,
      };

      const nextDowntimes = [...downtimes];
      nextDowntimes[idx] = updated;
      const sorted = sortDowntimeEntries(nextDowntimes);

      const payload: Record<string, unknown> = {
        ...diskDoc,
        downtimes: sorted,
        downtimesSeeded: true,
        updatedAt: nowIso,
      };

      writeDiskJournalAtomically(payload);

      const refIso = updated.startIsoDate || updated.endIsoDate;
      const durStr = formatDowntimeDurationHMS(computeDowntimeDurationMin(updated));
      activityLog.append({
        userId: actor.id,
        username: actor.username,
        displayName: actor.displayName,
        role: actor.role,
        module: 'equipment',
        action: 'downtime_edit',
        summary: `Обновлён простой ${isoToRu(refIso)} (${durStr}): ${updated.reason}`,
        ip: getClientIp(req),
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        updatedAt: nowIso,
        entry: updated,
        data: prepareJournalDocForActor(payload, actor.role),
        serverTodayIso: win.todayIso,
        operatorWindow: win,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Не удалось обновить запись о простое.',
      });
    }
  });

  // Delete a downtime record (Manager / Admin ONLY)
  router.delete(
    '/downtimes/:id',
    requireRole('admin', 'manager'),
    (req: Request, res: Response) => {
      if (!isSameOriginOrFetchHeader(req)) {
        res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
        return;
      }

      const actor = (req as AuthenticatedRequest).authUser!;
      const win = getOperatorEditWindow();
      const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';

      try {
        const diskDoc = loadOrInitDiskJournal();
        const { downtimes } = normalizeDowntimesServer(diskDoc);
        const existing = downtimes.find((d) => d.id === id);
        if (!existing) {
          res.status(404).json({ error: 'Запись о простое не найдена.' });
          return;
        }
        const nextDowntimes = downtimes.filter((d) => d.id !== id);
        const nowIso = new Date().toISOString();
        const payload: Record<string, unknown> = {
          ...diskDoc,
          downtimes: nextDowntimes,
          downtimesSeeded: true,
          updatedAt: nowIso,
        };
        writeDiskJournalAtomically(payload);

        const refIso = existing.startIsoDate || existing.endIsoDate;
        activityLog.append({
          userId: actor.id,
          username: actor.username,
          displayName: actor.displayName,
          role: actor.role,
          module: 'equipment',
          action: 'downtime_delete',
          summary: `Удалена запись о простое ${isoToRu(refIso)}: ${existing.reason}`,
          ip: getClientIp(req),
        });

        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          ok: true,
          updatedAt: nowIso,
          data: prepareJournalDocForActor(payload, actor.role),
          serverTodayIso: win.todayIso,
          operatorWindow: win,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Не удалось удалить запись о простое.',
        });
      }
    }
  );

  return router;
}
