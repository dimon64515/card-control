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

const MAX_JOURNAL_JSON_BYTES = 20 * 1024 * 1024; // 20 MB (~25+ years of shifts)
const BACKUP_FILE_RE = /^equipment-journal_(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})_(auto|manual|pre-restore|pre-import)\.json$/;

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
  // Prevent same-second overwrite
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

export function createEquipmentRouter(rootDir: string): Router {
  const router = express.Router();
  const dataDir = path.join(rootDir, 'data');
  const backupsDir = path.join(dataDir, 'equipment-backups');
  const journalFilePath = path.join(dataDir, 'equipment-journal.json');

  router.use(express.json({ limit: '20mb' }));

  // Load saved local equipment journal JSON
  router.get('/journal', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!fs.existsSync(journalFilePath)) {
        res.status(200).json({ exists: false, data: null });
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
        data: parsed,
      });
    } catch {
      res.status(500).json({ error: 'Не удалось прочитать локальный файл журнала оборудования.' });
    }
  });

  // Save equipment journal JSON atomically to disk (+ automatic rotated backups)
  router.put('/journal', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    if (!isValidJournalPayload(req.body)) {
      res.status(400).json({ error: 'Некорректная структура данных журнала оборудования.' });
      return;
    }

    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const backupCfg = extractBackupConfig(req.body);
      const forceReason =
        req.query.backupReason === 'pre-import' ? ('pre-import' as const) : null;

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
      // Compact JSON keeps multi-year files small and fast to write
      const serialized = JSON.stringify(payload);
      if (Buffer.byteLength(serialized, 'utf-8') > MAX_JOURNAL_JSON_BYTES) {
        res.status(413).json({ error: 'Размер данных журнала превышает 20 МБ.' });
        return;
      }
      const tmpPath = `${journalFilePath}.tmp`;
      fs.writeFileSync(tmpPath, serialized, 'utf-8');
      fs.renameSync(tmpPath, journalFilePath);

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        updatedAt: payload.updatedAt,
        backupCreated,
      });
    } catch {
      res.status(500).json({ error: 'Не удалось сохранить журнал оборудования на диск.' });
    }
  });

  // List available JSON backups
  router.get('/backups', (_req: Request, res: Response) => {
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

  // Create an immediate manual backup
  router.post('/backups', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }
    try {
      const maxBackupsRaw = Number(req.body?.maxBackups);
      const maxBackups =
        Number.isFinite(maxBackupsRaw) && maxBackupsRaw >= 3 && maxBackupsRaw <= 200
          ? Math.round(maxBackupsRaw)
          : 30;
      const reason: BackupReason =
        req.body?.reason === 'pre-import' ? 'pre-import' : 'manual';

      // If current payload was supplied and disk file doesn't exist yet, persist it first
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
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ ok: true, backup: created });
    } catch {
      res.status(500).json({ error: 'Не удалось создать резервную копию журнала.' });
    }
  });

  // Restore journal from a specific backup (creates a safety pre-restore backup first)
  router.post('/backups/restore', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }
    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : '';
    if (!BACKUP_FILE_RE.test(fileName)) {
      res.status(400).json({ error: 'Некорректное имя файла резервной копии.' });
      return;
    }
    const sourcePath = path.join(backupsDir, fileName);
    if (!fs.existsSync(sourcePath)) {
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

      // Safety snapshot before restoring
      if (fs.existsSync(journalFilePath)) {
        createBackupFromDiskFile(journalFilePath, backupsDir, 'pre-restore', 50);
      }

      fs.mkdirSync(dataDir, { recursive: true });
      const tmpPath = `${journalFilePath}.tmp`;
      fs.writeFileSync(tmpPath, raw, 'utf-8');
      fs.renameSync(tmpPath, journalFilePath);

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ ok: true, data: parsed });
    } catch {
      res.status(500).json({ error: 'Не удалось восстановить журнал из резервной копии.' });
    }
  });

  // Download a backup JSON file
  router.get('/backups/:fileName/download', (req: Request, res: Response) => {
    const fileName = typeof req.params.fileName === 'string' ? req.params.fileName.trim() : '';
    if (!BACKUP_FILE_RE.test(fileName)) {
      res.status(400).json({ error: 'Некорректное имя файла резервной копии.' });
      return;
    }
    const sourcePath = path.join(backupsDir, fileName);
    if (!fs.existsSync(sourcePath)) {
      res.status(404).json({ error: 'Файл резервной копии не найден.' });
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(sourcePath);
  });

  // Delete a specific backup file
  router.delete('/backups/:fileName', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }
    const fileName = typeof req.params.fileName === 'string' ? req.params.fileName.trim() : '';
    if (!BACKUP_FILE_RE.test(fileName)) {
      res.status(400).json({ error: 'Некорректное имя файла резервной копии.' });
      return;
    }
    const targetPath = path.join(backupsDir, fileName);
    if (!fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Файл резервной копии не найден.' });
      return;
    }
    try {
      fs.unlinkSync(targetPath);
      res.status(200).json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Не удалось удалить файл резервной копии.' });
    }
  });

  // Discover available report types & payment filters from Shelf /report page
  router.get('/shelf/reports', async (_req: Request, res: Response) => {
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
  });

  // Download realization/shift CSV report from Shelf for selected reportCode & period
  router.post('/shelf/realization', async (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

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

    try {
      const { buffer, fileName } = await fetchShelfReportCsv(baseUrl, params, true);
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
