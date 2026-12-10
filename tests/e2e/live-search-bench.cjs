'use strict';
// Live search benchmark: opens a large log, runs a search, scrolls the filtered
// projection, then appends to the file at a fixed rate while following the tail.
// It reports the initial search wall clock, the search.extend cost during growth,
// match convergence, filtered view frame pacing and follow lag, and process CPU.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { StringDecoder } = require('node:string_decoder');

const repoRoot = path.resolve(__dirname, '..', '..');

function loadPlaywright() {
  try {
    return require('playwright');
  } catch (error) {
    return require(path.join(repoRoot, 'src', 'shell', 'web', 'node_modules', 'playwright'));
  }
}
const { _electron: electron } = loadPlaywright();
const { GROWTH_SEED, makeLineFactory, writeFixture } = require('./live-fixture.cjs');

process.on('unhandledRejection', (reason) => {
  console.log('unhandledRejection: ' + (reason && reason.stack ? reason.stack : String(reason)));
});

const sizeMb = Number(process.env.KLOGG_BENCH_BASELINE_MB || 800);
const pattern = process.env.KLOGG_BENCH_PATTERN || 'ERROR';
const testDataRoot = path.join(repoRoot, 'out', 'testdata');
const tmpRoot = path.join(repoRoot, 'out', 'tmp', 'live-search-bench');
const logFile =
  process.env.KLOGG_BENCH_FILE || path.join(testDataRoot, 'live-bench-' + sizeMb + 'mb.log');
const metaFile =
  process.env.KLOGG_BENCH_META || path.join(testDataRoot, 'live-bench-' + sizeMb + 'mb.json');
const outFile = process.env.KLOGG_BENCH_OUT || path.join(tmpRoot, 'report.json');
const rawFile = process.env.KLOGG_BENCH_RAW || path.join(tmpRoot, 'report-raw.json');
const userData = path.join(tmpRoot, 'userdata');
const tempDir = path.join(repoRoot, 'out', 'tmp');
const appExe =
  process.env.KLOGG_ELECTRON_BIN ||
  path.join(repoRoot, 'out', 'release', 'electron', 'win-unpacked', 'klogg.exe');
const devMode = appExe.includes(path.join('src', 'shell', 'electron'));
const growthSeconds = Number(process.env.KLOGG_BENCH_GROWTH_SECONDS || 300);
const growthBytes = Number(process.env.KLOGG_BENCH_GROWTH_BYTES || 128 * 1024 * 1024);
const assertMode = process.env.KLOGG_BENCH_ASSERT === '1';
// The app runs the pattern as a case-insensitive regex, so the ground truth
// counted here uses the same semantics.
const matchRe = new RegExp(pattern, 'i');

function pct(values, p) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[index].toFixed(2));
}

function maxOf(values) {
  if (!values.length) return null;
  return Number(Math.max.apply(null, values).toFixed(2));
}

function procTree(rootPid) {
  try {
    const output = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        path.join(__dirname, 'live-proc-tree.ps1'),
        '-RootPid',
        String(rootPid),
      ],
      { encoding: 'utf8', timeout: 30000 },
    );
    const parsed = JSON.parse(output);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch (error) {
    return [{ error: String(error && error.message ? error.message : error) }];
  }
}

// Only samples taken at or after the append are eligible, so a target that was
// already on screen cannot produce a negative lag.
function firstTimeAtLeastFrom(series, pick, target, fromT) {
  for (let i = 0; i < series.length; i += 1) {
    if (series[i].t < fromT) continue;
    const value = pick(series[i]);
    if (value !== null && value !== undefined && value >= target) return series[i].t;
  }
  return null;
}

function summarizeFrames(frames) {
  const intervals = [];
  for (let i = 1; i < frames.length; i += 1) {
    intervals.push(frames[i].t - frames[i - 1].t);
  }
  const span = frames.length > 1 ? frames[frames.length - 1].t - frames[0].t : 0;
  return {
    frames: frames.length,
    fps: span > 0 ? Number((((frames.length - 1) * 1000) / span).toFixed(1)) : 0,
    intervalP50: pct(intervals, 50),
    intervalP95: pct(intervals, 95),
    intervalP99: pct(intervals, 99),
    intervalMax: maxOf(intervals),
    over20ms: intervals.filter((v) => v > 20).length,
    over34ms: intervals.filter((v) => v > 34).length,
    over50ms: intervals.filter((v) => v > 50).length,
  };
}

