import express from 'express';
import type { Request, Response, Router } from 'express';
import { AuthStore } from './authStore.ts';
import { ActivityLogStore } from './activityLog.ts';
import {
  AuthenticatedRequest,
  createAuthMiddleware,
  getClientIp,
} from './authRouter.ts';
import { CardsAuditStore } from './cardsStore.ts';
import {
  buildShiftDigest,
  getTelegramConfig,
  runServerShelfCardsSync,
  sendTelegramDigestNow,
} from './stationScheduler.ts';
import { isSameOriginOrFetchHeader } from './shelfSession.ts';
import { getRequestClientId, stationLiveHub } from './liveEvents.ts';

export function createCardsAndDigestRouter(
  rootDir: string,
  authStore: AuthStore,
  activityLog: ActivityLogStore,
  cardsStore: CardsAuditStore
): Router {
  const router = express.Router();
  const { resolveActorOrOperator, requireRole } = createAuthMiddleware(authStore);

  router.use(
    ['/cards', '/digest'],
    express.json({ limit: '25mb' }),
    resolveActorOrOperator,
    requireRole('admin', 'manager')
  );

  // Load shared Cards Audit state from server disk
  router.get('/cards/state', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const state = cardsStore.load();
      res.json({
        exists: cardsStore.exists(),
        state,
        telegramConfigured: Boolean(getTelegramConfig()),
      });
    } catch {
      res.status(500).json({ error: 'Не удалось прочитать серверное хранилище контроля карт.' });
    }
  });

  // Persist shared Cards Audit state atomically to server disk
  router.put('/cards/state', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ error: 'Некорректные данные состояния контроля карт.' });
      return;
    }

    try {
      const patch: Record<string, unknown> = {};
      if (body.rules && typeof body.rules === 'object' && !Array.isArray(body.rules)) {
        patch.rules = body.rules;
      }
      if (
        body.cardProfiles &&
        typeof body.cardProfiles === 'object' &&
        !Array.isArray(body.cardProfiles)
      ) {
        const cleanProfiles: Record<string, unknown> = Object.create(null);
        for (const [k, v] of Object.entries(body.cardProfiles as Record<string, unknown>)) {
          if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
          cleanProfiles[k] = v;
        }
        patch.cardProfiles = cleanProfiles;
      }
      if (body.shelfSync && typeof body.shelfSync === 'object' && !Array.isArray(body.shelfSync)) {
        patch.shelfSync = body.shelfSync;
      }
      if (Array.isArray(body.reports)) {
        patch.reports = body.reports;
      }
      if (body.activeReportId === null || typeof body.activeReportId === 'string') {
        patch.activeReportId = body.activeReportId;
      }
      if (typeof body.telegramDigestEnabled === 'boolean') {
        patch.telegramDigestEnabled = body.telegramDigestEnabled;
      }

      const saved = cardsStore.save(patch);
      const actor = (req as AuthenticatedRequest).authUser;
      stationLiveHub.broadcast({
        module: 'cards',
        action: 'cards_state_update',
        summary: 'Обновлены данные контроля дисконтных карт',
        actorName: actor?.displayName || 'Система',
        clientId: getRequestClientId(req),
        updatedAt: saved.updatedAt,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, updatedAt: saved.updatedAt });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось сохранить состояние контроля карт.',
      });
    }
  });

  // Trigger an immediate server-side Shelf discount-cards sync and store directly on disk
  router.post('/cards/sync-now', async (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }
    const result = await runServerShelfCardsSync(cardsStore, activityLog, 'manual');
    if (!result.ok) {
      res.status(502).json({ error: result.error || 'Не удалось выполнить выгрузку из Shelf.' });
      return;
    }
    const state = cardsStore.load();
    const actor = (req as AuthenticatedRequest).authUser;
    stationLiveHub.broadcast({
      module: 'cards',
      action: 'cards_shelf_sync',
      summary: `Обновлён отчёт Shelf по картам (${result.receiptsCount ?? 0} чеков)`,
      actorName: actor?.displayName || 'Система',
      clientId: getRequestClientId(req),
      updatedAt: state.updatedAt,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, state, fileName: result.fileName, receiptsCount: result.receiptsCount });
  });

  // Unified Shift Digest (Equipment + Cards + Telegram status)
  router.get('/digest', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const digest = buildShiftDigest(rootDir, cardsStore);
      res.json({ digest });
    } catch {
      res.status(500).json({ error: 'Не удалось сформировать сводку за смену.' });
    }
  });

  // Send immediate test / manual digest to Telegram (Admin / Manager)
  router.post('/digest/telegram-test', async (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }
    const actor = (req as AuthenticatedRequest).authUser!;
    const result = await sendTelegramDigestNow(rootDir, cardsStore);
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось отправить сводку в Telegram.' });
      return;
    }
    activityLog.append({
      userId: actor.id,
      username: actor.username,
      displayName: actor.displayName,
      role: actor.role,
      module: 'system',
      action: 'telegram_digest_manual',
      summary: 'Отправлена сводка за смену в Telegram (вручную)',
      ip: getClientIp(req),
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, sentAt: new Date().toISOString() });
  });

  return router;
}
