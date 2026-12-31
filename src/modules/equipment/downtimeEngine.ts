import type { DowntimeUnitTag, EquipmentDowntimeEntry } from './types';

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_HM_RE = /^(\d{1,2}):(\d{2})$/;

export function parseIsoDateTimeUtcMs(isoDate: string, timeHHMM: string): number | null {
  const dm = ISO_DATE_RE.exec((isoDate || '').trim());
  if (!dm) return null;
  const year = Number(dm[1]);
  const month = Number(dm[2]);
  const day = Number(dm[3]);
  const tm = TIME_HM_RE.exec((timeHHMM || '').trim());
  const hours = tm ? Number(tm[1]) : 0;
  const minutes = tm ? Number(tm[2]) : 0;
  if (
    !Number.isFinite(year) ||
    !Number.isFinite(month) ||
    !Number.isFinite(day) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59
  ) {
    return null;
  }
  return Date.UTC(year, month - 1, day, hours, minutes, 0, 0);
}

/**
 * Automatically computes downtime duration in minutes from start & end timestamps.
 * Falls back to `manualDurationMin` when start or end timestamp is missing.
 */
export function computeDowntimeDurationMin(entry: {
  startIsoDate: string;
  startTime: string;
  endIsoDate: string;
  endTime: string;
  manualDurationMin?: number | null;
}): number | null {
  const startMs = parseIsoDateTimeUtcMs(entry.startIsoDate, entry.startTime);
  const endMs = parseIsoDateTimeUtcMs(entry.endIsoDate, entry.endTime);
  if (startMs !== null && endMs !== null) {
    const diffMin = Math.round((endMs - startMs) / 60_000);
    return diffMin >= 0 ? diffMin : 0;
  }
  if (
    typeof entry.manualDurationMin === 'number' &&
    Number.isFinite(entry.manualDurationMin) &&
    entry.manualDurationMin >= 0
  ) {
    return Math.round(entry.manualDurationMin);
  }
  return null;
}

/**
 * Formats duration in Excel [h]:mm:ss notation (e.g. 128:00:00, 5:35:00, 0:00:00).
 */
export function formatDowntimeDurationHMS(totalMin: number | null): string {
  if (totalMin === null || !Number.isFinite(totalMin) || totalMin < 0) return '—';
  const rounded = Math.round(totalMin);
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  return `${hours}:${String(mins).padStart(2, '0')}:00`;
}

/**
 * Formats duration in human-readable Russian hours & minutes (e.g. «412 ч 21 мин»).
 */
export function formatDowntimeDurationHuman(totalMin: number): string {
  if (!Number.isFinite(totalMin) || totalMin <= 0) return '0 ч 00 мин';
  const rounded = Math.round(totalMin);
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (mins === 0) return `${hours} ч`;
  return `${hours} ч ${String(mins).padStart(2, '0')} мин`;
}

/**
 * Formats date and time as compact station journal format: DD.MM.YY H:MM (e.g. 16.06.21 0:00).
 */
export function formatDowntimeDateTimeRu(isoDate: string, timeHHMM: string): string {
  const dm = ISO_DATE_RE.exec((isoDate || '').trim());
  if (!dm) return '';
  const yy = dm[1].slice(2);
  const mm = dm[2];
  const dd = dm[3];
  const tm = TIME_HM_RE.exec((timeHHMM || '').trim());
  const h = tm ? Number(tm[1]) : 0;
  const min = tm ? tm[2] : '00';
  return `${dd}.${mm}.${yy} ${h}:${min}`;
}

