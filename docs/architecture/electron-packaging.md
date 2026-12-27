# Electron Windows Packaging

> Implemented 2026-11-01. The original architecture documents describe
> `klogg_server_core` as a library for native GUI hosts and list
> `klogg_server` as a sidecar in the Electron package; this implementation
> follows that split.

## Portable package layout

The Windows portable package presents three root entries to the user:

```text
klogg/
├─ klogg.exe          # Win32 launcher, the only fixed entry point
├─ runtime/           # whole Electron runtime, replaced on upgrade
│  ├─ klogg-desktop.exe
│  ├─ *.dll, *.pak, icudtl.dat, locales/
│  └─ resources/{app.asar, server/, web/, tray.png}
└─ userdata/          # user data, never replaced by an upgrade
```

Electron's executable finds its DLLs, `locales/`, `icudtl.dat` and `resources/` only next
to itself, so the Electron executable cannot stay at the package root with its runtime
files moved away. The root `klogg.exe` is therefore a small Win32 GUI executable
(`src/shell/electron/launcher`, CMake target `klogg_launcher`, built without Qt). It
computes the package root from its own path, creates `userdata/`, sets
`KLOGG_DESKTOP_USER_DATA` to `<root>/userdata` unless that variable is already set, starts
`runtime/klogg-desktop.exe` with the original arguments, waits, and returns its exit code.
It contains no state and reads no settings.

The Electron main process resolves resources from `process.resourcesPath`
(`runtime/resources`), so no resource path changes are needed. The packaging flow is
still electron-builder: it produces the raw Electron directory, then
`scripts/assemble-portable.cjs` moves its contents into `runtime/`, renames its executable
to `klogg-desktop.exe`, installs the launcher as `klogg.exe`, and adds an empty
`userdata/`. The zip target is then run with `--prepackaged` on that directory, so the
archive root contains exactly those three entries. `npm run pack` leaves the same layout in
`out/release/electron/win-unpacked`. The NSIS installer is still built from the raw
electron-builder layout and is intentionally unchanged.

`userdata/` is the single user-data directory for both processes. Electron sets its
`userData` path there (and `sessionData` to `userdata/session`), then passes
`app.getPath('userData')` to `klogg_server --user-data <dir>`. The server calls the new
`platform::userdata::initializeAt(dir)` instead of the automatic location policy, so
`config.toml`, `session.toml` and recorder settings live beside the Electron files. On the
first run without local documents, `platform::userdata::adoptLegacyDirectory` copies
missing documents from the previous per-user location (`%LOCALAPPDATA%\klogg` on Windows)
without overwriting anything. Electron files from older portable packages are already
under `<root>/userdata`, so they keep working in place.

## Why a sidecar, not a native addon

`klogg_server_core` is a C++ static library that can share a `Session` with a
native C++/Qt host. Electron's main process is Node. Embedding the core would
require a N-API addon, Node ABI/rebuild handling and a native bridge for every
renderer operation.

The Electron renderer remains a Web page in either design. A sidecar keeps
one process boundary and one HTTP API, gives crash isolation for the server,
and is already the package shape described in
`docs/architecture/directory-structure.md` (`klogg` + `klogg_cli` +
`klogg_server`). A future Qt/CLI host can still embed `klogg_server_core` and
share its in-process `Session`.

## Process and window model

- One `klogg_server.exe` for the lifetime of the Electron app.
- Normal mode: `--listen 127.0.0.1 --port 0`, no token.
- Server mode: configured address/port/token; local windows use
  `127.0.0.1:<port>` and remote clients use the advertised address.
- One `BrowserWindow` per window id. `window.open` is handled by the main
  process, gets a new `window` id, and remains on the same server.
- Shared HTML storage: settings, favorites, recent files, search history.
- Per-window storage: `klogg.web.session.<windowId>`.
- Window geometry and the open-window list are saved in `windows.json`.
- Closing the last window exits the app and stops the sidecar.

## Server mode

Server mode restarts the same sidecar with a bearer token. The Web UI reads
the token from the `token` query parameter, sends
`Authorization: Bearer <token>` for RPC and appends it to the SSE query. The
server rejects non-loopback listens without a token.

The local window and a remote browser therefore share one `Session`:
open files, marks and configuration are visible to both. The local UI is
still an HTTP client; this is the main architectural difference from the
original Qt GUI embedded-server design, where the native views call the API
in-process.

## Measured Windows results

Environment: Windows, Electron 45.2.1, x64, packaged `out/release/electron/win-unpacked`, same
`test_data/klogg_500m.log` (500.4 MiB / 7,168,000 lines) as the existing Web
and Qt measurements.

| Metric | Result |
|---|---:|
| NSIS installer | 109.44 MB |
| Portable zip (`win-unpacked`) | 137.9 MB |
| Unpacked application | 319.49 MB |
| Startup to first window | 329 ms |
| One window, working set | 547.56 MB |
| One window, private bytes | 385.98 MB |
| Two windows, working set | 729.21 MB |
| Two windows, private bytes | 488.36 MB |
| Sidecar processes | 1 |
| Electron scrolling FPS | 60.0 fps |
| Electron average frame interval | 16.66 ms |
| Standalone Web scrolling FPS (current measurement) | 60.0 fps |
| Previously recorded Web FPS | 55.1 fps |
| Qt klogg scrolling FPS | 60.0 fps |

The memory figures include the sidecar, Electron main/GPU/utility processes
and the Chromium renderer, with the 500 MB log open. Windows working set
includes shared pages, so it is higher than private bytes. The second window
adds one renderer; the sidecar count stays at one.

The earlier Web result of 55.1 fps used the old measurement harness; a fresh
Edge measurement against the current build produced 60 fps. Electron and
standalone Web are therefore in the same range in this environment, while
the baseline cost of Electron remains its runtime size and per-window
Chromium memory.

## CI

`.github/workflows/desktop-ci.yml` has a `package-windows` job that:

1. builds the Web UI into `out/web`,
2. configures and builds `klogg_server` with
   `KLOGG_BUILD_SERVER_ONLY=ON` (no Qt),
3. runs the desktop helper tests,
4. builds the NSIS installer and the portable zip,
5. uploads `klogg-*-setup.exe` (with blockmap) and `klogg-*-win.zip`.

The job is not code-signed. `CSC_IDENTITY_AUTO_DISCOVERY=false` and
`signExecutable: false` keep the build unsigned.

## Known gaps

- Windows-first only; macOS/Linux packaging is not included.
- No code signing, auto-update, file association or protocol handler yet.
- The NSIS installer still uses the flat Electron layout; `userdata` next to an installed
  executable can be replaced by an NSIS upgrade. The portable package is the upgrade-safe
  shape and the installer needs its own data-directory decision.
- The server-mode settings UI is the native menu plus the JSON settings file;
  custom address/port changes require editing the file and restarting the
  server.
- The installer still carries the Chromium runtime and cannot approach the
  size of a native Qt package.