function summarizeFiltered(samples) {
  const heights = samples.map((s) => s.scrollHeight).filter((v) => v !== null);
  const rowCounts = samples.map((s) => s.filteredRows);
  return {
    samples: samples.length,
    blankRowSamples: samples.filter((s) => s.filteredEmpty > 0).length,
    emptyRowTotal: samples.reduce((sum, s) => sum + s.filteredEmpty, 0),
    rowsMin: rowCounts.length ? Math.min.apply(null, rowCounts) : null,
    rowsMax: rowCounts.length ? Math.max.apply(null, rowCounts) : null,
    maxScrollHeight: maxOf(heights),
  };
}

function ensureFixture() {
  if (fs.existsSync(logFile) && fs.existsSync(metaFile)) {
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    const size = fs.statSync(logFile).size;
    if (size === meta.bytes) return meta;
    // A previous run appended to the fixture. The baseline prefix is
    // deterministic, so cutting the tail back restores the same bytes.
    if (size > meta.bytes) {
      fs.truncateSync(logFile, meta.bytes);
      return meta;
    }
  }
  console.log('generating fixture ' + logFile + ' (' + sizeMb + ' MB)');
  writeFixture({ targetBytes: sizeMb * 1024 * 1024, outPath: logFile, metaPath: metaFile });
  return JSON.parse(fs.readFileSync(metaFile, 'utf8'));
}

function countMatchingLines(filePath) {
  const fd = fs.openSync(filePath, 'r');
  const CHUNK = 8 * 1024 * 1024;
  const buffer = Buffer.alloc(CHUNK);
  const decoder = new StringDecoder('utf8');
  let carry = '';
  let matches = 0;
  let lines = 0;
  for (;;) {
    const read = fs.readSync(fd, buffer, 0, CHUNK, null);
    if (read === 0) break;
    const parts = (carry + decoder.write(buffer.subarray(0, read))).split('\n');
    carry = parts.pop();
    for (const line of parts) {
      lines += 1;
      if (matchRe.test(line)) matches += 1;
    }
  }
  const tail = carry + decoder.end();
  if (tail.length > 0) {
    lines += 1;
    if (matchRe.test(tail)) matches += 1;
  }
  fs.closeSync(fd);
  return { matches, lines };
}

