#!/usr/bin/env node
/**
 * АГНКС «Лимон» — CLI-утилита запуска, мониторинга и автообновления с GitHub
 * Запуск: двойной клик по start-limon.bat или `node limon-cli.mjs`
 * Обновление: двойной клик по update-limon.bat или `node limon-cli.mjs --update`
 *
 * Флаги:
 *   --port=3000           Задать порт (по умолчанию 3000)
 *   --preview             Собрать и запустить production-режим (vite preview)
 *   --no-open             Не открывать браузер автоматически
 *   --check               Проверить окружение (Node, npm, зависимости, GitHub, порт) и выйти
 *   --check-update        Проверить наличие обновления на GitHub и выйти
 *   --update              Скачать и установить обновление с GitHub и выйти
 *   --force               Принудительно переустановить текущую версию с GitHub (с --update)
 *   --repo=owner/repo     Указать GitHub-репозиторий (переопределяет GITHUB_REPO из .env)
 *   --branch=main         Указать ветку GitHub (переопределяет GITHUB_BRANCH из .env)
 */

import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = __dirname;
const LOG_FILE = path.join(ROOT_DIR, 'limon-launcher.log');
const ENV_FILE = path.join(ROOT_DIR, '.env');
const ENV_EXAMPLE_FILE = path.join(ROOT_DIR, '.env.example');
const VERSION_FILE = path.join(ROOT_DIR, '.limon-version.json');
const LOCK_FILE = path.join(ROOT_DIR, '.limon-cli.lock');
const IS_WIN = process.platform === 'win32';
const NPM_CMD = IS_WIN ? 'npm.cmd' : 'npm';
const INSTANCE_HASH = crypto
  .createHash('sha256')
  .update(path.resolve(ROOT_DIR).toLowerCase())
  .digest('hex')
  .slice(0, 12);
const IPC_PATH = IS_WIN
  ? `\\\\.\\pipe\\agnks-limon-cli-${INSTANCE_HASH}`
  : path.join(os.tmpdir(), `agnks-limon-cli-${INSTANCE_HASH}.sock`);

let instanceIpcServer = null;

// Strictly allowed HTTPS hosts for GitHub API & archive downloads (SSRF guard)
const ALLOWED_GITHUB_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'codeload.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

// Station-specific paths strictly preserved during GitHub updates
const PRESERVED_TOP_LEVEL_ENTRIES = new Set([
  '.env',
  '.env.local',
  '.git',
  'data',
  'node_modules',
  'limon-launcher.log',
  '.limon-version.json',
  '.limon-cli.lock',
]);

const MAX_ARCHIVE_BYTES = 150 * 1024 * 1024; // 150 MB safety cap

// Parse CLI arguments
const args = process.argv.slice(2);
const getArgVal = (prefix) => {
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
};

let targetPort = Number(getArgVal('--port=')) || 3000;
let runMode = args.includes('--preview') ? 'preview' : 'dev';
const autoOpenBrowser = !args.includes('--no-open');
const checkOnly = args.includes('--check');
const checkUpdateOnly = args.includes('--check-update');
const updateOnly = args.includes('--update');
const forceUpdate = args.includes('--force');
const cliRepoArg = getArgVal('--repo=');
const cliBranchArg = getArgVal('--branch=');
const isHeadlessMode = checkOnly || checkUpdateOnly || updateOnly;

// ANSI colors (supported in Windows 10/11 cmd, PowerShell, Windows Terminal)
const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  cyan: '\x1b[36m',
  gray: '\x1b[90m',
};

const state = {
  status: 'ОСТАНОВЛЕН', // ОСТАНОВЛЕН | УСТАНОВКА | СБОРКА | ОБНОВЛЕНИЕ | ЗАПУСК | РАБОТАЕТ | ОШИБКА
  child: null,
  pid: null,
  startedAt: null,
  lastHealthOk: null,
  lastLatencyMs: null,
  healthFailures: 0,
  restartCount: 0,
  showLogs: true,
  openedOnce: false,
  isBusy: false,
  isShuttingDown: false,
  recentLogs: [],
  updateInfo: {
    checked: false,
    configured: false,
    repo: null,
    branch: 'main',
    localSha: null,
    remoteSha: null,
    remoteMessage: null,
    remoteDate: null,
    updateAvailable: false,
    error: null,
  },
};

const MAX_RECENT_LOGS = 18;

function nowTime() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function nowStamp() {
  const d = new Date();
  return `${d.toISOString().replace('T', ' ').slice(0, 19)}`;
}

function fileStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function appendLog(level, message) {
  const clean = String(message).replace(/\r/g, '').trimEnd();
  if (!clean) return;
  const line = `[${nowTime()}] ${level}: ${clean}`;
  state.recentLogs.push({ level, text: line });
  if (state.recentLogs.length > MAX_RECENT_LOGS) {
    state.recentLogs.shift();
  }
  if (isHeadlessMode) {
    let color = C.reset;
    if (level === 'ERR' || level === 'ERROR') color = C.red;
    else if (level === 'WARN') color = C.yellow;
    else if (level === 'OK') color = C.green;
    else if (level === 'OUT') color = C.gray;
    console.log(`${color}${line}${C.reset}`);
  }
  try {
    fs.appendFileSync(LOG_FILE, `[${nowStamp()}] ${level}: ${clean}\n`, 'utf8');
  } catch {
    // ignore log write errors
  }
}

function formatUptime(startedAt) {
  if (!startedAt) return '—';
  const totalSec = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const p = (n) => String(n).padStart(2, '0');
  return `${p(h)}:${p(m)}:${p(s)}`;
}

function getLanIp() {
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    if (!list) continue;
    for (const iface of list) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return null;
}

function checkPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => {
      srv.close(() => resolve(true));
    });
    srv.listen(port, '127.0.0.1');
  });
}

async function findAvailablePort(preferredPort) {
  for (let p = preferredPort; p < preferredPort + 20; p++) {
    if (await checkPortFree(p)) return p;
  }
  return preferredPort;
}

function probeHttp(port) {
  return new Promise((resolve) => {
    const start = Date.now();
    const req = http.get(
      { host: '127.0.0.1', port, path: '/api/shelf/status', timeout: 2500 },
      (res) => {
        res.resume();
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 500, ms: Date.now() - start });
      }
    );
    req.on('error', () => resolve({ ok: false, ms: null }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, ms: null });
    });
  });
}

function probeLimonServer(port) {
  return new Promise((resolve) => {
    const req = http.get(
      { host: '127.0.0.1', port, path: '/api/shelf/status', timeout: 1200 },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve(false);
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
          if (body.length > 8192) req.destroy();
        });
        res.on('end', () => {
          try {
            const json = JSON.parse(body);
            const isLimon =
              Boolean(json) &&
              typeof json === 'object' &&
              typeof json.configured === 'boolean' &&
              typeof json.hasActiveSession === 'boolean' &&
              typeof json.timesheetConfigured === 'boolean';
            resolve(isLimon);
          } catch {
            resolve(false);
          }
        });
      }
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function readLockFile() {
  if (!fs.existsSync(LOCK_FILE)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
    if (parsed && typeof parsed === 'object' && Number.isInteger(parsed.pid)) {
      return parsed;
    }
  } catch {
    // ignore corrupt lock file
  }
  return null;
}

function writeLockFile(port) {
  try {
    const payload = {
      pid: process.pid,
      port: Number(port) || targetPort,
      startedAt: new Date().toISOString(),
    };
    fs.writeFileSync(LOCK_FILE, JSON.stringify(payload, null, 2), 'utf8');
  } catch {
    // ignore lock write failures
  }
}

function cleanupInstanceLock() {
  if (instanceIpcServer) {
    try {
      instanceIpcServer.close();
    } catch {
      // ignore
    }
    instanceIpcServer = null;
  }
  if (!IS_WIN) {
    try {
      if (fs.existsSync(IPC_PATH)) fs.unlinkSync(IPC_PATH);
    } catch {
      // ignore
    }
  }
  try {
    const lock = readLockFile();
    if (lock && lock.pid === process.pid) {
      fs.unlinkSync(LOCK_FILE);
    }
  } catch {
    // ignore
  }
}

function queryRunningInstanceIpc(timeoutMs = 500) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };

    const socket = net.createConnection(IPC_PATH);
    let buffer = '';

    const timer = setTimeout(() => {
      socket.destroy();
      finish(null);
    }, timeoutMs);

    socket.on('connect', () => {
      try {
        socket.write(JSON.stringify({ cmd: 'focus', openBrowser: autoOpenBrowser }) + '\n');
      } catch {
        // ignore write errors
      }
    });

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const nlIdx = buffer.indexOf('\n');
      if (nlIdx >= 0) {
        const line = buffer.slice(0, nlIdx).trim();
        socket.end();
        try {
          finish(JSON.parse(line));
        } catch {
          finish(null);
        }
      }
    });

    socket.on('end', () => {
      if (!settled && buffer.trim()) {
        try {
          finish(JSON.parse(buffer.trim()));
          return;
        } catch {
          // fall through
        }
      }
      finish(null);
    });

    socket.on('error', () => {
      finish(null);
    });
  });
}

