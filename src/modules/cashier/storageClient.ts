import { authFetch } from '../../lib/authClient';
import { computeReceiptTotals, DEFAULT_CASHIER_NAMES } from './cashierEngine';
import { CashierReceiptDraft, CashierReceiptRecord } from './types';

const LOCAL_STORAGE_KEY = 'limon_cashier_receipts_archive_v1';

function sortReceipts(list: CashierReceiptRecord[]): CashierReceiptRecord[] {
  return [...list].sort((a, b) => {
    if (a.handoverDate !== b.handoverDate) return b.handoverDate.localeCompare(a.handoverDate);
    return b.createdAt.localeCompare(a.createdAt);
  });
}

export function loadLocalCashierReceipts(): CashierReceiptRecord[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return sortReceipts(parsed as CashierReceiptRecord[]);
  } catch {
    return [];
  }
}

export function saveLocalCashierReceipts(receipts: CashierReceiptRecord[]): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(sortReceipts(receipts)));
  } catch {
    // Ignore storage quota errors
  }
}

function mergeCashierNames(serverCashiers: string[], receipts: CashierReceiptRecord[]): string[] {
  const seen = new Set<string>();
  const list: string[] = [];
  const add = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    list.push(trimmed);
  };
  for (const c of serverCashiers) add(c);
  for (const c of DEFAULT_CASHIER_NAMES) add(c);
  for (const r of receipts) add(r.cashierName);
  return list;
}

export async function loadCashierArchive(): Promise<{
  receipts: CashierReceiptRecord[];
  cashiers: string[];
  storageMode: 'server' | 'browser';
}> {
  try {
    const res = await authFetch('/api/cashier/receipts', {
      method: 'GET',
      cache: 'no-store',
    });
    if (res.ok) {
      const json = (await res.json()) as {
        receipts?: CashierReceiptRecord[];
        cashiers?: string[];
      };
      const receipts = sortReceipts(Array.isArray(json.receipts) ? json.receipts : []);
      saveLocalCashierReceipts(receipts);
      return {
        receipts,
        cashiers: mergeCashierNames(Array.isArray(json.cashiers) ? json.cashiers : [], receipts),
        storageMode: 'server',
      };
    }
  } catch {
    // Fallback to browser cache
  }

  const local = loadLocalCashierReceipts();
  return {
    receipts: local,
    cashiers: mergeCashierNames([], local),
    storageMode: 'browser',
  };
}

export async function createCashierReceipt(
  draft: CashierReceiptDraft,
  markPrinted: boolean
): Promise<{ receipt: CashierReceiptRecord; storageMode: 'server' | 'browser' }> {
  try {
    const res = await authFetch('/api/cashier/receipts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...draft, markPrinted }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      receipt?: CashierReceiptRecord;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(json.error || 'Не удалось сохранить квитанцию в архив.');
    }
    if (json.receipt) {
      const existing = loadLocalCashierReceipts();
      saveLocalCashierReceipts([
        json.receipt,
        ...existing.filter((r) => r.id !== json.receipt!.id),
      ]);
      return { receipt: json.receipt, storageMode: 'server' };
    }
  } catch (err) {
    // Re-throw explicit server validation/auth errors; only fallback on network offline
    if (err instanceof Error && !/failed to fetch|networkerror/i.test(err.message)) {
      throw err;
    }
  }

  const now = new Date().toISOString();
  const totals = computeReceiptTotals(draft.counts);
  const localRecord: CashierReceiptRecord = {
    ...draft,
    id: `cr_local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    banknotesTotal: totals.banknotesTotal,
    coinsTotal: totals.coinsTotal,
    totalAmount: totals.totalAmount,
    printedCount: markPrinted ? 1 : 0,
    lastPrintedAt: markPrinted ? now : null,
    createdAt: now,
    updatedAt: now,
    createdBy: 'Оператор (локально)',
  };
  const next = [localRecord, ...loadLocalCashierReceipts()];
  saveLocalCashierReceipts(next);
  return { receipt: localRecord, storageMode: 'browser' };
}

export async function updateCashierReceipt(
  id: string,
  draft: CashierReceiptDraft,
  markPrinted: boolean
): Promise<{ receipt: CashierReceiptRecord; storageMode: 'server' | 'browser' }> {
  try {
    const res = await authFetch(`/api/cashier/receipts/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...draft, markPrinted }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      receipt?: CashierReceiptRecord;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(json.error || 'Не удалось обновить квитанцию.');
    }
    if (json.receipt) {
      const existing = loadLocalCashierReceipts();
      saveLocalCashierReceipts(
        existing.map((r) => (r.id === json.receipt!.id ? json.receipt! : r))
      );
      return { receipt: json.receipt, storageMode: 'server' };
    }
  } catch (err) {
    if (err instanceof Error && !/failed to fetch|networkerror/i.test(err.message)) {
      throw err;
    }
  }

  const existing = loadLocalCashierReceipts();
  const prev = existing.find((r) => r.id === id);
  const now = new Date().toISOString();
  const totals = computeReceiptTotals(draft.counts);
  const updated: CashierReceiptRecord = {
    ...(prev || {
      id,
      printedCount: 0,
      lastPrintedAt: null,
      createdAt: now,
      createdBy: 'Оператор (локально)',
    }),
    ...draft,
    banknotesTotal: totals.banknotesTotal,
    coinsTotal: totals.coinsTotal,
    totalAmount: totals.totalAmount,
    printedCount: (prev?.printedCount || 0) + (markPrinted ? 1 : 0),
    lastPrintedAt: markPrinted ? now : prev?.lastPrintedAt ?? null,
    updatedAt: now,
  };
  saveLocalCashierReceipts(existing.map((r) => (r.id === id ? updated : r)));
  return { receipt: updated, storageMode: 'browser' };
}

