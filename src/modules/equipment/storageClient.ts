import {
  DensityControlSettings,
  DensityIntervalMode,
  EquipmentBackupItem,
  EquipmentDensityControlState,
  EquipmentDowntimeEntry,
  EquipmentJournalDocument,
  EquipmentSettings,
  EquipmentShiftEntry,
  EquipmentShiftKind,
  OperatorEditWindow,
  SkuIntegrationConfig,
  SkuParsedShiftImport,
  SkuServerStatusResponse,
  SkuTelemetrySnapshot,
  SkuUnitId,
} from './types';
import {
  ComputedDensityMetrics,
  createDefaultDensityControlState,
  DEFAULT_DENSITY_CONTROL_SETTINGS,
  DEFAULT_DISPENSER_DENSITY,
  sortDensityMeasurements,
  sortDispenserHistory,
} from './densityEngine';
import { createInitialDowntimeRecords, sortDowntimeEntries } from './downtimeEngine';
import { DEFAULT_SKU_CONFIG, DEFAULT_SKU_UNITS } from './skuEngine';
import { createEmptyEquipmentJournal, DEFAULT_EQUIPMENT_SETTINGS } from './seedData';
import { authFetch } from '../../lib/authClient';

const LOCAL_STORAGE_KEY = 'limon_equipment_journal_v1';

const OPERATOR_EDIT_WINDOW_DAYS = 3;

function shiftIsoDateDays(isoDate: string, deltaDays: number): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return isoDate;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function buildLocalOperatorWindow(now = new Date()): OperatorEditWindow {
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  const fmt = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const yest = new Date(now);
  yest.setDate(yest.getDate() - 1);
  const tom = new Date(now);
  tom.setDate(tom.getDate() + 1);
  const minDate = new Date(now);
  minDate.setDate(minDate.getDate() - OPERATOR_EDIT_WINDOW_DAYS);
  const maxDate = new Date(now);
  maxDate.setDate(maxDate.getDate() + OPERATOR_EDIT_WINDOW_DAYS);
  const serverHour = now.getHours();
  return {
    todayIso: fmt(now),
    yesterdayIso: fmt(yest),
    tomorrowIso: fmt(tom),
    minEditableIso: fmt(minDate),
    maxEditableIso: fmt(maxDate),
    windowDays: OPERATOR_EDIT_WINDOW_DAYS,
    allowPrevNight: serverHour < 10,
    prevNightUntilHour: 10,
    serverHour,
  };
}

export function getOperatorEditRangeClient(win: OperatorEditWindow): {
  minIso: string;
  maxIso: string;
  windowDays: number;
} {
  const windowDays = win.windowDays ?? OPERATOR_EDIT_WINDOW_DAYS;
  const minIso = win.minEditableIso || shiftIsoDateDays(win.todayIso, -windowDays);
  const maxIso = win.maxEditableIso || shiftIsoDateDays(win.todayIso, windowDays);
  return { minIso, maxIso, windowDays };
}

export function isShiftEditableByOperatorClient(
  isoDate: string,
  _shiftKind: string,
  win: OperatorEditWindow
): boolean {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return false;
  const { minIso, maxIso } = getOperatorEditRangeClient(win);
  return isoDate >= minIso && isoDate <= maxIso;
}