function startInstanceIpcServer() {
  return new Promise((resolve) => {
    if (!IS_WIN) {
      try {
        if (fs.existsSync(IPC_PATH)) fs.unlinkSync(IPC_PATH);
      } catch {
        // ignore stale socket removal error
      }
    }

    const server = net.createServer((socket) => {
      let incoming = '';
      let handled = false;
      const respond = () => {
        if (handled) return;
        handled = true;

        let reqOpenBrowser = true;
        try {
          const line = incoming.split('\n')[0]?.trim();
          if (line) {
            const msg = JSON.parse(line);
            if (typeof msg?.openBrowser === 'boolean') {
              reqOpenBrowser = msg.openBrowser;
            }
          }
        } catch {
          // ignore malformed payload
        }

        const ready = state.status === 'РАБОТАЕТ' && state.lastHealthOk === true;
        const url = `http://localhost:${targetPort}`;
        if (!ready && reqOpenBrowser) {
          state.openedOnce = false;
          appendLog(
            'INFO',
            'Повторный запуск start-limon.bat — сервер уже запускается, браузер откроется автоматически.'
          );
          renderDashboard();
        } else if (ready && reqOpenBrowser) {
          appendLog('INFO', `Повторный запуск start-limon.bat — открыта вкладка CRM (${url}).`);
          renderDashboard();
        }

        try {
          socket.end(
            JSON.stringify({
              ok: true,
              pid: process.pid,
              port: targetPort,
              status: state.status,
              ready,
            }) + '\n'
          );
        } catch {
          socket.destroy();
        }
      };

      const fallbackTimer = setTimeout(respond, 120);
      socket.on('data', (chunk) => {
        incoming += chunk.toString('utf8');
        if (incoming.includes('\n')) {
          clearTimeout(fallbackTimer);
          respond();
        }
      });
      socket.on('error', () => {
        clearTimeout(fallbackTimer);
      });
    });

    server.once('error', () => {
      resolve(false);
    });

    server.once('listening', () => {
      instanceIpcServer = server;
      server.unref();
      resolve(true);
    });

    try {
      server.listen(IPC_PATH);
    } catch {
      resolve(false);
    }
  });
}

function parseEnvFile() {
  const map = {};
  if (!fs.existsSync(ENV_FILE)) return map;
  try {
    const raw = fs.readFileSync(ENV_FILE, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      map[key] = val.trim();
    }
  } catch {
    // ignore parse errors
  }
  return map;
}

function readShelfEnvStatus() {
  const envMap = parseEnvFile();
  const hasEnvFile = fs.existsSync(ENV_FILE);
  return {
    hasEnvFile,
    hasShelfCreds: Boolean(envMap.SHELF_LOGIN && envMap.SHELF_PASSWORD),
    hasTimesheetPath: Boolean(envMap.TIMESHEET_FILE_PATH),
    hasGithubRepo: Boolean(cliRepoArg || envMap.GITHUB_REPO || process.env.GITHUB_REPO),
    hasTelegram: Boolean(envMap.TELEGRAM_BOT_TOKEN && envMap.TELEGRAM_CHAT_ID),
    hasExternalBackup: Boolean(envMap.EXTERNAL_BACKUP_DIR),
  };
}

function normalizeGithubRepo(raw) {
  if (!raw) return null;
  let cleaned = String(raw).trim();
  if (!cleaned) return null;
  cleaned = cleaned
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/^git@github\.com:/i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  if (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(cleaned)) {
    return null;
  }
  const [owner, repo] = cleaned.split('/');
  if (owner === '.' || owner === '..' || repo === '.' || repo === '..') {
    return null;
  }
  return `${owner}/${repo}`;
}

function normalizeGithubBranch(raw) {
  const cleaned = String(raw || 'main').trim();
  if (!cleaned) return 'main';
  if (
    cleaned.startsWith('-') ||
    cleaned.includes('..') ||
    !/^[A-Za-z0-9._/-]{1,100}$/.test(cleaned)
  ) {
    return null;
  }
  return cleaned;
}

function detectGitRemoteRepo() {
  if (!fs.existsSync(path.join(ROOT_DIR, '.git'))) return null;
  try {
    const res = spawnSync('git', ['config', '--get', 'remote.origin.url'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      timeout: 3000,
    });
    if (res.status === 0 && res.stdout) {
      return normalizeGithubRepo(res.stdout.trim());
    }
  } catch {
    // git not available
  }
  return null;
}

function getLocalVersionInfo() {
  if (fs.existsSync(VERSION_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return {
          sha: typeof parsed.sha === 'string' ? parsed.sha : null,
          shortSha: typeof parsed.shortSha === 'string' ? parsed.shortSha : null,
          branch: typeof parsed.branch === 'string' ? parsed.branch : null,
          repo: typeof parsed.repo === 'string' ? parsed.repo : null,
          updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
        };
      }
    } catch {
      // ignore corrupted version file
    }
  }
  if (fs.existsSync(path.join(ROOT_DIR, '.git'))) {
    try {
      const res = spawnSync('git', ['rev-parse', 'HEAD'], {
        cwd: ROOT_DIR,
        encoding: 'utf8',
        timeout: 3000,
      });
      if (res.status === 0 && res.stdout.trim()) {
        const sha = res.stdout.trim();
        return {
          sha,
          shortSha: sha.slice(0, 7),
          branch: null,
          repo: null,
          updatedAt: null,
        };
      }
    } catch {
      // git not installed
    }
  }
  return { sha: null, shortSha: null, branch: null, repo: null, updatedAt: null };
}

function resolveGithubConfig() {
  const envMap = parseEnvFile();
  const rawRepo = cliRepoArg || envMap.GITHUB_REPO || process.env.GITHUB_REPO || '';
  const rawBranch = cliBranchArg || envMap.GITHUB_BRANCH || process.env.GITHUB_BRANCH || 'main';
  const token = envMap.GITHUB_TOKEN || process.env.GITHUB_TOKEN || '';

  const repo = rawRepo ? normalizeGithubRepo(rawRepo) : detectGitRemoteRepo();
  const branch = normalizeGithubBranch(rawBranch);

  if (rawRepo && !repo) {
    return {
      ok: false,
      error: 'Некорректный формат GITHUB_REPO. Используйте вид «владелец/репозиторий».',
    };
  }
  if (!repo) {
    return {
      ok: false,
      error:
        'Не задан GITHUB_REPO. Укажите GITHUB_REPO="owner/repo" в файле .env (клавиша [E]) или передайте --repo=owner/repo.',
    };
  }
  if (!branch) {
    return {
      ok: false,
      error: 'Некорректное имя ветки GITHUB_BRANCH.',
    };
  }
  return {
    ok: true,
    repo,
    branch,
    token: token.trim(),
  };
}

async function fetchGithubSafe(initialUrl, token, extraHeaders = {}) {
  let currentUrl = initialUrl;
  for (let hop = 0; hop < 6; hop++) {
    let parsed;
    try {
      parsed = new URL(currentUrl);
    } catch {
      throw new Error('Некорректный URL ответа GitHub.');
    }
    if (parsed.protocol !== 'https:' || !ALLOWED_GITHUB_HOSTS.has(parsed.hostname)) {
      throw new Error(`Заблокирован переход на неразрешённый хост: ${parsed.hostname}`);
    }

    const headers = {
      'User-Agent': 'agnks-limon-cli/1.0',
      ...extraHeaders,
    };
    // Send Bearer token ONLY to api.github.com / github.com (never leak to S3/CDN redirect targets)
    if (token && (parsed.hostname === 'api.github.com' || parsed.hostname === 'github.com')) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(parsed.toString(), {
      method: 'GET',
      headers,
      redirect: 'manual',
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) {
        throw new Error(`GitHub вернул редирект ${res.status} без адреса Location.`);
      }
      currentUrl = new URL(loc, parsed).toString();
      continue;
    }

    return res;
  }
  throw new Error('Слишком много перенаправлений при обращении к GitHub.');
}

