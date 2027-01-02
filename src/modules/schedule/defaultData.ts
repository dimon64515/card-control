import {
  EmployeeVacationRecord,
  MonthScheduleData,
  ScheduleEmployee,
  ScheduleGroup,
  ScheduleHeaderInfo,
  ShiftCell,
  ShiftScheduleDocument,
} from './types';

export const RU_MONTHS_NOMINATIVE = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];

export const RU_MONTHS_LOWER = [
  'январь',
  'февраль',
  'март',
  'апрель',
  'май',
  'июнь',
  'июль',
  'август',
  'сентябрь',
  'октябрь',
  'ноябрь',
  'декабрь',
];

export const RU_WEEKDAYS_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

export function getDaysInMonth(year: number, monthIndex0: number): number {
  return new Date(year, monthIndex0 + 1, 0).getDate();
}

export function parseMonthKey(monthKey: string): { year: number; monthIndex0: number } {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!m) {
    return { year: 2026, monthIndex0: 11 };
  }
  const year = Number(m[1]);
  const monthIndex0 = Math.max(0, Math.min(11, Number(m[2]) - 1));
  return { year, monthIndex0 };
}

export function formatMonthKey(year: number, monthIndex0: number): string {
  const normalized = new Date(year, monthIndex0, 1);
  const y = normalized.getFullYear();
  const m = String(normalized.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const { year, monthIndex0 } = parseMonthKey(monthKey);
  return formatMonthKey(year, monthIndex0 + deltaMonths);
}

export function formatMonthTitleRu(monthKey: string): string {
  const { year, monthIndex0 } = parseMonthKey(monthKey);
  return `${RU_MONTHS_NOMINATIVE[monthIndex0]} ${year}`;
}

export function formatPrintMonthLineRu(monthKey: string): string {
  const { year, monthIndex0 } = parseMonthKey(monthKey);
  return `на ${RU_MONTHS_LOWER[monthIndex0]} ${year} года`;
}

export function getDayOfWeekRu(year: number, monthIndex0: number, day1: number): {
  weekdayShort: string;
  isWeekend: boolean;
} {
  const dow = new Date(year, monthIndex0, day1).getDay();
  return {
    weekdayShort: RU_WEEKDAYS_SHORT[dow],
    isWeekend: dow === 0 || dow === 6,
  };
}

export const DEFAULT_HEADER: ScheduleHeaderInfo = {
  title: 'Коллективный график сменности',
  organization: 'АГНКС г. Георгиевск  ООО "Дездело"',
  directorTitle: 'Директор',
  directorName: 'А.В. Фисунов',
};

export const DEFAULT_GROUPS: ScheduleGroup[] = [
  {
    id: 'machinists',
    name: 'Машинисты компрессорных установок',
    pattern: '24h',
    controlLabel: 'ВСЕГО',
    controlPlacement: 'inline',
  },
  {
    id: 'fillers',
    name: 'Наполнители баллонов',
    pattern: '12h',
    controlLabel: 'Контроль наполн',
    controlPlacement: 'bottom',
  },
  {
    id: 'refuelers',
    name: 'Заправщики',
    pattern: '12h',
    controlLabel: 'Контроль заправщ',
    controlPlacement: 'bottom',
  },
];

export const DEFAULT_EMPLOYEES: ScheduleEmployee[] = [
  // Group 1: Машинисты (сутки 24ч)
  {
    id: 'emp_1',
    groupId: 'machinists',
    tabNumber: '1',
    fullName: 'Стажёр',
    position: 'Машинист компрессорных установок 3 разряда',
    topRowLabel: 'Всего',
    defaultDay1Role: 'V',
  },
  {
    id: 'emp_2',
    groupId: 'machinists',
    tabNumber: '2',
    fullName: 'Лисовик Алексей Юрьевич',
    position: 'Машинист компрессорных установок 3 разряда',
    topRowLabel: 'Всего',
    defaultDay1Role: 'H8',
  },
  {
    id: 'emp_3',
    groupId: 'machinists',
    tabNumber: '3',
    fullName: 'Яланский Игорь Васильевич',
    position: 'Машинист компрессорных установок 3 разряда',
    topRowLabel: 'Всего',
    defaultDay1Role: 'V',
  },
  {
    id: 'emp_4',
    groupId: 'machinists',
    tabNumber: '4',
    fullName: 'Бабаев Зияфет Овез',
    position: 'Машинист компрессорных установок 3 разряда',
    topRowLabel: 'Всего',
    defaultDay1Role: 'S24',
  },
  // Group 2: Наполнители (день/ночь 12ч)
  {
    id: 'emp_5',
    groupId: 'fillers',
    tabNumber: '5',
    fullName: 'Косаева Валерия Алексеевна',
    position: 'Наполнитель баллонов 3 разряда',
    topRowLabel: 'Всего',
    defaultDay1Role: 'N4',
  },
  {
    id: 'emp_6',
    groupId: 'fillers',
    tabNumber: '6',
    fullName: 'Хасанова Мария Игоревна',
    position: 'Наполнитель баллонов 3 разряда',
    topRowLabel: 'Всего',
    defaultDay1Role: 'H8',
  },
  {
    id: 'emp_7',
    groupId: 'fillers',
    tabNumber: '7',
    fullName: 'Яланская Луиза Игоревна',
    position: 'Наполнитель баллонов 3 разряда / смена 2',
    topRowLabel: 'Всего',
    defaultDay1Role: 'D12',
  },
  {
    id: 'emp_8',
    groupId: 'fillers',
    tabNumber: '8',
    fullName: 'Федорова Виолетта Олеговна',
    position: 'Наполнитель баллонов 3 разряда / смена 4',
    topRowLabel: 'Всего',
    defaultDay1Role: 'V',
  },
  // Group 3: Заправщики (день/ночь 12ч)
  {
    id: 'emp_9',
    groupId: 'refuelers',
    tabNumber: '9',
    fullName: 'Казаченко Владимир Викторович',
    position: 'Заправщик',
    topRowLabel: 'Всего',
    defaultDay1Role: 'V',
  },
  {
    id: 'emp_10',
    groupId: 'refuelers',
    tabNumber: '10',
    fullName: 'Загуменнов Николай Владимирович',
    position: 'Заправщик',
    topRowLabel: 'Всего',
    defaultDay1Role: 'N4',
  },
  {
    id: 'emp_11',
    groupId: 'refuelers',
    tabNumber: '11',
    fullName: 'Казаченко Виктор Викторович',
    position: 'Заправщик',
    topRowLabel: 'Всего',
    defaultDay1Role: 'H8',
  },
  {
    id: 'emp_12',
    groupId: 'refuelers',
    tabNumber: '12',
    fullName: 'Чуприков Даниил Сергеевич',
    position: 'Заправщик',
    topRowLabel: 'День',
    defaultDay1Role: 'D12',
  },
];

function makeRow(days: number, spec: Record<number, ShiftCell>): ShiftCell[] {
  const arr: ShiftCell[] = Array.from({ length: days }, () => ({ code: 'V' }));
  for (const [dayStr, cell] of Object.entries(spec)) {
    const idx = Number(dayStr) - 1;
    if (idx >= 0 && idx < days) {
      arr[idx] = { ...cell };
    }
  }
  return arr;
}

function build24hRow(
  days: number,
  startDays: number[],
  options?: {
    day1H8?: boolean;
    otDays?: number[];
    otTint?: 'green' | 'teal';
    emptyDays?: number[];
    d8Days?: number[];
  }
): ShiftCell[] {
  const spec: Record<number, ShiftCell> = {};
  if (options?.emptyDays) {
    for (const d of options.emptyDays) {
      spec[d] = { code: 'EMPTY' };
    }
  }
  if (options?.d8Days) {
    for (const d of options.d8Days) {
      spec[d] = { code: 'D8' };
    }
  }
  if (options?.day1H8) {
    spec[1] = { code: 'H8' };
  }
  for (const d of startDays) {
    spec[d] = { code: 'S24' };
    if (d + 1 <= days) {
      spec[d + 1] = { code: 'H8' };
    }
  }
  if (options?.otDays) {
    for (const d of options.otDays) {
      spec[d] = { code: 'OT', pinned: true, tint: options.otTint ?? 'green' };
    }
  }
  return makeRow(days, spec);
}

function build12hRow(
  days: number,
  dayShifts: number[],
  nightStarts: number[],
  options?: {
    day1H8?: boolean;
    otDays?: number[];
    redOtDays?: number[];
    redMarkDays?: number[];
  }
): ShiftCell[] {
  const spec: Record<number, ShiftCell> = {};
  if (options?.day1H8) {
    spec[1] = { code: 'H8' };
  }
  for (const d of dayShifts) {
    spec[d] = { code: 'D12' };
  }
  for (const d of nightStarts) {
    spec[d] = { code: 'N4' };
    if (d + 1 <= days) {
      spec[d + 1] = { code: 'H8' };
    }
  }
  if (options?.otDays) {
    for (const d of options.otDays) {
      spec[d] = { code: 'OT', pinned: true, tint: 'green' };
    }
  }
  if (options?.redOtDays) {
    for (const d of options.redOtDays) {
      spec[d] = { code: 'OT', pinned: true, tint: 'red' };
    }
  }
  if (options?.redMarkDays) {
    for (const d of options.redMarkDays) {
      spec[d] = { ...(spec[d] ?? { code: 'V' }), tint: 'red' };
    }
  }
  return makeRow(days, spec);
}

/**
 * Exact December 2026 schedule matching every single cell and total from the reference sheet:
 * - Machinists: 200, 136, 192, 216 (every day = 24)
 * - Fillers:    204, 196, 144, 200 (every day = 24)
 * - Refuelers:  192, 188, 184, 180 (every day = 24)
 */
export function buildSampleDecember2026Month(): MonthScheduleData {
  const days = 31;
  const cells: Record<string, ShiftCell[]> = {
    // Group 1: Machinists (24h)
    emp_1: build24hRow(days, [3, 7, 10, 13, 16, 20, 24, 28], { day1H8: true }),
    emp_2: build24hRow(days, [2, 6, 19, 23, 27, 31], {
      otDays: [11, 12, 13, 14, 15, 16, 17],
      otTint: 'green',
    }),
    emp_3: build24hRow(days, [5, 9, 12, 15, 18, 22, 26, 30], {
      otDays: [1, 2, 3, 4],
      otTint: 'teal',
    }),
    emp_4: build24hRow(days, [1, 4, 8, 11, 14, 17, 21, 25, 29]),

    // Group 2: Fillers (12h)
    emp_5: build12hRow(days, [1, 4, 7, 11, 15, 19, 23, 27, 31], [2, 5, 8, 12, 16, 20, 24, 28]),
    emp_6: build12hRow(days, [3, 6, 10, 14, 18, 22, 26, 30], [1, 4, 7, 11, 15, 19, 23, 27, 31]),
    emp_7: build12hRow(days, [8, 12, 16, 20, 24, 28], [9, 13, 17, 21, 25, 29], {
      otDays: [2, 3, 4, 5, 6, 7],
      redOtDays: [1],
    }),
    emp_8: build12hRow(days, [2, 5, 9, 13, 17, 21, 25, 29], [3, 6, 10, 14, 18, 22, 26, 30], {
      day1H8: true,
    }),

    // Group 3: Refuelers (12h)
    emp_9: build12hRow(days, [1, 5, 9, 13, 17, 21, 25, 29], [2, 6, 10, 14, 18, 22, 26, 30]),
    emp_10: build12hRow(days, [3, 7, 11, 15, 19, 23, 27, 31], [4, 8, 12, 16, 20, 24, 28], {
      day1H8: true,
    }),
    emp_11: build12hRow(days, [2, 6, 10, 14, 18, 22, 26, 30], [3, 7, 11, 15, 19, 23, 27, 31]),
    emp_12: build12hRow(days, [4, 8, 12, 16, 20, 24, 28], [1, 5, 9, 13, 17, 21, 25, 29], {
      redMarkDays: [9],
    }),
  };

  return {
    monthKey: '2026-12',
    cells,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Approved January 2027 schedule:
 * - Machinists: Стажёр (112h incl. 40h D8 training on 15–19, S24 on 20,24,28), Лисовик (224h), Яланский (216h), Бабаев (232h) -> every day = 24h main
 * - Fillers:    Косаева (180h), Хасанова (188h), Яланская (192h), Федорова (184h) -> every day = 24h
 * - Refuelers:  Казаченко Вл. (184h), Загуменнов (180h), Казаченко Вик. (188h), Чуприков (192h) -> every day = 24h
 * - Highlighted days: red 1–10 (New Year holidays), gray 16,17,23,24,30,31 (weekends)
 */
export function buildJanuary2027Month(): MonthScheduleData {
  const days = 31;
  const cells: Record<string, ShiftCell[]> = {
    // Group 1: Machinists (24h)
    emp_1: build24hRow(days, [20, 24, 28], {
      emptyDays: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
      d8Days: [15, 16, 17, 18, 19],
    }),
    emp_2: build24hRow(days, [3, 6, 9, 12, 15, 18, 22, 26, 30], { day1H8: true }),
    emp_3: build24hRow(days, [2, 5, 8, 11, 14, 17, 21, 25, 29]),
    emp_4: build24hRow(days, [1, 4, 7, 10, 13, 16, 19, 23, 27, 31]),

    // Group 2: Fillers (12h)
    emp_5: build12hRow(days, [4, 8, 12, 16, 20, 24, 28], [1, 5, 9, 13, 17, 21, 25, 29]),
    emp_6: build12hRow(days, [3, 7, 11, 15, 19, 23, 27, 31], [4, 8, 12, 16, 20, 24, 28], {
      day1H8: true,
    }),
    emp_7: build12hRow(days, [1, 5, 9, 13, 17, 21, 25, 29], [2, 6, 10, 14, 18, 22, 26, 30]),
    emp_8: build12hRow(days, [2, 6, 10, 14, 18, 22, 26, 30], [3, 7, 11, 15, 19, 23, 27, 31]),

    // Group 3: Refuelers (12h)
    emp_9: build12hRow(days, [2, 6, 10, 14, 18, 22, 26, 30], [3, 7, 11, 15, 19, 23, 27, 31]),
    emp_10: build12hRow(days, [4, 8, 12, 16, 20, 24, 28], [1, 5, 9, 13, 17, 21, 25, 29]),
    emp_11: build12hRow(days, [3, 7, 11, 15, 19, 23, 27, 31], [4, 8, 12, 16, 20, 24, 28], {
      day1H8: true,
    }),
    emp_12: build12hRow(days, [1, 5, 9, 13, 17, 21, 25, 29], [2, 6, 10, 14, 18, 22, 26, 30]),
  };

  return {
    monthKey: '2027-01',
    cells,
    highlightedDays: {
      red: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      gray: [16, 17, 23, 24, 30, 31],
    },
    updatedAt: new Date().toISOString(),
  };
}

export const JANUARY_2027_MIGRATION_ID = 'schedule_2027_01';

function normalizePersonKey(name: string): string {
  return (name || '')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ');
}

function cloneCellsRecord(cells: Record<string, ShiftCell[]>): Record<string, ShiftCell[]> {
  const out: Record<string, ShiftCell[]> = {};
  for (const [k, row] of Object.entries(cells)) {
    out[k] = row.map((c) => ({ ...c }));
  }
  return out;
}

/**
 * One-time non-destructive schedule migrations applied automatically on server startup / CLI update.
 * Records completed migration IDs in `doc.appliedMigrations` so manual user edits afterwards
 * are never overwritten.
 */
export function applyPendingScheduleMigrations(doc: ShiftScheduleDocument): {
  changed: boolean;
  doc: ShiftScheduleDocument;
  appliedIds: string[];
} {
  const applied = Array.isArray(doc.appliedMigrations)
    ? doc.appliedMigrations.filter((x): x is string => typeof x === 'string')
    : [];
  const appliedSet = new Set(applied);

  if (appliedSet.has(JANUARY_2027_MIGRATION_ID)) {
    return { changed: false, doc, appliedIds: [] };
  }

  const jan2027Template = buildJanuary2027Month();
  const nextEmployees: ScheduleEmployee[] = doc.employees.map((e) => ({ ...e }));
  const usedIds = new Set<string>();
  const templateToTargetId = new Map<string, string>();

  const findExistingMatch = (tpl: ScheduleEmployee): ScheduleEmployee | undefined => {
    const tplNorm = normalizePersonKey(tpl.fullName);
    const tplTwoWords = tplNorm.split(' ').slice(0, 2).join(' ');

    if (tpl.id === 'emp_1') {
      // Tab 1 is "Стажёр" in Jan 2027: match an existing "Стажёр", else emp_1 / tab 1 machinist
      const byTraineeName = nextEmployees.find(
        (e) =>
          !usedIds.has(e.id) &&
          e.groupId === 'machinists' &&
          normalizePersonKey(e.fullName).includes('стажер')
      );
      if (byTraineeName) return byTraineeName;

      const byIdOrTab = nextEmployees.find(
        (e) =>
          !usedIds.has(e.id) &&
          e.groupId === 'machinists' &&
          (e.id === 'emp_1' || String(e.tabNumber).trim() === '1')
      );
      if (byIdOrTab) return byIdOrTab;
      return undefined;
    }

    // Exact normalized name match
    const exact = nextEmployees.find(
      (e) => !usedIds.has(e.id) && normalizePersonKey(e.fullName) === tplNorm
    );
    if (exact) return exact;

    // Surname + First name match within same group
    const byTwoWords = nextEmployees.find(
      (e) =>
        !usedIds.has(e.id) &&
        e.groupId === tpl.groupId &&
        normalizePersonKey(e.fullName).split(' ').slice(0, 2).join(' ') === tplTwoWords
    );
    if (byTwoWords) return byTwoWords;

    // Fallback by template id or tabNumber in same group
    const byId = nextEmployees.find((e) => !usedIds.has(e.id) && e.id === tpl.id);
    if (byId) return byId;

    return nextEmployees.find(
      (e) =>
        !usedIds.has(e.id) &&
        e.groupId === tpl.groupId &&
        String(e.tabNumber).trim() === tpl.tabNumber
    );
  };

  for (const tpl of DEFAULT_EMPLOYEES) {
    const matched = findExistingMatch(tpl);
    if (matched) {
      usedIds.add(matched.id);
      templateToTargetId.set(tpl.id, matched.id);

      // Update default old placeholder "Кухно ..." on tab 1 to "Стажёр" (without overwriting any real custom replacement name)
      if (tpl.id === 'emp_1') {
        const matchedNorm = normalizePersonKey(matched.fullName);
        if (matchedNorm.startsWith('кухно')) {
          matched.fullName = tpl.fullName;
          matched.position = tpl.position;
        }
        // Tab 1 enters main 24h rotation from Jan 20, so must not be excluded by isTrainee flag
        if (matched.isTrainee) {
          matched.isTrainee = undefined;
        }
      }
    } else {
      const inserted: ScheduleEmployee = { ...tpl };
      if (nextEmployees.some((e) => e.id === inserted.id)) {
        inserted.id = `${tpl.id}_jan2027`;
      }
      if (tpl.id === 'emp_1') {
        const firstMachIdx = nextEmployees.findIndex((e) => e.groupId === 'machinists');
        if (firstMachIdx >= 0) {
          nextEmployees.splice(firstMachIdx, 0, inserted);
        } else {
          nextEmployees.unshift(inserted);
        }
      } else {
        nextEmployees.push(inserted);
      }
      usedIds.add(inserted.id);
      templateToTargetId.set(tpl.id, inserted.id);
    }
  }

  const existingJan = doc.months['2027-01'];
  const mappedCells: Record<string, ShiftCell[]> = {};
  for (const [tplId, row] of Object.entries(jan2027Template.cells)) {
    const targetId = templateToTargetId.get(tplId) ?? tplId;
    mappedCells[targetId] = row.map((c) => ({ ...c }));
  }
  for (const emp of nextEmployees) {
    if (!mappedCells[emp.id]) {
      const prevRow = existingJan?.cells?.[emp.id];
      mappedCells[emp.id] = Array.from({ length: 31 }, (_, i) =>
        prevRow?.[i] ? { ...prevRow[i] } : { code: 'V' }
      );
    }
  }

  const nowIso = new Date().toISOString();
  const nextJanMonth: MonthScheduleData = {
    monthKey: '2027-01',
    cells: mappedCells,
    highlightedDays: jan2027Template.highlightedDays,
    updatedAt: nowIso,
  };

  const existingJanVersions = doc.versions?.['2027-01'] ?? [];
  const nextJanVersions = [...existingJanVersions];
  if (existingJan?.cells && Object.keys(existingJan.cells).length > 0) {
    nextJanVersions.unshift({
      id: `ver_pre_mig_2027_01_${Date.now()}`,
      monthKey: '2027-01',
      createdAt: nowIso,
      label: 'До загрузки утверждённого графика (январь 2027)',
      reason: 'auto_before_autofill',
      cells: cloneCellsRecord(existingJan.cells),
    });
  }
  if (!nextJanVersions.some((v) => v.id === 'ver_baseline_2027_01')) {
    nextJanVersions.push({
      id: 'ver_baseline_2027_01',
      monthKey: '2027-01',
      createdAt: nowIso,
      label: 'Утверждённый график (январь 2027)',
      reason: 'baseline',
      cells: cloneCellsRecord(mappedCells),
    });
  }

  appliedSet.add(JANUARY_2027_MIGRATION_ID);

  return {
    changed: true,
    appliedIds: [JANUARY_2027_MIGRATION_ID],
    doc: {
      ...doc,
      updatedAt: nowIso,
      employees: nextEmployees,
      months: {
        ...doc.months,
        '2027-01': nextJanMonth,
      },
      versions: {
        ...(doc.versions ?? {}),
        '2027-01': nextJanVersions.slice(0, 25),
      },
      appliedMigrations: Array.from(appliedSet),
    },
  };
}

export function buildDefaultVacations2026(): Record<string, EmployeeVacationRecord> {
  return {
    emp_1: {
      part1: { startDate: '2026-04-27', days: 14 },
      part2: { startDate: '2026-08-24', days: 14 },
    },
    emp_2: {
      part1: { startDate: '', days: 0 },
      part2: { startDate: '', days: 0 },
    },
    emp_3: {
      part1: { startDate: '2026-06-10', days: 7 },
      part2: { startDate: '', days: 0 },
    },
    emp_4: {
      part1: { startDate: '2026-07-25', days: 14 },
      part2: { startDate: '2026-10-25', days: 14 },
    },
    emp_5: {
      part1: { startDate: '', days: 0 },
      part2: { startDate: '', days: 0 },
    },
    emp_6: {
      part1: { startDate: '2026-07-27', days: 14 },
      part2: { startDate: '2026-10-26', days: 14 },
    },
    emp_7: {
      part1: { startDate: '2026-06-10', days: 7 },
      part2: { startDate: '', days: 0 },
    },
    emp_8: {
      part1: { startDate: '2026-05-20', days: 14 },
      part2: { startDate: '2026-08-20', days: 14 },
    },
  };
}

export function createDefaultScheduleDocument(): ShiftScheduleDocument {
  const dec2026 = buildSampleDecember2026Month();
  const jan2027 = buildJanuary2027Month();
  return {
    version: 1,
    updatedAt: jan2027.updatedAt,
    header: { ...DEFAULT_HEADER },
    groups: DEFAULT_GROUPS.map((g) => ({ ...g })),
    employees: DEFAULT_EMPLOYEES.map((e) => ({ ...e })),
    months: {
      '2026-12': dec2026,
      '2027-01': jan2027,
    },
    versions: {
      '2026-12': [
        {
          id: 'ver_baseline_2026_12',
          monthKey: '2026-12',
          createdAt: dec2026.updatedAt,
          label: 'Исходный график (утверждённый)',
          reason: 'baseline',
          cells: cloneCellsRecord(dec2026.cells),
        },
      ],
      '2027-01': [
        {
          id: 'ver_baseline_2027_01',
          monthKey: '2027-01',
          createdAt: jan2027.updatedAt,
          label: 'Утверждённый график (январь 2027)',
          reason: 'baseline',
          cells: cloneCellsRecord(jan2027.cells),
        },
      ],
    },
    annualNormByYear: {
      '2026': 1972,
    },
    adjustNormForAbsence: true,
    vacationsByYear: {
      '2026': buildDefaultVacations2026(),
    },
    appliedMigrations: [JANUARY_2027_MIGRATION_ID],
  };
}
