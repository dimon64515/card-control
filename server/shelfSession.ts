import type { Request } from 'express';

export const DEFAULT_SHELF_BASE_URL = 'https://kabinet.gaz-limon.crazedns.ru';
export const MAX_SHELF_RESPONSE_BYTES = 25 * 1024 * 1024; // 25 MB
export const SHELF_REQUEST_TIMEOUT_MS = 25_000;

interface ShelfSession {
  cookieValue: string;
  expiresAt: number;
}

let cachedSession: ShelfSession | null = null;
let inFlightLogin: Promise<string> | null = null;

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === '::1' ||
    lower.endsWith('.local') ||
    lower === '0.0.0.0'
  ) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

export function getValidatedShelfBaseUrl(): string {
  const raw = (process.env.SHELF_BASE_URL || DEFAULT_SHELF_BASE_URL).trim();
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Некорректный SHELF_BASE_URL в .env.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('SHELF_BASE_URL должен использовать протокол HTTPS.');
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error('Недопустимый адрес SHELF_BASE_URL.');
  }
  return parsed.origin;
}

export function getShelfCredentials(): { login: string; password: string } | null {
  const login = (process.env.SHELF_LOGIN || '').trim();
  const password = process.env.SHELF_PASSWORD || '';
  if (!login || !password) return null;
  return { login, password };
}

export function hasActiveShelfSession(): boolean {
  return Boolean(cachedSession && Date.now() < cachedSession.expiresAt);
}

export function isSameOriginOrFetchHeader(req: Request): boolean {
  if (req.headers['x-requested-with'] === 'fetch') return true;
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === String(host);
  } catch {
    return false;
  }
}

