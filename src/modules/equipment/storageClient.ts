import { EquipmentBackupItem, EquipmentJournalDocument } from './types';
import { createEmptyEquipmentJournal, DEFAULT_EQUIPMENT_SETTINGS } from './seedData';
import { authFetch } from '../../lib/authClient';

const LOCAL_STORAGE_KEY = 'limon_equipment_journal_v1';

export function mergeWithEquipmentDefaults(
  raw: Partial<EquipmentJournalDocument>
): EquipmentJournalDocument {
  return {
    version: typeof raw.version === 'number' ? raw.version : 1,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    sourceLabel: raw.sourceLabel,
    baseline: raw.baseline !== undefined ? raw.baseline : null,
    settings: {
      ...DEFAULT_EQUIPMENT_SETTINGS,
      ...(raw.settings || {}),
      machinists: Array.isArray(raw.settings?.machinists)
        ? raw.settings.machinists
        : DEFAULT_EQUIPMENT_SETTINGS.machinists,
      fillers: Array.isArray(raw.settings?.fillers)
        ? raw.settings.fillers
        : DEFAULT_EQUIPMENT_SETTINGS.fillers,
      shelfConfig: {
        ...DEFAULT_EQUIPMENT_SETTINGS.shelfConfig,
        ...(raw.settings?.shelfConfig || {}),
        paymentMapping: {
          ...DEFAULT_EQUIPMENT_SETTINGS.shelfConfig.paymentMapping,
          ...(raw.settings?.shelfConfig?.paymentMapping || {}),
        },
      },
      backupConfig: {
        ...DEFAULT_EQUIPMENT_SETTINGS.backupConfig,
        ...(raw.settings?.backupConfig || {}),
      },
    },
    entries: Array.isArray(raw.entries) ? raw.entries : [],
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

export function saveEquipmentToLocalStorage(doc: EquipmentJournalDocument): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(doc));
  } catch {
    // Storage quota exceeded or unavailable (multi-year journals safely live on server JSON)
  }
}

export async function loadEquipmentJournal(): Promise<{
  doc: EquipmentJournalDocument;
  storageMode: 'server' | 'browser' | 'empty';
  serverTodayIso?: string;
}> {
  try {
    const res = await authFetch('/api/equipment/journal', {
      method: 'GET',
      cache: 'no-store',
    });
    if (res.ok) {
      const json = await res.json();
      const serverTodayIso =
        typeof json?.serverTodayIso === 'string' ? json.serverTodayIso : undefined;
      if (json?.exists && json?.data && Array.isArray(json.data.entries)) {
        const merged = mergeWithEquipmentDefaults(json.data);
        saveEquipmentToLocalStorage(merged);
        return { doc: merged, storageMode: 'server', serverTodayIso };
      }
      return { doc: createEmptyEquipmentJournal(), storageMode: 'empty', serverTodayIso };
    }
  } catch {
    // Fall back to localStorage
  }

  const local = loadEquipmentFromLocalStorage();
  if (local) {
    return { doc: local, storageMode: 'browser' };
  }

  return { doc: createEmptyEquipmentJournal(), storageMode: 'empty' };
}

export async function persistEquipmentJournal(
  doc: EquipmentJournalDocument,
  options?: { backupReason?: 'pre-import' }
): Promise<{ savedOnServer: boolean; updatedAt: string; error?: string; forbidden?: boolean }> {
  const stamped: EquipmentJournalDocument = {
    ...doc,
    updatedAt: new Date().toISOString(),
  };

  try {
    const qs = options?.backupReason
      ? `?backupReason=${encodeURIComponent(options.backupReason)}`
      : '';
    const res = await authFetch(`/api/equipment/journal${qs}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(stamped),
    });
    if (res.ok) {
      saveEquipmentToLocalStorage(stamped);
      const json = await res.json().catch(() => ({}));
      return {
        savedOnServer: true,
        updatedAt: typeof json.updatedAt === 'string' ? json.updatedAt : stamped.updatedAt,
      };
    }
    const errJson = await res.json().catch(() => ({}));
    return {
      savedOnServer: false,
      updatedAt: stamped.updatedAt,
      forbidden: res.status === 403 || res.status === 401,
      error: typeof errJson?.error === 'string' ? errJson.error : `Ошибка сохранения (HTTP ${res.status})`,
    };
  } catch {
    // Saved locally in browser as fallback when offline
    saveEquipmentToLocalStorage(stamped);
  }

  return { savedOnServer: false, updatedAt: stamped.updatedAt };
}

export async function fetchEquipmentBackups(): Promise<{
  backups: EquipmentBackupItem[];
  currentSizeBytes: number;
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
