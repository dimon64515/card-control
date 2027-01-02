import net from 'node:net';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  SkuCalibrationCoefficients,
  SkuChannelKey,
  SkuIntegrationConfig,
  SkuTelemetrySnapshot,
  SkuUnitConfig,
} from '../src/modules/equipment/types.ts';
import {
  applyCalibrationToRaw,
  createIdentityCalibration,
  DEFAULT_SKU_CONFIG,
  DEFAULT_SKU_UNITS,
  parseCalibrationFileText,
  parseSkuDurationToMinutes,
  SKU_CHANNELS,
} from '../src/modules/equipment/skuEngine.ts';

const MAX_SKU_PACKET_BYTES = 128 * 1024;
const MAX_CALIB_FILE_BYTES = 256 * 1024;

// Exact idle query sent by Qt_Kompressor v108 («Экран» MyThread2): 380 ints, Data[0] = 129, rest 0
const SKU_QUERY_PAYLOAD = Buffer.from(
  JSON.stringify({
    command: 'setting-set',
    Tip_Data: 0,
    Data: [129, ...new Array<number>(379).fill(0)],
    nastr: 0,
  }),
  'utf-8'
);

/**
 * Validates that target host is a safe IPv4 address for station LAN/Tailscale SKU polling.
 * Explicitly blocks loopback (127.0.0.0/8), unspecified (0.0.0.0/8),
 * link-local/cloud metadata (169.254.0.0/16), and multicast/reserved (>=224.0.0.0).
 */
export function validateSkuTargetAddress(
  ipRaw: string,
  portRaw: number
): { ip: string; port: number } {
  const ip = String(ipRaw || '').trim();
  const port = Number(portRaw);

  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('Порт СКУ должен быть в диапазоне 1024–65535 (по умолчанию 1966).');
  }

  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) {
    throw new Error(`Некорректный IPv4-адрес СКУ: «${ip}».`);
  }
  const octets = m.slice(1).map(Number);
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
    throw new Error(`Некорректный IPv4-адрес СКУ: «${ip}».`);
  }
  const [a, b] = octets;
  if (a === 0 || a === 127 || a >= 224 || (a === 169 && b === 254)) {
    throw new Error(`Адрес ${ip} запрещён политикой сетевой безопасности.`);
  }

  return { ip, port };
}

export function normalizeSkuConfigServer(raw: unknown): SkuIntegrationConfig {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const rawUnits = Array.isArray(obj.units) ? (obj.units as Record<string, unknown>[]) : [];
  const byId = new Map<string, Record<string, unknown>>();
  for (const u of rawUnits) {
    if (u && typeof u === 'object' && typeof u.unitId === 'string') {
      byId.set(u.unitId, u);
    }
  }

  const units: SkuUnitConfig[] = DEFAULT_SKU_UNITS.map((def) => {
    const cur = byId.get(def.unitId);
    const ipCandidate = typeof cur?.ip === 'string' ? cur.ip.trim() : def.ip;
    const portCandidate = Number(cur?.port);
    let safeIp = def.ip;
    let safePort = def.port;
    try {
      const checked = validateSkuTargetAddress(
        ipCandidate,
        Number.isFinite(portCandidate) ? Math.round(portCandidate) : def.port
      );
      safeIp = checked.ip;
      safePort = checked.port;
    } catch {
      safeIp = def.ip;
      safePort = def.port;
    }
    return {
      unitId: def.unitId,
      label: typeof cur?.label === 'string' && cur.label.trim() ? cur.label.trim().slice(0, 40) : def.label,
      ip: safeIp,
      port: safePort,
      expectedName:
        typeof cur?.expectedName === 'string' && cur.expectedName.trim()
          ? cur.expectedName.trim().slice(0, 80)
          : def.expectedName,
      enabled: typeof cur?.enabled === 'boolean' ? cur.enabled : def.enabled,
    };
  });

  const timeoutRaw = Number(obj.timeoutMs);
  const retriesRaw = Number(obj.retries);
  const retryGapRaw = Number(obj.retryGapMs);
  const intervalRaw = Number(obj.autoPollIntervalMin);
  const portRaw = Number(obj.port);

  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_SKU_CONFIG.enabled,
    port:
      Number.isFinite(portRaw) && portRaw >= 1024 && portRaw <= 65535
        ? Math.round(portRaw)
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
      typeof obj.autoPollEnabled === 'boolean'
        ? obj.autoPollEnabled
        : DEFAULT_SKU_CONFIG.autoPollEnabled,
    autoPollIntervalMin:
      Number.isFinite(intervalRaw) && intervalRaw >= 1 && intervalRaw <= 120
        ? Math.round(intervalRaw)
        : DEFAULT_SKU_CONFIG.autoPollIntervalMin,
    units,
    calibrationText:
      typeof obj.calibrationText === 'string'
        ? obj.calibrationText.slice(0, MAX_CALIB_FILE_BYTES)
        : undefined,
    calibrationFileName:
      typeof obj.calibrationFileName === 'string'
        ? obj.calibrationFileName.trim().slice(0, 120)
        : undefined,
  };
}

