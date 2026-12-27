@echo off
REM Build the Web UI and the Qt-free server, then pack the Electron shell up to
REM out/release/electron/win-unpacked: no installer and no zip.
setlocal
set "ROOT=%~dp0.."
call "C:\Program Files\Microsoft Visual Studio\18\Community\VC\Auxiliary\Build\vcvars64.bat" >nul 2>&1 || exit /b 1

pushd "%ROOT%\src\shell\web" || exit /b 1
call npm run build || exit /b 1
popd

if not exist "%ROOT%\out\server\build.ninja" (
  cmake --preset server -S "%ROOT%" || exit /b 1
)
cmake --build "%ROOT%\out\server" --target klogg_server klogg_launcher || exit /b 1

pushd "%ROOT%\src\shell\electron" || exit /b 1
call npm run pack || exit /b 1
popd
