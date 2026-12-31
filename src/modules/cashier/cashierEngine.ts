import {
  CashierReceiptDraft,
  DenominationDef,
  DenominationKey,
  ZReportRow,
} from './types';

export const DENOMINATION_DEFS: readonly DenominationDef[] = [
  { key: 'b5000', value: 5000, kind: 'banknote' },
  { key: 'b2000', value: 2000, kind: 'banknote' },
  { key: 'b1000', value: 1000, kind: 'banknote' },
  { key: 'b500', value: 500, kind: 'banknote' },
  { key: 'b200', value: 200, kind: 'banknote' },
  { key: 'b100', value: 100, kind: 'banknote' },
  { key: 'b50', value: 50, kind: 'banknote' },
  { key: 'b10', value: 10, kind: 'banknote', isRedBanknote: true, marginLabel: 'купюра' },
  { key: 'b5', value: 5, kind: 'banknote', isRedBanknote: true },
  { key: 'c10', value: 10, kind: 'coin', isBoldCoin: true, marginLabel: 'МОНЕТЫ' },
  { key: 'c5', value: 5, kind: 'coin', isBoldCoin: true },
  { key: 'c2', value: 2, kind: 'coin' },
  { key: 'c1', value: 1, kind: 'coin' },
] as const;

export const DEFAULT_CASHIER_NAMES: readonly string[] = [
  'Федорова В.О.',
  'Хасанова М.И.',
  'Косаева В.А.',
  'Яланская Л.И.',
];

export function createEmptyCounts(): Record<DenominationKey, number> {
  return {
    b5000: 0,
    b2000: 0,
    b1000: 0,
    b500: 0,
    b200: 0,
    b100: 0,
    b50: 0,
    b10: 0,
    b5: 0,
    c10: 0,
    c5: 0,
    c2: 0,
    c1: 0,
  };
}

export function getTodayIsoLocal(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function createEmptyDraft(cashierName = ''): CashierReceiptDraft {
  return {
    cashierName,
    safeBagNumber: '',
    handoverDate: getTodayIsoLocal(),
    counts: createEmptyCounts(),
    zReports: [],
    note: '',
  };
}

export function isoDateToRu(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

export function computeReceiptTotals(counts: Record<DenominationKey, number>): {
  banknotesCount: number;
  coinsCount: number;
  banknotesTotal: number;
  coinsTotal: number;
  totalAmount: number;
} {
  let banknotesCount = 0;
  let coinsCount = 0;
  let banknotesTotal = 0;
  let coinsTotal = 0;

  for (const def of DENOMINATION_DEFS) {
    const raw = counts[def.key];
    const qty = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
    const sum = qty * def.value;
    if (def.kind === 'banknote') {
      banknotesCount += qty;
      banknotesTotal += sum;
    } else {
      coinsCount += qty;
      coinsTotal += sum;
    }
  }

  return {
    banknotesCount,
    coinsCount,
    banknotesTotal,
    coinsTotal,
    totalAmount: banknotesTotal + coinsTotal,
  };
}

export function computeZReportsSummary(zReports: ZReportRow[], totalCash: number): {
  activeRows: (ZReportRow & { diff: number })[];
  roundedTotal: number;
  exactTotal: number;
  diffTotal: number;
  discrepancy: number;
} {
  const activeRows = zReports
    .filter((r) => r.number.trim().length > 0 || r.exactAmount > 0)
    .map((r) => {
      const exact = Math.round(Math.max(0, r.exactAmount) * 100) / 100;
      const rounded = r.roundedAmount > 0 ? Math.round(r.roundedAmount) : Math.ceil(exact);
      const diff = Math.round((rounded - exact) * 100) / 100;
      return {
        number: r.number.trim(),
        exactAmount: exact,
        roundedAmount: rounded,
        diff,
      };
    });

  const roundedTotal = activeRows.reduce((acc, r) => acc + r.roundedAmount, 0);
  const exactTotal = Math.round(activeRows.reduce((acc, r) => acc + r.exactAmount, 0) * 100) / 100;
  const diffTotal = Math.round(activeRows.reduce((acc, r) => acc + r.diff, 0) * 100) / 100;
  const discrepancy = Math.round((totalCash - roundedTotal) * 100) / 100;

  return {
    activeRows,
    roundedTotal,
    exactTotal,
    diffTotal,
    discrepancy,
  };
}

export function formatRuMoneyInt(value: number): string {
  return Math.round(value).toLocaleString('ru-RU');
}

export function formatRuDecimal2(value: number): string {
  return value.toLocaleString('ru-RU', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatExcelDecimal2(value: number): string {
  return value.toFixed(2).replace('.', ',');
}

export function parseRuDecimalInput(raw: string): number {
  const cleaned = raw.replace(/\s+/g, '').replace(',', '.');
  if (!cleaned) return 0;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100) / 100;
}
