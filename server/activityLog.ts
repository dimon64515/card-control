import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { UserRole } from './authStore.ts';

export type ActivityModule = 'auth' | 'equipment' | 'cards' | 'cashier' | 'users' | 'system';

export interface ActivityLogEntry {
  id: string;
  timestamp: string;
  userId: string;
  username: string;
  displayName: string;
  role: UserRole | 'system';
  module: ActivityModule;
  action: string;
  summary: string;
  details?: string;
  ip?: string;
}

export interface ActivityQueryFilter {
  module?: string;
  role?: string;
  username?: string;
  search?: string;
  dateFrom?: string; // YYYY-MM-DD
  dateTo?: string; // YYYY-MM-DD
  limit?: number;
}

const MAX_LOG_ENTRIES = 10_000;
const TRIM_TARGET = 8_000;

export class ActivityLogStore {
  private readonly dataDir: string;
  private readonly logFile: string;
  private approxLineCount = 0;

  constructor(rootDir: string) {
    this.dataDir = path.join(rootDir, 'data');
    this.logFile = path.join(this.dataDir, 'activity-log.jsonl');
  }

  append(entry: Omit<ActivityLogEntry, 'id' | 'timestamp'>): ActivityLogEntry {
    const full: ActivityLogEntry = {
      id: `act_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      timestamp: new Date().toISOString(),
      ...entry,
      summary: String(entry.summary || '').slice(0, 500),
      details: entry.details ? String(entry.details).slice(0, 2000) : undefined,
    };

    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.appendFileSync(this.logFile, `${JSON.stringify(full)}\n`, 'utf-8');
      this.approxLineCount++;
      if (this.approxLineCount >= 200) {
        this.approxLineCount = 0;
        this.maybeTrim();
      }
    } catch {
      // Never crash request handling on log write failure
    }
    return full;
  }

  private maybeTrim(): void {
    try {
      if (!fs.existsSync(this.logFile)) return;
      const lines = fs
        .readFileSync(this.logFile, 'utf-8')
        .split('\n')
        .filter((l) => l.trim().length > 0);
      if (lines.length > MAX_LOG_ENTRIES) {
        const kept = lines.slice(lines.length - TRIM_TARGET);
        const tmp = `${this.logFile}.tmp`;
        fs.writeFileSync(tmp, `${kept.join('\n')}\n`, 'utf-8');
        fs.renameSync(tmp, this.logFile);
      }
    } catch {
      // Ignore trim error
    }
  }

  query(filter: ActivityQueryFilter = {}): { entries: ActivityLogEntry[]; total: number } {
    if (!fs.existsSync(this.logFile)) {
      return { entries: [], total: 0 };
    }

    let raw = '';
    try {
      raw = fs.readFileSync(this.logFile, 'utf-8');
    } catch {
      return { entries: [], total: 0 };
    }

    const lines = raw.split('\n');
    const parsed: ActivityLogEntry[] = [];
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        const obj = JSON.parse(line) as ActivityLogEntry;
        if (obj && typeof obj.timestamp === 'string' && typeof obj.summary === 'string') {
          parsed.push(obj);
        }
      } catch {
        // Skip malformed line
      }
    }

    const modFilter = filter.module && filter.module !== 'all' ? filter.module : null;
    const roleFilter = filter.role && filter.role !== 'all' ? filter.role : null;
    const userFilter = filter.username ? filter.username.trim().toLowerCase() : null;
    const search = filter.search ? filter.search.trim().toLowerCase() : null;
    const dateFrom =
      filter.dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(filter.dateFrom) ? filter.dateFrom : null;
    const dateTo =
      filter.dateTo && /^\d{4}-\d{2}-\d{2}$/.test(filter.dateTo) ? filter.dateTo : null;

    const filtered = parsed.filter((e) => {
      if (modFilter && e.module !== modFilter) return false;
      if (roleFilter && e.role !== roleFilter) return false;
      if (userFilter && e.username.toLowerCase() !== userFilter) return false;
      const isoDay = e.timestamp.slice(0, 10);
      if (dateFrom && isoDay < dateFrom) return false;
      if (dateTo && isoDay > dateTo) return false;
      if (search) {
        const hay = `${e.username} ${e.displayName} ${e.action} ${e.summary} ${e.details || ''}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const limit = Math.max(1, Math.min(2000, Number(filter.limit) || 300));
    return {
      entries: filtered.slice(0, limit),
      total: filtered.length,
    };
  }
}
