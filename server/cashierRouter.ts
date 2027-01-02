import crypto from 'node:crypto';
import express from 'express';
import type { Request, Response, Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  decodeShelfTextBuffer,
  fetchShelfReportCsv,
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
import { withFileLock, writeJsonAtomicSync } from './fileLock.ts';
import { getRequestClientId, stationLiveHub } from './liveEvents.ts';
import { readEquipmentJournalFromDisk } from './equipmentRouter.ts';
import { resolvePlannedShiftCrewFromDisk } from './scheduleRouter.ts';

const MAX_ARCHIVE_BYTES = 10 * 1024 * 1024; // 10 MB
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const DENOMINATIONS = [
  { key: 'b5000', value: 5000, kind: 'banknote' },
  { key: 'b2000', value: 2000, kind: 'banknote' },
  { key: 'b1000', value: 1000, kind: 'banknote' },
  { key: 'b500', value: 500, kind: 'banknote' },
  { key: 'b200', value: 200, kind: 'banknote' },
  { key: 'b100', value: 100, kind: 'banknote' },
  { key: 'b50', value: 50, kind: 'banknote' },
  { key: 'b10', value: 10, kind: 'banknote' },
  { key: 'b5', value: 5, kind: 'banknote' },
  { key: 'c10', value: 10, kind: 'coin' },
  { key: 'c5', value: 5, kind: 'coin' },
  { key: 'c2', value: 2, kind: 'coin' },
  { key: 'c1', value: 1, kind: 'coin' },
] as const;

type DenominationKey = (typeof DENOMINATIONS)[number]['key'];

interface ZReportRow {
  number: string;
  exactAmount: number;
  roundedAmount: number;
}

interface StoredCashierReceipt {
  id: string;
  cashierName: string;
  safeBagNumber: string;
  handoverDate: string;
  counts: Record<DenominationKey, number>;
  banknotesTotal: number;
  coinsTotal: number;
  totalAmount: number;
  zReports: ZReportRow[];
  note: string;
  printedCount: number;
  lastPrintedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

interface CashierArchivePayload {
  version: number;
  updatedAt: string;
  receipts: StoredCashierReceipt[];
}

const DEFAULT_CASHIERS = [
  'Федорова В.О.',
  'Хасанова М.И.',
  'Косаева В.А.',
  'Яланская Л.И.',
];

function formatLocalIsoDate(d: Date): string {
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function isoToRu(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

function formatFullNameToShort(fullName: string): string {
  const cleaned = fullName.trim().replace(/\s+/g, ' ');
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

function sanitizeCounts(raw: unknown): Record<DenominationKey, number> {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const counts = {} as Record<DenominationKey, number>;
  for (const d of DENOMINATIONS) {
    const n = Number(obj[d.key]);
    counts[d.key] = Number.isFinite(n) && n > 0 ? Math.min(1_000_000, Math.floor(n)) : 0;
  }
  return counts;
}

function computeTotals(counts: Record<DenominationKey, number>): {
  banknotesTotal: number;
  coinsTotal: number;
  totalAmount: number;
} {
  let banknotesTotal = 0;
  let coinsTotal = 0;
  for (const d of DENOMINATIONS) {
    const sum = counts[d.key] * d.value;
    if (d.kind === 'banknote') {
      banknotesTotal += sum;
    } else {
      coinsTotal += sum;
    }
  }
  return {
    banknotesTotal,
    coinsTotal,
    totalAmount: banknotesTotal + coinsTotal,
  };
}

function sanitizeZReports(raw: unknown): ZReportRow[] {
  if (!Array.isArray(raw)) return [];
  const rows: ZReportRow[] = [];
  for (const item of raw.slice(0, 10)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const number = typeof rec.number === 'string' ? rec.number.trim().slice(0, 32) : '';
    const exactRaw = Number(rec.exactAmount);
    const exactAmount =
      Number.isFinite(exactRaw) && exactRaw >= 0 && exactRaw <= 100_000_000
        ? Math.round(exactRaw * 100) / 100
        : 0;
    if (!number && exactAmount <= 0) continue;
    const roundedRaw = Number(rec.roundedAmount);
    const roundedAmount =
      Number.isFinite(roundedRaw) && roundedRaw >= 0 && roundedRaw <= 100_000_000
        ? Math.round(roundedRaw)
        : Math.ceil(exactAmount);
    rows.push({ number, exactAmount, roundedAmount });
  }
  return rows;
}

function validateReceiptInput(body: unknown): {
  cashierName: string;
  safeBagNumber: string;
  handoverDate: string;
  counts: Record<DenominationKey, number>;
  zReports: ZReportRow[];
  note: string;
} {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Некорректные данные квитанции.');
  }
  const obj = body as Record<string, unknown>;
  const cashierName =
    typeof obj.cashierName === 'string' ? obj.cashierName.trim().replace(/\s+/g, ' ').slice(0, 80) : '';
  if (cashierName.length < 2) {
    throw new Error('Укажите ФИО кассира.');
  }
  const safeBagNumber =
    typeof obj.safeBagNumber === 'string'
      ? obj.safeBagNumber.trim().replace(/\s+/g, '').slice(0, 40)
      : '';
  if (!safeBagNumber) {
    throw new Error('Укажите номер сейфпакета.');
  }
  const handoverDate = typeof obj.handoverDate === 'string' ? obj.handoverDate.trim() : '';
  if (!ISO_DATE_RE.test(handoverDate)) {
    throw new Error('Укажите корректную дату сдачи (ГГГГ-ММ-ДД).');
  }
  const counts = sanitizeCounts(obj.counts);
  const zReports = sanitizeZReports(obj.zReports);
  const note = typeof obj.note === 'string' ? obj.note.trim().slice(0, 300) : '';

  return {
    cashierName,
    safeBagNumber,
    handoverDate,
    counts,
    zReports,
    note,
  };
}

function sortReceipts(list: StoredCashierReceipt[]): StoredCashierReceipt[] {
  return [...list].sort((a, b) => {
    if (a.handoverDate !== b.handoverDate) return b.handoverDate.localeCompare(a.handoverDate);
    return b.createdAt.localeCompare(a.createdAt);
  });
}

function collectCashierSuggestions(rootDir: string, receipts: StoredCashierReceipt[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const add = (raw: string) => {
    const cleaned = raw.trim().replace(/\s+/g, ' ');
    if (!cleaned || cleaned.length < 2) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(cleaned);
  };

  // 1. Default station cashiers first
  for (const name of DEFAULT_CASHIERS) add(name);

  // 2. Previously saved receipts
  for (const r of receipts) add(r.cashierName);

  // 3. Fillers from shift schedule if available on disk
  try {
    const schedulePath = path.join(rootDir, 'data', 'shift-schedule.json');
    if (fs.existsSync(schedulePath)) {
      const parsed = JSON.parse(fs.readFileSync(schedulePath, 'utf-8')) as {
        employees?: { groupId?: string; fullName?: string }[];
      };
      if (Array.isArray(parsed.employees)) {
        for (const emp of parsed.employees) {
          if (emp?.groupId === 'fillers' && typeof emp.fullName === 'string') {
            add(formatFullNameToShort(emp.fullName));
          }
        }
      }
    }
  } catch {
    // Non-blocking
  }

  return result;
}

function isWithinOperatorDays(isoDate: string, maxDeltaDays = 3): boolean {
  const today = new Date();
  const minD = new Date(today);
  minD.setDate(minD.getDate() - maxDeltaDays);
  const maxD = new Date(today);
  maxD.setDate(maxD.getDate() + maxDeltaDays);
  return isoDate >= formatLocalIsoDate(minD) && isoDate <= formatLocalIsoDate(maxD);
}

export function createCashierRouter(
  rootDir: string,
  authStore: AuthStore,
  activityLog: ActivityLogStore
): Router {
  const router = express.Router();
  const { resolveActorOrOperator } = createAuthMiddleware(authStore);
  const dataDir = path.join(rootDir, 'data');
  const archiveFilePath = path.join(dataDir, 'cashier-receipts.json');

  router.use(express.json({ limit: '5mb' }));
  router.use(resolveActorOrOperator);

  const readArchive = (): CashierArchivePayload => {
    try {
      if (!fs.existsSync(archiveFilePath)) {
        return { version: 1, updatedAt: '', receipts: [] };
      }
      const stat = fs.statSync(archiveFilePath);
      if (!stat.isFile() || stat.size > MAX_ARCHIVE_BYTES) {
        return { version: 1, updatedAt: '', receipts: [] };
      }
      const parsed = JSON.parse(fs.readFileSync(archiveFilePath, 'utf-8')) as Partial<CashierArchivePayload>;
      const receipts = Array.isArray(parsed.receipts) ? parsed.receipts : [];
      return {
        version: 1,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : stat.mtime.toISOString(),
        receipts: sortReceipts(receipts),
      };
    } catch {
      return { version: 1, updatedAt: '', receipts: [] };
    }
  };

  const writeArchive = (receipts: StoredCashierReceipt[]): CashierArchivePayload => {
    const payload: CashierArchivePayload = {
      version: 1,
      updatedAt: new Date().toISOString(),
      receipts: sortReceipts(receipts),
    };
    writeJsonAtomicSync(archiveFilePath, payload, { pretty: true, maxBytes: MAX_ARCHIVE_BYTES });
    return payload;
  };

  router.get('/receipts', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const archive = readArchive();
    const cashiers = collectCashierSuggestions(rootDir, archive.receipts);
    res.status(200).json({
      receipts: archive.receipts,
      cashiers,
      updatedAt: archive.updatedAt || null,
    });
  });

  router.post('/receipts', async (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    let input;
    try {
      input = validateReceiptInput(req.body);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Некорректные данные квитанции.',
      });
      return;
    }

    const totals = computeTotals(input.counts);
    const actor = (req as AuthenticatedRequest).authUser;
    const now = new Date().toISOString();
    const markPrinted = Boolean((req.body as Record<string, unknown>)?.markPrinted);

    const record: StoredCashierReceipt = {
      id: `cr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      cashierName: input.cashierName,
      safeBagNumber: input.safeBagNumber,
      handoverDate: input.handoverDate,
      counts: input.counts,
      banknotesTotal: totals.banknotesTotal,
      coinsTotal: totals.coinsTotal,
      totalAmount: totals.totalAmount,
      zReports: input.zReports,
      note: input.note,
      printedCount: markPrinted ? 1 : 0,
      lastPrintedAt: markPrinted ? now : null,
      createdAt: now,
      updatedAt: now,
      createdBy: actor?.displayName || 'Оператор',
    };

    try {
      const updated = await withFileLock(archiveFilePath, () => {
        const archive = readArchive();
        return writeArchive([record, ...archive.receipts]);
      });
      if (actor) {
        activityLog.append({
          userId: actor.id,
          username: actor.username,
          displayName: actor.displayName,
          role: actor.role,
          module: 'cashier',
          action: markPrinted ? 'cashier_receipt_print' : 'cashier_receipt_create',
          summary: `Квитанция кассира: ${record.cashierName}, сейфпакет №${record.safeBagNumber} — ${record.totalAmount.toLocaleString('ru-RU')} ₽`,
          details: `Дата сдачи: ${isoToRu(record.handoverDate)} | Купюры: ${record.banknotesTotal} ₽ | Монеты: ${record.coinsTotal} ₽`,
          ip: getClientIp(req),
        });
      }
      stationLiveHub.broadcast({
        module: 'cashier',
        action: 'cashier_receipt_create',
        summary: `Сейфпакет №${record.safeBagNumber} (${record.cashierName}) — ${record.totalAmount.toLocaleString('ru-RU')} ₽`,
        actorName: actor?.displayName || 'Оператор',
        clientId: getRequestClientId(req),
        updatedAt: updated.updatedAt,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json({
        receipt: record,
        updatedAt: updated.updatedAt,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Не удалось сохранить квитанцию в архив.',
      });
    }
  });

  router.put('/receipts/:id', async (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    const id = String(req.params.id || '').trim();
    if (!id) {
      res.status(400).json({ error: 'Не указан идентификатор квитанции.' });
      return;
    }

    const archive = readArchive();
    const idx = archive.receipts.findIndex((r) => r.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Квитанция не найдена в архиве.' });
      return;
    }

    const existing = archive.receipts[idx];
    const actor = (req as AuthenticatedRequest).authUser!;
    if (actor.role === 'operator' && !isWithinOperatorDays(existing.handoverDate, 3)) {
      res.status(403).json({
        error: 'Оператор может редактировать квитанции только за последние ±3 дня.',
      });
      return;
    }

    let input;
    try {
      input = validateReceiptInput(req.body);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Некорректные данные квитанции.',
      });
      return;
    }

    const totals = computeTotals(input.counts);
    const now = new Date().toISOString();
    const markPrinted = Boolean((req.body as Record<string, unknown>)?.markPrinted);

    const updatedRecord: StoredCashierReceipt = {
      ...existing,
      cashierName: input.cashierName,
      safeBagNumber: input.safeBagNumber,
      handoverDate: input.handoverDate,
      counts: input.counts,
      banknotesTotal: totals.banknotesTotal,
      coinsTotal: totals.coinsTotal,
      totalAmount: totals.totalAmount,
      zReports: input.zReports,
      note: input.note,
      printedCount: existing.printedCount + (markPrinted ? 1 : 0),
      lastPrintedAt: markPrinted ? now : existing.lastPrintedAt,
      updatedAt: now,
    };

    try {
      const saved = await withFileLock(archiveFilePath, () => {
        const fresh = readArchive();
        const freshIdx = fresh.receipts.findIndex((r) => r.id === id);
        if (freshIdx === -1) throw new Error('Квитанция не найдена в архиве.');
        const nextList = [...fresh.receipts];
        nextList[freshIdx] = updatedRecord;
        return writeArchive(nextList);
      });

      activityLog.append({
        userId: actor.id,
        username: actor.username,
        displayName: actor.displayName,
        role: actor.role,
        module: 'cashier',
        action: 'cashier_receipt_update',
        summary: `Обновлена квитанция: ${updatedRecord.cashierName}, сейфпакет №${updatedRecord.safeBagNumber} — ${updatedRecord.totalAmount.toLocaleString('ru-RU')} ₽`,
        details: `Дата сдачи: ${isoToRu(updatedRecord.handoverDate)} (было: ${existing.totalAmount} ₽)`,
        ip: getClientIp(req),
      });
      stationLiveHub.broadcast({
        module: 'cashier',
        action: 'cashier_receipt_update',
        summary: `Обновлён сейфпакет №${updatedRecord.safeBagNumber} (${updatedRecord.cashierName})`,
        actorName: actor.displayName,
        clientId: getRequestClientId(req),
        updatedAt: saved.updatedAt,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        receipt: updatedRecord,
        updatedAt: saved.updatedAt,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Не удалось обновить квитанцию.',
      });
    }
  });

  router.post('/receipts/:id/printed', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    const id = String(req.params.id || '').trim();
    const archive = readArchive();
    const idx = archive.receipts.findIndex((r) => r.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Квитанция не найдена в архиве.' });
      return;
    }

    const now = new Date().toISOString();
    const nextList = [...archive.receipts];
    const target = {
      ...nextList[idx],
      printedCount: (nextList[idx].printedCount || 0) + 1,
      lastPrintedAt: now,
    };
    nextList[idx] = target;

    try {
      writeArchive(nextList);
      const actor = (req as AuthenticatedRequest).authUser;
      if (actor) {
        activityLog.append({
          userId: actor.id,
          username: actor.username,
          displayName: actor.displayName,
          role: actor.role,
          module: 'cashier',
          action: 'cashier_receipt_reprint',
          summary: `Повторная печать квитанции: ${target.cashierName}, сейфпакет №${target.safeBagNumber}`,
          ip: getClientIp(req),
        });
      }
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ receipt: target });
    } catch {
      res.status(500).json({ error: 'Не удалось обновить статус печати.' });
    }
  });

  router.delete('/receipts/:id', async (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    const id = String(req.params.id || '').trim();
    const archive = readArchive();
    const target = archive.receipts.find((r) => r.id === id);
    if (!target) {
      res.status(404).json({ error: 'Квитанция не найдена в архиве.' });
      return;
    }

    const actor = (req as AuthenticatedRequest).authUser!;
    const todayIso = formatLocalIsoDate(new Date());
    if (actor.role === 'operator' && target.createdAt.slice(0, 10) !== todayIso) {
      res.status(403).json({
        error: 'Удалять архивные квитанции за прошлые дни может только Начальник или Администратор.',
      });
      return;
    }

    try {
      const saved = await withFileLock(archiveFilePath, () => {
        const fresh = readArchive();
        return writeArchive(fresh.receipts.filter((r) => r.id !== id));
      });
      activityLog.append({
        userId: actor.id,
        username: actor.username,
        displayName: actor.displayName,
        role: actor.role,
        module: 'cashier',
        action: 'cashier_receipt_delete',
        summary: `Удалена квитанция: ${target.cashierName}, сейфпакет №${target.safeBagNumber} (${target.totalAmount.toLocaleString('ru-RU')} ₽)`,
        details: `Дата сдачи: ${isoToRu(target.handoverDate)}`,
        ip: getClientIp(req),
      });
      stationLiveHub.broadcast({
        module: 'cashier',
        action: 'cashier_receipt_delete',
        summary: `Удалена квитанция сейфпакета №${target.safeBagNumber}`,
        actorName: actor.displayName,
        clientId: getRequestClientId(req),
        updatedAt: saved.updatedAt,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ ok: true, updatedAt: saved.updatedAt });
    } catch {
      res.status(500).json({ error: 'Не удалось удалить квитанцию из архива.' });
    }
  });

  // Reconcile cashier cash handover against Equipment Journal cash m³ and optional live Shelf cash revenue
  router.post('/reconcile-cash', async (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    const handoverDate =
      typeof req.body?.handoverDate === 'string' ? req.body.handoverDate.trim() : '';
    const shiftKindRaw =
      typeof req.body?.shiftKind === 'string' ? req.body.shiftKind.trim() : 'all';
    const fetchShelf = Boolean(req.body?.fetchShelf);

    if (!ISO_DATE_RE.test(handoverDate)) {
      res.status(400).json({ error: 'Укажите корректную дату сдачи (ГГГГ-ММ-ДД).' });
      return;
    }
    const shiftKind: 'day' | 'night' | 'all' =
      shiftKindRaw === 'day' || shiftKindRaw === 'night' ? shiftKindRaw : 'all';

    // 1. Journal cash m³ for this date / shift
    let journalCashM3 = 0;
    let journalCashShifts: { shiftKind: string; filler: string; soldCashM3: number }[] = [];
    let dayStartTime = '08:10';
    let nightStartTime = '20:10';

    const rawJournal = readEquipmentJournalFromDisk(rootDir) as {
      entries?: { isoDate?: string; shiftKind?: string; filler?: string; soldCashM3?: number | null }[];
      settings?: { shelfConfig?: { dayStartTime?: string; nightStartTime?: string; reportCode?: string; productCode?: string } };
    } | null;

    if (rawJournal?.settings?.shelfConfig?.dayStartTime) {
      dayStartTime = rawJournal.settings.shelfConfig.dayStartTime;
    }
    if (rawJournal?.settings?.shelfConfig?.nightStartTime) {
      nightStartTime = rawJournal.settings.shelfConfig.nightStartTime;
    }
    if (Array.isArray(rawJournal?.entries)) {
      for (const e of rawJournal.entries) {
        if (e.isoDate !== handoverDate) continue;
        if (shiftKind !== 'all' && e.shiftKind !== shiftKind) continue;
        const cashVal = typeof e.soldCashM3 === 'number' && Number.isFinite(e.soldCashM3) ? e.soldCashM3 : 0;
        journalCashM3 += cashVal;
        journalCashShifts.push({
          shiftKind: e.shiftKind || 'day',
          filler: (e.filler || '').trim(),
          soldCashM3: Math.round(cashVal * 100) / 100,
        });
      }
      journalCashM3 = Math.round(journalCashM3 * 100) / 100;
    }

    // 2. Planned filler from shift schedule
    const plannedDay = resolvePlannedShiftCrewFromDisk(rootDir, handoverDate, 'day');
    const plannedNight = resolvePlannedShiftCrewFromDisk(rootDir, handoverDate, 'night');
    const plannedFiller =
      shiftKind === 'night'
        ? plannedNight.plannedFiller
        : shiftKind === 'day'
          ? plannedDay.plannedFiller
          : plannedDay.plannedFiller || plannedNight.plannedFiller;

    // 3. Optional live Shelf cash revenue lookup (ReportSaleReturn)
    const shelfConfigured = Boolean(getShelfCredentials());
    let shelfCashM3: number | null = null;
    let shelfCashRub: number | null = null;
    let shelfError: string | null = null;

    if (fetchShelf && shelfConfigured) {
      try {
        const baseUrl = getValidatedShelfBaseUrl();
        const nextDayDate = (() => {
          const [y, m, d] = handoverDate.split('-').map(Number);
          const dt = new Date(Date.UTC(y, m - 1, d + 1));
          const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
          return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
        })();

        const timeRange =
          shiftKind === 'day'
            ? { dateBegin: handoverDate, timeBegin: dayStartTime, dateEnd: handoverDate, timeEnd: nightStartTime }
            : shiftKind === 'night'
              ? { dateBegin: handoverDate, timeBegin: nightStartTime, dateEnd: nextDayDate, timeEnd: dayStartTime }
              : { dateBegin: handoverDate, timeBegin: '00:00', dateEnd: handoverDate, timeEnd: '23:59' };

        const reportCode =
          rawJournal?.settings?.shelfConfig?.reportCode &&
          rawJournal.settings.shelfConfig.reportCode !== 'ReportSale'
            ? rawJournal.settings.shelfConfig.reportCode
            : 'ReportSaleReturn';

        const params = validateShelfReportRequest(
          {
            ...timeRange,
            product: rawJournal?.settings?.shelfConfig?.productCode || '-1',
            document: '-1',
            payment: '-1',
          },
          reportCode
        );

        const { buffer } = await fetchShelfReportCsv(baseUrl, params, true);
        const { text } = decodeShelfTextBuffer(buffer);
        const lines = text
          .replace(/^\uFEFF/, '')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);

        // Parse header & locate payment type, volume, and ruble sum columns
        let headerIdx = -1;
        let delimiter = ';';
        let headers: string[] = [];
        for (let i = 0; i < Math.min(lines.length, 20); i++) {
          const line = lines[i];
          const delim = (line.match(/;/g) || []).length >= (line.match(/,/g) || []).length ? ';' : ',';
          const cols = line.split(delim).map((c) => c.replace(/^"|"$/g, '').trim().toLowerCase());
          const hasPay = cols.some((c) => c.includes('вид оплат') || c.includes('оплат'));
          const hasSum = cols.some((c) => c.includes('сумм') || c.includes('итог') || c.includes('стоим'));
          if (hasPay && hasSum) {
            headerIdx = i;
            delimiter = delim;
            headers = cols;
            break;
          }
        }

        if (headerIdx !== -1) {
          const payIdx = headers.findIndex((c) => c.includes('вид оплат') || c.includes('оплат'));
          const volIdx = headers.findIndex((c) => c.includes('кол') || c.includes('объем') || c.includes('объём') || c.includes('литр') || c.includes('м3'));
          const sumIdx = headers.findIndex(
            (c) => (c.includes('сумм') || c.includes('итог') || c.includes('стоим')) && !c.includes('скид')
          );

          const parseNum = (s: string): number => {
            const clean = s.replace(/\s+/g, '').replace(',', '.').replace(/[^\d.-]/g, '');
            const n = Number(clean);
            return Number.isFinite(n) ? n : 0;
          };

          let totalVol = 0;
          let totalRub = 0;
          let matchedRows = 0;
          for (let i = headerIdx + 1; i < lines.length; i++) {
            const cols = lines[i].split(delimiter).map((c) => c.replace(/^"|"$/g, '').trim());
            const firstLower = (cols[0] || '').toLowerCase();
            if (firstLower.startsWith('итого') || firstLower.startsWith('всего')) continue;
            const payVal = (cols[payIdx] || '').toLowerCase();
            if (payVal.includes('налич') && !payVal.includes('безнал')) {
              const isReturn = lines[i].toLowerCase().includes('возврат');
              const sign = isReturn ? -1 : 1;
              if (volIdx >= 0) totalVol += sign * Math.abs(parseNum(cols[volIdx] || ''));
              if (sumIdx >= 0) totalRub += sign * Math.abs(parseNum(cols[sumIdx] || ''));
              matchedRows++;
            }
          }
          if (matchedRows > 0) {
            shelfCashM3 = Math.round(totalVol * 100) / 100;
            shelfCashRub = Math.round(totalRub * 100) / 100;
          } else {
            shelfCashM3 = 0;
            shelfCashRub = 0;
          }
        } else {
          shelfError = 'Не удалось распознать колонки оплат/сумм в CSV-отчёте Shelf.';
        }
      } catch (err) {
        shelfError = err instanceof Error ? err.message : 'Ошибка запроса к Shelf GasStation.';
      }
    }

    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      handoverDate,
      shiftKind,
      journalCashM3,
      journalCashShifts,
      plannedFiller,
      shelfConfigured,
      shelfCashM3,
      shelfCashRub,
      shelfError,
    });
  });

  return router;
}
