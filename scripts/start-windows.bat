@echo off
chcp 65001 >nul
cd /d "%~dp0.."
where node >nul 2>nul || (echo Install Node.js 22.18 or newer from https://nodejs.org && pause && exit /b 1)
if not exist node_modules call npm install --omit=dev
if "%~1"=="" (set /p PRODUCT=Product ^(lounge, centers, restaurant, pharmacy, inventory, clinic, contracting^): ) else (set PRODUCT=%~1)
start "" /min cmd /c "timeout /t 3 >nul & start http://localhost:4100"
node src/hub/main.ts %PRODUCT%
pause