export function mergeWithEquipmentDefaults(
  raw: Partial<EquipmentJournalDocument>
): EquipmentJournalDocument {
  const rawShelf = raw.settings?.shelfConfig;
  const wasLegacyReport = !rawShelf?.reportCode || rawShelf.reportCode === 'ReportSale';
  const rawPaymentMapping = rawShelf?.paymentMapping;

  let bankKeywords = Array.isArray(rawPaymentMapping?.bank)
    ? [...rawPaymentMapping.bank]
    : [...DEFAULT_EQUIPMENT_SETTINGS.shelfConfig.paymentMapping.bank];
  if (bankKeywords.includes('б/н') || bankKeywords.includes('карт')) {
    bankKeywords = bankKeywords.filter((kw) => kw !== 'б/н' && kw !== 'карт');
    if (!bankKeywords.includes('б/н карта')) bankKeywords.unshift('б/н карта');
  }

  let fuelCardKeywords = Array.isArray(rawPaymentMapping?.fuelCard)
    ? [...rawPaymentMapping.fuelCard]
    : [...DEFAULT_EQUIPMENT_SETTINGS.shelfConfig.paymentMapping.fuelCard];
  if (!fuelCardKeywords.includes('топ.карт') && !fuelCardKeywords.includes('б/н топ.карта')) {
    fuelCardKeywords = ['б/н топ.карта', 'топ.карт', ...fuelCardKeywords];
  }
  // Station journal column «Топливная» is Shelf's «б/н id-карта» payment type
  if (!fuelCardKeywords.some((kw) => kw.toLowerCase().includes('id-карт'))) {
    fuelCardKeywords = [...fuelCardKeywords, 'id-карта'];
  }

  const normalizeList = (arr: unknown, fallback: string[]): string[] => {
    const src = Array.isArray(arr) ? arr : fallback;
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of src) {
      if (typeof item !== 'string') continue;
      const clean = item.trim().replace(/\s+/g, ' ');
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
    }
    return out.sort((a, b) => a.localeCompare(b, 'ru'));
  };

  const activeMachinists = normalizeList(
    raw.settings?.machinists,
    DEFAULT_EQUIPMENT_SETTINGS.machinists
  );
  const activeFillers = normalizeList(
    raw.settings?.fillers,
    DEFAULT_EQUIPMENT_SETTINGS.fillers
  );
  const activeMachSet = new Set(activeMachinists.map((n) => n.toLowerCase()));
  const activeFillSet = new Set(activeFillers.map((n) => n.toLowerCase()));
  const dismissedMachinists = normalizeList(raw.settings?.dismissedMachinists, []).filter(
    (n) => !activeMachSet.has(n.toLowerCase())
  );
  const dismissedFillers = normalizeList(raw.settings?.dismissedFillers, []).filter(
    (n) => !activeFillSet.has(n.toLowerCase())
  );

  const rawDc = raw.densityControl;
  const normalizedDensityControl: EquipmentDensityControlState = rawDc
    ? {
        settings: {
          ...(typeof rawDc.settings?.targetCoeff === 'number'
            ? { targetCoeff: rawDc.settings.targetCoeff }
            : {}),
          greenMinPct:
            typeof rawDc.settings?.greenMinPct === 'number'
              ? rawDc.settings.greenMinPct
              : DEFAULT_DENSITY_CONTROL_SETTINGS.greenMinPct,
          greenMaxPct:
            typeof rawDc.settings?.greenMaxPct === 'number'
              ? rawDc.settings.greenMaxPct
              : DEFAULT_DENSITY_CONTROL_SETTINGS.greenMaxPct,
          yellowMarginPct:
            typeof rawDc.settings?.yellowMarginPct === 'number'
              ? rawDc.settings.yellowMarginPct
              : DEFAULT_DENSITY_CONTROL_SETTINGS.yellowMarginPct,
          minReliableVolumeM3:
            typeof rawDc.settings?.minReliableVolumeM3 === 'number'
              ? rawDc.settings.minReliableVolumeM3
              : DEFAULT_DENSITY_CONTROL_SETTINGS.minReliableVolumeM3,
        },
        currentDispenserDensity:
          typeof rawDc.currentDispenserDensity === 'number' &&
          Number.isFinite(rawDc.currentDispenserDensity)
            ? rawDc.currentDispenserDensity
            : DEFAULT_DISPENSER_DENSITY,
        dispenserHistory: Array.isArray(rawDc.dispenserHistory)
          ? sortDispenserHistory(rawDc.dispenserHistory)
          : [],
        measurements: Array.isArray(rawDc.measurements)
          ? sortDensityMeasurements(rawDc.measurements)
          : [],
        serverShiftComputed: rawDc.serverShiftComputed,
      }
    : createDefaultDensityControlState();

  return {
    version: typeof raw.version === 'number' ? raw.version : 1,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    sourceLabel: raw.sourceLabel,
    baseline: raw.baseline !== undefined ? raw.baseline : null,
    settings: {
      ...DEFAULT_EQUIPMENT_SETTINGS,
      ...(raw.settings || {}),
      machinists: activeMachinists,
      fillers: activeFillers,
      dismissedMachinists,
      dismissedFillers,
      shelfConfig: {
        ...DEFAULT_EQUIPMENT_SETTINGS.shelfConfig,
        ...(rawShelf || {}),
        reportCode: wasLegacyReport ? 'ReportSaleReturn' : rawShelf!.reportCode,
        reportLabel: wasLegacyReport
          ? 'Реализация товара (ReportSaleReturn)'
          : rawShelf!.reportLabel || rawShelf!.reportCode,
        productCode:
          rawShelf?.productCode || DEFAULT_EQUIPMENT_SETTINGS.shelfConfig.productCode,
        paymentMapping: {
          ...DEFAULT_EQUIPMENT_SETTINGS.shelfConfig.paymentMapping,
          ...(rawPaymentMapping || {}),
          bank: bankKeywords,
          fuelCard: fuelCardKeywords,
        },
      },
      backupConfig: {
        ...DEFAULT_EQUIPMENT_SETTINGS.backupConfig,
        ...(raw.settings?.backupConfig || {}),
      },
      maintenanceConfig: {
        enabled:
          typeof raw.settings?.maintenanceConfig?.enabled === 'boolean'
            ? raw.settings.maintenanceConfig.enabled
            : true,
        intervalHours:
          typeof raw.settings?.maintenanceConfig?.intervalHours === 'number' &&
          Number.isFinite(raw.settings.maintenanceConfig.intervalHours) &&
          raw.settings.maintenanceConfig.intervalHours >= 50
            ? Math.round(raw.settings.maintenanceConfig.intervalHours)
            : 500,
        warnBeforeHours:
          typeof raw.settings?.maintenanceConfig?.warnBeforeHours === 'number' &&
          Number.isFinite(raw.settings.maintenanceConfig.warnBeforeHours) &&
          raw.settings.maintenanceConfig.warnBeforeHours >= 10
            ? Math.round(raw.settings.maintenanceConfig.warnBeforeHours)
            : 60,
        lastToOverrideHours: {
          ...(raw.settings?.maintenanceConfig?.lastToOverrideHours || {}),
        },
      },
      skuConfig: normalizeSkuConfigClient(raw.settings?.skuConfig),
    },
    entries: Array.isArray(raw.entries) ? raw.entries : [],
    densityControl: normalizedDensityControl,
    downtimes: Array.isArray(raw.downtimes)
      ? sortDowntimeEntries(raw.downtimes)
      : raw.downtimesSeeded
        ? []
        : createInitialDowntimeRecords(),
    downtimesSeeded: true,
  };
}

