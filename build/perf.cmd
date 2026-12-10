@echo off
REM Build what the perf runner measures in the default out/qt tree: the
REM standalone benchmark binaries and the Qt integration test host. Arguments
REM narrow it to those targets.
setlocal
set "ROOT=%~dp0.."
call "C:\Program Files\Microsoft Visual Studio\18\Community\VC\Auxiliary\Build\vcvars64.bat" >nul 2>&1 || exit /b 1
if "%~1"=="" (
  cmake --build "%ROOT%\out\qt" --target klogg_engine_bench ansi_parser_bench quickfind_bench klogg_itests || exit /b 1
) else (
  cmake --build "%ROOT%\out\qt" --target %* || exit /b 1
)