(async () => {
  const baseline = ensureFixture();
  const groundTruth = countMatchingLines(logFile);
  const baselineMatches = groundTruth.matches;
  console.log(
    'baseline: ' + baseline.bytes + ' bytes, ' + baseline.lines + ' lines, ' + baselineMatches + ' matching',
  );
  fs.mkdirSync(tmpRoot, { recursive: true });
  fs.rmSync(userData, { recursive: true, force: true });
  fs.mkdirSync(userData, { recursive: true });

  const env = Object.assign({}, process.env, {
    KLOGG_DESKTOP_USER_DATA: userData,
    TEMP: tempDir,
    TMP: tempDir,
    ELECTRON_DISABLE_SANDBOX: '1',
  });
  const launchArgs = devMode ? ['--no-sandbox', '.', logFile] : ['--no-sandbox', logFile];

  const launchedAt = Date.now();
  const app = await electron.launch({
    executablePath: appExe,
    args: launchArgs,
    cwd: devMode ? path.join(repoRoot, 'src', 'shell', 'electron') : repoRoot,
    env,
    timeout: 120000,
  });
  const page = await app.firstWindow({ timeout: 120000 });
  const windowAt = Date.now();
  const rootPid = await app.evaluate(() => process.pid);

  await app.evaluate(({ BrowserWindow }) => {
    const b = BrowserWindow.getAllWindows()[0];
    b.setBounds({ x: 40, y: 40, width: 1440, height: 900 });
  });

  let currentPhase = 'boot';
  const requests = [];
  const pending = new Map();
  page.on('request', (req) => {
    const match = req.url().match(/\/api\/([^?]+)$/);
    if (!match) return;
    const entry = { method: match[1], phase: currentPhase, start: Date.now(), end: null, ms: null };
    pending.set(req, entry);
    requests.push(entry);
  });
  page.on('requestfinished', (req) => {
    const entry = pending.get(req);
    if (!entry) return;
    pending.delete(req);
    entry.end = Date.now();
    entry.ms = entry.end - entry.start;
  });
  page.on('requestfailed', (req) => {
    const entry = pending.get(req);
    if (!entry) return;
    pending.delete(req);
    entry.end = Date.now();
    entry.ms = entry.end - entry.start;
    entry.failed = true;
  });

  await page.evaluate(() => {
    const P = {
      active: true,
      phase: 'boot',
      frames: [],
      longTasks: [],
      samples: [],
      emptySpans: [],
      emptyStart: null,
      pending: false,
    };
    window.__probe = P;
    let counter = 0;
    function collect() {
      P.pending = false;
      if (!P.active) return;
      const rows = document.querySelectorAll('.pane-slot.active .filtered-row');
      let filteredEmpty = 0;
      let firstLine = -1;
      let lastLine = -1;
      for (let i = 0; i < rows.length; i += 1) {
        const text = rows[i].textContent || '';
        if (text.trim() === '') filteredEmpty += 1;
        if (i === 0) firstLine = Number.parseInt(rows[i].dataset.line || '-1', 10);
        lastLine = Number.parseInt(rows[i].dataset.line || '-1', 10);
      }
      const scroll = document.querySelector('.pane-slot.active .filtered-scroll');
      const gutter = document.querySelector('.pane-slot.active .gutter');
      // A projection that drops to zero rows while a search is live is a visible
      // flash, so the span is timed instead of only counted.
      if (rows.length === 0) {
        if (P.emptyStart === null) P.emptyStart = performance.now();
      } else if (P.emptyStart !== null) {
        const end = performance.now();
        P.emptySpans.push({ phase: P.phase, start: P.emptyStart, end, ms: end - P.emptyStart });
        P.emptyStart = null;
      }
      P.samples.push({
        t: performance.now(),
        phase: P.phase,
        filteredRows: rows.length,
        filteredEmptyState: !!document.querySelector('.pane-slot.active .filtered-empty'),
        filteredEmpty,
        firstLine,
        lastLine,
        scrollHeight: scroll ? scroll.scrollHeight : null,
        scrollTop: scroll ? scroll.scrollTop : null,
        mainLastGutter:
          gutter && gutter.children.length
            ? gutter.children[gutter.children.length - 1].textContent || ''
            : '',
      });
    }
    function tick(time) {
      if (!P.active) return;
      P.frames.push({ t: time, phase: P.phase });
      counter += 1;
      if (counter % 6 === 0 && !P.pending) {
        P.pending = true;
        setTimeout(collect, 0);
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          P.longTasks.push({ t: entry.startTime, dur: entry.duration, phase: P.phase });
        }
      }).observe({ entryTypes: ['longtask'] });
    } catch (error) {
      P.longTaskError = String(error);
    }
  });

  const pageOffset = Date.now() - (await page.evaluate(() => performance.now()));

  const origin = new URL(page.url()).origin;
  async function apiCall(method, params) {
    const response = await fetch(origin + '/api/' + method, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params || {}),
    });
    return response.json();
  }

  await page.locator('.file-tab-title').first().waitFor({ timeout: 120000 });
  const tabAt = Date.now();
  await page.locator('.pane-slot.active .terminal-host').waitFor({ state: 'visible', timeout: 120000 });
  const hostAt = Date.now();

  let fileId = null;
  try {
    const listed = await apiCall('file.list', {});
    const files = listed && listed.value && listed.value.files ? listed.value.files : [];
    if (files.length > 0) {
      fileId = files[0].fileId !== undefined ? files[0].fileId : files[0].id;
    }
  } catch (error) {
    console.log('file.list failed: ' + String(error && error.message ? error.message : error));
  }

  const indexStarted = Date.now();
  let lastTotal = -1;
  let stable = 0;
  for (;;) {
    const state = await page.evaluate(() => {
      const row = document.querySelector('.pane-slot.active .terminal-host .xterm-rows > div');
      return {
        indexing: !!document.querySelector('.stop-loading'),
        firstRowLength: row ? (row.textContent || '').trim().length : -1,
      };
    });
    let total = null;
    if (fileId !== null) {
      try {
        const stat = await apiCall('file.stat', { fileId });
        if (stat && stat.value && typeof stat.value.totalLines === 'number') {
          total = stat.value.totalLines;
        }
      } catch (error) {
        total = null;
      }
    }
    if (total !== null) lastTotal = total;
    if (!state.indexing && state.firstRowLength > 0 && total !== null && total === lastTotal) {
      stable += 1;
    } else {
      stable = 0;
    }
    if (stable >= 3) break;
    if (Date.now() - indexStarted > 600000) break;
    await page.waitForTimeout(1000);
  }
  const indexDoneAt = Date.now();

  const chip = page.locator('.pane-slot.active .chip-toggle:not(.live-toggle)');
  if ((await chip.count()) > 0 && (await chip.evaluate((el) => el.classList.contains('active')))) {
    await chip.click();
  }

  currentPhase = 'search';
  await page.evaluate(() => {
    window.__probe.phase = 'search';
  });
  const searchInput = page.locator('.pane-slot.active .search-input');
  await searchInput.fill(pattern);
  const searchStarted = Date.now();
  await searchInput.press('Enter');
  let searchDoneAt = null;
  let searchTotalAfter = null;
  let searchRowsAfter = null;
  for (;;) {
    const st = await page.evaluate(() => {
      const s = window.__klogg ? window.__klogg.state : {};
      return {
        running: !!s.searchRunning,
        total: s.searchTotal === undefined ? 0 : s.searchTotal,
        rows: document.querySelectorAll('.pane-slot.active .filtered-row').length,
      };
    });
    if (!st.running && st.total > 0 && st.rows > 0) {
      searchDoneAt = Date.now();
      searchTotalAfter = st.total;
      searchRowsAfter = st.rows;
      break;
    }
    if (Date.now() - searchStarted > 900000) break;
    await page.waitForTimeout(200);
  }
  const searchWallMs = searchDoneAt === null ? null : searchDoneAt - searchStarted;

  currentPhase = 'filteredScroll';
  await page.evaluate(() => {
    window.__probe.phase = 'filteredScroll';
  });
  const scrollInfo = await page.evaluate(async () => {
    const scroll = document.querySelector('.pane-slot.active .filtered-scroll');
    if (!scroll) return null;
    const out = { scrollHeight: scroll.scrollHeight, stops: [] };
    for (const fraction of [0.5, 1]) {
      scroll.scrollTop = Math.round(scroll.scrollHeight * fraction);
      scroll.dispatchEvent(new Event('scroll'));
      await new Promise((resolve) => setTimeout(resolve, 700));
      const rows = document.querySelectorAll('.pane-slot.active .filtered-row');
      out.stops.push({
        fraction,
        scrollTop: scroll.scrollTop,
        rows: rows.length,
        firstLine: rows.length ? Number.parseInt(rows[0].dataset.line || '-1', 10) : -1,
        lastLine: rows.length
          ? Number.parseInt(rows[rows.length - 1].dataset.line || '-1', 10)
          : -1,
        empty: Array.from(rows).filter((row) => (row.textContent || '').trim() === '').length,
      });
    }
    return out;
  });

  await page.locator('.follow-toggle[data-action="follow"]').click();
  const followActive = await page
    .locator('.follow-toggle[data-action="follow"]')
    .evaluate((el) => el.classList.contains('active'));
  await page.waitForTimeout(2000);

  currentPhase = 'growth';
  await page.evaluate(() => {
    window.__probe.phase = 'growth';
  });

  const makeLine = makeLineFactory(GROWTH_SEED);
  const fd = fs.openSync(logFile, 'a');
  const ratePerSecond = growthBytes / growthSeconds;
  const milestones = [];
  let appended = 0;
  let appendedLines = 0;
  let appendedMatches = 0;
  let lastMatchLine = -1;
  const appendStart = Date.now();
  const appendTimer = setInterval(() => {
    const elapsed = (Date.now() - appendStart) / 1000;
    const target = Math.min(Math.floor(elapsed * ratePerSecond), growthBytes);
    if (target <= appended) return;
    let buffer = '';
    let bufferBytes = 0;
    while (bufferBytes < target - appended) {
      const lineNumber = baseline.lines + appendedLines;
      const line = makeLine(lineNumber);
      if (matchRe.test(line)) {
        appendedMatches += 1;
        lastMatchLine = lineNumber;
      }
      buffer += line;
      bufferBytes += Buffer.byteLength(line);
      appendedLines += 1;
    }
    const bytes = bufferBytes;
    fs.writeSync(fd, buffer);
    appended += bytes;
    milestones.push({
      t: Date.now(),
      bytes: appended,
      lines: appendedLines,
      matches: appendedMatches,
      lastMatchLine,
    });
    if (appended >= growthBytes) clearInterval(appendTimer);
  }, 100);

  const stateSeries = [];
  const procSeries = [];
  const growthLoopStart = Date.now();
  while (Date.now() - growthLoopStart < (growthSeconds + 8) * 1000) {
    const now = Date.now();
    const st = await page.evaluate(() => {
      const s = window.__klogg ? window.__klogg.state : {};
      const rows = document.querySelectorAll('.pane-slot.active .filtered-row');
      return {
        searchRunning: !!s.searchRunning,
        searchTotal: s.searchTotal === undefined ? null : s.searchTotal,
        totalLines: s.totalLines === undefined ? null : s.totalLines,
        follow: !!s.follow,
        busy: !!s.busy,
        rows: rows.length,
        lastLine: rows.length
          ? Number.parseInt(rows[rows.length - 1].dataset.line || '-1', 10)
          : -1,
      };
    });
    stateSeries.push(Object.assign({ t: Date.now() }, st));
    if (procSeries.length === 0 || now - procSeries[procSeries.length - 1].t >= 5000) {
      procSeries.push({ t: now, procs: procTree(rootPid) });
    }
    await page.waitForTimeout(500);
  }
  clearInterval(appendTimer);
  fs.closeSync(fd);

  currentPhase = 'post';
  await page.evaluate(() => {
    window.__probe.phase = 'post';
  });
  await page.waitForTimeout(3000);

  const probe = await page.evaluate(() => {
    const P = window.__probe;
    if (P.emptyStart !== null) {
      const end = performance.now();
      P.emptySpans.push({ phase: P.phase, start: P.emptyStart, end, ms: end - P.emptyStart });
      P.emptyStart = null;
    }
    return {
      frames: P.frames,
      longTasks: P.longTasks,
      samples: P.samples,
      emptySpans: P.emptySpans,
      longTaskError: P.longTaskError || null,
    };
  });

  const followActiveAtEnd = await page
    .locator('.follow-toggle[data-action="follow"]')
    .evaluate((el) => el.classList.contains('active'));
  const finalState = await page.evaluate(() => {
    const s = window.__klogg ? window.__klogg.state : {};
    return {
      searchTotal: s.searchTotal === undefined ? null : s.searchTotal,
      totalLines: s.totalLines === undefined ? null : s.totalLines,
      searchRunning: !!s.searchRunning,
    };
  });

  await app.evaluate(({ app: electronApp }) => electronApp.quit());
  await app.close().catch(() => {});

  const framesByPhase = {};
  const samplesByPhase = {};
  const longByPhase = {};
  for (const frame of probe.frames) {
    (framesByPhase[frame.phase] = framesByPhase[frame.phase] || []).push(frame);
  }
  for (const sample of probe.samples) {
    (samplesByPhase[sample.phase] = samplesByPhase[sample.phase] || []).push(sample);
  }
  for (const task of probe.longTasks) {
    (longByPhase[task.phase] = longByPhase[task.phase] || []).push(task);
  }

  const requestsByPhase = {};
  for (const entry of requests) {
    const bucket = (requestsByPhase[entry.phase] = requestsByPhase[entry.phase] || {});
    const slot = (bucket[entry.method] = bucket[entry.method] || {
      count: 0,
      finished: 0,
      latencies: [],
    });
    slot.count += 1;
    if (entry.ms !== null) {
      slot.finished += 1;
      slot.latencies.push(entry.ms);
    }
  }
  for (const phase of Object.keys(requestsByPhase)) {
    for (const method of Object.keys(requestsByPhase[phase])) {
      const slot = requestsByPhase[phase][method];
      slot.p50 = pct(slot.latencies, 50);
      slot.p95 = pct(slot.latencies, 95);
      slot.max = maxOf(slot.latencies);
      delete slot.latencies;
    }
  }
  function slotFor(phase, method) {
    const bucket = requestsByPhase[phase] || {};
    return bucket[method] || { count: 0, finished: 0, p50: null, p95: null, max: null };
  }

  const filteredSamples = (samplesByPhase.growth || []).map((s) => ({
    t: s.t + pageOffset,
    lastLine: s.lastLine,
  }));
  const filteredLag = [];
  const matchLag = [];
  for (let i = 0; i < milestones.length; i += 20) {
    const milestone = milestones[i];
    if (milestone.lastMatchLine >= 0) {
      const at = firstTimeAtLeastFrom(
        filteredSamples,
        (s) => s.lastLine,
        milestone.lastMatchLine,
        milestone.t,
      );
      if (at !== null) filteredLag.push(at - milestone.t);
    }
    const expectedTotal = baselineMatches + milestone.matches;
    const at2 = firstTimeAtLeastFrom(
      stateSeries,
      (s) => s.searchTotal,
      expectedTotal,
      milestone.t,
    );
    if (at2 !== null) matchLag.push(at2 - milestone.t);
  }

  function procSummary(snapshot) {
    const server = snapshot.procs.find((p) => p.name === 'klogg_server') || {};
    const electrons = snapshot.procs.filter((p) => p.name === 'electron');
    return {
      t: snapshot.t,
      serverCpuSec: server.cpuSec === undefined ? null : server.cpuSec,
      serverWsMb: server.wsMb === undefined ? null : server.wsMb,
      electronCpuSec: Number(electrons.reduce((a, p) => a + (p.cpuSec || 0), 0).toFixed(2)),
      electronWsMb: Number(electrons.reduce((a, p) => a + (p.wsMb || 0), 0).toFixed(1)),
    };
  }
  const procFirst = procSeries.length ? procSummary(procSeries[0]) : null;
  const procLast = procSeries.length ? procSummary(procSeries[procSeries.length - 1]) : null;
  const procSpanSec = procFirst && procLast ? (procLast.t - procFirst.t) / 1000 : null;
  const serverCpuDelta =
    procFirst && procLast && procFirst.serverCpuSec !== null && procLast.serverCpuSec !== null
      ? procLast.serverCpuSec - procFirst.serverCpuSec
      : null;
  const reindexCount = slotFor('growth', 'file.checkChanges').count;
  const extendCount = slotFor('growth', 'search.extend').count;

  const maxScrollHeight = maxOf(
    probe.samples.map((s) => s.scrollHeight).filter((v) => v !== null),
  );
  const growthSpans = (probe.emptySpans || []).filter((s) => s.phase === 'growth');

  const report = {
    meta: {
      app: appExe,
      mode: devMode ? 'dev' : 'packaged',
      logFile,
      baseline,
      pattern,
      matchModel: 'RegExp(pattern, i) per line',
      baselineMatches,
      baselineLinesCounted: groundTruth.lines,
      growthBytes,
      growthSeconds,
      window: '1440x900',
      startedAt: new Date(launchedAt).toISOString(),
      origin,
      fileId,
      longTaskError: probe.longTaskError,
    },
    open: {
      windowMs: windowAt - launchedAt,
      tabMs: tabAt - launchedAt,
      hostMs: hostAt - launchedAt,
      indexMs: indexDoneAt - indexStarted,
      totalLinesAfterIndex: lastTotal,
    },
    search: {
      pattern,
      wallMs: searchWallMs,
      totalAfterSearch: searchTotalAfter,
      rowsAfterSearch: searchRowsAfter,
      expectedTotal: baselineMatches,
      scroll: scrollInfo,
    },
    growth: {
      appendedBytes: appended,
      appendedLines,
      appendedMatches,
      expectedFinalTotal: baselineMatches + appendedMatches,
      finalSearchTotal: finalState.searchTotal,
      finalTotalLines: finalState.totalLines,
      searchStillRunningAtEnd: finalState.searchRunning,
      reloadCount: slotFor('growth', 'file.reload').count,
      searchRunCount: slotFor('growth', 'search.run').count,
      extendCount,
      reindexCount,
      maxScrollHeight,
      emptySpans: {
        count: growthSpans.length,
        maxMs: maxOf(growthSpans.map((s) => s.ms)),
        totalMs: Number(growthSpans.reduce((a, s) => a + s.ms, 0).toFixed(1)),
      },
      matchLagMs: {
        n: matchLag.length,
        p50: pct(matchLag, 50),
        p95: pct(matchLag, 95),
        max: maxOf(matchLag),
      },
      filteredLagMs: {
        n: filteredLag.length,
        p50: pct(filteredLag, 50),
        p95: pct(filteredLag, 95),
        max: maxOf(filteredLag),
      },
    },
    follow: { followActive, followActiveAtEnd },
    proc: {
      snapshots: procSeries.length,
      spanSec: procSpanSec === null ? null : Number(procSpanSec.toFixed(1)),
      first: procFirst,
      last: procLast,
      serverCpuDelta: serverCpuDelta === null ? null : Number(serverCpuDelta.toFixed(2)),
      serverCpuPerSec:
        serverCpuDelta === null || !procSpanSec ? null : Number((serverCpuDelta / procSpanSec).toFixed(3)),
      serverCpuPerExtend:
        serverCpuDelta === null || !extendCount ? null : Number((serverCpuDelta / extendCount).toFixed(3)),
    },
    phases: {},
    requests: requestsByPhase,
  };

  for (const phase of ['boot', 'search', 'filteredScroll', 'growth', 'post']) {
    const frames = framesByPhase[phase] || [];
    const samples = samplesByPhase[phase] || [];
    const tasks = longByPhase[phase] || [];
    const spans = (probe.emptySpans || []).filter((s) => s.phase === phase);
    report.phases[phase] = {
      frames: summarizeFrames(frames),
      presented: summarizeFiltered(samples),
      emptySpans: {
        count: spans.length,
        maxMs: maxOf(spans.map((s) => s.ms)),
        totalMs: Number(spans.reduce((a, s) => a + s.ms, 0).toFixed(1)),
      },
      longTasks: {
        count: tasks.length,
        maxMs: maxOf(tasks.map((t) => t.dur)),
        p95Ms: pct(tasks.map((t) => t.dur), 95),
      },
    };
  }

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
  fs.writeFileSync(
    rawFile,
    JSON.stringify({ frames: probe.frames, samples: probe.samples, longTasks: probe.longTasks, milestones, stateSeries }),
  );

  console.log('=== live-search-bench ===');
  console.log('app: ' + report.meta.app + ' (' + report.meta.mode + ')');
  console.log('pattern: ' + pattern + ' baselineMatches: ' + baselineMatches);
  console.log('open: ' + JSON.stringify(report.open));
  console.log('search: ' + JSON.stringify(report.search));
  console.log('growth: ' + JSON.stringify(report.growth));
  console.log('follow: ' + JSON.stringify(report.follow));
  console.log('proc: ' + JSON.stringify(report.proc));
  for (const phase of ['search', 'filteredScroll', 'growth']) {
    console.log(phase + ' frames: ' + JSON.stringify(report.phases[phase].frames));
    console.log(phase + ' presented: ' + JSON.stringify(report.phases[phase].presented));
    console.log(phase + ' emptySpans: ' + JSON.stringify(report.phases[phase].emptySpans));
    console.log(phase + ' longTasks: ' + JSON.stringify(report.phases[phase].longTasks));
  }
  console.log('requests: ' + JSON.stringify(report.requests));
  console.log('report: ' + outFile);

  if (assertMode) {
    const failures = [];
    if (report.growth.reloadCount > 0) {
      failures.push('file.reload called ' + report.growth.reloadCount + ' times during growth');
    }
    if (report.growth.searchRunCount > 0) {
      failures.push('search.run called ' + report.growth.searchRunCount + ' times during growth');
    }
    if (!report.follow.followActiveAtEnd) {
      failures.push('follow was turned off during the run');
    }
    for (const phase of ['search', 'filteredScroll', 'growth']) {
      const presented = report.phases[phase].presented;
      if (presented.blankRowSamples > 0) {
        failures.push(phase + ': ' + presented.blankRowSamples + ' samples with blank rows');
      }
    }
    if (report.growth.emptySpans.count > 0) {
      failures.push(
        'growth: filtered projection emptied ' +
          report.growth.emptySpans.count +
          ' times (max ' +
          report.growth.emptySpans.maxMs +
          ' ms)',
      );
    }
    if (report.growth.maxScrollHeight !== null && report.growth.maxScrollHeight > 8100000) {
      failures.push('filtered scrollHeight ' + report.growth.maxScrollHeight + ' px over the 8M px cap');
    }
    if (report.growth.finalSearchTotal !== report.growth.expectedFinalTotal) {
      failures.push(
        'final match count ' + report.growth.finalSearchTotal + ' != expected ' + report.growth.expectedFinalTotal,
      );
    }
    if (failures.length > 0) {
      console.log('ASSERT FAILED:');
      for (const failure of failures) console.log('  - ' + failure);
      process.exit(2);
    }
    console.log('assert: ok');
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