export function loadEquipmentFromLocalStorage(): EquipmentJournalDocument | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<EquipmentJournalDocument>;
    if (!parsed || !Array.isArray(parsed.entries)) return null;
    return mergeWithEquipmentDefaults(parsed);
  } catch {
    return null;
  }
}

const MAX_LOCAL_STORAGE_CHARS = 2_400_000;

export function saveEquipmentToLocalStorage(doc: EquipmentJournalDocument): void {
  try {
    const serialized = JSON.stringify(doc);
    if (serialized.length > MAX_LOCAL_STORAGE_CHARS) {
      // Trim offline mirror to most recent 180 shifts so browser quota is never exhausted;
      // full multi-year journal lives safely on server disk.
      const leanDoc: EquipmentJournalDocument = {
        ...doc,
        entries: doc.entries.slice(-180),
      };
      window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(leanDoc));
      return;
    }
    window.localStorage.setItem(LOCAL_STORAGE_KEY, serialized);
  } catch {
    // Storage quota exceeded or unavailable (multi-year journals safely live on server JSON)
  }
}

export async function loadEquipmentJournal(): Promise<{
  doc: EquipmentJournalDocument;
  storageMode: 'server' | 'browser' | 'empty';
  serverTodayIso?: string;
  operatorWindow: OperatorEditWindow;
  serverUpdatedAt?: string;
}> {
  try {
    const res = await authFetch('/api/equipment/journal', {
      method: 'GET',
      cache: 'no-store',
    });
    if (res.ok) {
      const json = await res.json();
      const operatorWindow: OperatorEditWindow =
        json?.operatorWindow && typeof json.operatorWindow.todayIso === 'string'
          ? (json.operatorWindow as OperatorEditWindow)
          : buildLocalOperatorWindow();
      const serverTodayIso =
        typeof json?.serverTodayIso === 'string' ? json.serverTodayIso : operatorWindow.todayIso;
      const serverUpdatedAt = typeof json?.updatedAt === 'string' ? json.updatedAt : undefined;
      if (json?.exists && json?.data && Array.isArray(json.data.entries)) {
        const merged = mergeWithEquipmentDefaults(json.data);
        saveEquipmentToLocalStorage(merged);
        return {
          doc: merged,
          storageMode: 'server',
          serverTodayIso,
          operatorWindow,
          serverUpdatedAt: merged.updatedAt || serverUpdatedAt,
        };
      }
      return {
        doc: createEmptyEquipmentJournal(),
        storageMode: 'empty',
        serverTodayIso,
        operatorWindow,
      };
    }
  } catch {
    // Fall back to localStorage
  }

  const local = loadEquipmentFromLocalStorage();
  if (local) {
    return {
      doc: local,
      storageMode: 'browser',
      operatorWindow: buildLocalOperatorWindow(),
    };
  }

  return {
    doc: createEmptyEquipmentJournal(),
    storageMode: 'empty',
    operatorWindow: buildLocalOperatorWindow(),
  };
}

export async function patchEquipmentShift(
  entry: EquipmentShiftEntry,
  defaultSettings?: EquipmentSettings
): Promise<{
  savedOnServer: boolean;
  updatedAt?: string;
  doc?: EquipmentJournalDocument;
  operatorWindow?: OperatorEditWindow;
  error?: string;
  forbidden?: boolean;
}> {
  try {
    const res = await authFetch('/api/equipment/shift', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        entry,
        createDayIfMissing: true,
        defaultSettings,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json?.data) {
      const merged = mergeWithEquipmentDefaults(json.data);
      saveEquipmentToLocalStorage(merged);
      return {
        savedOnServer: true,
        updatedAt: typeof json.updatedAt === 'string' ? json.updatedAt : merged.updatedAt,
        doc: merged,
        operatorWindow: json.operatorWindow as OperatorEditWindow | undefined,
      };
    }
    return {
      savedOnServer: false,
      forbidden: res.status === 403 || res.status === 401,
      error:
        typeof json?.error === 'string'
          ? json.error
          : `Ошибка сохранения смены (HTTP ${res.status})`,
    };
  } catch {
    return {
      savedOnServer: false,
      error: 'Нет связи с сервером. Изменения сохранены только локально в браузере.',
    };
  }
}

