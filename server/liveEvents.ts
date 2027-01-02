import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import type { UserRole } from './authStore.ts';

export type LiveEventModule = 'equipment' | 'density' | 'downtime' | 'schedule' | 'cashier' | 'cards' | 'system';

export interface LiveStationEvent {
  id: string;
  module: LiveEventModule;
  action: string;
  summary: string;
  actorName: string;
  clientId?: string;
  updatedAt: string;
}

interface SseClient {
  id: string;
  role: UserRole;
  clientId?: string;
  res: Response;
}

const RESTRICTED_MODULES_FOR_OPERATOR = new Set<LiveEventModule>(['cards']);

export class LiveEventsHub {
  private clients = new Map<string, SseClient>();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    this.heartbeatTimer = setInterval(() => {
      if (this.clients.size === 0) return;
      const ping = `: heartbeat ${Date.now()}\n\n`;
      for (const [id, client] of this.clients.entries()) {
        try {
          client.res.write(ping);
        } catch {
          this.clients.delete(id);
        }
      }
    }, 25_000);
    if (typeof this.heartbeatTimer.unref === 'function') {
      this.heartbeatTimer.unref();
    }
  }

  getConnectedCount(): number {
    return this.clients.size;
  }

  subscribe(req: Request, res: Response, role: UserRole): void {
    const id = crypto.randomUUID();
    const rawClientId = typeof req.query.clientId === 'string' ? req.query.clientId.trim().slice(0, 64) : undefined;

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    const client: SseClient = { id, role, clientId: rawClientId, res };
    this.clients.set(id, client);

    try {
      res.write(`event: connected\ndata: ${JSON.stringify({ connectedAt: new Date().toISOString(), peers: this.clients.size })}\n\n`);
    } catch {
      this.clients.delete(id);
      return;
    }

    const cleanup = () => {
      this.clients.delete(id);
    };
    req.on('close', cleanup);
    req.on('aborted', cleanup);
    res.on('error', cleanup);
  }

  broadcast(payload: Omit<LiveStationEvent, 'id' | 'updatedAt'> & { updatedAt?: string }): void {
    if (this.clients.size === 0) return;
    const evt: LiveStationEvent = {
      id: crypto.randomUUID().slice(0, 12),
      module: payload.module,
      action: payload.action,
      summary: payload.summary,
      actorName: payload.actorName,
      clientId: payload.clientId,
      updatedAt: payload.updatedAt || new Date().toISOString(),
    };
    const serialized = `event: update\ndata: ${JSON.stringify(evt)}\n\n`;

    for (const [id, client] of this.clients.entries()) {
      // Never leak restricted module events (e.g., discount card audit) to station operators
      if (client.role === 'operator' && RESTRICTED_MODULES_FOR_OPERATOR.has(evt.module)) {
        continue;
      }
      // Do not echo event back to the originating browser tab
      if (evt.clientId && client.clientId && evt.clientId === client.clientId) {
        continue;
      }
      try {
        client.res.write(serialized);
      } catch {
        this.clients.delete(id);
      }
    }
  }
}

export const stationLiveHub = new LiveEventsHub();

export function getRequestClientId(req: Request): string | undefined {
  const raw = req.headers['x-limon-client-id'];
  if (typeof raw === 'string' && raw.trim()) {
    return raw.trim().slice(0, 64);
  }
  return undefined;
}
