'use strict';
// Live-growth benchmark: opens a large log, scrolls it hard, then appends to it
// at a fixed rate while following the tail, and reports frame pacing, RPC cost,
// follow latency and process CPU. Run it after packaging, or point
// KLOGG_ELECTRON_BIN at the development Electron to measure out/web directly.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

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
const testDataRoot = path.join(repoRoot, 'out', 'testdata');
const tmpRoot = path.join(repoRoot, 'out', 'tmp', 'live-bench');
const logFile = process.env.KLOGG_BENCH_FILE || path.join(testDataRoot, `live-bench-${sizeMb}mb.log`);
const metaFile = process.env.KLOGG_BENCH_META || path.join(testDataRoot, `live-bench-${sizeMb}mb.json`);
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
const scrollSeconds = Number(process.env.KLOGG_BENCH_SCROLL_SECONDS || 10);
const assertMode = process.env.KLOGG_BENCH_ASSERT === '1';
const maxFollowP95 = process.env.KLOGG_BENCH_MAX_FOLLOW_P95_MS
  ? Number(process.env.KLOGG_BENCH_MAX_FOLLOW_P95_MS)
  : null;
const maxServerCpu = process.env.KLOGG_BENCH_MAX_SERVER_CPU
  ? Number(process.env.KLOGG_BENCH_MAX_SERVER_CPU)
  : null;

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

