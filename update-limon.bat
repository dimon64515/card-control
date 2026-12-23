@echo off
chcp 65001 >nul
title АГНКС Лимон — Обновление с GitHub
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ОШИБКА] Node.js не найден. Установите Node.js 20+ с https://nodejs.org
  pause
  exit /b 1
)

echo Запуск обновления АГНКС «Лимон» с GitHub...
echo.
node "%~dp0limon-cli.mjs" --update %*
set EXIT_CODE=%errorlevel%

echo.
if %EXIT_CODE% equ 0 (
  echo Готово. Теперь можно запустить start-limon.bat.
) else (
  echo Обновление завершилось с ошибкой. Проверьте настройки GITHUB_REPO в .env и подключение к интернету.
)
pause
exit /b %EXIT_CODE%