export async function persistEquipmentJournal(
  doc: EquipmentJournalDocument,
  options?: {
    backupReason?: 'pre-import';
    expectedUpdatedAt?: string | null;
    force?: boolean;
  }
): Promise<{
  savedOnServer: boolean;
  updatedAt: string;
  error?: string;
  forbidden?: boolean;
  conflict?: boolean;
  latestDoc?: EquipmentJournalDocument;
  operatorWindow?: OperatorEditWindow;
}> {
  const stamped: EquipmentJournalDocument = {
    ...doc,
    updatedAt: new Date().toISOString(),
  };

  try {
    const params = new URLSearchParams();
    if (options?.backupReason) params.set('backupReason', options.backupReason);
    if (options?.force) params.set('force', '1');
    const qs = params.toString() ? `?${params.toString()}` : '';
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (options?.expectedUpdatedAt && !options?.force) {
      headers['X-Expected-Updated-At'] = options.expectedUpdatedAt;
    }

    const res = await authFetch(`/api/equipment/journal${qs}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(stamped),
    });
    if (res.ok) {
      const json = await res.json().catch(() => ({}));
      const serverUpdatedAt =
        typeof json.updatedAt === 'string' ? json.updatedAt : stamped.updatedAt;
      saveEquipmentToLocalStorage({ ...stamped, updatedAt: serverUpdatedAt });
      return {
        savedOnServer: true,
        updatedAt: serverUpdatedAt,
        operatorWindow: json.operatorWindow as OperatorEditWindow | undefined,
      };
    }
    const errJson = await res.json().catch(() => ({}));
    if (res.status === 409 && errJson?.conflict) {
      return {
        savedOnServer: false,
        updatedAt: stamped.updatedAt,
        conflict: true,
        latestDoc: errJson.latestData ? mergeWithEquipmentDefaults(errJson.latestData) : undefined,
        operatorWindow: errJson.operatorWindow as OperatorEditWindow | undefined,
        error:
          typeof errJson?.error === 'string'
            ? errJson.error
            : 'Журнал был обновлён с другого компьютера.',
      };
    }
    return {
      savedOnServer: false,
      updatedAt: stamped.updatedAt,
      forbidden: res.status === 403 || res.status === 401,
      error:
        typeof errJson?.error === 'string'
          ? errJson.error
          : `Ошибка сохранения (HTTP ${res.status})`,
    };
  } catch {
    saveEquipmentToLocalStorage(stamped);
  }

  return { savedOnServer: false, updatedAt: stamped.updatedAt };
}

export async function fetchEquipmentBackups(): Promise<{
  backups: EquipmentBackupItem[];
  currentSizeBytes: number;
  externalBackupConfigured: boolean;
  externalBackupAvailable: boolean;
}> {
  const res = await authFetch('/api/equipment/backups', {
    method: 'GET',
    cache: 'no-store',
  });
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    throw new Error(json?.error || 'Не удалось загрузить список резервных копий.');
  }
  const json = await res.json();
  return {
    backups: Array.isArray(json.backups) ? json.backups : [],
    currentSizeBytes: typeof json.currentSizeBytes === 'number' ? json.currentSizeBytes : 0,
    externalBackupConfigured: Boolean(json.externalBackupConfigured),
    externalBackupAvailable: Boolean(json.externalBackupAvailable),
  };
}

export async function createManualEquipmentBackup(
  doc: EquipmentJournalDocument
): Promise<EquipmentBackupItem> {
  const res = await authFetch('/api/equipment/backups', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      reason: 'manual',
      maxBackups: doc.settings.backupConfig.maxBackups,
      doc,
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.backup) {
    throw new Error(json?.error || 'Не удалось создать резервную копию.');
  }
  return json.backup as EquipmentBackupItem;
}

export async function restoreEquipmentBackup(
  fileName: string
): Promise<EquipmentJournalDocument> {
  const res = await authFetch('/api/equipment/backups/restore', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fileName }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.data) {
    throw new Error(json?.error || 'Не удалось восстановить резервную копию.');
  }
  const merged = mergeWithEquipmentDefaults(json.data);
  saveEquipmentToLocalStorage(merged);
  return merged;
}

export async function deleteEquipmentBackup(fileName: string): Promise<void> {
  const res = await authFetch(`/api/equipment/backups/${encodeURIComponent(fileName)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    throw new Error(json?.error || 'Не удалось удалить резервную копию.');
  }
}

export async function downloadEquipmentBackup(fileName: string): Promise<void> {
  const res = await authFetch(
    `/api/equipment/backups/${encodeURIComponent(fileName)}/download`,
    { method: 'GET', cache: 'no-store' }
  );
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    throw new Error(json?.error || 'Не удалось скачать резервную копию.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface StationSnapshotMeta {
  fileName: string;
  createdAt: string;
  sizeBytes: number;
  modulesIncluded: string[];
}

export async function fetchStationSnapshots(): Promise<StationSnapshotMeta[]> {
  try {
    const res = await authFetch('/api/equipment/station-backups', {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) return [];
    const json = await res.json();
    return Array.isArray(json.snapshots) ? (json.snapshots as StationSnapshotMeta[]) : [];
  } catch {
    return [];
  }
}

export async function createFullStationSnapshotOnServer(): Promise<{
  snapshot: StationSnapshotMeta;
  mirroredExternal: boolean;
  snapshots: StationSnapshotMeta[];
}> {
  const res = await authFetch('/api/equipment/station-backups', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.snapshot) {
    throw new Error(json?.error || 'Не удалось создать полный снимок станции.');
  }
  const snapshot = json.snapshot as StationSnapshotMeta;
  const snapshots = Array.isArray(json.snapshots)
    ? (json.snapshots as StationSnapshotMeta[])
    : [snapshot];
  return {
    snapshot,
    mirroredExternal: Boolean(json.mirroredExternal),
    snapshots,
  };
}

export async function downloadStationSnapshot(fileName?: string): Promise<void> {
  const urlPath = fileName
    ? `/api/equipment/station-backups/${encodeURIComponent(fileName)}/download`
    : '/api/equipment/station-backups/download-live';
  const res = await authFetch(urlPath, { method: 'GET', cache: 'no-store' });
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    throw new Error(json?.error || 'Не удалось скачать полный снимок станции.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const cd = res.headers.get('Content-Disposition') || '';
  const m = /filename="([^"]+)"/i.exec(cd);
  a.download = fileName || (m ? m[1] : `limon-station-snapshot_${new Date().toISOString().slice(0, 10)}.json`);
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function syncEquipmentPersonnelFromSchedule(payload: {
  addMachinists?: string[];
  dismissMachinists?: string[];
  addFillers?: string[];
  dismissFillers?: string[];
}): Promise<boolean> {
  try {
    const res = await authFetch('/api/equipment/personnel-sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const json = await res.json().catch(() => null);
      if (json?.data) {
        saveEquipmentToLocalStorage(mergeWithEquipmentDefaults(json.data));
      }
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export interface DensityMutationResult {
  ok: boolean;
  doc?: EquipmentJournalDocument;
  updatedAt?: string;
  operatorWindow?: OperatorEditWindow;
  error?: string;
  forbidden?: boolean;
}

export async function fetchDensityPreviewFromServer(input: {
  uzgStartM3: number;
  uzgEndM3: number;
  soldM3: number;
  dispenserDensity: number;
}): Promise<ComputedDensityMetrics | null> {
  try {
    const res = await authFetch('/api/equipment/density/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    return json?.metrics ?? null;
  } catch {
    return null;
  }
}

export interface DensityShelfTotalResult {
  totalSoldM3: number;
  grossSoldM3: number;
  returnsM3: number;
  breakdown: {
    cash: number;
    bank: number;
    fuelCard: number;
    statement: number;
    other: number;
  };
  periodLine: string | null;
  fileName: string;
}

export async function fetchDensityShelfTotalFromServer(params: {
  dateBegin: string;
  timeBegin: string;
  dateEnd: string;
  timeEnd: string;
}): Promise<DensityShelfTotalResult> {
  const res = await authFetch('/api/equipment/density/shelf-total', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      typeof json?.error === 'string'
        ? json.error
        : `Не удалось получить реализацию из Shelf (HTTP ${res.status}).`
    );
  }
  return {
    totalSoldM3: Number(json.totalSoldM3) || 0,
    grossSoldM3: Number(json.grossSoldM3) || 0,
    returnsM3: Number(json.returnsM3) || 0,
    breakdown: json.breakdown || { cash: 0, bank: 0, fuelCard: 0, statement: 0, other: 0 },
    periodLine: typeof json.periodLine === 'string' ? json.periodLine : null,
    fileName: typeof json.fileName === 'string' ? json.fileName : 'ReportSaleReturn.csv',
  };
}

export async function createDensityMeasurementOnServer(payload: {
  startIsoDate: string;
  startTime: string;
  endIsoDate: string;
  endTime: string;
  intervalMode: DensityIntervalMode;
  shiftRefId?: string;
  uzgStartM3: number;
  uzgEndM3: number;
  soldM3: number;
  dispenserDensity: number;
  appliedNewDensity?: number | null;
  realizationSource: 'shelf' | 'journal' | 'manual';
  returnsM3?: number;
  note?: string;
}): Promise<DensityMutationResult> {
  try {
    const res = await authFetch('/api/equipment/density/measurements', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json?.data) {
      const merged = mergeWithEquipmentDefaults(json.data);
      saveEquipmentToLocalStorage(merged);
      return {
        ok: true,
        doc: merged,
        updatedAt: typeof json.updatedAt === 'string' ? json.updatedAt : merged.updatedAt,
        operatorWindow: json.operatorWindow as OperatorEditWindow | undefined,
      };
    }
    return {
      ok: false,
      forbidden: res.status === 403 || res.status === 401,
      error: typeof json?.error === 'string' ? json.error : `Ошибка сохранения замера (HTTP ${res.status}).`,
    };
  } catch {
    return { ok: false, error: 'Нет связи с сервером при сохранении замера плотности.' };
  }
}

export async function updateDensityMeasurementOnServer(
  id: string,
  patch: Partial<{
    startIsoDate: string;
    startTime: string;
    endIsoDate: string;
    endTime: string;
    uzgStartM3: number;
    uzgEndM3: number;
    soldM3: number;
    dispenserDensity: number;
    appliedNewDensity: number | null;
    realizationSource: 'shelf' | 'journal' | 'manual';
    note: string;
  }>
): Promise<DensityMutationResult> {
  try {
    const res = await authFetch(`/api/equipment/density/measurements/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json?.data) {
      const merged = mergeWithEquipmentDefaults(json.data);
      saveEquipmentToLocalStorage(merged);
      return {
        ok: true,
        doc: merged,
        updatedAt: typeof json.updatedAt === 'string' ? json.updatedAt : merged.updatedAt,
        operatorWindow: json.operatorWindow as OperatorEditWindow | undefined,
      };
    }
    return {
      ok: false,
      forbidden: res.status === 403 || res.status === 401,
      error: typeof json?.error === 'string' ? json.error : `Ошибка обновления замера (HTTP ${res.status}).`,
    };
  } catch {
    return { ok: false, error: 'Нет связи с сервером при обновлении замера.' };
  }
}

export async function deleteDensityMeasurementOnServer(id: string): Promise<DensityMutationResult> {
  try {
    const res = await authFetch(`/api/equipment/density/measurements/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json?.data) {
      const merged = mergeWithEquipmentDefaults(json.data);
      saveEquipmentToLocalStorage(merged);
      return {
        ok: true,
        doc: merged,
        updatedAt: typeof json.updatedAt === 'string' ? json.updatedAt : merged.updatedAt,
        operatorWindow: json.operatorWindow as OperatorEditWindow | undefined,
      };
    }
    return {
      ok: false,
      forbidden: res.status === 403 || res.status === 401,
      error: typeof json?.error === 'string' ? json.error : `Ошибка удаления замера (HTTP ${res.status}).`,
    };
  } catch {
    return { ok: false, error: 'Нет связи с сервером при удалении замера.' };
  }
}

export async function recordDispenserDensityChangeOnServer(payload: {
  isoDate: string;
  timeHHMM: string;
  density: number;
  shiftKind?: EquipmentShiftKind;
  note?: string;
}): Promise<DensityMutationResult> {
  try {
    const res = await authFetch('/api/equipment/density/dispenser-change', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json?.data) {
      const merged = mergeWithEquipmentDefaults(json.data);
      saveEquipmentToLocalStorage(merged);
      return {
        ok: true,
        doc: merged,
        updatedAt: typeof json.updatedAt === 'string' ? json.updatedAt : merged.updatedAt,
        operatorWindow: json.operatorWindow as OperatorEditWindow | undefined,
      };
    }
    return {
      ok: false,
      forbidden: res.status === 403 || res.status === 401,
      error:
        typeof json?.error === 'string'
          ? json.error
          : `Ошибка сохранения плотности на колонке (HTTP ${res.status}).`,
    };
  } catch {
    return { ok: false, error: 'Нет связи с сервером при сохранении плотности на колонке.' };
  }
}

export async function deleteDispenserDensityChangeOnServer(
  id: string
): Promise<DensityMutationResult> {
  try {
    const res = await authFetch(
      `/api/equipment/density/dispenser-change/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
    const json = await res.json().catch(() => ({}));
    if (res.ok && json?.data) {
      const merged = mergeWithEquipmentDefaults(json.data);
      saveEquipmentToLocalStorage(merged);
      return {
        ok: true,
        doc: merged,
        updatedAt: typeof json.updatedAt === 'string' ? json.updatedAt : merged.updatedAt,
        operatorWindow: json.operatorWindow as OperatorEditWindow | undefined,
      };
    }
    return {
      ok: false,
      forbidden: res.status === 403 || res.status === 401,
      error: typeof json?.error === 'string' ? json.error : `Ошибка удаления записи (HTTP ${res.status}).`,
    };
  } catch {
    return { ok: false, error: 'Нет связи с сервером при удалении записи.' };
  }
}

export async function updateDensitySettingsOnServer(
  settings: Required<DensityControlSettings>
): Promise<DensityMutationResult> {
  try {
    const res = await authFetch('/api/equipment/density/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json?.data) {
      const merged = mergeWithEquipmentDefaults(json.data);
      saveEquipmentToLocalStorage(merged);
      return {
        ok: true,
        doc: merged,
        updatedAt: typeof json.updatedAt === 'string' ? json.updatedAt : merged.updatedAt,
        operatorWindow: json.operatorWindow as OperatorEditWindow | undefined,
      };
    }
    return {
      ok: false,
      forbidden: res.status === 403 || res.status === 401,
      error: typeof json?.error === 'string' ? json.error : `Ошибка сохранения настроек (HTTP ${res.status}).`,
    };
  } catch {
    return { ok: false, error: 'Нет связи с сервером при сохранении настроек.' };
  }
}

export type DowntimeInputPayload = {
  startIsoDate: string;
  startTime: string;
  endIsoDate: string;
  endTime: string;
  manualDurationMin?: number | null;
  reason: string;
  actions: string;
  machinist: string;
  ku1Hours: string;
  ku2Hours: string;
  ku3Hours: string;
  isCritical?: boolean;
};

export interface DowntimeMutationResult {
  ok: boolean;
  doc?: EquipmentJournalDocument;
  entry?: EquipmentDowntimeEntry;
  updatedAt?: string;
  operatorWindow?: OperatorEditWindow;
  error?: string;
  forbidden?: boolean;
}

export async function createDowntimeOnServer(
  payload: DowntimeInputPayload
): Promise<DowntimeMutationResult> {
  try {
    const res = await authFetch('/api/equipment/downtimes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json?.data) {
      const merged = mergeWithEquipmentDefaults(json.data);
      saveEquipmentToLocalStorage(merged);
      return {
        ok: true,
        doc: merged,
        entry: json.entry as EquipmentDowntimeEntry | undefined,
        updatedAt: typeof json.updatedAt === 'string' ? json.updatedAt : merged.updatedAt,
        operatorWindow: json.operatorWindow as OperatorEditWindow | undefined,
      };
    }
    return {
      ok: false,
      forbidden: res.status === 403 || res.status === 401,
      error:
        typeof json?.error === 'string'
          ? json.error
          : `Ошибка добавления простоя (HTTP ${res.status}).`,
    };
  } catch {
    return { ok: false, error: 'Нет связи с сервером при сохранении записи о простое.' };
  }
}

export async function updateDowntimeOnServer(
  id: string,
  payload: Partial<DowntimeInputPayload>
): Promise<DowntimeMutationResult> {
  try {
    const res = await authFetch(`/api/equipment/downtimes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json?.data) {
      const merged = mergeWithEquipmentDefaults(json.data);
      saveEquipmentToLocalStorage(merged);
      return {
        ok: true,
        doc: merged,
        entry: json.entry as EquipmentDowntimeEntry | undefined,
        updatedAt: typeof json.updatedAt === 'string' ? json.updatedAt : merged.updatedAt,
        operatorWindow: json.operatorWindow as OperatorEditWindow | undefined,
      };
    }
    return {
      ok: false,
      forbidden: res.status === 403 || res.status === 401,
      error:
        typeof json?.error === 'string'
          ? json.error
          : `Ошибка обновления простоя (HTTP ${res.status}).`,
    };
  } catch {
    return { ok: false, error: 'Нет связи с сервером при обновлении записи о простое.' };
  }
}

export async function deleteDowntimeOnServer(id: string): Promise<DowntimeMutationResult> {
  try {
    const res = await authFetch(`/api/equipment/downtimes/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json?.data) {
      const merged = mergeWithEquipmentDefaults(json.data);
      saveEquipmentToLocalStorage(merged);
      return {
        ok: true,
        doc: merged,
        updatedAt: typeof json.updatedAt === 'string' ? json.updatedAt : merged.updatedAt,
        operatorWindow: json.operatorWindow as OperatorEditWindow | undefined,
      };
    }
    return {
      ok: false,
      forbidden: res.status === 403 || res.status === 401,
      error:
        typeof json?.error === 'string'
          ? json.error
          : `Ошибка удаления простоя (HTTP ${res.status}).`,
    };
  } catch {
    return { ok: false, error: 'Нет связи с сервером при удалении записи о простое.' };
  }
}

export function normalizeSkuConfigClient(
  raw: Partial<SkuIntegrationConfig> | undefined
): SkuIntegrationConfig {
  const byId = new Map(
    (Array.isArray(raw?.units) ? raw!.units : []).map((u) => [u.unitId, u])
  );
  const units = DEFAULT_SKU_UNITS.map((def) => {
    const cur = byId.get(def.unitId);
    return {
      unitId: def.unitId,
      label: typeof cur?.label === 'string' && cur.label.trim() ? cur.label.trim() : def.label,
      ip: typeof cur?.ip === 'string' && cur.ip.trim() ? cur.ip.trim() : def.ip,
      port:
        typeof cur?.port === 'number' && Number.isFinite(cur.port) && cur.port >= 1024 && cur.port <= 65535
          ? Math.round(cur.port)
          : def.port,
      expectedName:
        typeof cur?.expectedName === 'string' && cur.expectedName.trim()
          ? cur.expectedName.trim()
          : def.expectedName,
      enabled: typeof cur?.enabled === 'boolean' ? cur.enabled : def.enabled,
    };
  });

  const timeoutRaw = Number(raw?.timeoutMs);
  const retriesRaw = Number(raw?.retries);
  const retryGapRaw = Number(raw?.retryGapMs);
  const intervalRaw = Number(raw?.autoPollIntervalMin);

  return {
    enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : DEFAULT_SKU_CONFIG.enabled,
    port:
      typeof raw?.port === 'number' && Number.isFinite(raw.port) && raw.port >= 1024 && raw.port <= 65535
        ? Math.round(raw.port)
        : DEFAULT_SKU_CONFIG.port,
    timeoutMs:
      Number.isFinite(timeoutRaw) && timeoutRaw >= 1000 && timeoutRaw <= 20000
        ? Math.round(timeoutRaw)
        : DEFAULT_SKU_CONFIG.timeoutMs,
    retries:
      Number.isFinite(retriesRaw) && retriesRaw >= 1 && retriesRaw <= 5
        ? Math.round(retriesRaw)
        : DEFAULT_SKU_CONFIG.retries,
    retryGapMs:
      Number.isFinite(retryGapRaw) && retryGapRaw >= 200 && retryGapRaw <= 10000
        ? Math.round(retryGapRaw)
        : DEFAULT_SKU_CONFIG.retryGapMs,
    autoPollEnabled:
      typeof raw?.autoPollEnabled === 'boolean'
        ? raw.autoPollEnabled
        : DEFAULT_SKU_CONFIG.autoPollEnabled,
    autoPollIntervalMin:
      Number.isFinite(intervalRaw) && intervalRaw >= 1 && intervalRaw <= 120
        ? Math.round(intervalRaw)
        : DEFAULT_SKU_CONFIG.autoPollIntervalMin,
    units,
    calibrationText: typeof raw?.calibrationText === 'string' ? raw.calibrationText : undefined,
    calibrationFileName:
      typeof raw?.calibrationFileName === 'string' ? raw.calibrationFileName : undefined,
  };
}

export async function fetchSkuStatus(): Promise<SkuServerStatusResponse> {
  const res = await authFetch('/api/equipment/sku/status', {
    method: 'GET',
    cache: 'no-store',
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof json?.error === 'string' ? json.error : 'Не удалось получить статус СКУ.');
  }
  return json as SkuServerStatusResponse;
}

export async function pollSkuCompressorsOnServer(options?: {
  unitIds?: SkuUnitId[];
}): Promise<{
  polledAt: string;
  results: SkuTelemetrySnapshot[];
  latestByUnit: Partial<Record<SkuUnitId, SkuTelemetrySnapshot>>;
  calibration: SkuServerStatusResponse['calibration'];
}> {
  const res = await authFetch('/api/equipment/sku/poll', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options || {}),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      typeof json?.error === 'string' ? json.error : `Ошибка опроса СКУ (HTTP ${res.status}).`
    );
  }
  return json as {
    polledAt: string;
    results: SkuTelemetrySnapshot[];
    latestByUnit: Partial<Record<SkuUnitId, SkuTelemetrySnapshot>>;
    calibration: SkuServerStatusResponse['calibration'];
  };
}

export async function importSkuCsvOnServer(payload: {
  source: 'upload' | 'server_file' | 'console';
  text?: string;
  fileName?: string;
}): Promise<{
  fileName: string;
  totalRows: number;
  skippedRows: number;
  warnings: string[];
  shifts: SkuParsedShiftImport[];
  latestByUnit: Partial<Record<SkuUnitId, SkuTelemetrySnapshot>>;
  historyCount: number;
}> {
  const res = await authFetch('/api/equipment/sku/import-csv', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      typeof json?.error === 'string' ? json.error : `Ошибка импорта CSV СКУ (HTTP ${res.status}).`
    );
  }
  return json as {
    fileName: string;
    totalRows: number;
    skippedRows: number;
    warnings: string[];
    shifts: SkuParsedShiftImport[];
    latestByUnit: Partial<Record<SkuUnitId, SkuTelemetrySnapshot>>;
    historyCount: number;
  };
}

export async function fetchSkuHistoryOnServer(options?: {
  unitId?: SkuUnitId;
  limit?: number;
}): Promise<{
  snapshots: SkuTelemetrySnapshot[];
  shifts: SkuParsedShiftImport[];
}> {
  const params = new URLSearchParams();
  if (options?.unitId) params.set('unitId', options.unitId);
  if (options?.limit) params.set('limit', String(options.limit));
  const qs = params.toString() ? `?${params.toString()}` : '';
  const res = await authFetch(`/api/equipment/sku/history${qs}`, {
    method: 'GET',
    cache: 'no-store',
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      typeof json?.error === 'string' ? json.error : 'Не удалось загрузить историю снимков СКУ.'
    );
  }
  return json as {
    snapshots: SkuTelemetrySnapshot[];
    shifts: SkuParsedShiftImport[];
  };
}

export async function applySkuShiftUpdatesOnServer(payload: {
  source: 'sku_live' | 'sku_csv';
  updates: {
    isoDate: string;
    shiftKind: EquipmentShiftKind;
    ku1ReadingMin?: number | null;
    ku2ReadingMin?: number | null;
    ku3ReadingMin?: number | null;
  }[];
}): Promise<{
  ok: boolean;
  appliedCount?: number;
  doc?: EquipmentJournalDocument;
  updatedAt?: string;
  operatorWindow?: OperatorEditWindow;
  error?: string;
  forbidden?: boolean;
}> {
  try {
    const res = await authFetch('/api/equipment/sku/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json?.data) {
      const merged = mergeWithEquipmentDefaults(json.data);
      saveEquipmentToLocalStorage(merged);
      return {
        ok: true,
        appliedCount: typeof json.appliedCount === 'number' ? json.appliedCount : payload.updates.length,
        doc: merged,
        updatedAt: typeof json.updatedAt === 'string' ? json.updatedAt : merged.updatedAt,
        operatorWindow: json.operatorWindow as OperatorEditWindow | undefined,
      };
    }
    return {
      ok: false,
      forbidden: res.status === 403 || res.status === 401,
      error:
        typeof json?.error === 'string'
          ? json.error
          : `Ошибка записи показаний КУ (HTTP ${res.status}).`,
    };
  } catch {
    return { ok: false, error: 'Нет связи с сервером при записи показаний КУ.' };
  }
}

