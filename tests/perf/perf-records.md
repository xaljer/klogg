# Klogg 性能记录

由 `tests/perf/run-perf.cmd` 追加，不要手改列。指标定义见各用例在
`tests/perf/cases.mjs` 里的 `fields`；完整报告在 `out/tmp/perf/<run>/`。

Qt 侧的 `frames`/`ticks` 是 16 ms 定时器间隔加主视图 paint 事件，不是浏览器
的合成帧，两边不能直接等价比较。

## 运行索引

| run | date | commit | branch | machine | os | cpu | fixture | params | note |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 20261207-005055 | 2026-12-07 00:50 | 58c0a369+dirty | master | hh | Windows_NT 10.0.26300 | 12th Gen Intel(R) Core(TM) i7-12700H x20 | 800MB seed=20261206 | suites=core+electron+qt pattern=ERROR growth=128MB/300s drag=20 window=1440x900 app=dev | 首批基线（含拖拽空白修复）；qt 行作废：概览全量拉取饿死搜索，已单独重测 |
| 20261207-100323 | 2026-12-07 10:03 | 58c0a369+dirty | master | hh | Windows_NT 10.0.26300 | 12th Gen Intel(R) Core(TM) i7-12700H x20 | n/a | suites=core | core 重测：补齐 quickfind 扫描指标 |
| 20261207-100355 | 2026-12-07 10:03 | 58c0a369+dirty | master | hh | Windows_NT 10.0.26300 | 12th Gen Intel(R) Core(TM) i7-12700H x20 | 800MB seed=20261206 | suites=qt pattern=ERROR growth=128MB/300s drag=20 window=1440x900 | Qt：关闭概览，搜索卡住时重试一次 |

## core/engine_bench

| run | index ms | index MB/s | search ms | search MB/s | matches | getLines lines/s | getLines api lines/s | getLines api batch lines/s |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 20261207-005055 | 201 | 497.55 | 200 | 500.04 | 112720 | 1451080 | 1359980 | 2846350 |
| 20261207-100323 | 200 | 500.04 | 200 | 500.04 | 112720 | 1697590 | 1348270 | 2668450 |

## core/ansi_parser_bench

| run | none ns/line | plain strip ns/line | plain render ns/line | simple strip ns/line | simple render ns/line | full strip ns/line | full render ns/line | full render us/frame |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 20261207-005055 | 42.8 | 47.8 | 49.9 | 288.3 | 325.8 | 550 | 593.8 | 59.4 |
| 20261207-100323 | 39.4 | 45.3 | 46.9 | 285.6 | 319.3 | 513.5 | 571.2 | 57.1 |

## core/quickfind_bench

| run | fwd regex ns/line | fwd ansi ns/line | back regex ns/call | back plain ns/call | hl all us/frame | hl none us/frame | scan legacy ns/line | scan native ns/line | scan api ns/line | sentinel ok |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 20261207-005055 | 188.7 | 350.5 | 1961059.5 | 17 | 43.54 | 24.15 | n/a | n/a | n/a | n/a |
| 20261207-100323 | 177.5 | 338.6 | 1880408.6 | 13.3 | 42.26 | 22.13 | 44241.5 | 769.9 | 868.1 | 1 |

## electron/live-growth

| run | index ms | screen lag p50 ms | screen lag p95 ms | engine lag p50 ms | engine lag p95 ms | growth fps | growth >50ms | growth max ms | blank frames | file.reload | reindex | server cpu cores |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 20261207-005055 | 2038 | 609.6 | 1264.9 | 855 | 1618 | 60 | 0 | 49.8 | 0 | 0 | 270 | 0.64 |

## electron/live-search

| run | search ms | matches | expected | search.extend | search.run | file.reload | empty spans | match lag p95 ms | filtered lag p95 ms | growth fps | growth >50ms | server cpu cores |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 20261207-005055 | 850 | 228197 | 228197 | 274 | 0 | 0 | 0 | 2151 | 1621 | 60 | 0 | 0.66 |

## electron/live-drag

| run | A blank frames | A blank max ms | A gutter mismatch | A max frame ms | B blank frames | B gutter mismatch | B max frame ms | C blank frames | C gutter mismatch | C max frame ms | D blank frames | D blank max ms | D gutter mismatch | D max frame ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 20261207-005055 | 2 | 17 | 2 | 17.1 | 0 | 7 | 17.3 | 1 | 1 | 16.9 | 0 | 0 | 0 | 17 |

## qt/qt-scenario

| run | load ms | search ms | search attempts | matches | drag tick fps | drag >20ms | engine lag p50 ms | engine lag p95 ms | growth tick fps | growth >50ms | growth max ms | reindex | cpu s | peak ws MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 20261207-100355 | 1183 | 14195 | 1 | 196731 | 62.4 | 3 | 502 | 1257 | 62.5 | 0 | 31 | 345 | 387.07 | 230.1 |
