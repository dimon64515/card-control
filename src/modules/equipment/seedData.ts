import { EquipmentJournalDocument, EquipmentSettings } from './types';

export const DEFAULT_EQUIPMENT_SETTINGS: EquipmentSettings = {
  elecMultiplier: 200,
  dailyColNMode: 'excel_exact',
  imbalanceGreenMaxM3: -250,
  machinists: [
    'Бабаев Р.З.',
    'Байков А.Г.',
    'Кухно А.В.',
    'Лисовик А.Ю.',
    'Яланский И.В.',
  ],
  fillers: [
    'Косаева В.А.',
    'Федорова В.О.',
    'Хасанова М.И.',
    'Яланская Л.И.',
  ],
  shelfConfig: {
    reportCode: 'ReportSale',
    reportLabel: 'Отчёт реализации (Shelf)',
    productCode: '-1',
    paymentCode: '-1',
    dayStartTime: '08:00',
    nightStartTime: '20:00',
    paymentMapping: {
      cash: ['налич', 'нал'],
      bank: ['банк', 'б/н', 'карт', 'эквайр', 'терминал', 'сбп', 'безнал.карт'],
      fuelCard: ['топлив', 'смарт', 'тк', 'талон'],
      statement: ['ведомост', 'договор', 'безнал', 'орг', 'контрагент', 'счет', 'счёт'],
    },
  },
  backupConfig: {
    enabled: true,
    minIntervalMinutes: 30,
    maxBackups: 30,
  },
};

export function createEmptyEquipmentJournal(): EquipmentJournalDocument {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    sourceLabel: 'Журнал показателей АГНКС',
    baseline: null,
    settings: {
      ...DEFAULT_EQUIPMENT_SETTINGS,
      machinists: [...DEFAULT_EQUIPMENT_SETTINGS.machinists],
      fillers: [...DEFAULT_EQUIPMENT_SETTINGS.fillers],
      shelfConfig: {
        ...DEFAULT_EQUIPMENT_SETTINGS.shelfConfig,
        paymentMapping: {
          cash: [...DEFAULT_EQUIPMENT_SETTINGS.shelfConfig.paymentMapping.cash],
          bank: [...DEFAULT_EQUIPMENT_SETTINGS.shelfConfig.paymentMapping.bank],
          fuelCard: [...DEFAULT_EQUIPMENT_SETTINGS.shelfConfig.paymentMapping.fuelCard],
          statement: [...DEFAULT_EQUIPMENT_SETTINGS.shelfConfig.paymentMapping.statement],
        },
      },
      backupConfig: {
        ...DEFAULT_EQUIPMENT_SETTINGS.backupConfig,
      },
    },
    entries: [],
  };
}
