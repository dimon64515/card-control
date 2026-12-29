export interface MigrationShiftEntry {
  id: string;
  isoDate: string;
  shiftKind: '00:00 - 08:00' | 'day' | 'night';
  machinist: string;
  filler: string;
  ku1ReadingMin: number | null;
  ku2ReadingMin: number | null;
  ku3ReadingMin: number | null;
  elecReading: number | null;
  vehiclesCount: number | null;
  soldCashM3: number | null;
  soldBankM3: number | null;
  soldFuelCardM3: number | null;
  soldStatementM3: number | null;
  uzgDirectM3: number | null;
  realizationSource?: string;
}

interface JournalDataMigration {
  id: string;
  label: string;
  entries: MigrationShiftEntry[];
}

const hm = (h: number, m: number): number => h * 60 + m;

/**
 * One-time non-destructive historical shift migrations.
 * Each migration is recorded in `doc.appliedMigrations` so it runs strictly once
 * per station and NEVER overwrites locally entered shift data or resurrects deleted rows later.
 */
export const JOURNAL_DATA_MIGRATIONS: JournalDataMigration[] = [
  {
    id: 'hist_2026_12_23_27',
    label: 'Исторические данные АГНКС (23.12.2026 – 27.12.2026)',
    entries: [
      {
        id: '2026-12-23_day',
        isoDate: '2026-12-23',
        shiftKind: 'day',
        machinist: 'Лисовик А.Ю.',
        filler: 'Косаева В.А.',
        ku1ReadingMin: hm(14063, 39),
        ku2ReadingMin: hm(12311, 48),
        ku3ReadingMin: hm(14935, 1),
        elecReading: 32574.735,
        vehiclesCount: 451,
        soldCashM3: 7185.72,
        soldBankM3: 3310.49,
        soldFuelCardM3: 0,
        soldStatementM3: 646.85,
        uzgDirectM3: 22371425,
        realizationSource: 'manual',
      },
      {
        id: '2026-12-23_night',
        isoDate: '2026-12-23',
        shiftKind: 'night',
        machinist: 'Лисовик А.Ю.',
        filler: 'Хасанова М.И.',
        ku1ReadingMin: hm(14066, 59),
        ku2ReadingMin: hm(12313, 31),
        ku3ReadingMin: hm(14936, 31),
        elecReading: 32580.159,
        vehiclesCount: 148,
        soldCashM3: 2514.13,
        soldBankM3: 907.92,
        soldFuelCardM3: 0,
        soldStatementM3: 93.85,
        uzgDirectM3: 22374767,
        realizationSource: 'manual',
      },
      {
        id: '2026-12-24_day',
        isoDate: '2026-12-24',
        shiftKind: 'day',
        machinist: 'Кухно А.В.',
        filler: 'Яланская Л.И.',
        ku1ReadingMin: hm(14075, 2),
        ku2ReadingMin: hm(12319, 11),
        ku3ReadingMin: hm(14943, 3),
        elecReading: 32595.173,
        vehiclesCount: 463,
        soldCashM3: 7614.34,
        soldBankM3: 2978.56,
        soldFuelCardM3: 0,
        soldStatementM3: 675.88,
        uzgDirectM3: 22385357,
        realizationSource: 'manual',
      },
      {
        id: '2026-12-24_night',
        isoDate: '2026-12-24',
        shiftKind: 'night',
        machinist: 'Кухно А.В.',
        filler: 'Косаева В.А.',
        ku1ReadingMin: hm(14079, 1),
        ku2ReadingMin: hm(12320, 5),
        ku3ReadingMin: hm(14944, 52),
        elecReading: 32601.421,
        vehiclesCount: 170,
        soldCashM3: 2772.65,
        soldBankM3: 1332.86,
        soldFuelCardM3: 0,
        soldStatementM3: 75.02,
        uzgDirectM3: 22389267,
        realizationSource: 'manual',
      },
      {
        id: '2026-12-25_day',
        isoDate: '2026-12-25',
        shiftKind: 'day',
        machinist: 'Бабаев Р.З.',
        filler: 'Федорова В.О.',
        ku1ReadingMin: hm(14087, 42),
        ku2ReadingMin: hm(12327, 17),
        ku3ReadingMin: hm(14952, 23),
        elecReading: 32617.633,
        vehiclesCount: 492,
        soldCashM3: 8437.62,
        soldBankM3: 2962.13,
        soldFuelCardM3: 31.11,
        soldStatementM3: 766.94,
        uzgDirectM3: 22400710,
        realizationSource: 'manual',
      },
      {
        id: '2026-12-25_night',
        isoDate: '2026-12-25',
        shiftKind: 'night',
        machinist: 'Бабаев Р.З.',
        filler: 'Яланская Л.И.',
        ku1ReadingMin: hm(14090, 37),
        ku2ReadingMin: hm(12329, 5),
        ku3ReadingMin: hm(14954, 5),
        elecReading: 32622.925,
        vehiclesCount: 153,
        soldCashM3: 2377.61,
        soldBankM3: 981.45,
        soldFuelCardM3: 0,
        soldStatementM3: 60.1,
        uzgDirectM3: 22403953,
        realizationSource: 'manual',
      },
      {
        id: '2026-12-26_day',
        isoDate: '2026-12-26',
        shiftKind: 'day',
        machinist: 'Яланский И.В.',
        filler: 'Хасанова М.И.',
        ku1ReadingMin: hm(14097, 53),
        ku2ReadingMin: hm(12333, 20),
        ku3ReadingMin: hm(14961, 5),
        elecReading: 32636.442,
        vehiclesCount: 450,
        soldCashM3: 6492.46,
        soldBankM3: 3110.68,
        soldFuelCardM3: 0,
        soldStatementM3: 427.63,
        uzgDirectM3: 22413420,
        realizationSource: 'manual',
      },
      {
        id: '2026-12-26_night',
        isoDate: '2026-12-26',
        shiftKind: 'night',
        machinist: 'Яланский И.В.',
        filler: 'Федорова В.О.',
        ku1ReadingMin: hm(14100, 59),
        ku2ReadingMin: hm(12333, 43),
        ku3ReadingMin: hm(14961, 55),
        elecReading: 32640.548,
        vehiclesCount: 121,
        soldCashM3: 1798.61,
        soldBankM3: 763.69,
        soldFuelCardM3: 0,
        soldStatementM3: 0,
        uzgDirectM3: 22415893,
        realizationSource: 'manual',
      },
      {
        id: '2026-12-27_day',
        isoDate: '2026-12-27',
        shiftKind: 'day',
        machinist: 'Лисовик А.Ю.',
        filler: 'Косаева В.А.',
        ku1ReadingMin: hm(14107, 45),
        ku2ReadingMin: hm(12338, 4),
        ku3ReadingMin: hm(14966, 37),
        elecReading: 32652.501,
        vehiclesCount: 400,
        soldCashM3: 6007.48,
        soldBankM3: 2516.18,
        soldFuelCardM3: 0,
        soldStatementM3: 173.5,
        uzgDirectM3: 22423967,
        realizationSource: 'manual',
      },
      {
        id: '2026-12-27_night',
        isoDate: '2026-12-27',
        shiftKind: 'night',
        machinist: 'Лисовик А.Ю.',
        filler: 'Хасанова М.И.',
        ku1ReadingMin: hm(14111, 11),
        ku2ReadingMin: hm(12339, 48),
        ku3ReadingMin: hm(14967, 58),
        elecReading: 32657.711,
        vehiclesCount: 143,
        soldCashM3: 2393.74,
        soldBankM3: 833.64,
        soldFuelCardM3: 0,
        soldStatementM3: 84.86,
        uzgDirectM3: 22427133,
        realizationSource: 'manual',
      },
    ],
  },
];

