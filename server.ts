import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_SHELF_BASE_URL,
  MAX_SHELF_RESPONSE_BYTES,
  fetchShelfReportCsv,
  getShelfCredentials,
  getValidatedShelfBaseUrl,
  hasActiveShelfSession,
  isSameOriginOrFetchHeader,
  validateShelfReportRequest,
} from './server/shelfSession.ts';
import { createEquipmentRouter } from './server/equipmentRouter.ts';
import { createScheduleRouter } from './server/scheduleRouter.ts';
import { createCashierRouter } from './server/cashierRouter.ts';
import { AuthStore } from './server/authStore.ts';
import { ActivityLogStore } from './server/activityLog.ts';
import { CardsAuditStore } from './server/cardsStore.ts';
import { createCardsAndDigestRouter } from './server/cardsRouter.ts';
import { createSkuRouter } from './server/skuRouter.ts';
import { SkuTelemetryStore } from './server/skuStore.ts';
import { startStationBackgroundScheduler } from './server/stationScheduler.ts';
import {
  AuthenticatedRequest,
  createAuthAndAdminRouter,
  createAuthMiddleware,
  getClientIp,
} from './server/authRouter.ts';
import { stationLiveHub } from './server/liveEvents.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = __dirname;
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const ALLOWED_TIMESHEET_EXTS = new Set(['.xlsm', '.xlsx', '.xls', '.csv']);