export async function markCashierReceiptPrinted(id: string): Promise<CashierReceiptRecord | null> {
  try {
    const res = await authFetch(`/api/cashier/receipts/${encodeURIComponent(id)}/printed`, {
      method: 'POST',
    });
    if (res.ok) {
      const json = (await res.json().catch(() => ({}))) as { receipt?: CashierReceiptRecord };
      if (json.receipt) {
        const existing = loadLocalCashierReceipts();
        saveLocalCashierReceipts(
          existing.map((r) => (r.id === json.receipt!.id ? json.receipt! : r))
        );
        return json.receipt;
      }
    }
  } catch {
    // Non-blocking
  }
  return null;
}

export async function deleteCashierReceipt(id: string): Promise<void> {
  const res = await authFetch(`/api/cashier/receipts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    throw new Error(json.error || 'Не удалось удалить квитанцию из архива.');
  }
  const existing = loadLocalCashierReceipts();
  saveLocalCashierReceipts(existing.filter((r) => r.id !== id));
}

export interface CashierReconcileResult {
  handoverDate: string;
  shiftKind: 'day' | 'night' | 'all';
  journalCashM3: number | null;
  journalCashShifts: {
    shiftKind: string;
    filler: string;
    soldCashM3: number;
  }[];
  plannedFiller: string | null;
  shelfConfigured: boolean;
  shelfCashM3: number | null;
  shelfCashRub: number | null;
  shelfError: string | null;
}

export async function reconcileCashierWithStation(params: {
  handoverDate: string;
  shiftKind?: 'day' | 'night' | 'all';
  fetchShelf?: boolean;
}): Promise<CashierReconcileResult> {
  const res = await authFetch('/api/cashier/reconcile-cash', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      handoverDate: params.handoverDate,
      shiftKind: params.shiftKind || 'all',
      fetchShelf: Boolean(params.fetchShelf),
    }),
  });
  const json = (await res.json().catch(() => ({}))) as Partial<CashierReconcileResult> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(json.error || 'Не удалось выполнить сверку с журналом и Shelf.');
  }
  return {
    handoverDate: json.handoverDate || params.handoverDate,
    shiftKind: json.shiftKind || 'all',
    journalCashM3: typeof json.journalCashM3 === 'number' ? json.journalCashM3 : null,
    journalCashShifts: Array.isArray(json.journalCashShifts) ? json.journalCashShifts : [],
    plannedFiller: typeof json.plannedFiller === 'string' && json.plannedFiller ? json.plannedFiller : null,
    shelfConfigured: Boolean(json.shelfConfigured),
    shelfCashM3: typeof json.shelfCashM3 === 'number' ? json.shelfCashM3 : null,
    shelfCashRub: typeof json.shelfCashRub === 'number' ? json.shelfCashRub : null,
    shelfError: typeof json.shelfError === 'string' ? json.shelfError : null,
  };
}