export function normalizeTimeHHMM(raw: string): string {
  const tm = TIME_HM_RE.exec((raw || '').trim());
  if (!tm) return '';
  const h = Number(tm[1]);
  const m = Number(tm[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) return '';
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function parseManualDurationToMin(raw: string): number | null {
  const s = (raw || '').trim();
  if (!s) return null;
  const colonMatch = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(s);
  if (colonMatch) {
    const h = Number(colonMatch[1]);
    const m = Number(colonMatch[2]);
    if (Number.isFinite(h) && Number.isFinite(m) && m >= 0 && m < 60) {
      return h * 60 + m;
    }
  }
  const num = Number(s.replace(',', '.'));
  if (Number.isFinite(num) && num >= 0) {
    return Math.round(num * 60);
  }
  return null;
}

export function getDowntimeSortKey(entry: EquipmentDowntimeEntry): string {
  const iso = entry.startIsoDate || entry.endIsoDate || '0000-00-00';
  const time = normalizeTimeHHMM(entry.startIsoDate ? entry.startTime : entry.endTime) || '00:00';
  return `${iso}T${time}`;
}

export function sortDowntimeEntries(entries: EquipmentDowntimeEntry[]): EquipmentDowntimeEntry[] {
  return [...entries].sort((a, b) => {
    const ka = getDowntimeSortKey(a);
    const kb = getDowntimeSortKey(b);
    if (ka !== kb) return ka.localeCompare(kb);
    return a.id.localeCompare(b.id);
  });
}

export function detectDowntimeEquipmentUnit(entry: EquipmentDowntimeEntry): DowntimeUnitTag {
  const reason = (entry.reason || '').toLowerCase();
  const hasKu1Val = Boolean(entry.ku1Hours.trim()) && !entry.ku1Hours.toLowerCase().includes('м3');
  const hasKu2Val = Boolean(entry.ku2Hours.trim());
  const hasKu3Val = Boolean(entry.ku3Hours.trim());

  // Check explicit compressor reference in reason text first if multiple/mismatched
  if (/(с?ку\s*[-№]?\s*3)\b/i.test(reason) || reason.includes('ку3')) return 'ku3';
  if (/(с?ку\s*[-№]?\s*2)\b/i.test(reason) || reason.includes('ку2')) return 'ku2';
  if (/(с?ку\s*[-№]?\s*1)\b/i.test(reason) || reason.includes('ку1')) return 'ku1';

  // Otherwise use the populated operating-hours column
  if (hasKu2Val && !hasKu1Val && !hasKu3Val) return 'ku2';
  if (hasKu3Val && !hasKu1Val && !hasKu2Val) return 'ku3';
  if (hasKu1Val && !hasKu2Val && !hasKu3Val) return 'ku1';

  return 'other';
}

export function unitTagLabelRu(tag: DowntimeUnitTag): string {
  switch (tag) {
    case 'ku1':
      return 'КУ-1';
    case 'ku2':
      return 'КУ-2';
    case 'ku3':
      return 'КУ-3';
    default:
      return 'ГРПШ / ТРК / Прочее';
  }
}

export function getDowntimeYear(entry: EquipmentDowntimeEntry): string {
  const iso = entry.startIsoDate || entry.endIsoDate || '';
  return iso.length >= 4 ? iso.slice(0, 4) : '';
}

/**
 * Initial 33 downtime records transferred verbatim from the station Excel downtime register.
 */
export const INITIAL_DOWNTIME_RECORDS: EquipmentDowntimeEntry[] = [
  {
    id: 'dt_seed_01',
    startIsoDate: '2021-06-16',
    startTime: '00:00',
    endIsoDate: '2021-06-16',
    endTime: '00:00',
    reason: 'Клапан сбросной 2 линия ГРПШ',
    actions: 'Утечка по Штоку',
    machinist: 'Бабаев Р.З.',
    ku1Hours: '',
    ku2Hours: '',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_02',
    startIsoDate: '2021-06-17',
    startTime: '00:00',
    endIsoDate: '2021-06-17',
    endTime: '02:30',
    reason: 'вышел из строя манометр 4ступени СКУ 2',
    actions: 'Замена при ТО на 100мото/час',
    machinist: 'Бабаев Р.З.',
    ku1Hours: '268:39:00',
    ku2Hours: '',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_03',
    startIsoDate: '2021-07-11',
    startTime: '01:00',
    endIsoDate: '2021-07-11',
    endTime: '01:00',
    reason: 'утечка на 3х ходовом кране ТРК 5',
    actions: 'заменили с ТРК 4',
    machinist: 'Бабаев Р.З.',
    ku1Hours: '55597м3',
    ku2Hours: '',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_04',
    startIsoDate: '2021-07-13',
    startTime: '02:00',
    endIsoDate: '2021-07-13',
    endTime: '02:00',
    reason: 'самотк на КП 1,1 I- линия БАГ',
    actions: 'переведен на резервный',
    machinist: 'Бабаев Р.З.',
    ku1Hours: '',
    ku2Hours: '',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_05',
    startIsoDate: '2021-07-15',
    startTime: '00:00',
    endIsoDate: '2021-07-15',
    endTime: '00:00',
    reason: 'вышел из строя манометр 4ступени СКУ 2',
    actions: 'закрыт 3х ходовой кран перед манометром',
    machinist: 'Потапов И.',
    ku1Hours: '',
    ku2Hours: '268:39:00',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_06',
    startIsoDate: '2021-07-16',
    startTime: '00:00',
    endIsoDate: '2021-07-16',
    endTime: '00:00',
    reason: 'Клапан сбросной 1 линия ГРПШ',
    actions: 'Утечка по Штоку',
    machinist: 'Потапов И.',
    ku1Hours: '',
    ku2Hours: '',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_07',
    startIsoDate: '2021-07-21',
    startTime: '08:00',
    endIsoDate: '2021-07-21',
    endTime: '20:00',
    reason: 'ТО -1 СКУ 1',
    actions: 'регламетные работы замена манометра 2 ступени',
    machinist: 'Бабаев Р.З. Сляров Д.С.',
    ku1Hours: '504:01:00',
    ku2Hours: '',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_08',
    startIsoDate: '2021-08-11',
    startTime: '21:00',
    endIsoDate: '2021-08-12',
    endTime: '02:35',
    reason: 'ТО-2 СКУ 2',
    actions: 'регламетные работы',
    machinist: 'Бабаев Р.З. Фисунов А.В.',
    ku1Hours: '',
    ku2Hours: '499:58:00',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_09',
    startIsoDate: '2021-11-16',
    startTime: '08:00',
    endIsoDate: '2021-11-16',
    endTime: '09:00',
    reason: 'ТО-3 СКУ 1',
    actions: 'регламетные работы',
    machinist: 'Лисовик А.Ю.. Фисунов А.В.',
    ku1Hours: '2001:18:00',
    ku2Hours: '',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_10',
    startIsoDate: '2022-01-28',
    startTime: '08:00',
    endIsoDate: '2022-01-28',
    endTime: '09:00',
    reason: 'ТО-3 СКУ 2',
    actions: 'регламетные работы',
    machinist: 'Бабаев Р.З. Фисунов А.В.',
    ku1Hours: '',
    ku2Hours: '2001:18:00',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_11',
    startIsoDate: '2022-03-26',
    startTime: '08:00',
    endIsoDate: '2022-03-26',
    endTime: '20:00',
    reason: 'огневые работы подключение КУ3',
    actions: 'замена хлористого кальция',
    machinist: 'Бабаев Р.З. Фисунов А.В.',
    ku1Hours: '',
    ku2Hours: '',
    ku3Hours: '0:00',
    isCritical: true,
  },
  {
    id: 'dt_seed_12',
    startIsoDate: '',
    startTime: '',
    endIsoDate: '2022-03-28',
    endTime: '11:00',
    manualDurationMin: 15 * 60,
    reason: 'вышел изстроя клапан 3 ст СКУ №2',
    actions: 'замена клапана',
    machinist: 'Лисовик А.Ю.Фисунов А.В. Бабаев Р.З',
    ku1Hours: '',
    ku2Hours: '2482:00:00',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_13',
    startIsoDate: '2022-04-12',
    startTime: '08:00',
    endIsoDate: '2022-04-12',
    endTime: '14:00',
    reason: 'ТО-1 СКУ 3',
    actions: 'регламетные работы',
    machinist: 'шеф контроль Скляров Д.',
    ku1Hours: '',
    ku2Hours: '',
    ku3Hours: '100',
  },
  {
    id: 'dt_seed_14',
    startIsoDate: '2022-06-22',
    startTime: '08:00',
    endIsoDate: '2022-06-22',
    endTime: '10:00',
    reason: 'ТО-4 СКУ 1',
    actions: 'регламетные работы',
    machinist: 'Лисовик А.Ю.Фисунов А.В.',
    ku1Hours: '4000',
    ku2Hours: '',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_15',
    startIsoDate: '2022-06-23',
    startTime: '08:00',
    endIsoDate: '2022-06-23',
    endTime: '17:00',
    reason: 'замена коллектора СКУ 2 вышедшего из строя 28.03.22г.',
    actions: 'востановительные работы',
    machinist: 'Шевченко П.Е.',
    ku1Hours: '',
    ku2Hours: '',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_16',
    startIsoDate: '2022-06-23',
    startTime: '08:00',
    endIsoDate: '2022-06-23',
    endTime: '17:00',
    reason: 'ТО-2 СКУ 3',
    actions: 'регламетные работы',
    machinist: 'Шевченко П.Е.',
    ku1Hours: '',
    ku2Hours: '',
    ku3Hours: '500',
  },
  {
    id: 'dt_seed_17',
    startIsoDate: '2022-06-25',
    startTime: '00:00',
    endIsoDate: '2022-06-25',
    endTime: '08:00',
    reason: 'СКУ 3 появилась стружка в ФГО',
    actions: 'поменяли Бурду в форкамкре 2 ст',
    machinist: 'Скляров Д.',
    ku1Hours: '',
    ku2Hours: '',
    ku3Hours: '517:00:00',
  },
  {
    id: 'dt_seed_18',
    startIsoDate: '2023-12-14',
    startTime: '08:00',
    endIsoDate: '2023-12-19',
    endTime: '16:00',
    reason: 'РАЗРУШЕНИЕ УПЛОТНЕНИЯ ТОРЦЕВОГО',
    actions: 'ЗАМЕНА КЕРАМИЧЕСКОГО УПДЛТНЕНИЯ',
    machinist: 'БРИГАДА Шельф Пятаков А.',
    ku1Hours: '',
    ku2Hours: '6316,32',
    ku3Hours: '',
    isCritical: true,
  },
  {
    id: 'dt_seed_19',
    startIsoDate: '2024-06-14',
    startTime: '08:00',
    endIsoDate: '2024-06-18',
    endTime: '08:00',
    reason: 'нарушение центровки обрыв болта ску 3',
    actions: 'замена башмака болта центровка эл. Двигателя',
    machinist: 'БРИГАДА Шельф Пятаков А.',
    ku1Hours: '',
    ku2Hours: '',
    ku3Hours: '7447',
  },
  {
    id: 'dt_seed_20',
    startIsoDate: '2024-09-02',
    startTime: '20:00',
    endIsoDate: '2024-09-03',
    endTime: '13:46',
    reason: 'отказ реле фаз РКФ -М06-12',
    actions: 'заменан на ЕЛ-12М-15',
    machinist: 'Лисовик А.Ю Маширов И.В.',
    ku1Hours: '',
    ku2Hours: '7654:07:00',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_21',
    startIsoDate: '2024-10-09',
    startTime: '08:00',
    endIsoDate: '2024-10-09',
    endTime: '12:00',
    reason: 'СКУ 2 .ТЕЧЬ МАСЛА ГИЬЗЫ 3 СТ.',
    actions: 'ЗАМЕНА УПЛОТНЕНИЯ . ЗАМЕНА КЛАПАНА , ЗАМЕНА КПМРЕССИОННЫХ КОЛЕЧ 3 СТ',
    machinist: 'Лисовик А.Ю',
    ku1Hours: '',
    ku2Hours: '7854,5',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_22',
    startIsoDate: '2024-10-17',
    startTime: '08:00',
    endIsoDate: '2024-10-17',
    endTime: '12:00',
    reason: 'СКУ 2 .ТЕЧЬ МАСЛА ГИЬЗЫ 2 СТ.',
    actions: 'ЗАМЕНА УПЛОТНЕНИЯ .',
    machinist: 'Бабаев Р.З.',
    ku1Hours: '',
    ku2Hours: '7995,35',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_23',
    startIsoDate: '2024-10-21',
    startTime: '08:00',
    endIsoDate: '2024-10-21',
    endTime: '12:00',
    reason: 'СКУ 1 .ТЕЧЬ МАСЛА ГИЬЗЫ 1 СТ.',
    actions: 'ЗАМЕНА ШНУРА УПЛОТНЕНИЯ .',
    machinist: 'Лисовик А.Ю',
    ku1Hours: '8753:46:00',
    ku2Hours: '',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_24',
    startIsoDate: '2024-11-17',
    startTime: '11:00',
    endIsoDate: '2024-11-17',
    endTime: '11:30',
    reason: 'не работает табло ТРК 6',
    actions: 'Замена табло',
    machinist: 'Байков А.Г',
    ku1Hours: '',
    ku2Hours: '',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_25',
    startIsoDate: '2025-01-09',
    startTime: '08:00',
    endIsoDate: '2025-01-10',
    endTime: '14:00',
    reason: 'поломка шарнира 1-4 ст',
    actions: 'замена шарнирапоршня 1-4 ст',
    machinist: 'Байков А.Г.',
    ku1Hours: '',
    ku2Hours: '8295:12:00',
    ku3Hours: '',
    isCritical: true,
  },
  {
    id: 'dt_seed_26',
    startIsoDate: '2025-01-13',
    startTime: '08:00',
    endIsoDate: '2025-01-14',
    endTime: '13:00',
    reason: 'ослабло крепление шарнира 1-4',
    actions: 'протяжка контрогайки поршня',
    machinist: 'Яланский И.В',
    ku1Hours: '',
    ku2Hours: '',
    ku3Hours: '9083:34:00',
    isCritical: true,
  },
  {
    id: 'dt_seed_27',
    startIsoDate: '2025-01-15',
    startTime: '08:00',
    endIsoDate: '2025-01-15',
    endTime: '15:00',
    reason: 'ослабло крепление шарнира 1-5',
    actions: 'протяжка контрогайки поршня',
    machinist: 'Лисовик А.Ю',
    ku1Hours: '9118:38:00',
    ku2Hours: '',
    ku3Hours: '',
    isCritical: true,
  },
  {
    id: 'dt_seed_28',
    startIsoDate: '2025-02-13',
    startTime: '08:00',
    endIsoDate: '2025-02-13',
    endTime: '15:00',
    reason: 'трещина теплообменника 4 ст',
    actions: 'проварка сварочного шва',
    machinist: 'Лисовик А.Ю',
    ku1Hours: '',
    ku2Hours: '8498:08:00',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_29',
    startIsoDate: '2025-08-25',
    startTime: '08:00',
    endIsoDate: '2025-08-25',
    endTime: '17:00',
    reason: 'трещина теплообменника 4 ст',
    actions: 'проварка сварочного шва',
    machinist: 'Яланский И.В',
    ku1Hours: '',
    ku2Hours: '9650:49:00',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_30',
    startIsoDate: '2025-10-23',
    startTime: '08:00',
    endIsoDate: '2025-10-23',
    endTime: '17:00',
    reason: 'трещина теплообменника 4 ст',
    actions: 'проварка сварочного шва',
    machinist: 'Яланский И.В',
    ku1Hours: '',
    ku2Hours: '9802:06:00',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_31',
    startIsoDate: '2025-11-23',
    startTime: '08:00',
    endIsoDate: '2025-11-23',
    endTime: '17:00',
    reason: 'трещина теплообменника 4 ст',
    actions: 'проварка сварочного шва',
    machinist: 'Яланский И.В',
    ku1Hours: '',
    ku2Hours: '9988:49:00',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_32',
    startIsoDate: '2026-02-16',
    startTime: '08:00',
    endIsoDate: '2026-02-16',
    endTime: '18:00',
    reason: 'трещина теплообменника 4 ст',
    actions: 'проварка сварочного шва',
    machinist: 'Лисовик А.Ю',
    ku1Hours: '',
    ku2Hours: '10459:40:00',
    ku3Hours: '',
  },
  {
    id: 'dt_seed_33',
    startIsoDate: '2026-03-18',
    startTime: '08:00',
    endIsoDate: '2026-03-18',
    endTime: '16:00',
    reason: 'трещина теплообменника 4 ст',
    actions: 'проварка сварочного шва',
    machinist: 'Байков А.Г',
    ku1Hours: '',
    ku2Hours: '10642:55',
    ku3Hours: '',
  },
];

export function createInitialDowntimeRecords(): EquipmentDowntimeEntry[] {
  return INITIAL_DOWNTIME_RECORDS.map((r) => ({ ...r }));
}