function getConfiguredTimesheetPath(): { fullPath: string; fileName: string } | null {
  const raw = (process.env.TIMESHEET_FILE_PATH || '').trim();
  if (!raw) return null;
  const resolved = path.resolve(raw);
  const ext = path.extname(resolved).toLowerCase();
  if (!ALLOWED_TIMESHEET_EXTS.has(ext)) return null;
  return { fullPath: resolved, fileName: path.basename(resolved) };
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');

  const authStore = new AuthStore(ROOT_DIR);
  const activityLog = new ActivityLogStore(ROOT_DIR);
  const cardsStore = new CardsAuditStore(ROOT_DIR);
  const skuStore = new SkuTelemetryStore(ROOT_DIR);
  const { resolveActorOrOperator, requireRole } = createAuthMiddleware(authStore);

  // Mount SKU Compressor TCP :1966 & CSV import router before equipment router
  app.use('/api/equipment/sku', createSkuRouter(ROOT_DIR, authStore, activityLog, skuStore));

  // Mount isolated Equipment Production Metrics module router before the 64kb parser
  // so multi-year JSON journals (up to 20 MB) save cleanly to disk.
  app.use('/api/equipment', createEquipmentRouter(ROOT_DIR, authStore, activityLog));

  // Mount Shift Schedule module router before the 64kb parser
  app.use('/api/schedule', createScheduleRouter(ROOT_DIR, authStore, activityLog));

  // Mount Cashier Shift Handover Receipts archive router before the 64kb parser
  app.use('/api/cashier', createCashierRouter(ROOT_DIR, authStore, activityLog));

  // Mount shared Cards Audit state & Shift Digest router before the 64kb parser (up to 25 MB)
  app.use('/api', createCardsAndDigestRouter(ROOT_DIR, authStore, activityLog, cardsStore));

  app.use(express.json({ limit: '64kb' }));

  // Auth, RBAC users management, and activity audit log routes
  app.use('/api', createAuthAndAdminRouter(authStore, activityLog));

  // Live LAN synchronization stream (Server-Sent Events, role-filtered)
  app.get('/api/events', resolveActorOrOperator, (req: Request, res: Response) => {
    const actor = (req as AuthenticatedRequest).authUser!;
    stationLiveHub.subscribe(req, res, actor.role);
  });

  // Start server-side background scheduler (Shelf auto-sync + optional Telegram shift digest + optional SKU auto-poll)
  startStationBackgroundScheduler(ROOT_DIR, cardsStore, activityLog, skuStore);

  // Status endpoint — used by CLI health probe and UI; never returns credentials, cookies, or full filesystem paths
  app.get('/api/shelf/status', (_req: Request, res: Response) => {
    let baseUrl = DEFAULT_SHELF_BASE_URL;
    let urlValid = true;
    try {
      baseUrl = getValidatedShelfBaseUrl();
    } catch {
      urlValid = false;
    }

    const creds = getShelfCredentials();
    const tsInfo = getConfiguredTimesheetPath();
    let timesheetExists = false;
    let timesheetMtime: string | null = null;
    if (tsInfo) {
      try {
        const st = fs.statSync(tsInfo.fullPath);
        if (st.isFile() && st.size <= MAX_SHELF_RESPONSE_BYTES) {
          timesheetExists = true;
          timesheetMtime = st.mtime.toISOString();
        }
      } catch {
        timesheetExists = false;
      }
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured: Boolean(creds && urlValid),
      baseUrl,
      hasActiveSession: hasActiveShelfSession(),
      timesheetConfigured: Boolean(tsInfo),
      timesheetExists,
      timesheetFileName: tsInfo?.fileName ?? null,
      timesheetMtime,
    });
  });

  // Download fresh discount-card report CSV directly from Shelf GasStation (Admin / Manager only)
  app.post(
    '/api/shelf/report',
    resolveActorOrOperator,
    requireRole('admin', 'manager'),
    async (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    let baseUrl: string;
    let params;
    try {
      baseUrl = getValidatedShelfBaseUrl();
      params = validateShelfReportRequest(req.body, 'ReportDocumentDiscard');
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Некорректные параметры запроса.',
      });
      return;
    }

    try {
      const { buffer, fileName } = await fetchShelfReportCsv(baseUrl, params, true);
      const actor = (req as AuthenticatedRequest).authUser!;
      activityLog.append({
        userId: actor.id,
        username: actor.username,
        displayName: actor.displayName,
        role: actor.role,
        module: 'cards',
        action: 'shelf_cards_sync',
        summary: `Загружен отчёт по дисконтным картам из Shelf (${params.dateBegin} – ${params.dateEnd})`,
        details: `Файл: ${fileName}`,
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
            ? 'Превышено время ожидания ответа от сервера Shelf GasStation (25 сек). Проверьте интернет или доступность kabinet.gaz-limon.crazedns.ru.'
            : err.message
          : 'Ошибка при загрузке отчёта из Shelf GasStation.';
      res.status(502).json({ error: msg });
    }
  });

  // Read server-configured local XLSM timesheet from disk (Admin / Manager only; path comes ONLY from .env)
  app.get(
    '/api/timesheet/local',
    resolveActorOrOperator,
    requireRole('admin', 'manager'),
    (req: Request, res: Response) => {
    const tsInfo = getConfiguredTimesheetPath();
    if (!tsInfo) {
      res.status(404).json({
        error: 'Путь к табелю TIMESHEET_FILE_PATH не настроен в файле .env.',
      });
      return;
    }

    try {
      const stat = fs.statSync(tsInfo.fullPath);
      if (!stat.isFile()) {
        res.status(400).json({ error: 'Указанный в TIMESHEET_FILE_PATH путь не является файлом.' });
        return;
      }
      if (stat.size > MAX_SHELF_RESPONSE_BYTES) {
        res.status(413).json({ error: 'Файл табеля превышает допустимый размер 25 МБ.' });
        return;
      }

      const data = fs.readFileSync(tsInfo.fullPath);
      const actor = (req as AuthenticatedRequest).authUser!;
      activityLog.append({
        userId: actor.id,
        username: actor.username,
        displayName: actor.displayName,
        role: actor.role,
        module: 'cards',
        action: 'timesheet_local_sync',
        summary: `Загружен локальный файл табеля «${tsInfo.fileName}»`,
        ip: getClientIp(req),
      });
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Timesheet-Filename', encodeURIComponent(tsInfo.fileName));
      res.setHeader('X-Timesheet-Mtime', stat.mtime.toISOString());
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(data);
    } catch {
      res.status(404).json({
        error: `Не удалось прочитать файл табеля «${tsInfo.fileName}». Проверьте путь TIMESHEET_FILE_PATH в .env.`,
      });
    }
  });

  // JSON 404 for unknown /api routes
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API маршрут не найден.' });
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (isProd && fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    app.use(express.static(DIST_DIR));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';

  app.listen(port, host, () => {
    console.log(`[Limon] Server running at http://localhost:${port} (${isProd ? 'production' : 'dev'})`);
  });
}

void createApp();