export function applyPendingJournalMigrations<
  T extends { id: string; isoDate: string; shiftKind: string },
>(
  doc: Record<string, unknown>,
  hasEntryData: (entry: T) => boolean,
  sortEntriesFn: (entries: T[]) => T[]
): { changed: boolean; doc: Record<string, unknown>; mergedCount: number } {
  if (!Array.isArray(doc.entries) || doc.entries.length === 0) {
    return { changed: false, doc, mergedCount: 0 };
  }

  const applied = Array.isArray(doc.appliedMigrations)
    ? doc.appliedMigrations.filter((x): x is string => typeof x === 'string')
    : [];
  const appliedSet = new Set(applied);

  const pending = JOURNAL_DATA_MIGRATIONS.filter((m) => !appliedSet.has(m.id));
  if (pending.length === 0) {
    return { changed: false, doc, mergedCount: 0 };
  }

  const byKey = new Map<string, T>();
  for (const e of doc.entries as T[]) {
    if (e && typeof e.isoDate === 'string' && typeof e.shiftKind === 'string') {
      byKey.set(`${e.isoDate}__${e.shiftKind}`, e);
    }
  }

  let mergedCount = 0;
  for (const mig of pending) {
    for (const incoming of mig.entries) {
      const key = `${incoming.isoDate}__${incoming.shiftKind}`;
      const existing = byKey.get(key);
      if (!existing || !hasEntryData(existing)) {
        byKey.set(key, { ...(incoming as unknown as T) });
        mergedCount += 1;
      }
    }
    appliedSet.add(mig.id);
  }

  return {
    changed: true,
    mergedCount,
    doc: {
      ...doc,
      entries: sortEntriesFn(Array.from(byKey.values())),
      appliedMigrations: Array.from(appliedSet),
      updatedAt: new Date().toISOString(),
    },
  };
}
