import express from 'express';
import type { Request, Response, Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { isSameOriginOrFetchHeader } from './shelfSession.ts';
import { AuthStore } from './authStore.ts';
import { ActivityLogStore } from './activityLog.ts';
import {
  AuthenticatedRequest,
  createAuthMiddleware,
  getClientIp,
} from './authRouter.ts';

const MAX_SCHEDULE_JSON_BYTES = 5 * 1024 * 1024; // 5 MB

function isValidSchedulePayload(body: unknown): body is Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const obj = body as Record<string, unknown>;
  if (!Array.isArray(obj.groups) || !Array.isArray(obj.employees)) return false;
  if (!obj.months || typeof obj.months !== 'object' || Array.isArray(obj.months)) {
    return false;
  }
  return true;
}

export function createScheduleRouter(
  rootDir: string,
  authStore: AuthStore,
  activityLog: ActivityLogStore
): Router {
  const router = express.Router();
  const { resolveActorOrOperator, requireRole } = createAuthMiddleware(authStore);
  const dataDir = path.join(rootDir, 'data');
  const scheduleFilePath = path.join(dataDir, 'shift-schedule.json');

  router.use(express.json({ limit: '5mb' }));
  router.use(resolveActorOrOperator);
  router.use(requireRole('admin', 'manager'));

  router.get('/', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!fs.existsSync(scheduleFilePath)) {
        res.status(200).json({ exists: false, data: null });
        return;
      }
      const stat = fs.statSync(scheduleFilePath);
      if (!stat.isFile() || stat.size > MAX_SCHEDULE_JSON_BYTES) {
        res.status(413).json({ error: 'Файл графика сменности превышает допустимый размер.' });
        return;
      }
      const parsed = JSON.parse(fs.readFileSync(scheduleFilePath, 'utf-8'));
      res.status(200).json({ exists: true, data: parsed });
    } catch {
      res.status(500).json({ error: 'Не удалось прочитать файл графика сменности.' });
    }
  });

  router.put('/', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }
    if (!isValidSchedulePayload(req.body)) {
      res.status(400).json({ error: 'Некорректная структура графика сменности.' });
      return;
    }

    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const payload = {
        ...req.body,
        updatedAt: new Date().toISOString(),
      };
      const serialized = JSON.stringify(payload);
      if (Buffer.byteLength(serialized, 'utf-8') > MAX_SCHEDULE_JSON_BYTES) {
        res.status(413).json({ error: 'Размер данных графика превышает 5 МБ.' });
        return;
      }
      const tmpPath = `${scheduleFilePath}.tmp`;
      fs.writeFileSync(tmpPath, serialized, 'utf-8');
      fs.renameSync(tmpPath, scheduleFilePath);

      const actor = (req as AuthenticatedRequest).authUser;
      if (actor) {
        const monthsCount = Object.keys(
          (payload as { months?: Record<string, unknown> }).months ?? {}
        ).length;
        activityLog.append({
          userId: actor.id,
          username: actor.username,
          displayName: actor.displayName,
          role: actor.role,
          module: 'equipment',
          action: 'schedule_save',
          summary: `Обновлён график сменности (месяцев: ${monthsCount})`,
          ip: getClientIp(req),
        });
      }

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ ok: true, updatedAt: payload.updatedAt });
    } catch {
      res.status(500).json({ error: 'Не удалось сохранить график сменности на диск.' });
    }
  });

  return router;
}
