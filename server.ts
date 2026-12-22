import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = __dirname;
const DIST_DIR = path.join(ROOT_DIR, 'dist');

const DEFAULT_SHELF_BASE_URL = 'https://kabinet.gaz-limon.crazedns.ru';
const MAX_RESPONSE_BYTES = 25 * 1024 * 1024; // 25 MB
const REQUEST_TIMEOUT_MS = 25_000;
const ALLOWED_TIMESHEET_EXTS = new Set(['.xlsm', '.xlsx', '.xls', '.csv']);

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

function getValidatedShelfBaseUrl(): string {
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

function getShelfCredentials(): { login: string; password: string } | null {
  const login = (process.env.SHELF_LOGIN || '').trim();
  const password = process.env.SHELF_PASSWORD || '';
  if (!login || !password) return null;
  return { login, password };
}

function getConfiguredTimesheetPath(): { fullPath: string; fileName: string } | null {
  const raw = (process.env.TIMESHEET_FILE_PATH || '').trim();
  if (!raw) return null;
  const resolved = path.resolve(raw);
  const ext = path.extname(resolved).toLowerCase();
  if (!ALLOWED_TIMESHEET_EXTS.has(ext)) return null;
  return { fullPath: resolved, fileName: path.basename(resolved) };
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
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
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

async function getActiveSessionCookie(baseUrl: string, forceRefresh = false): Promise<string> {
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

function parseFilenameFromDisposition(disposition: string | null, fallbackName: string): string {
  if (!disposition) return fallbackName;
  const quoted = /filename="([^"]+)"/i.exec(disposition);
  const unquoted = /filename=([^;\s]+)/i.exec(disposition);
  const candidate = (quoted?.[1] || unquoted?.[1] || '').trim();
  const safe = candidate.replace(/[^a-zA-Z0-9._-]/g, '');
  return safe.length > 3 ? safe : fallbackName;
}

interface ReportParams {
  dateBegin: string;
  timeBegin: string;
  dateEnd: string;
  timeEnd: string;
  product: string;
  document: string;
  payment: string;
}

function validateReportParams(body: unknown): ReportParams {
  if (!body || typeof body !== 'object') {
    throw new Error('Некорректное тело запроса.');
  }
  const input = body as Record<string, unknown>;
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  const numCodeRe = /^-?\d{1,4}$/;

  const dateBegin = typeof input.dateBegin === 'string' ? input.dateBegin.trim() : '';
  const dateEnd = typeof input.dateEnd === 'string' ? input.dateEnd.trim() : '';
  const timeBegin = typeof input.timeBegin === 'string' ? input.timeBegin.trim() : '00:00';
  const timeEnd = typeof input.timeEnd === 'string' ? input.timeEnd.trim() : '23:59';
  const product = typeof input.product === 'string' ? input.product.trim() : '-1';
  const document = typeof input.document === 'string' ? input.document.trim() : '-1';
  const payment = typeof input.payment === 'string' ? input.payment.trim() : '-1';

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

  return { dateBegin, timeBegin, dateEnd, timeEnd, product, document, payment };
}

async function fetchShelfReportCsv(
  baseUrl: string,
  params: ReportParams,
  allowRetry = true
): Promise<{ buffer: Buffer; fileName: string }> {
  const cookieValue = await getActiveSessionCookie(baseUrl, false);

  const formBody = new URLSearchParams({
    report: 'ReportDocumentDiscard',
    'date-begin': params.dateBegin,
    'time-begin': params.timeBegin,
    'date-end': params.dateEnd,
    'time-end': params.timeEnd,
    product: params.product,
    document: params.document,
    payment: params.payment,
    format: '1',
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
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  const location = (res.headers.get('location') || '').toLowerCase();
  const isAuthRedirect =
    (res.status === 302 || res.status === 303 || res.status === 301 || res.status === 401) &&
    (res.status === 401 || location.includes('/login'));

  if (isAuthRedirect && allowRetry) {
    await getActiveSessionCookie(baseUrl, true);
    return fetchShelfReportCsv(baseUrl, params, false);
  }

  if (res.status !== 200) {
    throw new Error(`Shelf вернул статус HTTP ${res.status} при формировании отчёта.`);
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) {
    if (allowRetry) {
      await getActiveSessionCookie(baseUrl, true);
      return fetchShelfReportCsv(baseUrl, params, false);
    }
    throw new Error('Shelf вернул HTML-страницу вместо CSV. Проверьте доступ к разделу «Отчеты».');
  }

  const arrayBuffer = await res.arrayBuffer();
  if (arrayBuffer.byteLength > MAX_RESPONSE_BYTES) {
    throw new Error('Размер выгруженного CSV превышает допустимый лимит 25 МБ.');
  }

  const fallbackStamp = `${params.dateBegin.replace(/-/g, '')}_${params.dateEnd.replace(/-/g, '')}`;
  const fileName = parseFilenameFromDisposition(
    res.headers.get('content-disposition'),
    `ReportDocumentDiscard-${fallbackStamp}.csv`
  );

  return {
    buffer: Buffer.from(arrayBuffer),
    fileName,
  };
}

function isSameOriginOrFetchHeader(req: Request): boolean {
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

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // Status endpoint — never returns credentials, cookies, or full filesystem paths
  app.get('/api/shelf/status', (_req: Request, res: Response) => {
    let baseUrl = DEFAULT_SHELF_BASE_URL;
    let urlValid = true;
    try {
      baseUrl = getValidatedShelfBaseUrl();
    } catch {
      urlValid = false;
    }

    const creds = getShelfCredentials();
    const tsInfo = getConfiguredTimesheetPath();
    let timesheetExists = false;
    let timesheetMtime: string | null = null;
    if (tsInfo) {
      try {
        const st = fs.statSync(tsInfo.fullPath);
        if (st.isFile() && st.size <= MAX_RESPONSE_BYTES) {
          timesheetExists = true;
          timesheetMtime = st.mtime.toISOString();
        }
      } catch {
        timesheetExists = false;
      }
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured: Boolean(creds && urlValid),
      baseUrl,
      hasActiveSession: Boolean(cachedSession && Date.now() < cachedSession.expiresAt),
      timesheetConfigured: Boolean(tsInfo),
      timesheetExists,
      timesheetFileName: tsInfo?.fileName ?? null,
      timesheetMtime,
    });
  });

  // Download fresh discount-card report CSV directly from Shelf GasStation
  app.post('/api/shelf/report', async (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }

    let baseUrl: string;
    let params: ReportParams;
    try {
      baseUrl = getValidatedShelfBaseUrl();
      params = validateReportParams(req.body);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Некорректные параметры запроса.',
      });
      return;
    }

    try {
      const { buffer, fileName } = await fetchShelfReportCsv(baseUrl, params, true);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Shelf-Filename', encodeURIComponent(fileName));
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(buffer);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.name === 'TimeoutError' || err.name === 'AbortError'
            ? 'Превышено время ожидания ответа от сервера Shelf GasStation (25 сек). Проверьте интернет или доступность kabinet.gaz-limon.crazedns.ru.'
            : err.message
          : 'Ошибка при загрузке отчёта из Shelf GasStation.';
      res.status(502).json({ error: msg });
    }
  });

  // Read server-configured local XLSM timesheet from disk (path comes ONLY from .env)
  app.get('/api/timesheet/local', (_req: Request, res: Response) => {
    const tsInfo = getConfiguredTimesheetPath();
    if (!tsInfo) {
      res.status(404).json({
        error: 'Путь к табелю TIMESHEET_FILE_PATH не настроен в файле .env.',
      });
      return;
    }

    try {
      const stat = fs.statSync(tsInfo.fullPath);
      if (!stat.isFile()) {
        res.status(400).json({ error: 'Указанный в TIMESHEET_FILE_PATH путь не является файлом.' });
        return;
      }
      if (stat.size > MAX_RESPONSE_BYTES) {
        res.status(413).json({ error: 'Файл табеля превышает допустимый размер 25 МБ.' });
        return;
      }

      const data = fs.readFileSync(tsInfo.fullPath);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Timesheet-Filename', encodeURIComponent(tsInfo.fileName));
      res.setHeader('X-Timesheet-Mtime', stat.mtime.toISOString());
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(data);
    } catch {
      res.status(404).json({
        error: `Не удалось прочитать файл табеля «${tsInfo.fileName}». Проверьте путь TIMESHEET_FILE_PATH в .env.`,
      });
    }
  });

  // JSON 404 for unknown /api routes
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API маршрут не найден.' });
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (isProd && fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    app.use(express.static(DIST_DIR));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';

  app.listen(port, host, () => {
    console.log(`[Limon] Server running at http://localhost:${port} (${isProd ? 'production' : 'dev'})`);
  });
}

void createApp();
