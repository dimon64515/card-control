#!/usr/bin/env node
/**
 * АГНКС «Лимон» — CLI-утилита запуска и мониторинга для Windows
 * Запуск: двойной клик по start-limon.bat или `node limon-cli.mjs`
 * Флаги:
 *   --port=3000    Задать порт (по умолчанию 3000)
 *   --preview      Собрать и запустить production-режим (vite preview)
 *   --no-open      Не открывать браузер автоматически
 *   --check        Проверить окружение (Node, npm, зависимости, порт) и выйти
 */

import { spawn, spawnSync } from 'node:child_process';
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
const IS_WIN = process.platform === 'win32';
const NPM_CMD = IS_WIN ? 'npm.cmd' : 'npm';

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
  status: 'ОСТАНОВЛЕН', // ОСТАНОВЛЕН | УСТАНОВКА | СБОРКА | ЗАПУСК | РАБОТАЕТ | ОШИБКА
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

function appendLog(level, message) {
  const clean = String(message).replace(/\r/g, '').trimEnd();
  if (!clean) return;
  const line = `[${nowTime()}] ${level}: ${clean}`;
  state.recentLogs.push({ level, text: line });
  if (state.recentLogs.length > MAX_RECENT_LOGS) {
    state.recentLogs.shift();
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

function readShelfEnvStatus() {
  if (!fs.existsSync(ENV_FILE)) {
    return { hasEnvFile: false, hasShelfCreds: false, hasTimesheetPath: false };
  }
  try {
    const raw = fs.readFileSync(ENV_FILE, 'utf8');
    const getVal = (key) => {
      const m = new RegExp(`^\\s*${key}\\s*=\\s*(.+?)\\s*$`, 'm').exec(raw);
      if (!m) return '';
      return m[1].replace(/^["']|["']$/g, '').trim();
    };
    const login = getVal('SHELF_LOGIN');
    const pass = getVal('SHELF_PASSWORD');
    const tsPath = getVal('TIMESHEET_FILE_PATH');
    return {
      hasEnvFile: true,
      hasShelfCreds: Boolean(login && pass),
      hasTimesheetPath: Boolean(tsPath),
    };
  } catch {
    return { hasEnvFile: true, hasShelfCreds: false, hasTimesheetPath: false };
  }
}

function openEnvEditor() {
  try {
    if (!fs.existsSync(ENV_FILE)) {
      if (fs.existsSync(ENV_EXAMPLE_FILE)) {
        fs.copyFileSync(ENV_EXAMPLE_FILE, ENV_FILE);
      } else {
        fs.writeFileSync(
          ENV_FILE,
          'SHELF_BASE_URL="https://kabinet.gaz-limon.crazedns.ru"\nSHELF_LOGIN=""\nSHELF_PASSWORD=""\nTIMESHEET_FILE_PATH=""\n',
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
      spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();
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

function renderDashboard() {
  if (checkOnly) return;

  const localUrl = `http://localhost:${targetPort}`;
  const lanIp = getLanIp();
  const lanUrl = lanIp ? `http://${lanIp}:${targetPort}` : null;

  let statusColor = C.gray;
  if (state.status === 'РАБОТАЕТ') statusColor = C.green;
  else if (state.status === 'ЗАПУСК' || state.status === 'УСТАНОВКА' || state.status === 'СБОРКА') {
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
  const shelfStr = envState.hasShelfCreds
    ? `${C.green}Shelf НАСТРОЕН (.env)${C.reset}${envState.hasTimesheetPath ? `  |  ${C.green}Табель с диска: ОК${C.reset}` : ''}`
    : `${C.yellow}Не настроена — нажмите [E], чтобы указать логин/пароль в .env${C.reset}`;

  process.stdout.write('\x1b[2J\x1b[H');
  const lines = [
    `${C.bold}${C.yellow}========================================================================${C.reset}`,
    `${C.bold}  АГНКС «Лимон» — Контроль дисконтных карт (Windows CLI-монитор)${C.reset}`,
    `${C.yellow}========================================================================${C.reset}`,
    '',
    `  Статус сервера : ${C.bold}${statusColor}${state.status}${C.reset}    Режим: ${C.cyan}${runMode === 'dev' ? 'Разработка (Dev)' : 'Собранный (Preview)'}${C.reset}`,
    `  Локальный URL  : ${C.bold}${C.cyan}${localUrl}${C.reset}`,
    ...(lanUrl ? [`  Сеть (Wi-Fi)   : ${C.cyan}${lanUrl}${C.reset}`] : []),
    `  Проверка HTTP  : ${healthStr}`,
    `  Автовыгрузка   : ${shelfStr}`,
    `  PID / Аптайм   : ${state.pid ?? '—'}  |  ${formatUptime(state.startedAt)}  |  CLI ОЗУ: ${memMb} МБ  |  Перезапусков: ${state.restartCount}`,
    `  Лог-файл       : ${C.gray}${path.basename(LOG_FILE)}${C.reset}`,
    '',
    `${C.gray}------------------------------------------------------------------------${C.reset}`,
    `  ${C.bold}Управление (работает и в русской раскладке):${C.reset}`,
    `  ${C.bold}[O]${C.reset} Открыть в браузере   ${C.bold}[R]${C.reset} Перезапустить   ${C.bold}[E]${C.reset} Настроить .env (Shelf)`,
    `  ${C.bold}[M]${C.reset} Режим (Dev/Preview)  ${C.bold}[I]${C.reset} Обновить npm    ${C.bold}[L]${C.reset} Логи (${state.showLogs ? 'вкл' : 'выкл'})   ${C.bold}[Q]${C.reset} Выход`,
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
    // Strip ANSI sequences from child output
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

  console.log('=== Диагностика окружения АГНКС «Лимон» ===');
  console.log(`Папка проекта  : ${ROOT_DIR}`);
  console.log(`ОС / Платформа : ${os.platform()} ${os.release()} (${os.arch()})`);
  console.log(`Node.js        : ${nodeVer}`);
  console.log(`npm            : ${npmVer}`);
  console.log(`node_modules   : ${hasDeps ? 'Установлены' : 'Отсутствуют (нужен npm install)'}`);
  console.log(`dist (build)   : ${hasDist ? 'Собран' : 'Не собран'}`);
  console.log(`Порт ${targetPort}      : ${portFree ? 'Свободен' : 'Занят (при запуске выберется соседний)'}`);
  console.log(`Локальный IP   : ${lanIp ?? 'не определён'}`);
  process.exit(0);
}

if (checkOnly) {
  await runDiagnostics();
}

// Periodic health monitor (polls HTTP every 3 seconds)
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

// Start immediately
appendLog('INFO', `Инициализация CLI-монитора АГНКС «Лимон» (${os.platform()} ${os.arch()}, Node ${process.version})`);
renderDashboard();
void startServer();
