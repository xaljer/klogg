@echo off
REM One entry point for the perf suites; see tests\perf\README.md.
setlocal
node "%~dp0run-perf.mjs" %*
exit /b %ERRORLEVEL%
