# Electron end-to-end scripts

These scripts drive the packaged Windows app with Playwright's Electron support.
They are not part of `npm test` (which only runs the unit tests); run them by hand
after packaging:

```bat
build\package\..\..\src\shell\electron\npm run dist    REM or: npm run dist in src/shell/electron
```

## Prerequisites

- A packaged app in `out/release/electron/win-unpacked` (`npm run pack` is enough,
  the installer is not needed).
- `playwright` is installed in the web shell package (`src/shell/web/node_modules`).
- A Chromium channel for the browser-driven scripts. Playwright's bundled browsers are
  not installed on this machine, so `npm run test:e2e` needs `PLAYWRIGHT_CHANNEL=msedge`
  (or another installed channel); `measure-web.cjs` already defaults to `msedge`.
- Fixtures under `out/testdata` — generate them with
  `python tests/tools/gen_test_data.py [--big]`.

## Running

```powershell
$env:NODE_PATH = "D:\workspace\klogg\src\shell\web\node_modules"
node tests\e2e\electron-smoke.cjs
```

Two environment quirks on locked-down or already-sandboxed machines:

- `ELECTRON_DISABLE_SANDBOX=1` is required when the parent process is itself
  sandboxed: Chromium cannot create a nested sandbox and exits with `0x80000003`.
- `TEMP`/`TMP` must point at a directory the Chromium renderer can write to
  (it runs at low integrity). Pointing them at a path inside the repository avoids
  "Unable to create cache" errors.
- `ELECTRON_RUN_AS_NODE` must not be set, otherwise Electron starts as plain Node.

## Outputs
Screenshots and temporary browser profiles are written to `out/tmp/` - never to
the source tree - so a run leaves the repository clean.

## Scripts

| Script | What it checks |
|---|---|
| `electron-smoke.cjs` | Server mode: token in the URL, two windows, state restore |
| `electron-ui-smoke.cjs` | Packaged UI opens a log and runs a search |
| `electron-session-smoke.cjs` | Session restore across restarts (needs `recorder_demo.log`) |
| `electron-browse-smoke.cjs` | File browser lists and opens a directory |
| `electron-theme-smoke.cjs`, `electron-500mb-smoke.cjs` | Theme switch / large file open |
| `measure-web.cjs`, `measure-performance.cjs` | Wall-clock and FPS measurements |
| `measure-*.cjs`, `process-tree.ps1` | Helpers for the measurements |
| `live-growth-bench.cjs` | 800 MB baseline + live growth: frame pacing, RPC cost, follow latency, server CPU |
| `live-fixture.cjs`, `live-proc-tree.ps1` | Deterministic growable fixture / process tree with CPU seconds |
| `live-search-bench.cjs` | Live search during growth: search wall clock, `search.extend` cost, match convergence, filtered view pacing and follow lag |
| `live-drag-probe.cjs` | Splitter drag on a big log: blank rows and bands, gutter mismatch, drag round trips |

## Live growth benchmark

`live-growth-bench.cjs` opens a large log, scrolls it hard, then appends to it at a
fixed rate while following the tail. It reports frame intervals, long tasks,
presented-frame checks, per-method RPC counts and latency, engine and screen follow
lag, and process CPU/memory.

```powershell
$env:NODE_PATH = "D:\workspace\klogg\src\shell\web\node_modules"
node tests\e2e\live-growth-bench.cjs
```

The fixture (`out/testdata/live-bench-<MB>mb.log`) is generated on first use and is
deterministic, so two runs compare the same bytes.

| Variable | Default | Meaning |
|----------|---------|---------|
| `KLOGG_BENCH_BASELINE_MB` | 800 | Baseline size; also names the fixture |
| `KLOGG_BENCH_GROWTH_SECONDS` / `KLOGG_BENCH_GROWTH_BYTES` | 300 / 128 MiB | Append rate |
| `KLOGG_BENCH_SCROLL_SECONDS` | 10 | Length of the CDP wheel burst |
| `KLOGG_ELECTRON_BIN` | packaged app | Point at the dev Electron to measure `out/web` |
| `KLOGG_BENCH_ASSERT` | unset | `1` turns the invariants below into a non-zero exit |
| `KLOGG_BENCH_MAX_FOLLOW_P95_MS` / `KLOGG_BENCH_MAX_SERVER_CPU` | unset | Optional thresholds |

Assert mode fails on any `file.reload` during growth, follow turned off during the run,
blank frames or gutter/row mismatches in the scroll and growth phases, frames over
20 ms in the per-frame scroll burst, and the optional thresholds.

Reports land in `out/tmp/live-bench/` (`report.json` and `report-raw.json`).

## Live search benchmark

`live-search-bench.cjs` opens a large log, runs a search, scrolls the filtered
projection to the middle and to the end, then appends to the file at a fixed rate
while following the tail. It reports the initial search wall clock, the
`search.extend` count and latency during growth, match convergence against a
ground truth counted from the fixture, filtered view frame pacing, the spans where
the projection dropped to zero rows, filtered follow lag, and process CPU.

```powershell
$env:NODE_PATH = "D:\workspace\klogg\src\shell\web\node_modules"
node tests\e2e\live-search-bench.cjs
```

| Variable | Default | Meaning |
|----------|---------|---------|
| `KLOGG_BENCH_PATTERN` | `ERROR` | Pattern to search; the ground truth counts it as a case-insensitive regex, like the app |
| `KLOGG_BENCH_BASELINE_MB` | 800 | Baseline size; also names the fixture |
| `KLOGG_BENCH_GROWTH_SECONDS` / `KLOGG_BENCH_GROWTH_BYTES` | 300 / 128 MiB | Append rate |
| `KLOGG_BENCH_OUT` / `KLOGG_BENCH_RAW` | `out/tmp/live-search-bench/` | Report paths |
| `KLOGG_ELECTRON_BIN` | packaged app | Point at the dev Electron to measure `out/web` |
| `KLOGG_BENCH_ASSERT` | unset | `1` turns the invariants below into a non-zero exit |

The fixture is reused across runs: the tail a previous run appended is cut back to
the recorded baseline size, so every run searches the same bytes.

Assert mode fails on any `file.reload` or `search.run` during growth, follow turned
off during the run, blank rows in the filtered view, a projection that emptied
during growth, a filtered `scrollHeight` above the 8M px cap, and a final match
count that differs from the ground truth.

## Splitter drag benchmark

`live-drag-probe.cjs` opens a large log, binds a live search and drags the pane
splitter in four shapes (alternating jumps, slow drag, fast wiggle, one jump and
then hold). Per animation frame it records blank rows in the main viewport, blank
bands in the filtered pane, gutter/grid mismatches, frame intervals and the API
calls the drag costs.

```powershell
$env:NODE_PATH = "D:\workspace\klogg\src\shell\web\node_modules"
node tests\e2e\live-drag-probe.cjs
```

| Variable | Default | Meaning |
|----------|---------|---------|
| `KLOGG_BENCH_BASELINE_MB` | 800 | Baseline size; also names the fixture |
| `KLOGG_DRAG_PATTERN` | `ERROR` | Pattern bound before the drag |
| `KLOGG_DRAG_OUT` / `KLOGG_DRAG_RAW` | `out/tmp/drag-probe/` | Report and per-frame samples |
| `KLOGG_ELECTRON_BIN` | packaged app | Point at the dev Electron to measure `out/web` |

The probe never appends to the fixture, so it needs no tail cut back.