'use strict';
// Splitter-drag benchmark: drags the pane splitter in the real app and records,
// per animation frame, whether the main viewport or the filtered pane shows
// blank rows or bands, how long such a state lasts, whether the gutter matches
// the grid, and how many round trips the drag costs. Driven by
// tests/perf/run-perf.mjs; run it by hand like the other live benches.
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..', '..');
function loadPlaywright() {
  try {
    return require('playwright');
  } catch (error) {
    return require(path.join(repoRoot, 'src', 'shell', 'web', 'node_modules', 'playwright'));
  }
}
const { _electron: electron } = loadPlaywright();

let appRef = null;
process.on('unhandledRejection', (reason) => {
  console.log('unhandledRejection: ' + (reason && reason.stack ? reason.stack : String(reason)));
});

const sizeMb = Number(process.env.KLOGG_BENCH_BASELINE_MB || 800);
const logFile =
  process.env.KLOGG_BENCH_FILE || path.join(repoRoot, 'out', 'testdata', 'live-bench-' + sizeMb + 'mb.log');
const tmpRoot = path.join(repoRoot, 'out', 'tmp', 'drag-probe');
const userData = path.join(tmpRoot, 'userdata');
const tempDir = path.join(repoRoot, 'out', 'tmp');
const outFile = process.env.KLOGG_DRAG_OUT || path.join(tmpRoot, 'report.json');
const samplesFile = process.env.KLOGG_DRAG_RAW || path.join(tmpRoot, 'samples.json');
const appExe =
  process.env.KLOGG_ELECTRON_BIN ||
  path.join(repoRoot, 'out', 'release', 'electron', 'win-unpacked', 'klogg.exe');
const devMode = appExe.includes(path.join('src', 'shell', 'electron'));
const pattern = process.env.KLOGG_DRAG_PATTERN || 'ERROR';

function pct(values, p) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[index].toFixed(2));
}
function maxOf(values) {
  return values.length ? Number(Math.max.apply(null, values).toFixed(2)) : null;
}
function minOf(values) {
  return values.length ? Number(Math.min.apply(null, values).toFixed(2)) : null;
}
function runs(samples, predicate) {
  const out = [];
  let current = null;
  for (const sample of samples) {
    if (predicate(sample)) {
      if (!current) current = { frames: 0, ms: 0, start: sample.t };
      current.frames += 1;
      current.ms += sample.interval || 0;
    } else if (current) {
      out.push(current);
      current = null;
    }
  }
  if (current) out.push(current);
  return out;
}
function runStats(list) {
  return {
    count: list.length,
    maxFrames: list.length ? Math.max.apply(null, list.map((r) => r.frames)) : 0,
    maxMs: list.length ? Number(Math.max.apply(null, list.map((r) => r.ms)).toFixed(1)) : 0,
  };
}

