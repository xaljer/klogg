// Case registry of the perf runner: what each case runs, which metrics it
// records and where they come from. `fields` is [key, source, label]; `source`
// is a `metric,value,unit` name for the bench binaries and a dotted path for the
// JSON reports. The labels are the record table columns, so changing them means
// editing tests/perf/perf-records.md by hand.
import fs from 'node:fs';
import path from 'node:path';

const METRIC_LINE = /^([a-z0-9_]+),([-+0-9.eE]+),([^,]+)$/;

export function parseMetricLines(text) {
  const metrics = {};
  for (const line of text.split(/\r?\n/)) {
    const match = METRIC_LINE.exec(line.trim());
    if (match) {
      metrics[match[1]] = Number(match[2]);
    }
  }
  return metrics;
}

function pick(data, source) {
  return source.split('.').reduce((acc, key) => (acc == null ? acc : acc[key]), data);
}

export function extract(caseDef, data) {
  const values = {};
  for (const [key, source] of caseDef.fields) {
    const value = caseDef.kind === 'report' ? pick(data, source) : data[source];
    values[key] = value === undefined ? null : value;
  }
  return values;
}

export function columns(caseDef) {
  return ['run', ...caseDef.fields.map(([, , label]) => label)];
}

export const CASES = [
  {
    id: 'engine_bench',
    suite: 'core',
    kind: 'metrics',
    title: 'Engine: index / search / getLines on a generated 100 MB log',
    fields: [
      ['indexMs', 'index_time', 'index ms'],
      ['indexMbPerSec', 'index_throughput', 'index MB/s'],
      ['searchMs', 'search_time', 'search ms'],
      ['searchMbPerSec', 'search_throughput', 'search MB/s'],
      ['searchMatches', 'search_matches', 'matches'],
      ['getLinesPerSec', 'getlines_throughput', 'getLines lines/s'],
      ['getLinesApiPerSec', 'getlines_api_throughput', 'getLines api lines/s'],
      ['getLinesApiBatchPerSec', 'getlines_api_batch_throughput', 'getLines api batch lines/s'],
    ],
    async run(ctx) {
      return { data: await ctx.runBench('klogg_engine_bench') };
    },
  },
  {
    id: 'ansi_parser_bench',
    suite: 'core',
    kind: 'metrics',
    title: 'ANSI parser: per-line cost by scenario',
    fields: [
      ['noneFastPath', 'none_fast_path_ns_per_line', 'none ns/line'],
      ['plainStrip', 'plain_strip_ns_per_line', 'plain strip ns/line'],
      ['plainRender', 'plain_render_ns_per_line', 'plain render ns/line'],
      ['simpleStrip', 'simple_strip_ns_per_line', 'simple strip ns/line'],
      ['simpleRender', 'simple_render_ns_per_line', 'simple render ns/line'],
      ['fullStrip', 'full_strip_ns_per_line', 'full strip ns/line'],
      ['fullRender', 'full_render_ns_per_line', 'full render ns/line'],
      ['fullRenderFrameUs', 'full_render_frame_us', 'full render us/frame'],
    ],
    async run(ctx) {
      return { data: await ctx.runBench('ansi_parser_bench') };
    },
  },
  {
    id: 'quickfind_bench',
    suite: 'core',
    kind: 'metrics',
    title: 'QuickFind: scans, highlight recompute and data-source channels',
    fields: [
      ['forwardRegex', 'forward_scan_regex_ns_per_line', 'fwd regex ns/line'],
      ['forwardAnsi', 'forward_scan_ansi_ns_per_line', 'fwd ansi ns/line'],
      ['backwardRegex', 'backward_regex_ns_per_call', 'back regex ns/call'],
      ['backwardPlain', 'backward_plain_ns_per_call', 'back plain ns/call'],
      ['highlightAll', 'highlight_all_us_per_frame', 'hl all us/frame'],
      ['highlightNone', 'highlight_none_us_per_frame', 'hl none us/frame'],
      ['scanLegacy', 'full_scan_legacy_ns_per_line', 'scan legacy ns/line'],
      ['scanNative', 'full_scan_native_ns_per_line', 'scan native ns/line'],
      ['scanApi', 'full_scan_api_ns_per_line', 'scan api ns/line'],
      ['sentinelAgree', 'sentinel_agree', 'sentinel ok'],
    ],
    async run(ctx) {
      return { data: await ctx.runBench('quickfind_bench') };
    },
  },
  {
    id: 'live-growth',
    suite: 'electron',
    kind: 'report',
    usesFixture: true,
    timeoutMs: (ctx) => (ctx.scenario.growth.seconds + 600) * 1000,
    title: 'Electron: scroll, then follow a growing file',
    fields: [
      ['indexMs', 'open.indexMs', 'index ms'],
      ['screenLagP50', 'follow.screenLagMs.p50', 'screen lag p50 ms'],
      ['screenLagP95', 'follow.screenLagMs.p95', 'screen lag p95 ms'],
      ['engineLagP50', 'follow.engineLagMs.p50', 'engine lag p50 ms'],
      ['engineLagP95', 'follow.engineLagMs.p95', 'engine lag p95 ms'],
      ['growthFps', 'phases.growth.frames.fps', 'growth fps'],
      ['growthOver50', 'phases.growth.frames.over50ms', 'growth >50ms'],
      ['growthMaxMs', 'phases.growth.frames.intervalMax', 'growth max ms'],
      ['blankFrames', 'phases.growth.presented.blankFrames', 'blank frames'],
      ['reloadCount', 'follow.reloadCount', 'file.reload'],
      ['reindexCount', 'proc.reindexCount', 'reindex'],
      ['serverCpuCores', 'proc.serverCpuPerSec', 'server cpu cores'],
    ],
    async run(ctx) {
      const reportPath = path.join(ctx.outDir, 'live-growth.json');
      await ctx.runNodeBench('live-growth-bench.cjs', {
        KLOGG_BENCH_BASELINE_MB: String(ctx.scenario.fixture.baselineMb),
        KLOGG_BENCH_GROWTH_SECONDS: String(ctx.scenario.growth.seconds),
        KLOGG_BENCH_GROWTH_BYTES: String(ctx.scenario.growth.bytes),
        KLOGG_BENCH_SCROLL_SECONDS: String(ctx.scenario.scroll.seconds),
        KLOGG_BENCH_OUT: reportPath,
        KLOGG_BENCH_RAW: path.join(ctx.outDir, 'live-growth-raw.json'),
      });
      return { data: JSON.parse(fs.readFileSync(reportPath, 'utf8')) };
    },
  },
  {
    id: 'live-search',
    suite: 'electron',
    kind: 'report',
    usesFixture: true,
    timeoutMs: (ctx) => (ctx.scenario.growth.seconds + 600) * 1000,
    title: 'Electron: live search while the file grows',
    fields: [
      ['searchMs', 'search.wallMs', 'search ms'],
      ['finalMatches', 'growth.finalSearchTotal', 'matches'],
      ['expectedMatches', 'growth.expectedFinalTotal', 'expected'],
      ['extendCount', 'growth.extendCount', 'search.extend'],
      ['searchRunCount', 'growth.searchRunCount', 'search.run'],
      ['reloadCount', 'growth.reloadCount', 'file.reload'],
      ['emptySpans', 'growth.emptySpans.count', 'empty spans'],
      ['matchLagP95', 'growth.matchLagMs.p95', 'match lag p95 ms'],
      ['filteredLagP95', 'growth.filteredLagMs.p95', 'filtered lag p95 ms'],
      ['growthFps', 'phases.growth.frames.fps', 'growth fps'],
      ['growthOver50', 'phases.growth.frames.over50ms', 'growth >50ms'],
      ['serverCpuCores', 'proc.serverCpuPerSec', 'server cpu cores'],
    ],
    async run(ctx) {
      const reportPath = path.join(ctx.outDir, 'live-search.json');
      await ctx.runNodeBench('live-search-bench.cjs', {
        KLOGG_BENCH_BASELINE_MB: String(ctx.scenario.fixture.baselineMb),
        KLOGG_BENCH_PATTERN: ctx.scenario.pattern,
        KLOGG_BENCH_GROWTH_SECONDS: String(ctx.scenario.growth.seconds),
        KLOGG_BENCH_GROWTH_BYTES: String(ctx.scenario.growth.bytes),
        KLOGG_BENCH_OUT: reportPath,
        KLOGG_BENCH_RAW: path.join(ctx.outDir, 'live-search-raw.json'),
      });
      return { data: JSON.parse(fs.readFileSync(reportPath, 'utf8')) };
    },
  },
  {
    id: 'live-drag',
    suite: 'electron',
    kind: 'report',
    usesFixture: true,
    timeoutMs: () => 900000,
    title: 'Electron: splitter drag with a live search bound',
    fields: [
      ['dragABlankFrames', 'phases.dragA.blankRowFrames', 'A blank frames'],
      ['dragABlankMaxMs', 'phases.dragA.blankRuns.maxMs', 'A blank max ms'],
      ['dragAGutter', 'phases.dragA.gutterMismatch', 'A gutter mismatch'],
      ['dragAMaxMs', 'phases.dragA.intervalMax', 'A max frame ms'],
      ['dragBBlankFrames', 'phases.dragB.blankRowFrames', 'B blank frames'],
      ['dragBGutter', 'phases.dragB.gutterMismatch', 'B gutter mismatch'],
      ['dragBMaxMs', 'phases.dragB.intervalMax', 'B max frame ms'],
      ['dragCBlankFrames', 'phases.dragC.blankRowFrames', 'C blank frames'],
      ['dragCGutter', 'phases.dragC.gutterMismatch', 'C gutter mismatch'],
      ['dragCMaxMs', 'phases.dragC.intervalMax', 'C max frame ms'],
      ['dragDBlankFrames', 'phases.dragD.blankRowFrames', 'D blank frames'],
      ['dragDBlankMaxMs', 'phases.dragD.blankRuns.maxMs', 'D blank max ms'],
      ['dragDGutter', 'phases.dragD.gutterMismatch', 'D gutter mismatch'],
      ['dragDMaxMs', 'phases.dragD.intervalMax', 'D max frame ms'],
    ],
    async run(ctx) {
      const reportPath = path.join(ctx.outDir, 'live-drag.json');
      await ctx.runNodeBench('live-drag-probe.cjs', {
        KLOGG_BENCH_BASELINE_MB: String(ctx.scenario.fixture.baselineMb),
        KLOGG_DRAG_PATTERN: ctx.scenario.pattern,
        KLOGG_DRAG_OUT: reportPath,
        KLOGG_DRAG_RAW: path.join(ctx.outDir, 'live-drag-raw.json'),
      });
      return { data: JSON.parse(fs.readFileSync(reportPath, 'utf8')) };
    },
  },
  {
    id: 'qt-scenario',
    suite: 'qt',
    kind: 'report',
    usesFixture: true,
    timeoutMs: (ctx) => (ctx.scenario.growth.seconds + 900) * 1000,
    title: 'Qt: load, search, drag and growth on the shared fixture',
    fields: [
      ['loadMs', 'open.wallMs', 'load ms'],
      ['searchMs', 'search.wallMs', 'search ms'],
      ['searchAttempts', 'search.attempts', 'search attempts'],
      ['matches', 'search.matches', 'matches'],
      ['dragFps', 'drag.ticks.fps', 'drag tick fps'],
      ['dragOver20', 'drag.ticks.over20ms', 'drag >20ms'],
      ['engineLagP50', 'growth.engineLagMs.p50', 'engine lag p50 ms'],
      ['engineLagP95', 'growth.engineLagMs.p95', 'engine lag p95 ms'],
      ['growthFps', 'growth.ticks.fps', 'growth tick fps'],
      ['growthOver50', 'growth.ticks.over50ms', 'growth >50ms'],
      ['growthMaxMs', 'growth.ticks.intervalMax', 'growth max ms'],
      ['reindexCount', 'growth.reindexCount', 'reindex'],
      ['procCpuSec', 'proc.cpuSec', 'cpu s'],
      ['procPeakWsMb', 'proc.peakWsMb', 'peak ws MB'],
    ],
    async run(ctx) {
      const reportPath = path.join(ctx.outDir, 'qt-scenario.json');
      const { report, proc } = await ctx.runQt('[perf_compare]', {
        KLOGG_PERF_COMPARE_FILE: ctx.fixtureGeneric,
        KLOGG_PERF_COMPARE_PATTERN: ctx.scenario.pattern,
        KLOGG_PERF_COMPARE_GROWTH_BYTES: String(ctx.scenario.growth.bytes),
        KLOGG_PERF_COMPARE_GROWTH_SECONDS: String(ctx.scenario.growth.seconds),
        KLOGG_PERF_COMPARE_GROWTH_PAYLOAD: ctx.growthPayload,
        KLOGG_PERF_COMPARE_DRAG_STEPS: String(ctx.scenario.drag.steps),
        KLOGG_PERF_COMPARE_WINDOW: ctx.scenario.window.width + 'x' + ctx.scenario.window.height,
        KLOGG_PERF_COMPARE_REPORT: reportPath,
      });
      return { data: { ...report, proc } };
    },
  },
];

export function caseById(id) {
  return CASES.find((entry) => entry.id === id);
}
