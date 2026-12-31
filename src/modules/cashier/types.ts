export type DenominationKey =
  | 'b5000'
  | 'b2000'
  | 'b1000'
  | 'b500'
  | 'b200'
  | 'b100'
  | 'b50'
  | 'b10'
  | 'b5'
  | 'c10'
  | 'c5'
  | 'c2'
  | 'c1';

export type DenominationKind = 'banknote' | 'coin';

export interface DenominationDef {
  key: DenominationKey;
  value: number;
  kind: DenominationKind;
  /** Red italic emphasis on receipt (10 and 5 ruble banknotes) */
  isRedBanknote?: boolean;
  /** Bold emphasis on receipt (10 and 5 ruble coins) */
  isBoldCoin?: boolean;
  /** Side margin callout label matching the Excel receipt screenshot */
  marginLabel?: 'купюра' | 'МОНЕТЫ';
}

export interface ZReportRow {
  number: string;
  exactAmount: number;
  roundedAmount: number;
}

export interface CashierReceiptDraft {
  cashierName: string;
  safeBagNumber: string;
  handoverDate: string; // YYYY-MM-DD
  counts: Record<DenominationKey, number>;
  zReports: ZReportRow[];
  note: string;
}

export interface CashierReceiptRecord extends CashierReceiptDraft {
  id: string;
  banknotesTotal: number;
  coinsTotal: number;
  totalAmount: number;
  printedCount: number;
  lastPrintedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

export type CashierSubView = 'entry' | 'archive';