(async () => {
  if (!fs.existsSync(logFile)) {
    throw new Error('missing fixture ' + logFile + ' (generate it with tests/e2e/live-fixture.cjs)');
  }
  fs.mkdirSync(tmpRoot, { recursive: true });
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.rmSync(userData, { recursive: true, force: true });
  fs.mkdirSync(userData, { recursive: true });

  const env = Object.assign({}, process.env, {
    KLOGG_DESKTOP_USER_DATA: userData,
    TEMP: tempDir,
    TMP: tempDir,
    ELECTRON_DISABLE_SANDBOX: '1',
  });
  const app = await electron.launch({
    executablePath: appExe,
    args: devMode ? ['--no-sandbox', '.', logFile] : ['--no-sandbox', logFile],
    cwd: devMode ? path.join(repoRoot, 'src', 'shell', 'electron') : repoRoot,
    env,
    timeout: 120000,
  });
  appRef = app;
  const page = await app.firstWindow({ timeout: 120000 });
  await app.evaluate(({ BrowserWindow }) => {
    const b = BrowserWindow.getAllWindows()[0];
    b.setBounds({ x: 40, y: 40, width: 1440, height: 900 });
  });

  let currentPhase = 'boot';
  const requests = [];
  page.on('request', (req) => {
    const match = req.url().match(/\/api\/([^?]+)$/);
    if (!match) return;
    requests.push({ method: match[1], phase: currentPhase, t: Date.now() });
  });

  await page.evaluate(() => {
    const P = { active: true, phase: 'boot', samples: [] };
    window.__probe = P;
    let last = 0;
    let counter = 0;
    function tick(t) {
      if (!P.active) return;
      counter += 1;
      const host = document.querySelector('.pane-slot.active .terminal-host');
      const screen = document.querySelector('.pane-slot.active .xterm-screen');
      const viewport = window.__kloggViewport;
      const termRows = viewport && viewport.term ? viewport.term.rows : -1;
      let rows = 0;
      let empty = 0;
      let lastEmpty = false;
      const blankIndices = [];
      if (host) {
        const rowEls = host.querySelectorAll('.xterm-rows > div');
        rows = rowEls.length;
        for (let i = 0; i < rowEls.length; i += 1) {
          const text = (rowEls[i].textContent || '').trim();
          if (text === '') {
            empty += 1;
            blankIndices.push(i);
            if (i === rowEls.length - 1) lastEmpty = true;
          }
        }
      }
      const gutter = document.querySelector('.pane-slot.active .gutter');
      const gutterCount = gutter ? gutter.children.length : -1;
      const screenH = screen ? screen.getBoundingClientRect().height : 0;
      const hostH = host ? host.getBoundingClientRect().height : 0;
      const rowHeight = termRows > 0 ? screenH / termRows : 0;
      const sample = {
        t,
        phase: P.phase,
        interval: last ? t - last : 0,
        termRows,
        rows,
        empty,
        emptyNotLast: empty - (lastEmpty ? 1 : 0),
        blankIndices: blankIndices.length ? blankIndices : undefined,
        gutterCount,
        slack: hostH - screenH,
        rowHeight,
      };
      if (counter % 4 === 0) {
        const scroll = document.querySelector('.pane-slot.active .filtered-scroll');
        const rowEls = document.querySelectorAll('.pane-slot.active .filtered-row');
        sample.filteredRows = rowEls.length;
        sample.filteredEmpty = document.querySelectorAll('.pane-slot.active .filtered-empty').length;
        if (scroll) {
          const scrollRect = scroll.getBoundingClientRect();
          const rects = [];
          for (const el of rowEls) {
            const r = el.getBoundingClientRect();
            if (r.bottom > scrollRect.top && r.top < scrollRect.bottom) rects.push(r);
          }
          rects.sort((a, b) => a.top - b.top);
          let maxGap = 0;
          for (let i = 1; i < rects.length; i += 1) {
            const gap = rects[i].top - rects[i - 1].bottom;
            if (gap > maxGap) maxGap = gap;
          }
          sample.filteredVisible = rects.length;
          sample.filteredGap = rects.length ? maxGap : null;
        }
      }
      P.samples.push(sample);
      last = t;
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });

  await page.locator('.file-tab-title').first().waitFor({ timeout: 120000 });
  await page.locator('.pane-slot.active .terminal-host').waitFor({ state: 'visible', timeout: 120000 });
  await page.waitForFunction(
    () => document.querySelectorAll('.pane-slot.active .xterm-rows > div').length > 0,
    null,
    { timeout: 120000 },
  );

  // Chip mode is the default and hides the plain search input.
  const chip = page.locator('.pane-slot.active .chip-toggle:not(.live-toggle)');
  if ((await chip.count()) > 0 && (await chip.evaluate((el) => el.classList.contains('active')))) {
    await chip.click();
  }
  const search = page.locator('.pane-slot.active .search-input');
  await search.fill(pattern);
  await search.press('Enter');
  await page.locator('.pane-slot.active .filtered-row').first().waitFor({ timeout: 120000 });
  await page.waitForTimeout(1500);

  const setPhase = (phase) => {
    currentPhase = phase;
    return page.evaluate((value) => {
      window.__probe.phase = value;
    }, phase);
  };
  const nextFrame = () =>
    page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
  const handleBox = async () => {
    const box = await page.locator('.split-handle').boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };

  await setPhase('idle');
  await page.waitForTimeout(1000);

  // A: alternating grow/shrink jumps, one move per frame.
  let handle = await handleBox();
  await setPhase('dragA');
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  for (let index = 1; index <= 40; index += 1) {
    await page.mouse.move(handle.x, handle.y + (index % 2 === 0 ? 170 : 40));
    await nextFrame();
  }
  await page.mouse.up();
  await setPhase('afterA');
  await page.waitForTimeout(700);

  // B: continuous slow drag down and back up.
  handle = await handleBox();
  await setPhase('dragB');
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  for (let index = 1; index <= 60; index += 1) {
    await page.mouse.move(handle.x, handle.y + index * 5);
    await nextFrame();
  }
  for (let index = 59; index >= 0; index -= 1) {
    await page.mouse.move(handle.x, handle.y + index * 5);
    await nextFrame();
  }
  await page.mouse.up();
  await setPhase('afterB');
  await page.waitForTimeout(700);

  // C: fast wiggle with large jumps and no frame pacing.
  handle = await handleBox();
  await setPhase('dragC');
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  for (let index = 1; index <= 30; index += 1) {
    await page.mouse.move(handle.x, handle.y + (index % 2 === 0 ? 220 : -120));
  }
  await page.mouse.up();
  await setPhase('afterC');
  await page.waitForTimeout(900);

  // D: one big jump, then hold the handle still: how long until the pane is
  // filled again?
  handle = await handleBox();
  await setPhase('dragD');
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(handle.x, handle.y - 200);
  for (let index = 0; index < 45; index += 1) {
    await nextFrame();
  }
  await page.mouse.up();
  await setPhase('afterD');
  await page.waitForTimeout(700);

  const samples = await page.evaluate(() => window.__probe.samples);
  fs.writeFileSync(samplesFile, JSON.stringify(samples));
  const phases = ['idle', 'dragA', 'afterA', 'dragB', 'afterB', 'dragC', 'afterC', 'dragD', 'afterD'];
  const report = {
    meta: { app: appExe, mode: devMode ? 'dev' : 'packaged', logFile, pattern, sizeMb, window: '1440x900' },
    phases: {},
    requests: {},
  };
  for (const phase of phases) {
    const s = samples.filter((item) => item.phase === phase);
    if (!s.length) continue;
    const intervals = s.map((item) => item.interval).filter((v) => v > 0);
    const rowHeights = s.map((item) => item.rowHeight).filter((v) => v > 0);
    const rowHeight = rowHeights.length ? rowHeights[0] : 0;
    const filtered = s.filter((item) => item.filteredRows !== undefined);
    const worst = s.reduce(
      (acc, item) => (item.emptyNotLast > (acc ? acc.emptyNotLast : -1) ? item : acc),
      null,
    );
    report.phases[phase] = {
      frames: s.length,
      fps: intervals.length
        ? Number((1000 / (intervals.reduce((a, b) => a + b, 0) / intervals.length)).toFixed(1))
        : null,
      intervalP50: pct(intervals, 50),
      intervalP95: pct(intervals, 95),
      intervalMax: maxOf(intervals),
      over20ms: intervals.filter((v) => v > 20).length,
      over50ms: intervals.filter((v) => v > 50).length,
      termRowsMin: minOf(s.map((i) => i.termRows)),
      termRowsMax: maxOf(s.map((i) => i.termRows)),
      blankRowFrames: s.filter((i) => i.emptyNotLast > 0).length,
      blankRowsMax: maxOf(s.map((i) => i.emptyNotLast)),
      blankRuns: runStats(runs(s, (i) => i.emptyNotLast > 0)),
      bandRuns: runStats(runs(s, (i) => i.rowHeight > 0 && i.slack > i.rowHeight)),
      slackMaxRows: rowHeight > 0 ? Number((maxOf(s.map((i) => i.slack)) / rowHeight).toFixed(2)) : null,
      rowCountMismatch: s.filter((i) => i.rows !== i.termRows).length,
      gutterMismatch: s.filter((i) => i.gutterCount !== i.termRows).length,
      gutterDeltaMin: minOf(s.map((i) => i.gutterCount - i.termRows)),
      gutterDeltaMax: maxOf(s.map((i) => i.gutterCount - i.termRows)),
      worstFrame:
        worst && worst.emptyNotLast > 0
          ? {
              termRows: worst.termRows,
              rows: worst.rows,
              gutterCount: worst.gutterCount,
              blankIndices: worst.blankIndices,
              slackRows: rowHeight > 0 ? Number((worst.slack / rowHeight).toFixed(2)) : null,
            }
          : null,
      filteredSamples: filtered.length,
      filteredRowsMin: filtered.length ? minOf(filtered.map((i) => i.filteredRows)) : null,
      filteredEmptyFrames: filtered.filter((i) => i.filteredEmpty > 0).length,
      filteredVisibleMin: filtered.length ? minOf(filtered.map((i) => i.filteredVisible || 0)) : null,
      filteredGapMaxRows:
        filtered.length && rowHeight > 0
          ? Number((maxOf(filtered.map((i) => i.filteredGap || 0)) / rowHeight).toFixed(2))
          : null,
    };
  }
  for (const phase of phases) {
    const counts = {};
    for (const entry of requests) {
      if (entry.phase !== phase) continue;
      counts[entry.method] = (counts[entry.method] || 0) + 1;
    }
    report.requests[phase] = counts;
  }
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
  console.log('=== drag probe ===');
  console.log('app: ' + appExe + ' (' + report.meta.mode + ')');
  for (const phase of phases) {
    if (!report.phases[phase]) continue;
    console.log(phase + ': ' + JSON.stringify(report.phases[phase]));
    console.log('  requests: ' + JSON.stringify(report.requests[phase]));
  }
  console.log('report: ' + outFile);
  console.log('samples: ' + samplesFile);
  await app.close();
})().catch(async (error) => {
  console.error(error);
  if (appRef) {
    await appRef.close().catch(() => {});
  }
  process.exit(1);
});