async function checkGithubUpdate(silent = false) {
  const cfg = resolveGithubConfig();
  const local = getLocalVersionInfo();
  if (!cfg.ok) {
    state.updateInfo = {
      checked: true,
      configured: false,
      repo: null,
      branch: 'main',
      localSha: local.sha,
      remoteSha: null,
      remoteMessage: null,
      remoteDate: null,
      updateAvailable: false,
      error: cfg.error,
    };
    if (!silent) appendLog('WARN', cfg.error);
    return state.updateInfo;
  }

  const [owner, repoName] = cfg.repo.split('/');
  const commitUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/commits/${encodeURIComponent(cfg.branch)}`;

  try {
    const res = await fetchGithubSafe(commitUrl, cfg.token, {
      Accept: 'application/vnd.github+json',
    });
    if (!res.ok) {
      let msg = `GitHub API вернул статус ${res.status}`;
      if (res.status === 404) {
        msg = `Репозиторий ${cfg.repo} или ветка «${cfg.branch}» не найдены (если репозиторий приватный — задайте GITHUB_TOKEN в .env).`;
      } else if (res.status === 401 || res.status === 403) {
        msg = `Доступ к GitHub ограничен (код ${res.status}). Проверьте GITHUB_TOKEN в .env.`;
      }
      throw new Error(msg);
    }
    const json = await res.json();
    const remoteSha = typeof json?.sha === 'string' ? json.sha : null;
    const remoteMessage =
      typeof json?.commit?.message === 'string'
        ? json.commit.message.split(/\r?\n/)[0].slice(0, 90)
        : null;
    const remoteDate =
      typeof json?.commit?.committer?.date === 'string' ? json.commit.committer.date : null;

    const updateAvailable = Boolean(remoteSha && (!local.sha || local.sha !== remoteSha));
    state.updateInfo = {
      checked: true,
      configured: true,
      repo: cfg.repo,
      branch: cfg.branch,
      localSha: local.sha,
      remoteSha,
      remoteMessage,
      remoteDate,
      updateAvailable,
      error: null,
    };

    if (!silent) {
      if (updateAvailable) {
        appendLog(
          'WARN',
          `Доступно обновление GitHub (${cfg.repo}@${cfg.branch}): ${remoteSha.slice(0, 7)} — ${remoteMessage || 'новый коммит'}`
        );
      } else {
        appendLog(
          'OK',
          `Установлена актуальная версия (${cfg.repo}@${cfg.branch}, ${remoteSha ? remoteSha.slice(0, 7) : '—'}).`
        );
      }
    }
    return state.updateInfo;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    state.updateInfo = {
      checked: true,
      configured: true,
      repo: cfg.repo,
      branch: cfg.branch,
      localSha: local.sha,
      remoteSha: null,
      remoteMessage: null,
      remoteDate: null,
      updateAvailable: false,
      error: errMsg,
    };
    if (!silent) appendLog('ERROR', `Проверка обновления GitHub не удалась: ${errMsg}`);
    return state.updateInfo;
  }
}

function hashFileIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    const data = fs.readFileSync(filePath);
    return crypto.createHash('sha256').update(data).digest('hex');
  } catch {
    return null;
  }
}

function copyDirRecursive(srcDir, destDir, options = {}) {
  const { skipTopLevel = null, skipNamePrefix = null, confineRoot = null } = options;
  const resolvedConfine = confineRoot ? path.resolve(confineRoot) : null;

  const walk = (currentSrc, currentDest, depth) => {
    const resolvedDestDir = path.resolve(currentDest);
    if (
      resolvedConfine &&
      resolvedDestDir !== resolvedConfine &&
      !resolvedDestDir.startsWith(resolvedConfine + path.sep)
    ) {
      throw new Error(`Нарушение границ каталога при копировании: ${currentDest}`);
    }
    fs.mkdirSync(resolvedDestDir, { recursive: true });

    const entries = fs.readdirSync(currentSrc, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (depth === 0 && skipTopLevel && skipTopLevel.has(entry.name)) continue;
      if (skipNamePrefix && entry.name.startsWith(skipNamePrefix)) continue;

      const srcItem = path.join(currentSrc, entry.name);
      const destItem = path.join(resolvedDestDir, entry.name);
      const resolvedItem = path.resolve(destItem);

      if (
        resolvedConfine &&
        resolvedItem !== resolvedConfine &&
        !resolvedItem.startsWith(resolvedConfine + path.sep)
      ) {
        throw new Error(`Нарушение границ каталога для файла: ${entry.name}`);
      }

      if (entry.isDirectory()) {
        walk(srcItem, resolvedItem, depth + 1);
      } else if (entry.isFile()) {
        fs.copyFileSync(srcItem, resolvedItem);
      }
    }
  };

  walk(srcDir, destDir, 0);
}

function backupStationDataBeforeUpdate() {
  const dataDir = path.join(ROOT_DIR, 'data');
  const hasData = fs.existsSync(dataDir);
  const hasEnv = fs.existsSync(ENV_FILE);
  if (!hasData && !hasEnv) return null;

  const backupRoot = path.join(ROOT_DIR, 'data', `pre-update-backup_${fileStamp()}`);
  fs.mkdirSync(backupRoot, { recursive: true });

  if (hasEnv) {
    fs.copyFileSync(ENV_FILE, path.join(backupRoot, '.env'));
  }
  if (hasData) {
    const dataTarget = path.join(backupRoot, 'data');
    copyDirRecursive(dataDir, dataTarget, {
      skipNamePrefix: 'pre-update-backup_',
      confineRoot: backupRoot,
    });
  }
  return backupRoot;
}

function hasShiftEntryDataCli(entry) {
  if (!entry || typeof entry !== 'object') return false;
  return (
    (typeof entry.machinist === 'string' && entry.machinist.trim().length > 0) ||
    (typeof entry.filler === 'string' && entry.filler.trim().length > 0) ||
    (entry.ku1ReadingMin !== null && entry.ku1ReadingMin !== undefined) ||
    (entry.ku2ReadingMin !== null && entry.ku2ReadingMin !== undefined) ||
    (entry.ku3ReadingMin !== null && entry.ku3ReadingMin !== undefined) ||
    (entry.elecReading !== null && entry.elecReading !== undefined) ||
    (entry.vehiclesCount !== null && entry.vehiclesCount !== undefined) ||
    (entry.soldCashM3 !== null && entry.soldCashM3 !== undefined) ||
    (entry.soldBankM3 !== null && entry.soldBankM3 !== undefined) ||
    (entry.soldFuelCardM3 !== null && entry.soldFuelCardM3 !== undefined) ||
    (entry.soldStatementM3 !== null && entry.soldStatementM3 !== undefined) ||
    (entry.uzgDirectM3 !== null && entry.uzgDirectM3 !== undefined)
  );
}

function addDaysIsoCli(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function mergeEquipmentJournalFromUpdate(sourceRoot, targetRoot) {
  const remotePath = path.join(sourceRoot, 'data', 'equipment-journal.json');
  if (!fs.existsSync(remotePath)) return null;

  const localDataDir = path.join(targetRoot, 'data');
  const localPath = path.join(localDataDir, 'equipment-journal.json');
  fs.mkdirSync(localDataDir, { recursive: true });

  if (!fs.existsSync(localPath)) {
    fs.copyFileSync(remotePath, localPath);
    return { mode: 'copied', added: 0, filled: 0 };
  }

  let remoteDoc;
  let localDoc;
  try {
    remoteDoc = JSON.parse(fs.readFileSync(remotePath, 'utf8'));
    localDoc = JSON.parse(fs.readFileSync(localPath, 'utf8'));
  } catch {
    return null;
  }

  if (!Array.isArray(remoteDoc?.entries) || !Array.isArray(localDoc?.entries)) {
    return null;
  }

  const shiftOrder = { '00:00 - 08:00': 0, day: 1, night: 2 };
  const byKey = new Map();
  for (const e of localDoc.entries) {
    if (e && typeof e.isoDate === 'string' && typeof e.shiftKind === 'string') {
      byKey.set(`${e.isoDate}__${e.shiftKind}`, e);
    }
  }

  let added = 0;
  let filled = 0;
  for (const r of remoteDoc.entries) {
    if (!r || typeof r.isoDate !== 'string' || typeof r.shiftKind !== 'string') continue;
    if (!hasShiftEntryDataCli(r)) continue;
    const key = `${r.isoDate}__${r.shiftKind}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, r);
      added += 1;
    } else if (!hasShiftEntryDataCli(existing)) {
      byKey.set(key, r);
      filled += 1;
    }
  }

  if (added === 0 && filled === 0) {
    return { mode: 'unchanged', added: 0, filled: 0 };
  }

  const mergedEntries = Array.from(byKey.values()).sort((a, b) => {
    if (a.isoDate !== b.isoDate) return a.isoDate.localeCompare(b.isoDate);
    return (shiftOrder[a.shiftKind] ?? 9) - (shiftOrder[b.shiftKind] ?? 9);
  });

  // Ensure a trailing empty next day is prepared if all shifts on the latest day are filled
  const maxIso = mergedEntries.length > 0 ? mergedEntries[mergedEntries.length - 1].isoDate : '';
  if (maxIso) {
    const lastDay = mergedEntries.filter((e) => e.isoDate === maxIso);
    const hasDay = lastDay.some((e) => e.shiftKind === 'day' && hasShiftEntryDataCli(e));
    const hasNight = lastDay.some((e) => e.shiftKind === 'night' && hasShiftEntryDataCli(e));
    if (lastDay.length > 0 && hasDay && hasNight && lastDay.every(hasShiftEntryDataCli)) {
      const nextIso = addDaysIsoCli(maxIso, 1);
      if (!mergedEntries.some((e) => e.isoDate === nextIso)) {
        const kinds = nextIso.endsWith('-01') ? ['00:00 - 08:00', 'day', 'night'] : ['day', 'night'];
        for (const k of kinds) {
          mergedEntries.push({
            id: `${nextIso}_${k === '00:00 - 08:00' ? '00-08' : k}`,
            isoDate: nextIso,
            shiftKind: k,
            machinist: '',
            filler: '',
            ku1ReadingMin: null,
            ku2ReadingMin: null,
            ku3ReadingMin: null,
            elecReading: null,
            vehiclesCount: null,
            soldCashM3: null,
            soldBankM3: null,
            soldFuelCardM3: null,
            soldStatementM3: null,
            uzgDirectM3: null,
            realizationSource: 'manual',
          });
        }
      }
    }
  }

  const nextDoc = {
    ...localDoc,
    entries: mergedEntries,
    updatedAt: new Date().toISOString(),
  };

  const tmpPath = `${localPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(nextDoc), 'utf8');
  fs.renameSync(tmpPath, localPath);
  return { mode: 'merged', added, filled };
}

function normalizePersonKeyCli(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ');
}

function mergeShiftScheduleFromUpdate(sourceRoot, targetRoot) {
  const remotePath = path.join(sourceRoot, 'data', 'shift-schedule.json');
  if (!fs.existsSync(remotePath)) return null;

  const localDataDir = path.join(targetRoot, 'data');
  const localPath = path.join(localDataDir, 'shift-schedule.json');
  fs.mkdirSync(localDataDir, { recursive: true });

  if (!fs.existsSync(localPath)) {
    fs.copyFileSync(remotePath, localPath);
    return { mode: 'copied', addedMonths: [], updatedMonths: [] };
  }

  let remoteDoc;
  let localDoc;
  try {
    remoteDoc = JSON.parse(fs.readFileSync(remotePath, 'utf8'));
    localDoc = JSON.parse(fs.readFileSync(localPath, 'utf8'));
  } catch {
    return null;
  }

  if (
    !remoteDoc ||
    typeof remoteDoc !== 'object' ||
    !remoteDoc.months ||
    typeof remoteDoc.months !== 'object' ||
    !localDoc ||
    typeof localDoc !== 'object' ||
    !localDoc.months ||
    typeof localDoc.months !== 'object' ||
    !Array.isArray(remoteDoc.employees) ||
    !Array.isArray(localDoc.employees)
  ) {
    return null;
  }

  const localApplied = new Set(
    Array.isArray(localDoc.appliedMigrations)
      ? localDoc.appliedMigrations.filter((x) => typeof x === 'string')
      : []
  );
  const remoteApplied = Array.isArray(remoteDoc.appliedMigrations)
    ? remoteDoc.appliedMigrations.filter((x) => typeof x === 'string')
    : [];

  const nextEmployees = localDoc.employees.map((e) => ({ ...e }));
  const nextMonths = { ...localDoc.months };
  const nextVersions = { ...(localDoc.versions || {}) };
  const addedMonths = [];
  const updatedMonths = [];
  const nowIso = new Date().toISOString();

  const resolveEmployeeIdMap = () => {
    const usedIds = new Set();
    const map = new Map();
    for (const tpl of remoteDoc.employees) {
      if (!tpl || typeof tpl.id !== 'string') continue;
      const tplNorm = normalizePersonKeyCli(tpl.fullName);
      const tplTwo = tplNorm.split(' ').slice(0, 2).join(' ');
      let matched = null;
      if (tpl.id === 'emp_1' && tplNorm.includes('стажер')) {
        matched =
          nextEmployees.find(
            (e) =>
              !usedIds.has(e.id) &&
              e.groupId === 'machinists' &&
              normalizePersonKeyCli(e.fullName).includes('стажер')
          ) ||
          nextEmployees.find(
            (e) =>
              !usedIds.has(e.id) &&
              e.groupId === 'machinists' &&
              (e.id === 'emp_1' || String(e.tabNumber).trim() === '1')
          );
      } else {
        matched =
          nextEmployees.find(
            (e) => !usedIds.has(e.id) && normalizePersonKeyCli(e.fullName) === tplNorm
          ) ||
          nextEmployees.find(
            (e) =>
              !usedIds.has(e.id) &&
              e.groupId === tpl.groupId &&
              normalizePersonKeyCli(e.fullName).split(' ').slice(0, 2).join(' ') === tplTwo
          ) ||
          nextEmployees.find((e) => !usedIds.has(e.id) && e.id === tpl.id) ||
          nextEmployees.find(
            (e) =>
              !usedIds.has(e.id) &&
              e.groupId === tpl.groupId &&
              String(e.tabNumber).trim() === String(tpl.tabNumber).trim()
          );
      }

      if (matched) {
        usedIds.add(matched.id);
        map.set(tpl.id, matched.id);
        if (tpl.id === 'emp_1' && tplNorm.includes('стажер')) {
          if (normalizePersonKeyCli(matched.fullName).startsWith('кухно')) {
            matched.fullName = tpl.fullName;
            matched.position = tpl.position;
          }
          if (matched.isTrainee) {
            delete matched.isTrainee;
          }
        }
      } else {
        const inserted = { ...tpl };
        if (nextEmployees.some((e) => e.id === inserted.id)) {
          inserted.id = `${tpl.id}_upd`;
        }
        nextEmployees.push(inserted);
        usedIds.add(inserted.id);
        map.set(tpl.id, inserted.id);
      }
    }
    return map;
  };

  let idMap = null;
  for (const [monthKey, remoteMonth] of Object.entries(remoteDoc.months)) {
    if (!remoteMonth || typeof remoteMonth !== 'object' || !remoteMonth.cells) continue;
    const migId = `schedule_${monthKey.replace('-', '_')}`;
    const isNewMigration = remoteApplied.includes(migId) && !localApplied.has(migId);
    const isMissingMonth = !nextMonths[monthKey];

    if (!isMissingMonth && !isNewMigration) continue;

    if (!idMap) idMap = resolveEmployeeIdMap();

    const prevMonth = nextMonths[monthKey];
    const mappedCells = {};
    for (const [tplId, row] of Object.entries(remoteMonth.cells)) {
      if (!Array.isArray(row)) continue;
      const targetId = idMap.get(tplId) || tplId;
      mappedCells[targetId] = row.map((c) => ({ ...c }));
    }
    const dayCount = Object.values(mappedCells)[0]?.length || 31;
    for (const emp of nextEmployees) {
      if (!mappedCells[emp.id]) {
        const prevRow = prevMonth?.cells?.[emp.id];
        mappedCells[emp.id] = Array.from({ length: dayCount }, (_, i) =>
          prevRow?.[i] ? { ...prevRow[i] } : { code: 'V' }
        );
      }
    }

    nextMonths[monthKey] = {
      ...remoteMonth,
      monthKey,
      cells: mappedCells,
      updatedAt: nowIso,
    };

    const existingVers = Array.isArray(nextVersions[monthKey]) ? [...nextVersions[monthKey]] : [];
    if (prevMonth?.cells && Object.keys(prevMonth.cells).length > 0) {
      existingVers.unshift({
        id: `ver_pre_cli_${monthKey.replace('-', '_')}_${Date.now()}`,
        monthKey,
        createdAt: nowIso,
        label: `До обновления CLI (${monthKey})`,
        reason: 'auto_before_autofill',
        cells: prevMonth.cells,
      });
    }
    if (Array.isArray(remoteDoc.versions?.[monthKey])) {
      for (const rv of remoteDoc.versions[monthKey]) {
        if (rv && rv.id && !existingVers.some((v) => v.id === rv.id)) {
          existingVers.push({ ...rv, cells: mappedCells });
        }
      }
    }
    nextVersions[monthKey] = existingVers.slice(0, 25);

    if (isNewMigration) {
      localApplied.add(migId);
      if (isMissingMonth) addedMonths.push(monthKey);
      else updatedMonths.push(monthKey);
    } else {
      addedMonths.push(monthKey);
    }
  }

  for (const rMig of remoteApplied) {
    localApplied.add(rMig);
  }

  if (addedMonths.length === 0 && updatedMonths.length === 0) {
    return { mode: 'unchanged', addedMonths: [], updatedMonths: [] };
  }

  const nextDoc = {
    ...localDoc,
    employees: nextEmployees,
    months: nextMonths,
    versions: nextVersions,
    appliedMigrations: Array.from(localApplied),
    updatedAt: nowIso,
  };

  const tmpPath = `${localPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(nextDoc), 'utf8');
  fs.renameSync(tmpPath, localPath);
  return { mode: 'merged', addedMonths, updatedMonths };
}

