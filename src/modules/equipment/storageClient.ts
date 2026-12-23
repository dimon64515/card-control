import { EquipmentJournalDocument } from './types';
import { createSeedEquipmentJournal, DEFAULT_EQUIPMENT_SETTINGS } from './seedData';

const LOCAL_STORAGE_KEY = 'limon_equipment_journal_v1';

function mergeWithDefaults(raw: Partial<EquipmentJournalDocument>): EquipmentJournalDocument {
  const seed = createSeedEquipmentJournal();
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
    },
    entries: Array.isArray(raw.entries) ? raw.entries : seed.entries,
  };
}

export function loadEquipmentFromLocalStorage(): EquipmentJournalDocument | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<EquipmentJournalDocument>;
    if (!parsed || !Array.isArray(parsed.entries)) return null;
    return mergeWithDefaults(parsed);
  } catch {
    return null;
  }
}

export function saveEquipmentToLocalStorage(doc: EquipmentJournalDocument): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(doc));
  } catch {
    // Storage quota exceeded or unavailable
  }
}

export async function loadEquipmentJournal(): Promise<{
  doc: EquipmentJournalDocument;
  storageMode: 'server' | 'browser' | 'seed';
}> {
  try {
    const res = await fetch('/api/equipment/journal', {
      method: 'GET',
      cache: 'no-store',
    });
    if (res.ok) {
      const json = await res.json();
      if (json?.exists && json?.data && Array.isArray(json.data.entries)) {
        const merged = mergeWithDefaults(json.data);
        saveEquipmentToLocalStorage(merged);
        return { doc: merged, storageMode: 'server' };
      }
    }
  } catch {
    // Fall back to localStorage
  }

  const local = loadEquipmentFromLocalStorage();
  if (local) {
    return { doc: local, storageMode: 'browser' };
  }

  return { doc: createSeedEquipmentJournal(), storageMode: 'seed' };
}

export async function persistEquipmentJournal(
  doc: EquipmentJournalDocument
): Promise<{ savedOnServer: boolean; updatedAt: string }> {
  const stamped: EquipmentJournalDocument = {
    ...doc,
    updatedAt: new Date().toISOString(),
  };
  saveEquipmentToLocalStorage(stamped);

  try {
    const res = await fetch('/api/equipment/journal', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'fetch',
      },
      body: JSON.stringify(stamped),
    });
    if (res.ok) {
      const json = await res.json().catch(() => ({}));
      return {
        savedOnServer: true,
        updatedAt: typeof json.updatedAt === 'string' ? json.updatedAt : stamped.updatedAt,
      };
    }
  } catch {
    // Saved locally in browser as fallback
  }

  return { savedOnServer: false, updatedAt: stamped.updatedAt };
}
