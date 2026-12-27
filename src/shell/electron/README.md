# klogg Electron (Windows)

Windows x64 Electron shell around the existing Web UI and the zero-Qt
`klogg_server`.

## Architecture

```text
Electron main process
  ├─ one klogg_server.exe sidecar
  �?   normal mode: 127.0.0.1:<ephemeral>, no token
  �?   server mode: <listenAddress>:<port>, bearer token
  └─ BrowserWindow w1, w2, ...
       http://127.0.0.1:<port>/?window=wN[&token=...]
```

- Settings, favorites, recent files and search history are shared by all
  windows through the Electron session.
- Tabs, active tab, search state and scroll state are scoped by the `window`
  query parameter (`klogg.web.session.wN`).
- The sidecar is never duplicated. Local windows and, in server mode, remote
  browsers all use the same `Session`.
- Window ids and geometry are stored in Electron's `userData` directory, which
  packaged builds keep next to the executable (see [Packaging](#packaging)).

## Build

Build the Web UI and the Qt-free server first:

```powershell
cd src/shell/web
npm ci
npm run build

cd ../..
cmake --preset server
cmake --build out/server --target klogg_server klogg_launcher --parallel 2
```

`klogg_launcher` is the small Win32 launcher that becomes the root `klogg.exe` of the
portable package.

Then:

```powershell
cd src/shell/electron
npm ci
npm test
npm start          # development, uses out/server/output + out/web
npm run pack       # out/release/electron/win-unpacked (portable layout)
npm run dist       # NSIS installer + portable zip
npm run dist:zip   # portable zip only
```

`KLOGG_SERVER_BIN` selects a different server executable when preparing
resources. If the default downloads are unavailable, set both mirrors:

```powershell
$env:ELECTRON_MIRROR = 'https://cdn.npmmirror.com/binaries/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://cdn.npmmirror.com/binaries/electron-builder-binaries/'
```

## Server mode

Every deployment is authenticated, loopback included: the sidecar always receives
`--token`. The token reaches the page through the preload bridge, not through the
window URL, and the page asks for it before connecting. The transport independently
rejects browser-shaped requests (foreign `Origin`/`Host`, non-JSON bodies), so a page
the user merely visited cannot drive the local API. Enable **Server Mode** from the
tray icon menu to expose the same sidecar on the network. It restarts with:

```json
{
  "serverMode": true,
  "listenAddress": "0.0.0.0",
  "port": 8080,
  "token": "<generated token>",
  "tempDir": ""
}
```

The settings file is `desktop-settings.json` under Electron's `userData`
directory. **Show Server Address** in the tray menu displays the local and
external URLs and **Copy Server Address** copies the external URL. Those
addresses carry the token as `?token=...` so they work in a browser; local
windows do not need it in their URL. The Web UI sends the token as an
`Authorization: Bearer` header for RPC and as a query parameter for SSE.

`tempDir` is the host-side temporary folder passed to
`klogg_server --temp-dir`; URL downloads and clipboard snapshots stay below it.
An empty value uses `files/temp_directory` from the shared config, then the
system temp folder. **Temporary folder…** in the tray menu picks a directory,
saves it and restarts the sidecar; **Open Server Settings File** remains the
manual escape hatch.

Server mode is one sidecar, not a second server. A standalone
`klogg_server.exe` started separately is a different process/session.

## Tests

```powershell
npm test
```

The helper tests cover server URL parsing, argument construction, token
redaction, window URLs, persisted window state, resource paths, desktop
settings and the portable user-data directory. The server-manager test starts
the real `out/server/output` binary on an ephemeral port, checks `/health`, and
verifies that stop releases the process.

Optional packaged-app checks use Playwright from `src/shell/web` (see tests/e2e/README.md):

```powershell
$env:NODE_PATH = "D:\workspace\klogg\src\web\node_modules"
node tests/e2e/electron-ui-smoke.cjs
node tests/e2e/electron-smoke.cjs
node tests/e2e/measure-performance.cjs
node tests/e2e/measure-web.cjs # needs a server at 127.0.0.1:8080
```

Both smoke scripts use a temporary `KLOGG_DESKTOP_USER_DATA` directory and
accept `KLOGG_ELECTRON_BIN` to point at a packaged executable.

## Packaging

`electron-builder.yml` includes only:

- `electron/**/*`
- `package.json`
- `../../../out/electron/resources/server/` (server, TBB and the Visual C++ runtime DLLs)
- `../../../out/web`
- `zh-CN` and `en-US` Electron locales

It does not include tests, source maps, Qt, build trees, or development
dependencies. Packages are unsigned.

`electron-builder` first produces a standard Electron directory, then
`scripts/assemble-portable.cjs` arranges it into the portable layout:

```text
out/release/electron/win-unpacked/
├─ klogg.exe              # small Win32 launcher (src/shell/electron/launcher)
├─ runtime/               # Electron runtime: klogg-desktop.exe, DLLs, locales, resources/
└─ userdata/              # empty in the archive; owned by the user
```

`npm run dist:zip` archives exactly those three root entries as
`klogg-<version>-x64-win.zip`, which runs without installation. Unblock it if Windows marks
the download as unsafe, then start `klogg.exe` from the extracted folder. To upgrade a
portable copy, quit klogg and replace `klogg.exe` and `runtime/`; `userdata/` is not
overwritten. `runtime/` can be replaced as a whole because the launcher is the only fixed
entry point. To move once from an older flat package, keep its `userdata/`, remove the
Electron files scattered at the old package root, then extract the new package there.

`npm run dist` builds the NSIS installer (`klogg-<version>-setup.exe`) from the raw Electron
layout; the installer's own layout is unchanged. Make sure `out/electron/launcher/klogg.exe`
exists (it is copied from `out/server/output/klogg_launcher.exe` by `build:resources`) before
running `pack` or `dist`.

### Server smoke

`prepare-resources` starts the copied `klogg_server.exe` on an ephemeral port
and runs one search (`session.connect`, `file.open`, `search.run`,
`search.matches`) before electron-builder packages anything. A server that exits
or answers an error aborts the pack, so a stale or broken build cannot reach
`win-unpacked`. `KLOGG_PACK_SMOKE=0` skips the check.

### Visual C++ runtime

`klogg_server.exe` links the MSVC C++ runtime dynamically, so
`prepare-resources` copies `msvcp140.dll`, `vcruntime140.dll` and
`vcruntime140_1.dll` from the installed Visual Studio redistributable directory
next to the server. Set `KLOGG_VC_RUNTIME_DIR` to an explicit x64
`Microsoft.VC*.CRT` directory when Visual Studio cannot be discovered.

### User data

Packaged builds keep all mutable data under the root `userdata` folder: Electron's
settings, window state, logs and Chromium profile, plus the server's `config.toml` and
`session.toml`. The root launcher sets `KLOGG_DESKTOP_USER_DATA=<root>\userdata` for the
Electron process (an explicit environment value is left alone), and Electron passes the
same directory to `klogg_server` with `--user-data`. Set `KLOGG_DESKTOP_USER_DATA` to
point both processes somewhere else. If the directory is not writable (for example a
Program Files install), the app falls back to Electron's per-user data directory and the
server follows the same directory.

On the first server start with `--user-data`, missing `config.toml` / `session.toml`
documents are copied from the previous per-user location (`%LOCALAPPDATA%\klogg`); an
existing document in `userdata` is never overwritten. Older portable packages already kept
their Electron files in `userdata` next to the executable, so that data is reused in place.