function hasTarBinary() {
  const probe = spawnSync('tar', ['--version'], {
    encoding: 'utf8',
    timeout: 4000,
  });
  return probe.status === 0;
}

function runDirectExec(command, cmdArgs, label) {
  return new Promise((resolve, reject) => {
    appendLog('INFO', `${label}...`);
    const proc = spawn(command, cmdArgs, {
      cwd: ROOT_DIR,
      shell: false,
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderrTail = '';
    proc.stderr.on('data', (d) => {
      stderrTail += d.toString('utf8');
      if (stderrTail.length > 600) stderrTail = stderrTail.slice(-600);
    });
    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${label}: код выхода ${code}${stderrTail ? ` (${stderrTail.trim()})` : ''}`));
    });
  });
}

async function downloadArchiveToFile(url, token, targetPath) {
  const res = await fetchGithubSafe(url, token, {
    Accept: 'application/vnd.github+json',
  });
  if (!res.ok) {
    throw new Error(`Ошибка загрузки архива с GitHub (HTTP ${res.status}).`);
  }
  const contentLen = Number(res.headers.get('content-length') || 0);
  if (contentLen > MAX_ARCHIVE_BYTES) {
    throw new Error('Размер архива обновления превышает допустимый лимит (150 МБ).');
  }

  const arrayBuffer = await res.arrayBuffer();
  if (arrayBuffer.byteLength > MAX_ARCHIVE_BYTES) {
    throw new Error('Размер скачанного архива превышает допустимый лимит (150 МБ).');
  }
  fs.writeFileSync(targetPath, Buffer.from(arrayBuffer));
  return arrayBuffer.byteLength;
}

async function performGithubUpdate({ restartAfter = false } = {}) {
  if (state.isBusy) return false;
  state.isBusy = true;

  let tempDir = null;
  let updatedSuccessfully = false;

  try {
    const cfg = resolveGithubConfig();
    if (!cfg.ok) {
      appendLog('ERROR', cfg.error);
      renderDashboard();
      return false;
    }

    appendLog('INFO', `Проверка обновлений в GitHub (${cfg.repo}, ветка ${cfg.branch})...`);
    renderDashboard();
    const info = await checkGithubUpdate(true);
    if (info.error) {
      appendLog('ERROR', info.error);
      renderDashboard();
      return false;
    }

    if (!info.updateAvailable && !forceUpdate) {
      appendLog(
        'OK',
        `Уже установлена актуальная версия (${info.remoteSha ? info.remoteSha.slice(0, 7) : '—'}). Для принудительной переустановки используйте --force.`
      );
      renderDashboard();
      return true;
    }

    if (state.child) {
      await stopServer();
    }

    state.status = 'ОБНОВЛЕНИЕ';
    renderDashboard();

    const pkgHashBefore = hashFileIfExists(path.join(ROOT_DIR, 'package.json'));
    const lockHashBefore = hashFileIfExists(path.join(ROOT_DIR, 'package-lock.json'));

    const backupPath = backupStationDataBeforeUpdate();
    if (backupPath) {
      appendLog('OK', `Резервная копия данных и .env сохранена: ${path.relative(ROOT_DIR, backupPath)}`);
    }

    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'limon-update-'));
    const extractDir = path.join(tempDir, 'extracted');
    fs.mkdirSync(extractDir, { recursive: true });

    const [owner, repoName] = cfg.repo.split('/');
    const useTar = hasTarBinary();

    if (useTar) {
      const archivePath = path.join(tempDir, 'update.tar.gz');
      const tarballUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/tarball/${encodeURIComponent(cfg.branch)}`;
      appendLog('INFO', `Скачивание обновления (${cfg.repo}@${cfg.branch})...`);
      renderDashboard();
      const bytes = await downloadArchiveToFile(tarballUrl, cfg.token, archivePath);
      appendLog('OK', `Архив скачан (${(bytes / (1024 * 1024)).toFixed(2)} МБ).`);
      await runDirectExec('tar', ['-xzf', archivePath, '-C', extractDir], 'Распаковка архива');
    } else if (IS_WIN) {
      const archivePath = path.join(tempDir, 'update.zip');
      const zipUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/zipball/${encodeURIComponent(cfg.branch)}`;
      appendLog('INFO', `Скачивание ZIP-архива обновления (${cfg.repo}@${cfg.branch})...`);
      renderDashboard();
      const bytes = await downloadArchiveToFile(zipUrl, cfg.token, archivePath);
      appendLog('OK', `ZIP-архив скачан (${(bytes / (1024 * 1024)).toFixed(2)} МБ).`);
      await runDirectExec(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '& { param($src, $dst) Expand-Archive -LiteralPath $src -DestinationPath $dst -Force }',
          archivePath,
          extractDir,
        ],
        'Распаковка ZIP-архива'
      );
    } else {
      throw new Error('Утилита tar не найдена в системе — невозможно распаковать обновление.');
    }

    const extractedChildren = fs
      .readdirSync(extractDir, { withFileTypes: true })
      .filter((d) => d.isDirectory());
    if (extractedChildren.length === 0) {
      throw new Error('Скачанный архив GitHub не содержит каталога с файлами проекта.');
    }
    const sourceRoot = path.join(extractDir, extractedChildren[0].name);

    // Sanity check: confirm archive looks like this project
    if (!fs.existsSync(path.join(sourceRoot, 'package.json'))) {
      throw new Error('В архиве обновления отсутствует package.json. Обновление прервано.');
    }

    appendLog('INFO', 'Установка новых файлов (data/, .env и node_modules/ сохраняются)...');
    renderDashboard();
    copyDirRecursive(sourceRoot, ROOT_DIR, {
      skipTopLevel: PRESERVED_TOP_LEVEL_ENTRIES,
      confineRoot: ROOT_DIR,
    });

    const mergeRes = mergeEquipmentJournalFromUpdate(sourceRoot, ROOT_DIR);
    if (mergeRes?.mode === 'copied') {
      appendLog('OK', 'Журнал показателей скопирован из обновления (data/equipment-journal.json).');
    } else if (mergeRes?.mode === 'merged') {
      appendLog(
        'OK',
        `Журнал показателей дополнен из обновления: новых смен ${mergeRes.added}, заполнено пустых ${mergeRes.filled} (локальные данные сохранены).`
      );
    }

    const schedRes = mergeShiftScheduleFromUpdate(sourceRoot, ROOT_DIR);
    if (schedRes?.mode === 'copied') {
      appendLog('OK', 'График сменности скопирован из обновления (data/shift-schedule.json).');
    } else if (schedRes?.mode === 'merged') {
      const parts = [];
      if (schedRes.addedMonths.length > 0) {
        parts.push(`добавлено: ${schedRes.addedMonths.join(', ')}`);
      }
      if (schedRes.updatedMonths.length > 0) {
        parts.push(`обновлено: ${schedRes.updatedMonths.join(', ')}`);
      }
      appendLog(
        'OK',
        `График сменности обновлён из релиза (${parts.join('; ')}; локальные данные и версии сохранены).`
      );
    }

    const versionRecord = {
      repo: cfg.repo,
      branch: cfg.branch,
      sha: info.remoteSha,
      shortSha: info.remoteSha ? info.remoteSha.slice(0, 7) : null,
      commitMessage: info.remoteMessage,
      commitDate: info.remoteDate,
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(VERSION_FILE, JSON.stringify(versionRecord, null, 2), 'utf8');

    const pkgHashAfter = hashFileIfExists(path.join(ROOT_DIR, 'package.json'));
    const lockHashAfter = hashFileIfExists(path.join(ROOT_DIR, 'package-lock.json'));
    const depsChanged =
      !fs.existsSync(path.join(ROOT_DIR, 'node_modules')) ||
      pkgHashBefore !== pkgHashAfter ||
      lockHashBefore !== lockHashAfter;

    if (depsChanged) {
      state.status = 'УСТАНОВКА';
      appendLog('INFO', 'Обнаружены изменения в зависимостях. Запуск npm install...');
      renderDashboard();
      await runCommandAsync(
        NPM_CMD,
        ['install', '--legacy-peer-deps', '--no-audit', '--no-fund'],
        'Обновление npm-зависимостей'
      );
      appendLog('OK', 'Зависимости обновлены.');
    }

    const hadDist = fs.existsSync(path.join(ROOT_DIR, 'dist', 'index.html'));
    if (runMode === 'preview' || hadDist) {
      state.status = 'СБОРКА';
      renderDashboard();
      await runCommandAsync(NPM_CMD, ['run', 'build'], 'Пересборка production-версии');
      appendLog('OK', 'Сборка обновлена.');
    }

    state.updateInfo = {
      ...state.updateInfo,
      localSha: info.remoteSha,
      updateAvailable: false,
      error: null,
    };
    appendLog(
      'OK',
      `Обновление установлено! Версия: ${versionRecord.shortSha || 'новая'} (${cfg.repo}@${cfg.branch}).`
    );
    updatedSuccessfully = true;
  } catch (err) {
    state.status = 'ОШИБКА';
    appendLog('ERROR', `Ошибка обновления с GitHub: ${err instanceof Error ? err.message : String(err)}`);
    renderDashboard();
    return false;
  } finally {
    if (tempDir) {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // ignore temp cleanup errors
      }
    }
    state.isBusy = false;
  }

  if (updatedSuccessfully && restartAfter) {
    state.restartCount = 0;
    await startServer();
  }
  return updatedSuccessfully;
}

function openEnvEditor() {
  try {
    if (!fs.existsSync(ENV_FILE)) {
      if (fs.existsSync(ENV_EXAMPLE_FILE)) {
        fs.copyFileSync(ENV_EXAMPLE_FILE, ENV_FILE);
      } else {
        fs.writeFileSync(
          ENV_FILE,
          'SHELF_BASE_URL="https://kabinet.gaz-limon.crazedns.ru"\nSHELF_LOGIN=""\nSHELF_PASSWORD=""\nTIMESHEET_FILE_PATH=""\nGITHUB_REPO=""\nGITHUB_BRANCH="main"\n',
          'utf8'
        );
      }
      appendLog('OK', 'Создан файл .env из шаблона .env.example.');
    }
    if (IS_WIN) {
      spawn('notepad.exe', [ENV_FILE], { stdio: 'ignore', detached: true }).unref();
      appendLog('INFO', 'Открыт .env в Блокноте. После сохранения нажмите [R] для перезапуска.');
    } else {
      appendLog('INFO', `Отредактируйте файл: ${ENV_FILE} и нажмите [R].`);
    }
  } catch (err) {
    appendLog('WARN', `Не удалось открыть .env: ${err.message}`);
  }
}

function openBrowser(url) {
  try {
    if (IS_WIN) {
      spawn('cmd', ['/c', 'start', '', url], {
        stdio: 'ignore',
        detached: true,
        windowsHide: true,
      }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
    } else {
      spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref();
    }
    appendLog('INFO', `Открыт браузер: ${url}`);
  } catch (err) {
    appendLog('WARN', `Не удалось автоматически открыть браузер: ${err.message}`);
  }
}

function openBrowserSync(url) {
  try {
    if (IS_WIN) {
      spawnSync('cmd', ['/c', 'start', '', url], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 5000,
      });
    } else if (process.platform === 'darwin') {
      spawnSync('open', [url], { stdio: 'ignore', timeout: 5000 });
    } else {
      spawnSync('xdg-open', [url], { stdio: 'ignore', timeout: 5000 });
    }
  } catch {
    openBrowser(url);
  }
}

function killProcessTree(child) {
  return new Promise((resolve) => {
    if (!child || child.killed || child.exitCode !== null) {
      resolve();
      return;
    }
    const pid = child.pid;
    if (!pid) {
      resolve();
      return;
    }

    if (IS_WIN) {
      const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
      killer.on('close', () => resolve());
      killer.on('error', () => {
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
        resolve();
      });
    } else {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      setTimeout(() => {
        if (child.exitCode === null) {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
        }
        resolve();
      }, 1000);
    }
  });
}

function runCommandAsync(command, cmdArgs, label) {
  return new Promise((resolve, reject) => {
    appendLog('INFO', `${label}: ${command} ${cmdArgs.join(' ')}`);
    const proc = spawn(command, cmdArgs, {
      cwd: ROOT_DIR,
      shell: IS_WIN,
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const handleChunk = (chunk, lvl) => {
      const lines = chunk.toString('utf8').split(/\r?\n/);
      for (const l of lines) {
        const trimmed = l.trim();
        if (trimmed) {
          appendLog(lvl, trimmed);
          renderDashboard();
        }
      }
    };

    proc.stdout.on('data', (d) => handleChunk(d, 'OUT'));
    proc.stderr.on('data', (d) => handleChunk(d, 'ERR'));
    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Команда завершилась с кодом ${code}`));
    });
  });
}

