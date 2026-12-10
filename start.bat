@echo off
chcp 65001 >nul
setlocal EnableExtensions DisableDelayedExpansion
title RecFlow - запуск
pushd "%~dp0" >nul 2>&1
if errorlevel 1 goto directory_error
if not exist "docker-compose.yml" goto project_missing
if not exist "Dockerfile" goto project_missing

echo.
echo Запуск RecFlow через Docker
echo.
where docker >nul 2>&1
if errorlevel 1 goto docker_missing
call docker compose version >nul 2>&1
if errorlevel 1 goto compose_missing

call docker info >nul 2>&1
if not errorlevel 1 goto docker_ready
echo Запускаю Docker Desktop. Ожидание готовности до трех минут...
if not exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" goto docker_not_ready
powershell.exe -NoProfile -Command "Start-Process -FilePath (Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe') -WindowStyle Hidden"
if errorlevel 1 goto docker_not_ready
set /a docker_attempts=0 >nul

:wait_docker
timeout /t 3 /nobreak >nul 2>&1
call docker info >nul 2>&1
if not errorlevel 1 goto docker_ready
set /a docker_attempts+=1 >nul
if %docker_attempts% LSS 60 goto wait_docker
goto docker_not_ready

:docker_ready
echo Собираю приложение и запускаю контейнеры.
echo Первый запуск скачивает образы и зависимости. Это может занять несколько минут.
echo.
call docker compose -f docker-compose.yml up -d --build --wait --wait-timeout 180
if errorlevel 1 goto startup_error
echo.
echo RecFlow запущен: http://127.0.0.1:8787
echo Это окно можно закрыть. Программа продолжит работать в Docker.
echo Для остановки используйте stop.bat. Данные при остановке сохраняются.
if /i not "%~1"=="--no-browser" start "" "http://127.0.0.1:8787"
popd
pause
exit /b 0

:docker_missing
echo Не найден Docker. Установите Docker Desktop и повторите запуск.
echo https://www.docker.com/products/docker-desktop/
goto failed

:project_missing
echo Файлы программы не найдены рядом с батником.
echo Скачайте и распакуйте весь проект, затем запустите start.bat из его папки.
goto failed

:compose_missing
echo Не найден Docker Compose. Обновите Docker Desktop и повторите запуск.
goto failed

:docker_not_ready
echo Docker недоступен. Откройте Docker Desktop и дождитесь запуска движка.
echo Если используется Windows, выберите режим Linux containers.
goto failed

:startup_error
echo.
echo Запуск не завершен. Подробности приведены выше.
echo Проверьте подключение к интернету и свободный порт 8787.
echo Если сервер уже запущен через npm, остановите его перед запуском Docker.
call docker compose -f docker-compose.yml ps
call docker compose -f docker-compose.yml logs --tail=30 app
goto failed

:directory_error
echo Не удалось открыть папку программы. Распакуйте весь проект и повторите запуск.
pause
exit /b 1

:failed
popd
pause
exit /b 1
