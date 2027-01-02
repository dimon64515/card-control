import express from 'express';
import type { Request, Response, Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  EquipmentShiftKind,
  ShelfRealizationConfig,
  SkuTelemetrySnapshot,
  SkuUnitId,
} from '../src/modules/equipment/types.ts';
import {
  groupSnapshotsIntoShiftImports,
  parseKompressorConsoleText,
  parseKompressorWatchCsv,
  resolveUnitIdFromIpOrName,
  parseSkuDurationToMinutes,
} from '../src/modules/equipment/skuEngine.ts';
import { AuthStore } from './authStore.ts';
import { ActivityLogStore } from './activityLog.ts';
import { AuthenticatedRequest, createAuthMiddleware, getClientIp } from './authRouter.ts';
import { isSameOriginOrFetchHeader, decodeShelfTextBuffer } from './shelfSession.ts';
import {
  normalizeSkuConfigServer,
  pollConfiguredSkuUnits,
  resolveActiveCalibrationServer,
} from './skuClient.ts';
import { SkuTelemetryStore } from './skuStore.ts';
import {
  getOperatorEditWindow,
  isShiftEditableByOperator,
  prepareJournalDocForActor,
  readEquipmentJournalFromDisk,
} from './equipmentRouter.ts';
import { writeJsonAtomicSync } from './fileLock.ts';
import { getRequestClientId, stationLiveHub } from './liveEvents.ts';

const MAX_WATCH_CSV_BYTES = 25 * 1024 * 1024;
const MAX_JOURNAL_BYTES = 20 * 1024 * 1024;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const SHIFT_ORDER: Record<string, number> = {
  '00:00 - 08:00': 0,
  day: 1,
  night: 2,
};

function getConfiguredWatchCsvPath(): { fullPath: string; fileName: string } | null {
  const raw = (process.env.SKU_WATCH_CSV_PATH || '').trim();
  if (!raw) return null;
  const resolved = path.resolve(raw);
  const ext = path.extname(resolved).toLowerCase();
  if (ext !== '.csv' && ext !== '.txt' && ext !== '.log') return null;
  return { fullPath: resolved, fileName: path.basename(resolved) };
}

