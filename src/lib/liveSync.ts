import { useEffect, useRef } from 'react';
import { getLimonClientId } from './authClient';

export type StationLiveModule = 'equipment' | 'schedule' | 'cashier' | 'cards' | 'system';

export interface StationLiveEvent {
  id: string;
  module: StationLiveModule;
  action: string;
  summary?: string;
  actor?: string;
  timestamp: string;
  clientId?: string | null;
}

/**
 * Subscribes to Server-Sent Events (/api/events) for real-time LAN updates across workstations.
 * Automatically ignores events originated by the current browser tab via X-Limon-Client-Id.
 */
export function useStationLiveSync(options: {
  enabled: boolean;
  onEvent: (event: StationLiveEvent) => void;
}): void {
  const { enabled, onEvent } = options;
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof EventSource === 'undefined') {
      return;
    }

    const clientId = getLimonClientId();
    const url = `/api/events?clientId=${encodeURIComponent(clientId)}`;
    let es: EventSource | null = null;
    let reconnectTimer: number | null = null;
    let closed = false;

    const connect = () => {
      if (closed) return;
      try {
        es = new EventSource(url, { withCredentials: true });
      } catch {
        return;
      }

      es.addEventListener('station_update', (evt) => {
        try {
          const parsed = JSON.parse((evt as MessageEvent).data) as StationLiveEvent;
          if (!parsed || !parsed.module) return;
          if (parsed.clientId && parsed.clientId === clientId) return;
          onEventRef.current(parsed);
        } catch {
          // Ignore malformed event payloads
        }
      });

      es.onerror = () => {
        if (es) {
          es.close();
          es = null;
        }
        if (!closed && reconnectTimer === null) {
          reconnectTimer = window.setTimeout(() => {
            reconnectTimer = null;
            connect();
          }, 5000);
        }
      };
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (es) {
        es.close();
      }
    };
  }, [enabled]);
}