function firstTimeAtLeast(series, pick, target) {
  for (let i = 0; i < series.length; i += 1) {
    const value = pick(series[i]);
    if (value !== null && value !== undefined && value >= target) {
      return series[i].t;
    }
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

function summarizeSamples(samples) {
  return {
    samples: samples.length,
    // The scroll range leaves one blank row past the last line; only a blank
    // row anywhere else is a rendering defect.
    blankFrames: samples.filter((s) => (s.emptyNotLast === undefined ? s.empty : s.emptyNotLast) > 0)
      .length,
    gutterMismatch: samples.filter((s) => s.gutterCount !== s.termRows).length,
    rowCountMismatch: samples.filter((s) => s.rows !== s.termRows).length,
    emptyRowTotal: samples.reduce((sum, s) => sum + s.empty, 0),
  };
}

function ensureFixture() {
  if (fs.existsSync(logFile) && fs.existsSync(metaFile)) {
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    if (fs.statSync(logFile).size === meta.bytes) {
      return meta;
    }
  }
  console.log(`generating fixture ${logFile} (${sizeMb} MB)`);
  writeFixture({ targetBytes: sizeMb * 1024 * 1024, outPath: logFile, metaPath: metaFile });
  return JSON.parse(fs.readFileSync(metaFile, 'utf8'));
}

(async () => {
  const baseline = ensureFixture();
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
    const P = { active: true, phase: 'boot', frames: [], longTasks: [], samples: [], pending: false };
    window.__probe = P;
    let counter = 0;
    function collect() {
      P.pending = false;
      if (!P.active) return;
      const host = document.querySelector('.pane-slot.active .terminal-host');
      if (!host) return;
      const rows = host.querySelectorAll('.xterm-rows > div');
      let empty = 0;
      let first = '';
      let last = '';
      for (let i = 0; i < rows.length; i += 1) {
        const text = rows[i].textContent || '';
        if (text.trim() === '') empty += 1;
        if (i === 0) first = text;
        last = text;
      }
      const gutter = document.querySelector('.pane-slot.active .gutter');
      const gutterCount = gutter ? gutter.children.length : -1;
      let lastGutter = '';
      let firstGutter = '';
      if (gutter && gutter.children.length > 0) {
        lastGutter = gutter.children[gutter.children.length - 1].textContent || '';
        firstGutter = gutter.children[0].textContent || '';
      }
      const viewport = window.__kloggViewport;
      const termRows = viewport && viewport.term ? viewport.term.rows : -1;
      P.samples.push({
        t: performance.now(),
        phase: P.phase,
        rows: rows.length,
        empty,
        emptyNotLast: empty - (last.trim() === '' ? 1 : 0),
        firstGutter,
        first: first.slice(0, 80),
        last: last.slice(0, 80),
        gutterCount,
        termRows,
        lastGutter,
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
    if (Date.now() - indexStarted > 300000) break;
    await page.waitForTimeout(1000);
  }
  const indexDoneAt = Date.now();

  const box = await page.locator('.pane-slot.active .terminal-host').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

  currentPhase = 'scroll';
  await page.evaluate(() => {
    window.__probe.phase = 'scroll';
  });
  const scrollStart = Date.now();
  while (Date.now() - scrollStart < scrollSeconds * 1000) {
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(16);
  }

  currentPhase = 'scrollFast';
  await page.evaluate(() => {
    window.__probe.phase = 'scrollFast';
    const host = document.querySelector('.pane-slot.active .terminal-host');
    const rect = host.getBoundingClientRect();
    let sent = 0;
    window.__wheelTimer = setInterval(() => {
      host.dispatchEvent(
        new WheelEvent('wheel', {
          deltaY: 120,
          deltaX: 0,
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height / 2,
          bubbles: true,
          cancelable: true,
        }),
      );
      sent += 1;
      if (sent >= 300) clearInterval(window.__wheelTimer);
    }, 16);
  });
  await page.waitForTimeout(5200);

  currentPhase = 'settle';
  await page.evaluate(() => {
    window.__probe.phase = 'settle';
  });
  await page.waitForTimeout(1000);

  // Follow must be enabled with the toolbar toggle only: the viewport's End key
  // dispatches lineChange, which turns follow off again.
  await page.locator('.follow-toggle[data-action="follow"]').click();
  const followActive = await page
    .locator('.follow-toggle[data-action="follow"]')
    .evaluate((el) => el.classList.contains('active'));
  await page.waitForTimeout(3000);

  const tailCheck = await page.evaluate(() => {
    const gutter = document.querySelector('.pane-slot.active .gutter');
    const last = gutter && gutter.children.length ? gutter.children[gutter.children.length - 1].textContent : '';
    return { lastGutter: last };
  });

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
  const appendStart = Date.now();
  const appendTimer = setInterval(() => {
    const elapsed = (Date.now() - appendStart) / 1000;
    const target = Math.min(Math.floor(elapsed * ratePerSecond), growthBytes);
    if (target <= appended) return;
    let buffer = '';
    let bufferBytes = 0;
    while (bufferBytes < target - appended) {
      const line = makeLine(baseline.lines + appendedLines);
      buffer += line;
      bufferBytes += Buffer.byteLength(line);
      appendedLines += 1;
    }
    const bytes = bufferBytes;
    fs.writeSync(fd, buffer);
    appended += bytes;
    milestones.push({ t: Date.now(), bytes: appended, lines: appendedLines });
    if (appended >= growthBytes) clearInterval(appendTimer);
  }, 100);

  const statSeries = [];
  const procSeries = [];
  const growthLoopStart = Date.now();
  while (Date.now() - growthLoopStart < (growthSeconds + 8) * 1000) {
    const now = Date.now();
    if (fileId !== null) {
      try {
        const stat = await apiCall('file.stat', { fileId });
        if (stat && stat.value) {
          statSeries.push({ t: Date.now(), totalLines: stat.value.totalLines, sizeBytes: stat.value.sizeBytes });
        }
      } catch (error) {
        statSeries.push({ t: Date.now(), error: String(error && error.message ? error.message : error) });
      }
    }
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

  const probe = await page.evaluate(() => ({
    frames: window.__probe.frames,
    longTasks: window.__probe.longTasks,
    samples: window.__probe.samples,
    longTaskError: window.__probe.longTaskError || null,
  }));

  const followActiveAtEnd = await page
    .locator('.follow-toggle[data-action="follow"]')
    .evaluate((el) => el.classList.contains('active'));

  const finalStat = fileId !== null ? await apiCall('file.stat', { fileId }).catch(() => null) : null;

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
  let reloadCount = 0;
  for (const entry of requests) {
    if (entry.method === 'file.reload') reloadCount += 1;
    const bucket = (requestsByPhase[entry.phase] = requestsByPhase[entry.phase] || {});
    const slot = (bucket[entry.method] = bucket[entry.method] || { count: 0, finished: 0, latencies: [] });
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

  const growthSamples = (samplesByPhase.growth || []).map((s) => ({
    t: s.t + pageOffset,
    lastLine: Number.parseInt(s.lastGutter, 10),
  }));
  const screenLag = [];
  const engineLag = [];
  for (let i = 0; i < milestones.length; i += 20) {
    const milestone = milestones[i];
    const target = baseline.lines + milestone.lines;
    const screenAt = firstTimeAtLeast(growthSamples, (s) => s.lastLine, target);
    if (screenAt !== null) screenLag.push(screenAt - milestone.t);
    const engineAt = firstTimeAtLeast(statSeries, (s) => s.totalLines, target);
    if (engineAt !== null) engineLag.push(engineAt - milestone.t);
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
  const reindexCount =
    requestsByPhase.growth && requestsByPhase.growth['file.checkChanges']
      ? requestsByPhase.growth['file.checkChanges'].count
      : 0;

  const report = {
    meta: {
      app: appExe,
      mode: devMode ? 'dev' : 'packaged',
      logFile,
      baseline,
      growthBytes,
      growthSeconds,
      scrollSeconds,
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
    follow: {
      followActive,
      followActiveAtEnd,
      tailCheck,
      appendedBytes: appended,
      appendedLines,
      reloadCount,
      finalStat: finalStat && finalStat.value ? finalStat.value : null,
      screenLagMs: {
        n: screenLag.length,
        p50: pct(screenLag, 50),
        p95: pct(screenLag, 95),
        max: maxOf(screenLag),
      },
      engineLagMs: {
        n: engineLag.length,
        p50: pct(engineLag, 50),
        p95: pct(engineLag, 95),
        max: maxOf(engineLag),
      },
    },
    proc: {
      snapshots: procSeries.length,
      spanSec: procSpanSec === null ? null : Number(procSpanSec.toFixed(1)),
      first: procFirst,
      last: procLast,
      serverCpuDelta: serverCpuDelta === null ? null : Number(serverCpuDelta.toFixed(2)),
      serverCpuPerSec:
        serverCpuDelta === null || !procSpanSec ? null : Number((serverCpuDelta / procSpanSec).toFixed(3)),
      reindexCount,
      serverCpuPerReindex:
        serverCpuDelta === null || !reindexCount ? null : Number((serverCpuDelta / reindexCount).toFixed(3)),
      serverCpuPerMb:
        serverCpuDelta === null ? null : Number((serverCpuDelta / (growthBytes / 1048576)).toFixed(3)),
    },
    phases: {},
    requests: requestsByPhase,
  };

  for (const phase of ['boot', 'scroll', 'scrollFast', 'settle', 'growth', 'post']) {
    const frames = framesByPhase[phase] || [];
    const samples = samplesByPhase[phase] || [];
    const tasks = longByPhase[phase] || [];
    report.phases[phase] = {
      frames: summarizeFrames(frames),
      presented: summarizeSamples(samples),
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
    JSON.stringify({ frames: probe.frames, samples: probe.samples, longTasks: probe.longTasks, milestones, statSeries }),
  );

  console.log('=== live-growth-bench ===');
  console.log('app: ' + report.meta.app + ' (' + report.meta.mode + ')');
  console.log('open: ' + JSON.stringify(report.open));
  console.log('follow: ' + JSON.stringify(report.follow));
  console.log('proc: ' + JSON.stringify(report.proc));
  for (const phase of ['scroll', 'scrollFast', 'growth']) {
    console.log(phase + ' frames: ' + JSON.stringify(report.phases[phase].frames));
    console.log(phase + ' presented: ' + JSON.stringify(report.phases[phase].presented));
    console.log(phase + ' longTasks: ' + JSON.stringify(report.phases[phase].longTasks));
  }
  console.log('requests: ' + JSON.stringify(report.requests));
  console.log('report: ' + outFile);

  if (assertMode) {
    const failures = [];
    if (report.follow.reloadCount > 0) {
      failures.push('file.reload called ' + report.follow.reloadCount + ' times during growth');
    }
    if (!report.follow.followActiveAtEnd) {
      failures.push('follow was turned off during the run');
    }
    for (const phase of ['scroll', 'scrollFast', 'growth']) {
      const presented = report.phases[phase].presented;
      if (presented.blankFrames > 0) failures.push(phase + ': ' + presented.blankFrames + ' blank frames');
      if (presented.gutterMismatch > 0) failures.push(phase + ': ' + presented.gutterMismatch + ' gutter mismatches');
      if (presented.rowCountMismatch > 0) failures.push(phase + ': ' + presented.rowCountMismatch + ' row count mismatches');
    }
    if (report.phases.scrollFast.frames.over20ms > 0) {
      failures.push('scrollFast: ' + report.phases.scrollFast.frames.over20ms + ' frames over 20 ms');
    }
    if (maxFollowP95 !== null && report.follow.screenLagMs.p95 > maxFollowP95) {
      failures.push('follow p95 ' + report.follow.screenLagMs.p95 + ' ms over ' + maxFollowP95 + ' ms');
    }
    if (maxServerCpu !== null && report.proc.serverCpuPerSec > maxServerCpu) {
      failures.push('server CPU ' + report.proc.serverCpuPerSec + ' cores over ' + maxServerCpu);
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
