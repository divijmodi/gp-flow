@echo off
rem GP Flow background runner: http://127.0.0.1:8800 (this computer only)
setlocal
cd /d "%~dp0.."
set "PATH=%~d0\AI-Companion\node;%PATH%"
set "npm_config_cache=%~d0\AgentFlow\.npm-cache"
set "TEMP=%~d0\AgentFlow\.tmp" & set "TMP=%~d0\AgentFlow\.tmp"
title GP Flow runner
node runner\build.mjs || goto :fail
node runner\server.mjs
goto :eof
:fail
echo Build failed. Is node_modules present in %CD%?
pause
