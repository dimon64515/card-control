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

const MAX_JOURNAL_JSON_BYTES = 10 * 1024 * 1024; // 10 MB

interface SelectOption {
  value: string;
  label: string;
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
  if (obj.entries.length > 50_000) return false;
  return true;
}

export function createEquipmentRouter(rootDir: string): Router {
  const router = express.Router();
  const dataDir = path.join(rootDir, 'data');
  const journalFilePath = path.join(dataDir, 'equipment-journal.json');

  router.use(express.json({ limit: '10mb' }));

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

  // Save equipment journal JSON atomically to disk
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
      const payload = {
        ...req.body,
        updatedAt: new Date().toISOString(),
      };
      const serialized = JSON.stringify(payload, null, 2);
      if (Buffer.byteLength(serialized, 'utf-8') > MAX_JOURNAL_JSON_BYTES) {
        res.status(413).json({ error: 'Размер данных журнала превышает 10 МБ.' });
        return;
      }
      const tmpPath = `${journalFilePath}.tmp`;
      fs.writeFileSync(tmpPath, serialized, 'utf-8');
      fs.renameSync(tmpPath, journalFilePath);

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ ok: true, updatedAt: payload.updatedAt });
    } catch {
      res.status(500).json({ error: 'Не удалось сохранить журнал оборудования на диск.' });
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