export function resolveActiveCalibrationServer(config: SkuIntegrationConfig): {
  calib: SkuCalibrationCoefficients;
  meta: {
    active: boolean;
    source: 'settings' | 'env_file' | 'identity';
    fileName: string | null;
    isIdentity: boolean;
  };
} {
  // 1. Settings-uploaded calibration text takes priority
  if (config.calibrationText && config.calibrationText.trim().length > 0) {
    const parsed = parseCalibrationFileText(config.calibrationText);
    if (parsed.parsedNumbers >= 48) {
      return {
        calib: parsed,
        meta: {
          active: !parsed.isIdentity,
          source: 'settings',
          fileName: config.calibrationFileName || 'Kompressor_Kalibrovka_config_prd.txt',
          isIdentity: parsed.isIdentity,
        },
      };
    }
  }

  // 2. Optional server-side path from .env (SKU_CALIB_FILE_PATH)
  const envPath = (process.env.SKU_CALIB_FILE_PATH || '').trim();
  if (envPath) {
    try {
      const resolved = path.resolve(envPath);
      const ext = path.extname(resolved).toLowerCase();
      if (ext === '.txt' || ext === '.cfg' || ext === '.conf' || ext === '.csv') {
        const stat = fs.statSync(resolved);
        if (stat.isFile() && stat.size <= MAX_CALIB_FILE_BYTES) {
          const text = fs.readFileSync(resolved, 'utf-8');
          const parsed = parseCalibrationFileText(text);
          if (parsed.parsedNumbers >= 48) {
            return {
              calib: parsed,
              meta: {
                active: !parsed.isIdentity,
                source: 'env_file',
                fileName: path.basename(resolved),
                isIdentity: parsed.isIdentity,
              },
            };
          }
        }
      }
    } catch {
      // Non-blocking fallback to identity calibration
    }
  }

  return {
    calib: createIdentityCalibration(),
    meta: {
      active: false,
      source: 'identity',
      fileName: null,
      isIdentity: true,
    },
  };
}

