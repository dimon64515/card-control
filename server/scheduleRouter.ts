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
import { withFileLock, writeJsonAtomicSync } from './fileLock.ts';
import { getRequestClientId, stationLiveHub } from './liveEvents.ts';
import {
  applyPendingScheduleMigrations,
  createDefaultScheduleDocument,
} from '../src/modules/schedule/defaultData.ts';
import type { ShiftScheduleDocument } from '../src/modules/schedule/types.ts';

const MAX_SCHEDULE_JSON_BYTES = 5 * 1024 * 1024; // 5 MB
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidSchedulePayload(body: unknown): body is Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const obj = body as Record<string, unknown>;
  if (!Array.isArray(obj.groups) || !Array.isArray(obj.employees)) return false;
  if (!obj.months || typeof obj.months !== 'object' || Array.isArray(obj.months)) {
    return false;
  }
  return true;
}

export function ensureScheduleFileSynced(rootDir: string): ShiftScheduleDocument | null {
  const scheduleFilePath = path.join(rootDir, 'data', 'shift-schedule.json');
  try {
    if (!fs.existsSync(scheduleFilePath)) {
      const seeded = createDefaultScheduleDocument();
      writeJsonAtomicSync(scheduleFilePath, seeded, { maxBytes: MAX_SCHEDULE_JSON_BYTES });
      return seeded;
    }
    const stat = fs.statSync(scheduleFilePath);
    if (!stat.isFile() || stat.size > MAX_SCHEDULE_JSON_BYTES) {
      return null;
    }
    const parsed = JSON.parse(fs.readFileSync(scheduleFilePath, 'utf-8')) as unknown;
    if (!isValidSchedulePayload(parsed)) {
      return null;
    }
    const doc = parsed as unknown as ShiftScheduleDocument;
    const migrated = applyPendingScheduleMigrations(doc);
    if (migrated.changed) {
      writeJsonAtomicSync(scheduleFilePath, migrated.doc, { maxBytes: MAX_SCHEDULE_JSON_BYTES });
      return migrated.doc;
    }
    return doc;
  } catch {
    return null;
  }
}