function formatUpdateStatusLine() {
  const local = getLocalVersionInfo();
  const u = state.updateInfo;
  if (!u.checked) {
    return `${C.gray}${local.shortSha ? `версия ${local.shortSha}` : 'проверка...'}${C.reset}`;
  }
  if (!u.configured) {
    return `${C.gray}не задан GITHUB_REPO в .env${C.reset}`;
  }
  if (u.error) {
    return `${C.yellow}${u.repo}@${u.branch} (ошибка проверки)${C.reset}`;
  }
  if (u.updateAvailable && u.remoteSha) {
    return `${C.yellow}${C.bold}ДОСТУПНО ОБНОВЛЕНИЕ ${u.remoteSha.slice(0, 7)}${C.reset} ${C.gray}(${u.repo}@${u.branch}) — нажмите [U]${C.reset}`;
  }
  const sha = u.localSha || u.remoteSha;
  return `${C.green}актуальна${C.reset} ${C.gray}(${sha ? sha.slice(0, 7) : '—'}, ${u.repo}@${u.branch})${C.reset}`;
}

function renderDashboard() {
  if (isHeadlessMode) return;

  const localUrl = `http://localhost:${targetPort}`;
  const lanIp = getLanIp();
  const lanUrl = lanIp ? `http://${lanIp}:${targetPort}` : null;

  let statusColor = C.gray;
  if (state.status === 'РАБОТАЕТ') statusColor = C.green;
  else if (
    state.status === 'ЗАПУСК' ||
    state.status === 'УСТАНОВКА' ||
    state.status === 'СБОРКА' ||
    state.status === 'ОБНОВЛЕНИЕ'
  ) {
    statusColor = C.yellow;
  } else if (state.status === 'ОШИБКА') statusColor = C.red;

  const healthStr =
    state.lastHealthOk === true
      ? `${C.green}ДОСТУПЕН (${state.lastLatencyMs} мс)${C.reset}`
      : state.lastHealthOk === false
        ? `${C.yellow}ОЖИДАНИЕ ОТВЕТА...${C.reset}`
        : `${C.gray}—${C.reset}`;

  const memMb = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1);
  const envState = readShelfEnvStatus();
  const shelfParts = [];
  shelfParts.push(
    envState.hasShelfCreds
      ? `${C.green}Shelf: ОК${C.reset}`
      : `${C.yellow}Shelf: не настроен [E]${C.reset}`
  );
  if (envState.hasTimesheetPath) shelfParts.push(`${C.green}Табель: ОК${C.reset}`);
  if (envState.hasTelegram) shelfParts.push(`${C.green}Telegram: ОК${C.reset}`);
  if (envState.hasExternalBackup) shelfParts.push(`${C.green}Внешн. бэкап: ОК${C.reset}`);
  const shelfStr = shelfParts.join('  |  ');

  process.stdout.write('\x1b[2J\x1b[H');
  const lines = [
    `${C.bold}${C.yellow}========================================================================${C.reset}`,
    `${C.bold}  АГНКС «Лимон» — Контроль карт и показателей (CLI-монитор)${C.reset}`,
    `${C.yellow}========================================================================${C.reset}`,
    '',
    `  Статус сервера : ${C.bold}${statusColor}${state.status}${C.reset}    Режим: ${C.cyan}${runMode === 'dev' ? 'Разработка (Dev)' : 'Собранный (Preview)'}${C.reset}`,
    `  Локальный URL  : ${C.bold}${C.cyan}${localUrl}${C.reset}`,
    ...(lanUrl ? [`  Сеть (Wi-Fi)   : ${C.cyan}${lanUrl}${C.reset}`] : []),
    `  Проверка HTTP  : ${healthStr}`,
    `  Интеграции     : ${shelfStr}`,
    `  Обновления     : ${formatUpdateStatusLine()}`,
    `  PID / Аптайм   : ${state.pid ?? '—'}  |  ${formatUptime(state.startedAt)}  |  CLI ОЗУ: ${memMb} МБ  |  Перезапусков: ${state.restartCount}`,
    `  Лог-файл       : ${C.gray}${path.basename(LOG_FILE)}${C.reset}`,
    '',
    `${C.gray}------------------------------------------------------------------------${C.reset}`,
    `  ${C.bold}Управление (работает и в русской раскладке):${C.reset}`,
    `  ${C.bold}[O]${C.reset} Открыть в браузере   ${C.bold}[R]${C.reset} Перезапустить   ${C.bold}[E]${C.reset} Настроить .env     ${C.bold}[U]${C.reset} Обновить с GitHub`,
    `  ${C.bold}[M]${C.reset} Режим (Dev/Preview)  ${C.bold}[I]${C.reset} Обновить npm    ${C.bold}[L]${C.reset} Логи (${state.showLogs ? 'вкл' : 'выкл'})       ${C.bold}[Q]${C.reset} Выход`,
    `${C.gray}------------------------------------------------------------------------${C.reset}`,
  ];

  if (state.showLogs) {
    lines.push(`${C.bold}  Журнал событий:${C.reset}`);
    if (state.recentLogs.length === 0) {
      lines.push(`  ${C.gray}Нет записей.${C.reset}`);
    } else {
      for (const entry of state.recentLogs) {
        let color = C.gray;
        if (entry.level === 'ERR' || entry.level === 'ERROR') color = C.red;
        else if (entry.level === 'WARN') color = C.yellow;
        else if (entry.level === 'OK') color = C.green;
        else if (entry.level === 'INFO') color = C.reset;
        lines.push(`  ${color}${entry.text.slice(0, 110)}${C.reset}`);
      }
    }
  }

  process.stdout.write(lines.join('\n') + '\n');
}

