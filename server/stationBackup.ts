import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomicSync } from './fileLock.ts';

export interface StationSnapshotMeta {
  fileName: string;
  createdAt: string;
  sizeBytes: number;
  modulesIncluded: string[];
}

export interface FullStationSnapshot {
  format: 'limon_station_snapshot_v1';
  createdAt: string;
  modulesIncluded: string[];
  data: {
    equipmentJournal: unknown | null;
    shiftSchedule: unknown | null;
    cashierReceipts: unknown | null;
    cardsAudit: unknown | null;
  };
}

const SNAPSHOT_FILE_RE = /^station-snapshot_(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})\.json$/;
const MAX_SNAPSHOT_READ_BYTES = 35 * 1024 * 1024;
const MAX_STATION_SNAPSHOTS = 15;

function formatTimestamp(d: Date): string {
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

function safeReadJsonFile(filePath: string): unknown | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > MAX_SNAPSHOT_READ_BYTES) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch {
    return null;
  }
}

export function buildFullStationSnapshot(rootDir: string): FullStationSnapshot {
  const dataDir = path.join(rootDir, 'data');
  // Intentionally excludes users.json (password hashes & auth secrets)
  const equipmentJournal = safeReadJsonFile(path.join(dataDir, 'equipment-journal.json'));
  const shiftSchedule = safeReadJsonFile(path.join(dataDir, 'shift-schedule.json'));
  const cashierReceipts = safeReadJsonFile(path.join(dataDir, 'cashier-receipts.json'));
  const cardsAudit = safeReadJsonFile(path.join(dataDir, 'cards-audit.json'));

  const modulesIncluded: string[] = [];
  if (equipmentJournal) modulesIncluded.push('Журнал оборудования');
  if (shiftSchedule) modulesIncluded.push('График сменности');
  if (cashierReceipts) modulesIncluded.push('Касса (квитанции)');
  if (cardsAudit) modulesIncluded.push('Дисконтные карты');

  return {
    format: 'limon_station_snapshot_v1',
    createdAt: new Date().toISOString(),
    modulesIncluded,
    data: {
      equipmentJournal,
      shiftSchedule,
      cashierReceipts,
      cardsAudit,
    },
  };
}

function pruneSnapshots(dir: string, maxCount: number): void {
  if (!fs.existsSync(dir)) return;
  const list = listStationSnapshotsInDir(dir);
  if (list.length <= maxCount) return;
  for (const item of list.slice(maxCount)) {
    try {
      fs.unlinkSync(path.join(dir, item.fileName));
    } catch {
      // ignore cleanup error
    }
  }
}

function listStationSnapshotsInDir(dir: string): StationSnapshotMeta[] {
  if (!fs.existsSync(dir)) return [];
  const items: StationSnapshotMeta[] = [];
  for (const fileName of fs.readdirSync(dir)) {
    if (!SNAPSHOT_FILE_RE.test(fileName)) continue;
    const fullPath = path.join(dir, fileName);
    try {
      const stat = fs.statSync(fullPath);
      if (!stat.isFile()) continue;
      let modulesIncluded: string[] = [];
      try {
        const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as Partial<FullStationSnapshot>;
        if (Array.isArray(parsed.modulesIncluded)) {
          modulesIncluded = parsed.modulesIncluded.filter((m): m is string => typeof m === 'string');
        }
      } catch {
        modulesIncluded = [];
      }
      items.push({
        fileName,
        createdAt: stat.mtime.toISOString(),
        sizeBytes: stat.size,
        modulesIncluded,
      });
    } catch {
      // skip unreadable
    }
  }
  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return items;
}

export function listStationSnapshots(rootDir: string): StationSnapshotMeta[] {
  const dir = path.join(rootDir, 'data', 'station-backups');
  return listStationSnapshotsInDir(dir);
}

export function createFullStationSnapshotFile(rootDir: string): {
  meta: StationSnapshotMeta;
  snapshot: FullStationSnapshot;
  mirroredExternal: boolean;
} {
  const snapshotsDir = path.join(rootDir, 'data', 'station-backups');
  fs.mkdirSync(snapshotsDir, { recursive: true });

  const snapshot = buildFullStationSnapshot(rootDir);
  const fileName = `station-snapshot_${formatTimestamp(new Date())}.json`;
  const targetPath = path.join(snapshotsDir, fileName);
  const sizeBytes = writeJsonAtomicSync(targetPath, snapshot, { maxBytes: 55 * 1024 * 1024 });
  pruneSnapshots(snapshotsDir, MAX_STATION_SNAPSHOTS);

  let mirroredExternal = false;
  const externalRaw = (process.env.EXTERNAL_BACKUP_DIR || '').trim();
  if (externalRaw) {
    try {
      const extDir = path.join(path.resolve(externalRaw), 'station-snapshots');
      fs.mkdirSync(extDir, { recursive: true });
      fs.copyFileSync(targetPath, path.join(extDir, fileName));
      pruneSnapshots(extDir, MAX_STATION_SNAPSHOTS);
      mirroredExternal = true;
    } catch {
      mirroredExternal = false;
    }
  }

  return {
    meta: {
      fileName,
      createdAt: snapshot.createdAt,
      sizeBytes,
      modulesIncluded: snapshot.modulesIncluded,
    },
    snapshot,
    mirroredExternal,
  };
}

export function resolveStationSnapshotPath(rootDir: string, fileName: string): string | null {
  if (!SNAPSHOT_FILE_RE.test(fileName)) return null;
  const baseDir = path.resolve(rootDir, 'data', 'station-backups');
  const resolved = path.resolve(baseDir, fileName);
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  return resolved;
}