function tryDecompressAndParsePacket(buf: Buffer): Record<string, unknown> | null {
  if (buf.length < 2) return null;
  let inflated: Buffer | null = null;
  try {
    inflated = zlib.inflateSync(buf);
  } catch {
    try {
      inflated = zlib.inflateRawSync(buf);
    } catch {
      // Maybe plain uncompressed JSON fallback (for selftest / proxies)
      if (buf[0] === 0x7b) {
        inflated = buf;
      }
    }
  }
  if (!inflated) return null;
  try {
    const parsed = JSON.parse(inflated.toString('utf-8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Performs a single one-shot TCP request to an SKU Raspberry Pi server (port 1966).
 * Matches Qt_Kompressor_v108 MyThread2: connect -> sendall(JSON) -> recv -> inflate -> json -> close.
 */
export function fetchRawSkuPacketOnce(
  ipRaw: string,
  portRaw = 1966,
  timeoutMs = 5000
): Promise<Record<string, unknown>> {
  const { ip, port } = validateSkuTargetAddress(ipRaw, portRaw);

  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const finishOk = (payload: Record<string, unknown>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(payload);
    };

    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      reject(err);
    };

    const timer = setTimeout(() => {
      finishErr(new Error(`Таймаут ожидания ответа (${timeoutMs} мс)`));
    }, timeoutMs);

    socket.setNoDelay(true);

    socket.on('connect', () => {
      socket.write(SKU_QUERY_PAYLOAD);
    });

    socket.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_SKU_PACKET_BYTES) {
        finishErr(new Error('Ответ СКУ превышает допустимый размер 128 КБ.'));
        return;
      }
      chunks.push(chunk);
      const combined = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, totalBytes);
      const parsed = tryDecompressAndParsePacket(combined);
      if (parsed) {
        finishOk(parsed);
      }
    });

    socket.on('end', () => {
      if (settled) return;
      if (totalBytes === 0) {
        finishErr(new Error('Сервер СКУ закрыл соединение без данных.'));
        return;
      }
      const combined = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, totalBytes);
      const parsed = tryDecompressAndParsePacket(combined);
      if (parsed) {
        finishOk(parsed);
      } else {
        finishErr(new Error(`Не удалось распаковать zlib/JSON ответ СКУ (${totalBytes} Б).`));
      }
    });

    socket.on('error', (err: NodeJS.ErrnoException) => {
      const code = err.code || '';
      if (code === 'ECONNREFUSED') {
        finishErr(new Error(`Порт ${port} закрыт (ECONNREFUSED — сервер СКУ не запущен)`));
      } else if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
        finishErr(new Error(`Сеть/хост ${ip} недоступен (${code})`));
      } else if (code === 'ETIMEDOUT') {
        finishErr(new Error(`Таймаут TCP SYN к ${ip}:${port} (ETIMEDOUT)`));
      } else {
        finishErr(new Error(err.message || `Сетевая ошибка TCP (${code || 'unknown'})`));
      }
    });

    socket.connect(port, ip);
  });
}

/**
 * Decodes Paket[3..103] (100 bytes = 25 little-endian float32) into raw & calibrated channels.
 */