function extractSetCookieHeaders(headers: Headers): string[] {
  const headersWithGetSetCookie = headers as Headers & {
    getSetCookie?: () => string[];
  };
  if (typeof headersWithGetSetCookie.getSetCookie === 'function') {
    return headersWithGetSetCookie.getSetCookie();
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

function parseSessionFromSetCookie(setCookies: string[]): ShelfSession | null {
  for (const header of setCookies) {
    const match = /(?:^|,\s*)session=([^;,\s]+)/i.exec(header);
    if (match && match[1]) {
      const maxAgeMatch = /max-age=(\d+)/i.exec(header);
      const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 1200;
      const ttlMs = Math.max(60, Math.min(maxAgeSec, 86_400) - 30) * 1000;
      return {
        cookieValue: match[1],
        expiresAt: Date.now() + ttlMs,
      };
    }
  }
  return null;
}

function extractHtmlErrorMessage(html: string): string | null {
  const match = /<div[^>]*id=["']message["'][^>]*>([\s\S]*?)<\/div>/i.exec(html);
  if (!match) return null;
  const text = match[1]
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text.slice(0, 180) : null;
}

async function performShelfLogin(baseUrl: string): Promise<string> {
  const creds = getShelfCredentials();
  if (!creds) {
    throw new Error(
      'Учётные данные Shelf не настроены. Заполните SHELF_LOGIN и SHELF_PASSWORD в файле .env и перезапустите сервер.'
    );
  }

  const formBody = new URLSearchParams({
    login: creds.login,
    password: creds.password,
    action: 'login',
  });

  const res = await fetch(`${baseUrl}/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: `${baseUrl}/login`,
    },
    body: formBody.toString(),
    redirect: 'manual',
    signal: AbortSignal.timeout(SHELF_REQUEST_TIMEOUT_MS),
  });

  const location = res.headers.get('location') || '';
  const setCookies = extractSetCookieHeaders(res.headers);
  const parsedSession = parseSessionFromSetCookie(setCookies);

  if (
    (res.status === 302 || res.status === 303 || res.status === 301) &&
    parsedSession &&
    !location.toLowerCase().includes('/login')
  ) {
    cachedSession = parsedSession;
    return parsedSession.cookieValue;
  }

  if (res.status === 200) {
    const html = await res.text().catch(() => '');
    const shelfMsg = extractHtmlErrorMessage(html);
    throw new Error(
      shelfMsg
        ? `Shelf отклонил вход: ${shelfMsg}`
        : 'Shelf отклонил логин или пароль. Проверьте SHELF_LOGIN и SHELF_PASSWORD в файле .env.'
    );
  }

  throw new Error(`Неожиданный ответ Shelf при входе (HTTP ${res.status}).`);
}

export async function getActiveShelfSessionCookie(
  baseUrl: string,
  forceRefresh = false
): Promise<string> {
  if (!forceRefresh && cachedSession && Date.now() < cachedSession.expiresAt) {
    return cachedSession.cookieValue;
  }
  if (forceRefresh) {
    cachedSession = null;
  }
  if (!inFlightLogin) {
    inFlightLogin = performShelfLogin(baseUrl).finally(() => {
      inFlightLogin = null;
    });
  }
  return inFlightLogin;
}

export function parseFilenameFromDisposition(
  disposition: string | null,
  fallbackName: string
): string {
  if (!disposition) return fallbackName;
  const quoted = /filename="([^"]+)"/i.exec(disposition);
  const unquoted = /filename=([^;\s]+)/i.exec(disposition);
  const candidate = (quoted?.[1] || unquoted?.[1] || '').trim();
  const safe = candidate.replace(/[^a-zA-Z0-9._-]/g, '');
  return safe.length > 3 ? safe : fallbackName;
}

export interface ShelfReportRequestParams {
  reportCode: string;
  dateBegin: string;
  timeBegin: string;
  dateEnd: string;
  timeEnd: string;
  product: string;
  document: string;
  payment: string;
  format?: string;
}

export function validateShelfReportRequest(
  body: unknown,
  defaultReportCode = 'ReportDocumentDiscard'
): ShelfReportRequestParams {
  if (!body || typeof body !== 'object') {
    throw new Error('Некорректное тело запроса.');
  }
  const input = body as Record<string, unknown>;
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  const numCodeRe = /^-?\d{1,4}$/;
  const reportCodeRe = /^[A-Za-z0-9_.-]{2,64}$/;

  const rawReport =
    typeof input.reportCode === 'string' && input.reportCode.trim()
      ? input.reportCode.trim()
      : defaultReportCode;
  const dateBegin = typeof input.dateBegin === 'string' ? input.dateBegin.trim() : '';
  const dateEnd = typeof input.dateEnd === 'string' ? input.dateEnd.trim() : '';
  const timeBegin = typeof input.timeBegin === 'string' ? input.timeBegin.trim() : '00:00';
  const timeEnd = typeof input.timeEnd === 'string' ? input.timeEnd.trim() : '23:59';
  const product = typeof input.product === 'string' ? input.product.trim() : '-1';
  const document = typeof input.document === 'string' ? input.document.trim() : '-1';
  const payment = typeof input.payment === 'string' ? input.payment.trim() : '-1';
  const format = typeof input.format === 'string' && /^\d{1,2}$/.test(input.format.trim())
    ? input.format.trim()
    : '1';

  if (!reportCodeRe.test(rawReport)) {
    throw new Error('Некорректный код отчёта Shelf.');
  }
  if (!dateRe.test(dateBegin) || !dateRe.test(dateEnd)) {
    throw new Error('Укажите корректные даты начала и окончания в формате ГГГГ-ММ-ДД.');
  }
  if (!timeRe.test(timeBegin) || !timeRe.test(timeEnd)) {
    throw new Error('Укажите корректное время в формате ЧЧ:ММ.');
  }
  if (!numCodeRe.test(product) || !numCodeRe.test(document) || !numCodeRe.test(payment)) {
    throw new Error('Некорректные параметры фильтров отчёта.');
  }

  const startMs = Date.parse(`${dateBegin}T00:00:00Z`);
  const endMs = Date.parse(`${dateEnd}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) {
    throw new Error('Дата начала не может быть позже даты окончания.');
  }
  if (endMs - startMs > 366 * 24 * 60 * 60 * 1000) {
    throw new Error('Максимальный период одной выгрузки — 366 дней.');
  }

  return {
    reportCode: rawReport,
    dateBegin,
    timeBegin,
    dateEnd,
    timeEnd,
    product,
    document,
    payment,
    format,
  };
}

export async function fetchShelfReportCsv(
  baseUrl: string,
  params: ShelfReportRequestParams,
  allowRetry = true
): Promise<{ buffer: Buffer; fileName: string }> {
  const cookieValue = await getActiveShelfSessionCookie(baseUrl, false);

  const formBody = new URLSearchParams({
    report: params.reportCode,
    'date-begin': params.dateBegin,
    'time-begin': params.timeBegin,
    'date-end': params.dateEnd,
    'time-end': params.timeEnd,
    product: params.product,
    document: params.document,
    payment: params.payment,
    format: params.format || '1',
    action: 'report',
  });

  const res = await fetch(`${baseUrl}/report`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: `session=${cookieValue}`,
      Referer: `${baseUrl}/report`,
    },
    body: formBody.toString(),
    redirect: 'manual',
    signal: AbortSignal.timeout(SHELF_REQUEST_TIMEOUT_MS),
  });

  const location = (res.headers.get('location') || '').toLowerCase();
  const isAuthRedirect =
    (res.status === 302 || res.status === 303 || res.status === 301 || res.status === 401) &&
    (res.status === 401 || location.includes('/login'));

  if (isAuthRedirect && allowRetry) {
    await getActiveShelfSessionCookie(baseUrl, true);
    return fetchShelfReportCsv(baseUrl, params, false);
  }

  if (res.status !== 200) {
    throw new Error(`Shelf вернул статус HTTP ${res.status} при формировании отчёта.`);
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) {
    if (allowRetry) {
      await getActiveShelfSessionCookie(baseUrl, true);
      return fetchShelfReportCsv(baseUrl, params, false);
    }
    throw new Error(
      'Shelf вернул HTML-страницу вместо CSV. Проверьте код отчёта и доступ к разделу «Отчеты».'
    );
  }

  const arrayBuffer = await res.arrayBuffer();
  if (arrayBuffer.byteLength > MAX_SHELF_RESPONSE_BYTES) {
    throw new Error('Размер выгруженного CSV превышает допустимый лимит 25 МБ.');
  }

  const fallbackStamp = `${params.dateBegin.replace(/-/g, '')}_${params.dateEnd.replace(/-/g, '')}`;
  const fileName = parseFilenameFromDisposition(
    res.headers.get('content-disposition'),
    `${params.reportCode}-${fallbackStamp}.csv`
  );

  return {
    buffer: Buffer.from(arrayBuffer),
    fileName,
  };
}

export function decodeShelfTextBuffer(
  bytes: Uint8Array,
  preferWin1251 = false
): { text: string; encoding: 'UTF-8' | 'Windows-1251' } {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'UTF-8' };
  }
  if (!preferWin1251) {
    try {
      const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (/[А-Яа-яЁё]/.test(utf8) || !bytes.some((b) => b >= 0x80)) {
        return { text: utf8, encoding: 'UTF-8' };
      }
    } catch {
      // Fall back to Windows-1251
    }
  }
  return { text: new TextDecoder('windows-1251').decode(bytes), encoding: 'Windows-1251' };
}

export async function fetchShelfReportPageHtml(
  baseUrl: string,
  allowRetry = true
): Promise<string> {
  const cookieValue = await getActiveShelfSessionCookie(baseUrl, false);

  const res = await fetch(`${baseUrl}/report`, {
    method: 'GET',
    headers: {
      Cookie: `session=${cookieValue}`,
      Referer: `${baseUrl}/`,
    },
    redirect: 'manual',
    signal: AbortSignal.timeout(SHELF_REQUEST_TIMEOUT_MS),
  });

  const location = (res.headers.get('location') || '').toLowerCase();
  const isAuthRedirect =
    (res.status === 302 || res.status === 303 || res.status === 301 || res.status === 401) &&
    (res.status === 401 || location.includes('/login'));

  if (isAuthRedirect && allowRetry) {
    await getActiveShelfSessionCookie(baseUrl, true);
    return fetchShelfReportPageHtml(baseUrl, false);
  }

  if (res.status !== 200) {
    throw new Error(`Не удалось открыть страницу отчётов Shelf (HTTP ${res.status}).`);
  }

  const bytes = new Uint8Array(await res.arrayBuffer());
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  return decodeShelfTextBuffer(bytes, contentType.includes('1251')).text;
}
