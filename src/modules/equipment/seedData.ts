import { EquipmentJournalDocument, EquipmentSettings } from './types';
import { createDefaultDensityControlState } from './densityEngine';
import { createInitialDowntimeRecords } from './downtimeEngine';
import { DEFAULT_SKU_CONFIG } from './skuEngine';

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
    'Волошина И.В.',
    'Косаева В.А.',
    'Федорова В.О.',
    'Хасанова М.И.',
    'Яланская Л.И.',
  ],
  dismissedMachinists: [],
  dismissedFillers: [],
  shelfConfig: {
    reportCode: 'ReportSaleReturn',
    reportLabel: 'Реализация товара (ReportSaleReturn)',
    productCode: '-1',
    paymentCode: '-1',
    dayStartTime: '08:10',
    nightStartTime: '20:10',
    paymentMapping: {
      cash: ['наличные', 'налич'],
      bank: ['б/н карта', 'банк', 'эквайр', 'терминал', 'сбп', 'безнал.карт'],
      fuelCard: ['б/н топ.карта', 'топ.карт', 'топлив', 'id-карта', 'смарт', 'тк', 'талон'],
      statement: ['б/н ведомость', 'ведомост', 'договор', 'контрагент', 'счет', 'счёт'],
    },
  },
  backupConfig: {
    enabled: true,
    minIntervalMinutes: 30,
    maxBackups: 30,
  },
  maintenanceConfig: {
    enabled: true,
    intervalHours: 500,
    warnBeforeHours: 60,
    lastToOverrideHours: {},
  },
  skuConfig: {
    ...DEFAULT_SKU_CONFIG,
    units: DEFAULT_SKU_CONFIG.units.map((u) => ({ ...u })),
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
      dismissedMachinists: [],
      dismissedFillers: [],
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
      maintenanceConfig: {
        enabled: true,
        intervalHours: 500,
        warnBeforeHours: 60,
        lastToOverrideHours: {},
      },
      skuConfig: {
        ...DEFAULT_SKU_CONFIG,
        units: DEFAULT_SKU_CONFIG.units.map((u) => ({ ...u })),
      },
    },
    entries: [],
    densityControl: createDefaultDensityControlState(),
    downtimes: createInitialDowntimeRecords(),
    downtimesSeeded: true,
  };
}
