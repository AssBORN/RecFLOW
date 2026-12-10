@echo off
chcp 65001 >nul
setlocal EnableExtensions DisableDelayedExpansion
title RecFlow - остановка
pushd "%~dp0" >nul 2>&1
if errorlevel 1 goto directory_error
if not exist "docker-compose.yml" goto stop_error
echo Останавливаю RecFlow. Данные в томах Docker сохраняются.
call docker compose -f docker-compose.yml down
if errorlevel 1 goto stop_error
echo Программа остановлена. Для запуска используйте start.bat.
popd
pause
exit /b 0

:stop_error
echo Не удалось остановить контейнеры. Проверьте состояние Docker Desktop.
popd
pause
exit /b 1

:directory_error
echo Не удалось открыть папку программы.
pause
exit /b 1
