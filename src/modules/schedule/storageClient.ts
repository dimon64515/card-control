import {
  applyPendingScheduleMigrations,
  createDefaultScheduleDocument,
} from './defaultData';
import { ShiftScheduleDocument } from './types';

const STORAGE_KEY = 'limon_shift_schedule_v1';

export function loadLocalScheduleDocument(): ShiftScheduleDocument | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ShiftScheduleDocument;
    if (
      parsed &&
      typeof parsed === 'object' &&
      Array.isArray(parsed.groups) &&
      Array.isArray(parsed.employees) &&
      parsed.months &&
      typeof parsed.months === 'object'
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveLocalScheduleDocument(doc: ShiftScheduleDocument): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(doc));
  } catch {
    // Ignore quota errors
  }
}

export async function loadScheduleDocument(): Promise<{
  doc: ShiftScheduleDocument;
  storageMode: 'server' | 'browser';
}> {
  try {
    const res = await fetch('/api/schedule', {
      method: 'GET',
      cache: 'no-store',
      headers: { 'X-Requested-With': 'fetch' },
    });
    if (res.ok) {
      const payload = (await res.json()) as {
        exists?: boolean;
        data?: ShiftScheduleDocument | null;
      };
      if (
        payload.exists &&
        payload.data &&
        Array.isArray(payload.data.groups) &&
        Array.isArray(payload.data.employees)
      ) {
        const migrated = applyPendingScheduleMigrations(payload.data);
        saveLocalScheduleDocument(migrated.doc);
        return { doc: migrated.doc, storageMode: 'server' };
      }
      // Server reachable but not yet seeded -> seed from local cache or default sample
      const localRaw = loadLocalScheduleDocument();
      const seed = localRaw
        ? applyPendingScheduleMigrations(localRaw).doc
        : createDefaultScheduleDocument();
      saveLocalScheduleDocument(seed);
      return { doc: seed, storageMode: 'server' };
    }
  } catch {
    // Fallback to browser storage
  }

  const localRaw = loadLocalScheduleDocument();
  const local = localRaw
    ? applyPendingScheduleMigrations(localRaw).doc
    : createDefaultScheduleDocument();
  saveLocalScheduleDocument(local);
  return { doc: local, storageMode: 'browser' };
}

export async function saveScheduleDocument(
  doc: ShiftScheduleDocument
): Promise<'server' | 'browser'> {
  saveLocalScheduleDocument(doc);
  try {
    const res = await fetch('/api/schedule', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'fetch',
      },
      body: JSON.stringify(doc),
    });
    if (res.ok) {
      return 'server';
    }
  } catch {
    // Keep browser cache
  }
  return 'browser';
}
