import express from 'express';
import type { Request, Response, Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  fetchShelfReportCsv,
  fetchShelfReportPageHtml,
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

export function getServerTodayIso(): string {
  const now = new Date();
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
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

function coreSettingsComparable(settings: unknown): string {
  if (!settings || typeof settings !== 'object') return '{}';
  const s = settings as Record<string, unknown>;
  return JSON.stringify({
    elecMultiplier: s.elecMultiplier,
    dailyColNMode: s.dailyColNMode,
    imbalanceGreenMaxM3: s.imbalanceGreenMaxM3,
    shelfConfig: s.shelfConfig,
    backupConfig: s.backupConfig,
  });
}

function validateOperatorJournalMutation(
  existingDoc: Record<string, unknown> | null,
  incomingDoc: Record<string, unknown>,
  todayIso: string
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

  // Verify no existing non-today entry was deleted or modified, and no existing today entry was deleted
  for (const [id, oldEntry] of existingById.entries()) {
    const newEntry = incomingById.get(id);
    if (!newEntry) {
      return `Оператор не может удалять смены из журнала (${isoToRu(oldEntry.isoDate)}).`;
    }
    if (oldEntry.isoDate !== todayIso) {
      if (normalizeEntryComparable(oldEntry) !== normalizeEntryComparable(newEntry)) {
        return `Оператор может редактировать только сегодняшний день (${isoToRu(todayIso)}). Изменение за ${isoToRu(oldEntry.isoDate)} запрещено.`;
      }
    }
  }

  // Verify no new entry for a non-today date was added
  for (const [id, newEntry] of incomingById.entries()) {
    if (!existingById.has(id) && newEntry.isoDate !== todayIso) {
      return `Оператор может добавлять или редактировать смены только за сегодняшний день (${isoToRu(todayIso)}).`;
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
    if (!value || seen.has(value)) continue;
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
    const serverTodayIso = getServerTodayIso();
    try {
      if (!fs.existsSync(journalFilePath)) {
        res.status(200).json({ exists: false, data: null, serverTodayIso });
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
        updatedAt: stat.mtime.toISOString(),
        serverTodayIso,
        data: parsed,
      });
    } catch {
      res.status(500).json({ error: 'Не удалось прочитать локальный файл журнала оборудования.' });
    }
  });

  // Save equipment journal JSON atomically to disk (+ RBAC enforcement + audit diff log + auto backups)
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
    const todayIso = getServerTodayIso();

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

    // Strict server-side RBAC: Operator may ONLY edit/add today's shifts
    if (actor.role === 'operator') {
      const violation = validateOperatorJournalMutation(existingDoc, req.body, todayIso);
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
      });
    } catch {
      res.status(500).json({ error: 'Не удалось сохранить журнал оборудования на диск.' });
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
      res.status(200).json({ backups, currentSizeBytes });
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

  // Download realization/shift CSV report from Shelf (Operators restricted to today only)
  router.post('/shelf/realization', async (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    const actor = (req as AuthenticatedRequest).authUser!;
    const todayIso = getServerTodayIso();

    let baseUrl: string;
    let params;
    try {
      baseUrl = getValidatedShelfBaseUrl();
      params = validateShelfReportRequest(req.body, 'ReportSale');
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Некорректные параметры запроса реализации.',
      });
      return;
    }

    if (
      actor.role === 'operator' &&
      (params.dateBegin !== todayIso || params.dateEnd !== todayIso)
    ) {
      res.status(403).json({
        error: `Оператор может выгружать реализацию из Shelf только за сегодняшний день (${isoToRu(todayIso)}).`,
      });
      return;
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

  return router;
}