export function decodeSkuPacketResponse(
  unit: SkuUnitConfig,
  packet: Record<string, unknown>,
  calib: SkuCalibrationCoefficients,
  latencyMs: number,
  source: SkuTelemetrySnapshot['source'] = 'tcp'
): SkuTelemetrySnapshot {
  const rawValues: Partial<Record<SkuChannelKey, number>> = {};
  const paket = packet.Paket;

  if (Array.isArray(paket) && paket.length >= 103) {
    const byteSlice = new Uint8Array(100);
    for (let i = 0; i < 100; i++) {
      const n = Number(paket[3 + i]);
      byteSlice[i] = Number.isFinite(n) ? n & 0xff : 0;
    }
    const buf = Buffer.from(byteSlice);
    for (let chIdx = 0; chIdx < SKU_CHANNELS.length; chIdx++) {
      const val = buf.readFloatLE(chIdx * 4);
      if (Number.isFinite(val)) {
        rawValues[SKU_CHANNELS[chIdx].key] = Math.round(val * 10000) / 10000;
      }
    }
  }

  const values = applyCalibrationToRaw(rawValues, calib);

  const flags: number[] = [];
  for (let i = 1; i <= 18; i++) {
    const v = packet[`B${i}`];
    flags.push(v === 1 || v === true || v === '1' ? 1 : 0);
  }

  const xm3 = typeof packet.xm3 === 'string' ? packet.xm3.trim() : '';
  const xm4 = typeof packet.xm4 === 'string' ? packet.xm4.trim() : '';
  const x9 = typeof packet.x9 === 'string' ? packet.x9.trim() : '';
  const readingMin = parseSkuDurationToMinutes(xm3);
  const toRemainingMin = parseSkuDurationToMinutes(xm4);
  const now = new Date();
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  const localDateTime = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

  return {
    id: `tcp_${Date.now()}_${unit.unitId}_${crypto.randomUUID().slice(0, 6)}`,
    unitId: unit.unitId,
    ip: unit.ip,
    port: unit.port,
    capturedAt: now.toISOString(),
    localDateTime,
    source,
    online: true,
    latencyMs,
    tipPaket:
      typeof packet.Tip_Paket === 'number' || typeof packet.Tip_Paket === 'string'
        ? packet.Tip_Paket
        : undefined,
    name:
      typeof packet.xUniqName === 'string' && packet.xUniqName.trim()
        ? packet.xUniqName.trim()
        : unit.expectedName || unit.label,
    verPlk:
      typeof packet.Ver_PLK === 'number' || typeof packet.Ver_PLK === 'string'
        ? packet.Ver_PLK
        : undefined,
    versiya: typeof packet.Versiya === 'string' ? packet.Versiya.trim() : undefined,
    pusk: Boolean(packet.Pusk_True),
    xm3,
    xm4,
    x9,
    readingMin,
    toRemainingMin,
    flags,
    values,
    rawValues,
    calibrated: !calib.isIdentity,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function pollSingleSkuUnit(
  unit: SkuUnitConfig,
  config: SkuIntegrationConfig,
  calib: SkuCalibrationCoefficients
): Promise<SkuTelemetrySnapshot> {
  const startedAt = Date.now();
  const tries = Math.max(1, Math.min(5, config.retries || 2));
  const gapMs = Math.max(200, Math.min(10000, config.retryGapMs || 1800));
  const timeoutMs = Math.max(1000, Math.min(20000, config.timeoutMs || 5000));
  const port = unit.port || config.port || 1966;

  let lastErr = 'Нет ответа от СКУ';

  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const packet = await fetchRawSkuPacketOnce(unit.ip, port, timeoutMs);
      const latencyMs = Date.now() - startedAt;
      return decodeSkuPacketResponse(unit, packet, calib, latencyMs, 'tcp');
    } catch (err) {
      lastErr = err instanceof Error ? err.message : 'Ошибка подключения к СКУ';
      if (attempt + 1 < tries) {
        await sleep(gapMs);
      }
    }
  }

  const now = new Date();
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  const localDateTime = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

  return {
    id: `err_${Date.now()}_${unit.unitId}`,
    unitId: unit.unitId,
    ip: unit.ip,
    port,
    capturedAt: now.toISOString(),
    localDateTime,
    source: 'tcp',
    online: false,
    error: lastErr,
    latencyMs: Date.now() - startedAt,
    name: unit.expectedName || unit.label,
    pusk: false,
    xm3: '',
    xm4: '',
    x9: '',
    readingMin: null,
    toRemainingMin: null,
    flags: [],
    values: {},
    calibrated: !calib.isIdentity,
  };
}

export async function pollConfiguredSkuUnits(
  config: SkuIntegrationConfig,
  onlyUnitIds?: string[]
): Promise<{
  results: SkuTelemetrySnapshot[];
  calibrationMeta: {
    active: boolean;
    source: 'settings' | 'env_file' | 'identity';
    fileName: string | null;
    isIdentity: boolean;
  };
}> {
  const { calib, meta } = resolveActiveCalibrationServer(config);
  const targets = config.units.filter((u) => {
    if (onlyUnitIds && onlyUnitIds.length > 0) {
      return onlyUnitIds.includes(u.unitId);
    }
    return u.enabled;
  });

  // Poll units in parallel so an offline unit (e.g. .44) never delays healthy units (.105, .109)
  const results = await Promise.all(
    targets.map((unit) => pollSingleSkuUnit(unit, config, calib))
  );

  return { results, calibrationMeta: meta };
}