function isValidIngestBearer(req: Request): boolean {
  const configured = (process.env.SKU_INGEST_TOKEN || '').trim();
  if (!configured || configured.length < 12) return false;
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return false;
  const provided = auth.slice(7).trim();
  const a = Buffer.from(configured, 'utf-8');
  const b = Buffer.from(provided, 'utf-8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function addDaysIsoServer(isoDate: string, delta: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function isoToRu(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

function createEmptyDayShifts(isoDate: string): Record<string, unknown>[] {
  const kinds: EquipmentShiftKind[] = isoDate.endsWith('-01')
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

export function createSkuRouter(
  rootDir: string,
  authStore: AuthStore,
  activityLog: ActivityLogStore,
  skuStore: SkuTelemetryStore
): Router {
  const router = express.Router();
  const { resolveActorOrOperator } = createAuthMiddleware(authStore);
  const journalFilePath = path.join(rootDir, 'data', 'equipment-journal.json');

  router.use(express.json({ limit: '15mb' }));

  const getJournalAndConfigs = () => {
    const doc = readEquipmentJournalFromDisk(rootDir);
    const settings =
      doc?.settings && typeof doc.settings === 'object'
        ? (doc.settings as Record<string, unknown>)
        : {};
    const skuConfig = normalizeSkuConfigServer(settings.skuConfig);
    const shelfCfg = (settings.shelfConfig || {
      dayStartTime: '08:10',
      nightStartTime: '20:10',
    }) as Pick<ShelfRealizationConfig, 'dayStartTime' | 'nightStartTime'>;
    return { doc, skuConfig, shelfCfg };
  };

  // Optional push endpoint for external kompressor_watch.py (Bearer SKU_INGEST_TOKEN OR authenticated admin/manager)
  router.post('/ingest', (req: Request, res: Response, next) => {
    if (isValidIngestBearer(req)) {
      const { skuConfig } = getJournalAndConfigs();
      const body = req.body as Record<string, unknown>;
      const items = Array.isArray(body?.snapshots) ? body.snapshots : [body];
      const accepted: SkuTelemetrySnapshot[] = [];

      for (const raw of items) {
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        const ip = typeof r.ip === 'string' ? r.ip.trim() : '';
        const name = typeof r.name === 'string' ? r.name.trim() : '';
        const unitId = resolveUnitIdFromIpOrName(ip, name, skuConfig.units);
        if (!unitId) continue;
        const xm3 = typeof r.xm3 === 'string' ? r.xm3.trim() : '';
        const xm4 = typeof r.xm4 === 'string' ? r.xm4.trim() : '';
        const x9 = typeof r.x9 === 'string' ? r.x9.trim() : '';
        const readingMin =
          typeof r.readingMin === 'number' && Number.isFinite(r.readingMin)
            ? Math.round(r.readingMin)
            : parseSkuDurationToMinutes(xm3);
        const toRemainingMin =
          typeof r.toRemainingMin === 'number' && Number.isFinite(r.toRemainingMin)
            ? Math.round(r.toRemainingMin)
            : parseSkuDurationToMinutes(xm4);
        const now = new Date();
        const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
        accepted.push({
          id: `ing_${Date.now()}_${unitId}_${crypto.randomUUID().slice(0, 6)}`,
          unitId,
          ip: ip || skuConfig.units.find((u) => u.unitId === unitId)?.ip || '',
          port: 1966,
          capturedAt: typeof r.capturedAt === 'string' ? r.capturedAt : now.toISOString(),
          localDateTime:
            typeof r.localDateTime === 'string'
              ? r.localDateTime
              : `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`,
          source: 'ingest',
          online: r.online !== false,
          name: name || unitId.toUpperCase(),
          pusk: Boolean(r.pusk),
          xm3,
          xm4,
          x9,
          readingMin,
          toRemainingMin,
          flags: Array.isArray(r.flags) ? r.flags.map((x) => (x ? 1 : 0)).slice(0, 18) : [],
          values:
            r.values && typeof r.values === 'object' && !Array.isArray(r.values)
              ? (r.values as SkuTelemetrySnapshot['values'])
              : {},
          calibrated: Boolean(r.calibrated),
        });
      }

      if (accepted.length === 0) {
        res.status(400).json({ error: 'Не распознано ни одного снимка СКУ.' });
        return;
      }

      const saved = skuStore.recordSnapshots(accepted, { markPoll: true });
      stationLiveHub.broadcast({
        module: 'equipment',
        action: 'sku_telemetry_updated',
        summary: `Получены показания СКУ (${accepted.map((s) => s.unitId.toUpperCase()).join(', ')})`,
        actorName: 'СКУ-агент',
      });
      res.status(200).json({ ok: true, accepted: accepted.length, historyCount: saved.history.length });
      return;
    }
    next();
  });

  // All remaining endpoints use standard session/operator auth
  router.use(resolveActorOrOperator);

  // GET /api/equipment/sku/status
  router.get('/status', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const { skuConfig } = getJournalAndConfigs();
    const store = skuStore.load();
    const { meta: calibMeta } = resolveActiveCalibrationServer(skuConfig);
    const watchInfo = getConfiguredWatchCsvPath();

    let watchCsvExists = false;
    let watchCsvMtime: string | null = null;
    if (watchInfo) {
      try {
        const st = fs.statSync(watchInfo.fullPath);
        if (st.isFile() && st.size <= MAX_WATCH_CSV_BYTES) {
          watchCsvExists = true;
          watchCsvMtime = st.mtime.toISOString();
        }
      } catch {
        watchCsvExists = false;
      }
    }

    res.status(200).json({
      config: {
        ...skuConfig,
        // Keep payload light; full calibration text is already inside journal settings for managers
        calibrationText: undefined,
      },
      latestByUnit: store.latestByUnit,
      historyCount: store.history.length,
      lastPollAt: store.lastPollAt,
      calibration: calibMeta,
      watchCsvConfigured: Boolean(watchInfo),
      watchCsvExists,
      watchCsvFileName: watchInfo?.fileName ?? null,
      watchCsvMtime,
    });
  });

  // POST /api/equipment/sku/poll — live TCP :1966 poll of configured units
  router.post('/poll', async (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    const actor = (req as AuthenticatedRequest).authUser!;
    const { skuConfig } = getJournalAndConfigs();

    const rawUnitIds = Array.isArray(req.body?.unitIds)
      ? (req.body.unitIds as unknown[]).filter(
          (id): id is SkuUnitId => id === 'ku1' || id === 'ku2' || id === 'ku3'
        )
      : undefined;

    try {
      const { results, calibrationMeta } = await pollConfiguredSkuUnits(skuConfig, rawUnitIds);
      const saved = skuStore.recordSnapshots(results, { markPoll: true });

      const onlineUnits = results.filter((r) => r.online);
      activityLog.append({
        userId: actor.id,
        username: actor.username,
        displayName: actor.displayName,
        role: actor.role,
        module: 'equipment',
        action: 'sku_poll',
        summary: `Опрос СКУ по TCP :${skuConfig.port} — на связи ${onlineUnits.length} из ${results.length}`,
        details: results
          .map((r) =>
            r.online
              ? `${r.unitId.toUpperCase()} (${r.ip}): ${r.xm3 || '—'}, ${r.pusk ? 'ПУСК' : 'стоп'}`
              : `${r.unitId.toUpperCase()} (${r.ip}): ${r.error || 'нет связи'}`
          )
          .join('\n'),
        ip: getClientIp(req),
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        polledAt: saved.lastPollAt || new Date().toISOString(),
        results,
        latestByUnit: saved.latestByUnit,
        calibration: calibrationMeta,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Ошибка при опросе компрессоров СКУ.',
      });
    }
  });

  // POST /api/equipment/sku/import-csv — parse kompressor_watch.csv (uploaded, server file, or console output)
  router.post('/import-csv', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    const { skuConfig, shelfCfg } = getJournalAndConfigs();
    const source = req.body?.source === 'server_file'
      ? 'server_file'
      : req.body?.source === 'console'
        ? 'console'
        : 'upload';

    let text = '';
    let fileName =
      typeof req.body?.fileName === 'string' && req.body.fileName.trim()
        ? req.body.fileName.trim().slice(0, 120)
        : 'kompressor_watch.csv';

    if (source === 'server_file') {
      const watchInfo = getConfiguredWatchCsvPath();
      if (!watchInfo) {
        res.status(404).json({
          error: 'Путь SKU_WATCH_CSV_PATH не настроен в файле .env на сервере.',
        });
        return;
      }
      try {
        const stat = fs.statSync(watchInfo.fullPath);
        if (!stat.isFile()) {
          res.status(400).json({ error: 'SKU_WATCH_CSV_PATH не является файлом.' });
          return;
        }
        if (stat.size > MAX_WATCH_CSV_BYTES) {
          res.status(413).json({ error: 'Файл kompressor_watch.csv превышает 25 МБ.' });
          return;
        }
        const buf = fs.readFileSync(watchInfo.fullPath);
        text = decodeShelfTextBuffer(buf).text;
        fileName = watchInfo.fileName;
      } catch {
        res.status(404).json({
          error: `Не удалось прочитать файл «${watchInfo.fileName}». Проверьте путь SKU_WATCH_CSV_PATH в .env.`,
        });
        return;
      }
    } else {
      text = typeof req.body?.text === 'string' ? req.body.text : '';
      if (!text.trim()) {
        res.status(400).json({ error: 'Передан пустой файл или текст для импорта.' });
        return;
      }
    }

    if (source === 'console') {
      const snapshots = parseKompressorConsoleText(text, skuConfig.units);
      if (snapshots.length === 0) {
        res.status(400).json({
          error:
            'В тексте не найдено строк формата kompressor_watch.py (ожидается строка вида «HH:MM:SS 192.168.3.105 Shelf 720 ... | наработка ...»).',
        });
        return;
      }
      const saved = skuStore.recordSnapshots(snapshots);
      const shifts = groupSnapshotsIntoShiftImports(snapshots, shelfCfg);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        fileName: 'Вывод консоли СКУ',
        totalRows: snapshots.length,
        skippedRows: 0,
        warnings: [],
        shifts,
        latestByUnit: saved.latestByUnit,
        historyCount: saved.history.length,
      });
      return;
    }

    const parsed = parseKompressorWatchCsv(text, skuConfig.units, shelfCfg);
    if (parsed.snapshots.length === 0) {
      res.status(400).json({
        error:
          parsed.warnings[0] ||
          'В CSV не найдено распознанных строк с показаниями КУ (проверьте столбцы datetime, xm3, ip, name).',
      });
      return;
    }

    const saved = skuStore.recordSnapshots(parsed.snapshots);

    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      fileName,
      totalRows: parsed.totalRows,
      skippedRows: parsed.skippedRows,
      warnings: parsed.warnings,
      shifts: parsed.shifts,
      latestByUnit: saved.latestByUnit,
      historyCount: saved.history.length,
    });
  });

  // GET /api/equipment/sku/history
  router.get('/history', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const { shelfCfg } = getJournalAndConfigs();
    const store = skuStore.load();
    const unitParam = typeof req.query.unitId === 'string' ? req.query.unitId : '';
    const limitRaw = Number(req.query.limit);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(500, Math.round(limitRaw)) : 120;

    const filtered =
      unitParam === 'ku1' || unitParam === 'ku2' || unitParam === 'ku3'
        ? store.history.filter((s) => s.unitId === unitParam)
        : store.history;

    const recent = filtered.slice(-limit).reverse();
    const shifts = groupSnapshotsIntoShiftImports(store.history, shelfCfg);

    res.status(200).json({
      snapshots: recent,
      shifts: shifts.slice(-60).reverse(),
    });
  });

  // POST /api/equipment/sku/apply — write selected KU1/KU2/KU3 readings into Equipment Journal
  router.post('/apply', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    const actor = (req as AuthenticatedRequest).authUser!;
    const win = getOperatorEditWindow();
    const source: 'sku_live' | 'sku_csv' = req.body?.source === 'sku_csv' ? 'sku_csv' : 'sku_live';
    const rawUpdates = Array.isArray(req.body?.updates) ? req.body.updates : [];

    if (rawUpdates.length === 0 || rawUpdates.length > 500) {
      res.status(400).json({ error: 'Не выбрано ни одной смены для записи показаний КУ.' });
      return;
    }

    interface CleanUpdate {
      isoDate: string;
      shiftKind: EquipmentShiftKind;
      ku1ReadingMin?: number | null;
      ku2ReadingMin?: number | null;
      ku3ReadingMin?: number | null;
    }

    const updates: CleanUpdate[] = [];
    for (const u of rawUpdates) {
      if (!u || typeof u !== 'object') continue;
      const item = u as Record<string, unknown>;
      const isoDate = typeof item.isoDate === 'string' ? item.isoDate.trim() : '';
      const shiftKind = typeof item.shiftKind === 'string' ? item.shiftKind.trim() : '';
      if (!ISO_DATE_RE.test(isoDate)) continue;
      if (shiftKind !== 'day' && shiftKind !== 'night' && shiftKind !== '00:00 - 08:00') continue;

      if (actor.role === 'operator' && !isShiftEditableByOperator(isoDate, shiftKind, win)) {
        res.status(403).json({
          error: `Оператор может записывать показания КУ только в пределах рабочего окна (±3 дня). Смена за ${isoToRu(isoDate)} заблокирована.`,
        });
        return;
      }

      const normMin = (v: unknown): number | null | undefined => {
        if (v === undefined) return undefined;
        if (v === null) return null;
        const n = Number(v);
        return Number.isFinite(n) && n >= 0 && n <= 10_000_000 ? Math.round(n) : undefined;
      };

      const ku1 = normMin(item.ku1ReadingMin);
      const ku2 = normMin(item.ku2ReadingMin);
      const ku3 = normMin(item.ku3ReadingMin);
      if (ku1 === undefined && ku2 === undefined && ku3 === undefined) continue;

      updates.push({
        isoDate,
        shiftKind,
        ...(ku1 !== undefined ? { ku1ReadingMin: ku1 } : {}),
        ...(ku2 !== undefined ? { ku2ReadingMin: ku2 } : {}),
        ...(ku3 !== undefined ? { ku3ReadingMin: ku3 } : {}),
      });
    }

    if (updates.length === 0) {
      res.status(400).json({ error: 'Нет валидных показаний КУ для сохранения.' });
      return;
    }

    try {
      const diskDoc = readEquipmentJournalFromDisk(rootDir) || {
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
      };

      const entries = Array.isArray(diskDoc.entries)
        ? [...(diskDoc.entries as Record<string, unknown>[])]
        : [];
      const byKey = new Map<string, Record<string, unknown>>();
      let maxExistingIso = '';
      for (const e of entries) {
        if (e && typeof e.isoDate === 'string' && typeof e.shiftKind === 'string') {
          byKey.set(`${e.isoDate}__${e.shiftKind}`, { ...e });
          if (!maxExistingIso || e.isoDate > maxExistingIso) maxExistingIso = e.isoDate;
        }
      }

      const nowIso = new Date().toISOString();
      const summaryLines: string[] = [];

      // Fill missing intermediate dates up to max applied date so calendar stays continuous
      const maxTargetIso = updates.reduce((m, u) => (!m || u.isoDate > m ? u.isoDate : m), '');
      if (maxExistingIso && maxTargetIso > maxExistingIso) {
        let cursor = addDaysIsoServer(maxExistingIso, 1);
        let guard = 0;
        while (cursor < maxTargetIso && guard < 366) {
          for (const s of createEmptyDayShifts(cursor)) {
            const k = `${s.isoDate}__${s.shiftKind}`;
            if (!byKey.has(k)) byKey.set(k, s);
          }
          cursor = addDaysIsoServer(cursor, 1);
          guard += 1;
        }
      }

      for (const u of updates) {
        // Ensure all shifts for this date exist
        for (const s of createEmptyDayShifts(u.isoDate)) {
          const k = `${s.isoDate}__${s.shiftKind}`;
          if (!byKey.has(k)) byKey.set(k, s);
        }

        const key = `${u.isoDate}__${u.shiftKind}`;
        const existing = byKey.get(key) || {
          id: `${u.isoDate}_${u.shiftKind === '00:00 - 08:00' ? '00-08' : u.shiftKind}`,
          isoDate: u.isoDate,
          shiftKind: u.shiftKind,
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
        };

        const patched: Record<string, unknown> = {
          ...existing,
          ...(u.ku1ReadingMin !== undefined ? { ku1ReadingMin: u.ku1ReadingMin } : {}),
          ...(u.ku2ReadingMin !== undefined ? { ku2ReadingMin: u.ku2ReadingMin } : {}),
          ...(u.ku3ReadingMin !== undefined ? { ku3ReadingMin: u.ku3ReadingMin } : {}),
          kuSource: source,
          kuSyncedAt: nowIso,
        };
        byKey.set(key, patched);

        const parts: string[] = [];
        const fmt = (m: number | null | undefined) =>
          typeof m === 'number'
            ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`
            : null;
        if (u.ku1ReadingMin !== undefined && fmt(u.ku1ReadingMin)) parts.push(`КУ1=${fmt(u.ku1ReadingMin)}`);
        if (u.ku2ReadingMin !== undefined && fmt(u.ku2ReadingMin)) parts.push(`КУ2=${fmt(u.ku2ReadingMin)}`);
        if (u.ku3ReadingMin !== undefined && fmt(u.ku3ReadingMin)) parts.push(`КУ3=${fmt(u.ku3ReadingMin)}`);
        summaryLines.push(`${isoToRu(u.isoDate)} (${u.shiftKind === 'day' ? 'день' : u.shiftKind === 'night' ? 'ночь' : u.shiftKind}): ${parts.join(', ')}`);
      }

      const sortedEntries = Array.from(byKey.values()).sort((a, b) => {
        const da = String(a.isoDate || '');
        const db = String(b.isoDate || '');
        if (da !== db) return da.localeCompare(db);
        return (SHIFT_ORDER[String(a.shiftKind)] ?? 9) - (SHIFT_ORDER[String(b.shiftKind)] ?? 9);
      });

      const payload: Record<string, unknown> = {
        ...diskDoc,
        entries: sortedEntries,
        updatedAt: nowIso,
      };

      fs.mkdirSync(path.dirname(journalFilePath), { recursive: true });
      writeJsonAtomicSync(journalFilePath, payload, { maxBytes: MAX_JOURNAL_BYTES });

      const summary =
        updates.length === 1
          ? `Импорт показаний КУ (${source === 'sku_csv' ? 'CSV' : 'СКУ TCP'}) — ${summaryLines[0]}`
          : `Импорт показаний КУ (${source === 'sku_csv' ? 'CSV' : 'СКУ TCP'}) по ${updates.length} сменам`;

      activityLog.append({
        userId: actor.id,
        username: actor.username,
        displayName: actor.displayName,
        role: actor.role,
        module: 'equipment',
        action: 'sku_apply_readings',
        summary: summary.slice(0, 480),
        details: summaryLines.slice(0, 20).join('\n'),
        ip: getClientIp(req),
      });

      stationLiveHub.broadcast({
        module: 'equipment',
        action: 'sku_apply_readings',
        summary,
        actorName: actor.displayName,
        clientId: getRequestClientId(req) || undefined,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        appliedCount: updates.length,
        updatedAt: nowIso,
        data: prepareJournalDocForActor(payload, actor.role),
        serverTodayIso: win.todayIso,
        operatorWindow: win,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Не удалось сохранить показания КУ в журнал.',
      });
    }
  });

  return router;
}