function formatFullNameShortRu(fullName: string): string {
  const cleaned = (fullName || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  const parts = cleaned.split(' ');
  if (parts.length === 1) return parts[0];
  const surname = parts[0];
  if (parts.length === 2 && /^[А-ЯЁA-Z]\.(?:[А-ЯЁA-Z]\.)?$/i.test(parts[1])) {
    return `${surname} ${parts[1].toUpperCase()}`;
  }
  const initials = parts
    .slice(1, 3)
    .map((p) => {
      const ch = p.replace(/[^А-ЯЁA-Zа-яёa-z]/g, '')[0];
      return ch ? `${ch.toUpperCase()}.` : '';
    })
    .join('');
  return initials ? `${surname} ${initials}` : surname;
}

interface RawScheduleEmployee {
  id?: string;
  groupId?: string;
  fullName?: string;
  isTrainee?: boolean;
}

interface RawScheduleCell {
  code?: string;
}

export function resolvePlannedShiftCrewFromDisk(
  rootDir: string,
  isoDate: string,
  shiftKind: 'day' | 'night' | '00:00 - 08:00'
): {
  hasSchedule: boolean;
  plannedMachinist: string | null;
  plannedFiller: string | null;
  machinists: string[];
  fillers: string[];
} {
  if (!ISO_DATE_RE.test(isoDate)) {
    return {
      hasSchedule: false,
      plannedMachinist: null,
      plannedFiller: null,
      machinists: [],
      fillers: [],
    };
  }

  try {
    const parsed = ensureScheduleFileSynced(rootDir) as {
      employees?: RawScheduleEmployee[];
      months?: Record<string, { cells?: Record<string, RawScheduleCell[]> }>;
    } | null;
    if (!parsed) {
      return {
        hasSchedule: false,
        plannedMachinist: null,
        plannedFiller: null,
        machinists: [],
        fillers: [],
      };
    }

    const monthKey = isoDate.slice(0, 7);
    const dayIndex = Number(isoDate.slice(8, 10)) - 1;
    const monthData = parsed.months?.[monthKey];
    const employees = Array.isArray(parsed.employees) ? parsed.employees : [];
    if (!monthData?.cells || dayIndex < 0 || dayIndex > 30) {
      return {
        hasSchedule: false,
        plannedMachinist: null,
        plannedFiller: null,
        machinists: [],
        fillers: [],
      };
    }

    const machinists: string[] = [];
    const fillers: string[] = [];

    for (const emp of employees) {
      if (!emp?.id || !emp.fullName || emp.isTrainee) continue;
      const cell = monthData.cells[emp.id]?.[dayIndex];
      const code = cell?.code || 'EMPTY';

      let matches = false;
      if (shiftKind === 'day') {
        matches = code === 'S24' || code === 'D12';
      } else if (shiftKind === 'night') {
        matches = code === 'S24' || code === 'N4';
      } else if (shiftKind === '00:00 - 08:00') {
        matches = code === 'H8';
      }

      if (!matches) continue;
      const shortName = formatFullNameShortRu(emp.fullName);
      if (!shortName) continue;

      if (emp.groupId === 'machinists') {
        machinists.push(shortName);
      } else if (emp.groupId === 'fillers') {
        fillers.push(shortName);
      }
    }

    return {
      hasSchedule: true,
      plannedMachinist: machinists[0] ?? null,
      plannedFiller: fillers[0] ?? null,
      machinists,
      fillers,
    };
  } catch {
    return {
      hasSchedule: false,
      plannedMachinist: null,
      plannedFiller: null,
      machinists: [],
      fillers: [],
    };
  }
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

  // Ensure schedule file is seeded and one-time schedule migrations (e.g. Jan 2027) apply automatically on startup
  ensureScheduleFileSynced(rootDir);

  router.use(express.json({ limit: '5mb' }));
  router.use(resolveActorOrOperator);

  // Read-only planned shift crew lookup (available to Operators too for Shift Handoff & Cashier)
  router.get('/shift-crew', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const dateRaw = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    const shiftRaw = typeof req.query.shift === 'string' ? req.query.shift.trim() : 'day';
    if (!ISO_DATE_RE.test(dateRaw)) {
      res.status(400).json({ error: 'Некорректная дата (ожидается ГГГГ-ММ-ДД).' });
      return;
    }
    const shiftKind: 'day' | 'night' | '00:00 - 08:00' =
      shiftRaw === 'night' || shiftRaw === '00:00 - 08:00' ? shiftRaw : 'day';

    const crew = resolvePlannedShiftCrewFromDisk(rootDir, dateRaw, shiftKind);
    res.status(200).json({
      isoDate: dateRaw,
      shiftKind,
      ...crew,
    });
  });

  router.use(requireRole('admin', 'manager'));

  router.get('/', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const synced = ensureScheduleFileSynced(rootDir);
      if (synced) {
        res.status(200).json({ exists: true, data: synced });
        return;
      }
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

  router.put('/', async (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }
    if (!isValidSchedulePayload(req.body)) {
      res.status(400).json({ error: 'Некорректная структура графика сменности.' });
      return;
    }

    try {
      const payload = await withFileLock(scheduleFilePath, () => {
        let existingApplied: string[] = [];
        if (fs.existsSync(scheduleFilePath)) {
          try {
            const diskDoc = JSON.parse(fs.readFileSync(scheduleFilePath, 'utf-8')) as {
              appliedMigrations?: unknown;
            };
            if (Array.isArray(diskDoc?.appliedMigrations)) {
              existingApplied = diskDoc.appliedMigrations.filter(
                (x): x is string => typeof x === 'string'
              );
            }
          } catch {
            // ignore
          }
        }
        const incomingApplied = Array.isArray(req.body.appliedMigrations)
          ? (req.body.appliedMigrations as unknown[]).filter(
              (x): x is string => typeof x === 'string'
            )
          : [];
        const mergedApplied = Array.from(new Set([...existingApplied, ...incomingApplied]));

        const nextPayload = {
          ...req.body,
          ...(mergedApplied.length > 0 ? { appliedMigrations: mergedApplied } : {}),
          updatedAt: new Date().toISOString(),
        };
        writeJsonAtomicSync(scheduleFilePath, nextPayload, { maxBytes: MAX_SCHEDULE_JSON_BYTES });
        return nextPayload;
      });

      const actor = (req as AuthenticatedRequest).authUser;
      const monthsCount = Object.keys(
        (payload as { months?: Record<string, unknown> }).months ?? {}
      ).length;
      if (actor) {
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

      stationLiveHub.broadcast({
        module: 'schedule',
        action: 'schedule_save',
        summary: `Обновлён график сменности`,
        actorName: actor?.displayName || 'Система',
        clientId: getRequestClientId(req),
        updatedAt: payload.updatedAt,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ ok: true, updatedAt: payload.updatedAt });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Не удалось сохранить график сменности на диск.',
      });
    }
  });

  return router;
}
