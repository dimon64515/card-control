import fs from 'node:fs';
import path from 'node:path';
import type { SkuTelemetrySnapshot, SkuUnitId } from '../src/modules/equipment/types.ts';
import { writeJsonAtomicSync } from './fileLock.ts';

const MAX_STORE_BYTES = 12 * 1024 * 1024;
const MAX_HISTORY_ITEMS = 2400;

export interface SkuTelemetryDiskStore {
  version: number;
  updatedAt: string | null;
  lastPollAt: string | null;
  latestByUnit: Partial<Record<SkuUnitId, SkuTelemetrySnapshot>>;
  history: SkuTelemetrySnapshot[];
}

export class SkuTelemetryStore {
  private readonly filePath: string;

  constructor(rootDir: string) {
    this.filePath = path.join(rootDir, 'data', 'sku-telemetry.json');
  }

  load(): SkuTelemetryDiskStore {
    const empty: SkuTelemetryDiskStore = {
      version: 1,
      updatedAt: null,
      lastPollAt: null,
      latestByUnit: {},
      history: [],
    };
    if (!fs.existsSync(this.filePath)) return empty;
    try {
      const stat = fs.statSync(this.filePath);
      if (!stat.isFile() || stat.size > MAX_STORE_BYTES) return empty;
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Partial<SkuTelemetryDiskStore>;
      return {
        version: typeof parsed.version === 'number' ? parsed.version : 1,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
        lastPollAt: typeof parsed.lastPollAt === 'string' ? parsed.lastPollAt : null,
        latestByUnit:
          parsed.latestByUnit && typeof parsed.latestByUnit === 'object'
            ? (parsed.latestByUnit as Partial<Record<SkuUnitId, SkuTelemetrySnapshot>>)
            : {},
        history: Array.isArray(parsed.history) ? parsed.history : [],
      };
    } catch {
      return empty;
    }
  }

  recordSnapshots(
    snapshots: SkuTelemetrySnapshot[],
    options?: { markPoll?: boolean }
  ): SkuTelemetryDiskStore {
    const current = this.load();
    const nowIso = new Date().toISOString();
    const nextLatest: Partial<Record<SkuUnitId, SkuTelemetrySnapshot>> = {
      ...current.latestByUnit,
    };

    const existingKeys = new Set(
      current.history.map((s) => `${s.unitId}|${s.capturedAt.slice(0, 16)}|${s.readingMin ?? 'n'}`)
    );
    const nextHistory = [...current.history];

    for (const snap of snapshots) {
      // Always update latestByUnit for TCP polls (so errors/offline status are visible),
      // or when incoming snapshot is newer and online.
      const prevLatest = nextLatest[snap.unitId];
      if (snap.source === 'tcp' || !prevLatest || snap.capturedAt >= prevLatest.capturedAt) {
        // If new poll failed, preserve last known online reading in history,
        // but update latestByUnit so operator sees current link state (and carry prev reading metadata if needed)
        nextLatest[snap.unitId] = snap;
      }

      if (snap.online && snap.readingMin !== null && snap.readingMin > 0) {
        const dedupKey = `${snap.unitId}|${snap.capturedAt.slice(0, 16)}|${snap.readingMin}`;
        if (!existingKeys.has(dedupKey)) {
          existingKeys.add(dedupKey);
          nextHistory.push(snap);
        }
      }
    }

    nextHistory.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
    const trimmed =
      nextHistory.length > MAX_HISTORY_ITEMS
        ? nextHistory.slice(nextHistory.length - MAX_HISTORY_ITEMS)
        : nextHistory;

    const updated: SkuTelemetryDiskStore = {
      version: 1,
      updatedAt: nowIso,
      lastPollAt: options?.markPoll ? nowIso : current.lastPollAt,
      latestByUnit: nextLatest,
      history: trimmed,
    };

    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      writeJsonAtomicSync(this.filePath, updated, { maxBytes: MAX_STORE_BYTES });
    } catch {
      // Non-fatal if disk write fails temporarily
    }

    return updated;
  }
}