async function ensureDependencies() {
  const nodeModulesPath = path.join(ROOT_DIR, 'node_modules');
  const viteBin = path.join(nodeModulesPath, '.bin', IS_WIN ? 'vite.cmd' : 'vite');
  const tsxBin = path.join(nodeModulesPath, '.bin', IS_WIN ? 'tsx.cmd' : 'tsx');
  if (fs.existsSync(nodeModulesPath) && fs.existsSync(viteBin) && fs.existsSync(tsxBin)) {
    return true;
  }

  state.status = 'УСТАНОВКА';
  appendLog('INFO', 'Папка node_modules не найдена. Выполняется npm install --legacy-peer-deps...');
  renderDashboard();
  await runCommandAsync(
    NPM_CMD,
    ['install', '--legacy-peer-deps', '--no-audit', '--no-fund'],
    'Установка зависимостей'
  );
  appendLog('OK', 'Зависимости успешно установлены.');
  return true;
}

async function startServer() {
  if (state.isBusy) return;
  state.isBusy = true;

  try {
    if (state.child) {
      await stopServer();
    }

    try {
      await ensureDependencies();
    } catch (err) {
      state.status = 'ОШИБКА';
      appendLog('ERROR', `Не удалось установить зависимости: ${err.message}`);
      renderDashboard();
      return;
    }

    if (runMode === 'preview') {
      const distIndex = path.join(ROOT_DIR, 'dist', 'index.html');
      if (!fs.existsSync(distIndex)) {
        state.status = 'СБОРКА';
        renderDashboard();
        try {
          await runCommandAsync(NPM_CMD, ['run', 'build'], 'Сборка production-версии');
          appendLog('OK', 'Production-сборка готова.');
        } catch (err) {
          state.status = 'ОШИБКА';
          appendLog('ERROR', `Ошибка сборки: ${err.message}`);
          renderDashboard();
          return;
        }
      }
    }

    // Pick free port if preferred port is occupied
    const isFree = await checkPortFree(targetPort);
    if (!isFree) {
      const altPort = await findAvailablePort(targetPort + 1);
      appendLog('WARN', `Порт ${targetPort} занят. Переключаюсь на свободный порт ${altPort}.`);
      targetPort = altPort;
      writeLockFile(targetPort);
    }

    state.status = 'ЗАПУСК';
    state.lastHealthOk = false;
    state.lastLatencyMs = null;
    state.healthFailures = 0;
    renderDashboard();

    const serverArgs = ['run', 'dev'];

    appendLog('INFO', `Запуск сервера (${runMode}) на порту ${targetPort}...`);

    const child = spawn(NPM_CMD, serverArgs, {
      cwd: ROOT_DIR,
      shell: IS_WIN,
      env: {
        ...process.env,
        PORT: String(targetPort),
        HOST: '0.0.0.0',
        NODE_ENV: runMode === 'preview' ? 'production' : 'development',
        FORCE_COLOR: '0',
        VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    state.child = child;
    state.pid = child.pid ?? null;
    state.startedAt = Date.now();

    const onOutput = (chunk, level) => {
      const raw = chunk.toString('utf8');
      const stripped = raw.replace(/\x1b\[[0-9;]*m/g, '');
      for (const line of stripped.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) appendLog(level, trimmed);
      }
      renderDashboard();
    };

    child.stdout.on('data', (d) => onOutput(d, 'OUT'));
    child.stderr.on('data', (d) => onOutput(d, 'ERR'));

    child.on('exit', (code, signal) => {
      const wasCurrent = state.child === child;
      if (!wasCurrent) return;

      state.child = null;
      state.pid = null;
      state.startedAt = null;
      state.lastHealthOk = null;

      if (state.isShuttingDown) {
        state.status = 'ОСТАНОВЛЕН';
        return;
      }

      state.status = 'ОШИБКА';
      appendLog('ERROR', `Сервер остановился неожиданно (код: ${code ?? '—'}, сигнал: ${signal ?? '—'}).`);
      renderDashboard();

      if (state.restartCount < 3) {
        state.restartCount++;
        appendLog('WARN', `Автоматический перезапуск через 2 сек (попытка ${state.restartCount}/3)...`);
        renderDashboard();
        setTimeout(() => {
          if (!state.isShuttingDown && !state.child) {
            void startServer();
          }
        }, 2000);
      } else {
        appendLog('ERROR', 'Превышен лимит автоперезапусков. Нажмите [R] для ручного запуска.');
        renderDashboard();
      }
    });
  } finally {
    state.isBusy = false;
  }
}

async function stopServer() {
  if (!state.child) return;
  const child = state.child;
  state.child = null;
  state.pid = null;
  state.startedAt = null;
  state.lastHealthOk = null;
  state.status = 'ОСТАНОВЛЕН';
  appendLog('INFO', 'Остановка сервера...');
  await killProcessTree(child);
  appendLog('INFO', 'Сервер остановлен.');
}

async function shutdownAndExit() {
  if (state.isShuttingDown) return;
  state.isShuttingDown = true;
  clearInterval(uiTimer);
  clearInterval(healthTimer);
  await stopServer();
  cleanupInstanceLock();
  if (process.stdin.isTTY) {
    try {
      process.stdin.setRawMode(false);
    } catch {
      // ignore
    }
  }
  console.log(`\n${C.green}Сервер АГНКС «Лимон» остановлен. Можно закрыть окно.${C.reset}`);
  process.exit(0);
}

async function runDiagnostics() {
  const nodeVer = process.version;
  const npmCheck = spawnSync(NPM_CMD, ['--version'], {
    cwd: ROOT_DIR,
    shell: IS_WIN,
    encoding: 'utf8',
  });
  const npmVer = npmCheck.status === 0 ? npmCheck.stdout.trim() : 'НЕ НАЙДЕН';
  const hasDeps = fs.existsSync(path.join(ROOT_DIR, 'node_modules'));
  const hasDist = fs.existsSync(path.join(ROOT_DIR, 'dist', 'index.html'));
  const portFree = await checkPortFree(targetPort);
  const lanIp = getLanIp();
  const ghCfg = resolveGithubConfig();
  const localVer = getLocalVersionInfo();

  console.log('=== Диагностика окружения АГНКС «Лимон» ===');
  console.log(`Папка проекта  : ${ROOT_DIR}`);
  console.log(`ОС / Платформа : ${os.platform()} ${os.release()} (${os.arch()})`);
  console.log(`Node.js        : ${nodeVer}`);
  console.log(`npm            : ${npmVer}`);
  console.log(`tar            : ${hasTarBinary() ? 'Доступен' : 'Не найден (будет использован PowerShell ZIP)'}`);
  console.log(`node_modules   : ${hasDeps ? 'Установлены' : 'Отсутствуют (нужен npm install)'}`);
  console.log(`dist (build)   : ${hasDist ? 'Собран' : 'Не собран'}`);
  console.log(`Порт ${targetPort}      : ${portFree ? 'Свободен' : 'Занят (при запуске выберется соседний)'}`);
  console.log(`Локальный IP   : ${lanIp ?? 'не определён'}`);
  const envState = readShelfEnvStatus();
  console.log(`GitHub repo    : ${ghCfg.ok ? `${ghCfg.repo} (ветка ${ghCfg.branch})` : 'Не задан (укажите GITHUB_REPO в .env)'}`);
  console.log(`Telegram-сводка: ${envState.hasTelegram ? 'Настроена (.env)' : 'Не настроена'}`);
  console.log(`Внешний бэкап  : ${envState.hasExternalBackup ? 'Настроен (.env)' : 'Только локальная папка data/backups'}`);
  console.log(`Версия (SHA)   : ${localVer.shortSha ?? 'не зафиксирована'}`);
  process.exit(0);
}

if (checkOnly) {
  await runDiagnostics();
}

if (checkUpdateOnly) {
  const info = await checkGithubUpdate(false);
  process.exit(info.error ? 1 : 0);
}

if (updateOnly) {
  console.log(`${C.bold}${C.yellow}=== Обновление АГНКС «Лимон» с GitHub ===${C.reset}`);
  const ok = await performGithubUpdate({ restartAfter: false });
  process.exit(ok ? 0 : 1);
}

async function ensureSingleInstance() {
  // 1) Check if another limon-cli.mjs instance is already active via IPC pipe
  const ipcReply = await queryRunningInstanceIpc(500);
  if (ipcReply && ipcReply.ok) {
    const existingPort = Number(ipcReply.port) || targetPort;
    const url = `http://localhost:${existingPort}`;
    const isLive = ipcReply.ready || (await probeLimonServer(existingPort));
    if (isLive) {
      console.log(`АГНКС «Лимон» уже запущен (${url}). Открываю CRM в браузере...`);
      if (autoOpenBrowser) openBrowserSync(url);
    } else {
      console.log(`АГНКС «Лимон» уже запускается (${url}). Окно CRM откроется автоматически.`);
    }
    process.exit(0);
  }

  // 2) Fallback check against lock file PID (in case IPC pipe was temporarily unreachable)
  const lockInfo = readLockFile();
  if (lockInfo && lockInfo.pid !== process.pid && isPidAlive(lockInfo.pid)) {
    const existingPort = Number(lockInfo.port) || targetPort;
    const url = `http://localhost:${existingPort}`;
    const isLive = await probeLimonServer(existingPort);
    if (isLive) {
      console.log(`АГНКС «Лимон» уже запущен (${url}). Открываю CRM в браузере...`);
      if (autoOpenBrowser) openBrowserSync(url);
    } else {
      console.log(`АГНКС «Лимон» уже запускается (${url}). Окно CRM откроется автоматически.`);
    }
    process.exit(0);
  }

  // 3) Check if Limon CRM server is already responding on targetPort (even if started outside CLI)
  if (await probeLimonServer(targetPort)) {
    const url = `http://localhost:${targetPort}`;
    console.log(`Сервер АГНКС «Лимон» уже работает (${url}). Открываю CRM в браузере...`);
    if (autoOpenBrowser) openBrowserSync(url);
    process.exit(0);
  }

  // 4) Acquire exclusive IPC server lock for this installation directory
  const acquired = await startInstanceIpcServer();
  if (!acquired) {
    // Lost simultaneous launch race — wait briefly, ask the winner for its port, and exit cleanly
    await new Promise((r) => setTimeout(r, 200));
    const raceReply = await queryRunningInstanceIpc(600);
    const existingPort = Number(raceReply?.port) || targetPort;
    const url = `http://localhost:${existingPort}`;
    if (raceReply?.ready || (await probeLimonServer(existingPort))) {
      if (autoOpenBrowser) openBrowserSync(url);
    }
    process.exit(0);
  }

  writeLockFile(targetPort);
}

await ensureSingleInstance();

// Periodic health monitor (polls HTTP every 2.5 seconds)
const healthTimer = setInterval(async () => {
  if (!state.child || state.isShuttingDown) return;
  const res = await probeHttp(targetPort);
  if (res.ok) {
    const becameReady = state.status !== 'РАБОТАЕТ';
    state.status = 'РАБОТАЕТ';
    state.lastHealthOk = true;
    state.lastLatencyMs = res.ms;
    state.healthFailures = 0;

    if (becameReady) {
      appendLog('OK', `Сервер готов: http://localhost:${targetPort} (${res.ms} мс)`);
      if (autoOpenBrowser && !state.openedOnce) {
        state.openedOnce = true;
        openBrowser(`http://localhost:${targetPort}`);
      }
    }
    renderDashboard();
  } else {
    state.lastHealthOk = false;
    state.lastLatencyMs = null;
    if (state.status === 'РАБОТАЕТ') {
      state.healthFailures++;
      if (state.healthFailures >= 3) {
        appendLog('WARN', 'Сервер временно не отвечает на HTTP-проверку.');
      }
    }
    renderDashboard();
  }
}, 2500);

// Uptime refresh every 1 second
const uiTimer = setInterval(() => {
  if (!state.isShuttingDown && state.status === 'РАБОТАЕТ') {
    renderDashboard();
  }
}, 1000);

// Interactive keyboard listener (Latin + Russian layout support)
if (process.stdin.isTTY) {
  readline.emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true);
  process.stdin.resume();

  process.stdin.on('keypress', async (str, key) => {
    if (key && key.ctrl && key.name === 'c') {
      await shutdownAndExit();
      return;
    }

    const ch = (str || '').toLowerCase();

    if (ch === 'q' || ch === 'й') {
      await shutdownAndExit();
    } else if (ch === 'o' || ch === 'щ') {
      openBrowser(`http://localhost:${targetPort}`);
      renderDashboard();
    } else if (ch === 'r' || ch === 'к') {
      state.restartCount = 0;
      appendLog('INFO', 'Ручной перезапуск сервера...');
      await startServer();
    } else if (ch === 'e' || ch === 'у') {
      openEnvEditor();
      renderDashboard();
    } else if (ch === 'u' || ch === 'г') {
      await performGithubUpdate({ restartAfter: true });
    } else if (ch === 'm' || ch === 'ь') {
      runMode = runMode === 'dev' ? 'preview' : 'dev';
      state.restartCount = 0;
      appendLog('INFO', `Переключение режима на ${runMode === 'dev' ? 'Dev' : 'Preview'}...`);
      await startServer();
    } else if (ch === 'l' || ch === 'д') {
      state.showLogs = !state.showLogs;
      renderDashboard();
    } else if (ch === 'i' || ch === 'ш') {
      if (state.isBusy) return;
      state.isBusy = true;
      let installOk = false;
      try {
        await stopServer();
        state.status = 'УСТАНОВКА';
        renderDashboard();
        await runCommandAsync(
          NPM_CMD,
          ['install', '--legacy-peer-deps', '--no-audit', '--no-fund'],
          'Обновление зависимостей'
        );
        appendLog('OK', 'npm install завершён.');
        installOk = true;
      } catch (err) {
        state.status = 'ОШИБКА';
        appendLog('ERROR', `Ошибка npm install: ${err.message}`);
        renderDashboard();
      } finally {
        state.isBusy = false;
      }
      if (installOk) {
        await startServer();
      }
    } else if (ch === 'c' || ch === 'с') {
      renderDashboard();
    }
  });
}

process.on('SIGINT', () => void shutdownAndExit());
process.on('SIGTERM', () => void shutdownAndExit());
process.on('SIGHUP', () => void shutdownAndExit());
process.on('exit', () => cleanupInstanceLock());

// Start immediately
appendLog('INFO', `Инициализация CLI-монитора АГНКС «Лимон» (${os.platform()} ${os.arch()}, Node ${process.version})`);
renderDashboard();
void startServer();
void checkGithubUpdate(true).then(() => renderDashboard());
