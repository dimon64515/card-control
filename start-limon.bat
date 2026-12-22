@echo off
chcp 65001 >nul
setlocal
title АГНКС «Лимон» — Контроль дисконтных карт
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo.
  echo [ОШИБКА] Node.js не найден на этом компьютере.
  echo Установите LTS-версию с https://nodejs.org и запустите start-limon.bat снова.
  echo.
  pause
  exit /b 1
)

node "%~dp0limon-cli.mjs" %*
if errorlevel 1 (
  echo.
  echo Работа CLI-монитора завершена с ошибкой. Подробности смотрите в limon-launcher.log.
  pause
)
endlocal
