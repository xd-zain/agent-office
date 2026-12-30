@echo off
title Agent Office
where node >nul 2>nul || (echo Agent Office needs Node.js. Install it from https://nodejs.org and open this again. & pause & exit /b 1)
node "%~dp0server.mjs" --open
if errorlevel 1 pause
