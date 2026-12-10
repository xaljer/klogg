#!/usr/bin/env node
// Perf runner: runs the registered cases under one shared scenario, prints the
// metrics of each and appends one row per case to tests/perf/perf-records.md.
// It records, it does not gate: a slow run is written down, never rejected.
//
//   tests\perf\run-perf.cmd --suite core
//   tests\perf\run-perf.cmd --suite electron --suite qt --label "after drag fix"
//   tests\perf\run-perf.cmd --case qt-scenario --baseline-mb 64 --growth-seconds 30 --no-record
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CASES, caseById, columns, extract, parseMetricLines } from './cases.mjs';
import { sampleTree, summarize } from './proc-info.mjs';
import { RUN_HEADER, appendRows, ensureSections } from './records.mjs';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const recordFile = path.join(repoRoot, 'tests', 'perf', 'perf-records.md');
const scenarioFile = path.join(repoRoot, 'tests', 'perf', 'scenario.json');
const SUITES = ['core', 'electron', 'qt'];
const EXE = process.platform === 'win32' ? '.exe' : '';
const CAPTURE_LIMIT = 8 * 1024 * 1024;
const TAIL_LIMIT = 64 * 1024;
const PROC_SAMPLE_MS = 5000;
const DEFAULT_TIMEOUT_MS = 900000;

const USAGE = [
  'usage: tests\\perf\\run-perf.cmd [options]',
  '',
  '  --suite <core|electron|qt|all>  suite to run (repeatable)',
  '  --case <id>                     single case, repeatable (--list shows them)',
  '  --baseline-mb <n>               fixture size, overrides scenario.json',
  '  --pattern <text>                search pattern',
  '  --growth-seconds <n>            growth duration',
  '  --label <text>                  note column of the run index',
  '  --run-id <id>                   output folder, default <date>-<time>',
  '  --build                         build what the selected suites need first',
  '  --no-record                     run without touching perf-records.md',
  '  --dry-run                       print the plan and exit',
  '  --init                          create perf-records.md with every section',
  '  --list                          list the cases',
].join('\n');

function parseArgs(argv) {
  const options = {
    suites: [],
    cases: [],
    label: '',
    runId: null,
    baselineMb: null,
    pattern: null,
    growthSeconds: null,
    build: false,
    record: true,
    dryRun: false,
    list: false,
    init: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined) {
        throw new Error('missing value for ' + arg);
      }
      index += 1;
      return next;
    };
    const positive = () => {
      const parsed = Number(value());
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(arg + ' needs a positive number');
      }
      return parsed;
    };
    switch (arg) {
      case '--suite':
        options.suites.push(value());
        break;
      case '--case':
        options.cases.push(value());
        break;
      case '--label':
        options.label = value();
        break;
      case '--run-id':
        options.runId = value();
        break;
      case '--baseline-mb':
        options.baselineMb = positive();
        break;
      case '--pattern':
        options.pattern = value();
        break;
      case '--growth-seconds':
        options.growthSeconds = positive();
        break;
      case '--build':
        options.build = true;
        break;
      case '--no-record':
        options.record = false;
        break;
      case '--dry-run':
        options.dryRun = true;
        break;
      case '--init':
        options.init = true;
        break;
      case '--list':
        options.list = true;
        break;
      case '-h':
      case '--help':
        options.help = true;
        break;
      default:
        throw new Error('unknown argument ' + arg);
    }
  }
  return options;
}

function selectCases(options) {
  if (options.cases.length) {
    return [...new Set(options.cases)].map((id) => {
      const caseDef = caseById(id);
      if (!caseDef) {
        throw new Error('unknown case ' + id + ' (--list shows them)');
      }
      return caseDef;
    });
  }
  if (!options.suites.length) {
    return null;
  }
  const wanted = new Set();
  for (const suite of options.suites) {
    if (suite === 'all') {
      SUITES.forEach((name) => wanted.add(name));
    } else if (SUITES.includes(suite)) {
      wanted.add(suite);
    } else {
      throw new Error('unknown suite ' + suite);
    }
  }
  return CASES.filter((caseDef) => wanted.has(caseDef.suite));
}

function loadScenario(options) {
  const scenario = JSON.parse(fs.readFileSync(scenarioFile, 'utf8'));
  if (options.baselineMb !== null) {
    scenario.fixture.baselineMb = options.baselineMb;
  }
  if (options.pattern !== null) {
    scenario.pattern = options.pattern;
  }
  if (options.growthSeconds !== null) {
    scenario.growth.seconds = options.growthSeconds;
  }
  return scenario;
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function defaultRunId(now) {
  return (
    now.getFullYear() +
    pad2(now.getMonth() + 1) +
    pad2(now.getDate()) +
    '-' +
    pad2(now.getHours()) +
    pad2(now.getMinutes()) +
    pad2(now.getSeconds())
  );
}

function dateLabel(now) {
  return (
    now.getFullYear() +
    '-' +
    pad2(now.getMonth() + 1) +
    '-' +
    pad2(now.getDate()) +
    ' ' +
    pad2(now.getHours()) +
    ':' +
    pad2(now.getMinutes())
  );
}

function gitInfo() {
  const read = (args) => {
    try {
      return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim();
    } catch (error) {
      return null;
    }
  };
  const head = read(['rev-parse', '--short', 'HEAD']);
  const status = read(['status', '--porcelain']);
  return {
    commit: head ? head + (status ? '+dirty' : '') : 'unknown',
    branch: read(['rev-parse', '--abbrev-ref', 'HEAD']) || 'unknown',
    dirty: Boolean(status),
  };
}

function machineInfo() {
  const cpus = os.cpus();
  return {
    host: os.hostname(),
    os: os.type() + ' ' + os.release(),
    cpu: (cpus.length ? cpus[0].model : 'unknown') + ' x' + cpus.length,
  };
}

function formatValue(value) {
  if (value === null || value === undefined) {
    return 'n/a';
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return 'n/a';
    }
    return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  return String(value);
}

// A table cell must not break the row
function cell(value) {
  return formatValue(value).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let activeChild = null;
let activeLogFile = null;

function killTree(pid) {
  if (!pid) {
    return;
  }
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    try {
      process.kill(pid, 'SIGKILL');
    } catch (error) {
      // Already gone
    }
  }
}

process.on('SIGINT', () => {
  if (activeChild) {
    killTree(activeChild.pid);
  }
  process.exit(130);
});

// Spawns one child, forwards its output with a prefix and resolves with the
// captured stdout. A non-zero exit or a timeout rejects with the output tail.
function startChild(label, command, args, settings) {
  const options = settings || {};
  const started = Date.now();
  const state = { full: '', tail: '', dropped: false, metrics: {}, pendingOut: '', pendingErr: '' };
  const child = spawn(command, args, {
    cwd: options.cwd || repoRoot,
    env: options.env || process.env,
    shell: Boolean(options.shell),
    windowsVerbatimArguments: Boolean(options.windowsVerbatimArguments),
    windowsHide: true,
  });
  activeChild = child;

  const forward = (source, sink, key) => {
    source.setEncoding('utf8');
    source.on('data', (chunk) => {
      if (state.full.length < CAPTURE_LIMIT) {
        state.full += chunk;
      } else {
        state.dropped = true;
      }
      state.tail = (state.tail + chunk).slice(-TAIL_LIMIT);
      const lines = (state[key] + chunk).split(/\r?\n/);
      state[key] = lines.pop();
      for (const line of lines) {
        // A bench can log megabytes before its last metric line, so the metrics
        // are collected while streaming instead of from the capped capture
        const parsed = parseMetricLines(line);
        for (const key of Object.keys(parsed)) {
          state.metrics[key] = parsed[key];
        }
        sink.write('[' + label + '] ' + line + '\n');
      }
    });
  };
  forward(child.stdout, process.stdout, 'pendingOut');
  forward(child.stderr, process.stderr, 'pendingErr');

  const done = new Promise((resolve, reject) => {
    let timer = null;
    let timedOut = false;
    const finish = (settle, value) => {
      if (timer) {
        clearTimeout(timer);
      }
      if (activeChild === child) {
        activeChild = null;
      }
      settle(value);
    };
    if (options.timeoutMs) {
      timer = setTimeout(() => {
        timedOut = true;
        killTree(child.pid);
      }, options.timeoutMs);
    }
    child.on('error', (error) => finish(reject, error));
    child.on('close', (code, signal) => {
      if (state.pendingOut) {
        process.stdout.write('[' + label + '] ' + state.pendingOut + '\n');
      }
      if (state.pendingErr) {
        process.stderr.write('[' + label + '] ' + state.pendingErr + '\n');
      }
      const logFile = options.logFile || activeLogFile;
      if (logFile) {
        // The report only keeps the numbers; the child's own log is what
        // explains a stall
        const text = state.dropped ? state.full + '\n...\n' + state.tail : state.full;
        try {
          fs.writeFileSync(logFile, text);
        } catch (error) {
          // A missing log must not fail the run
        }
      }
      if (timedOut) {
        finish(
          reject,
          new Error(label + ' timed out after ' + Math.round(options.timeoutMs / 1000) + ' s'),
        );
        return;
      }
      if (code !== 0) {
        finish(
          reject,
          new Error(
            label + ' exited with ' + (signal ? 'signal ' + signal : 'code ' + code) + '\n' + state.tail,
          ),
        );
        return;
      }
      finish(resolve, {
        stdout: state.full,
        tail: state.tail,
        metrics: state.metrics,
        wallMs: Date.now() - started,
        pid: child.pid,
      });
    });
  });
  return { child, done };
}

function findQtBin() {
  const cache = path.join(repoRoot, 'out', 'qt', 'CMakeCache.txt');
  if (!fs.existsSync(cache)) {
    return null;
  }
  const match = /^CMAKE_PREFIX_PATH:[^=]*=(.*)$/m.exec(fs.readFileSync(cache, 'utf8'));
  if (!match) {
    return null;
  }
  for (const prefix of match[1].split(';')) {
    const trimmed = prefix.trim();
    const bin = path.join(trimmed, 'bin');
    if (!trimmed || !fs.existsSync(bin)) {
      continue;
    }
    if (
      process.platform !== 'win32' ||
      fs.existsSync(path.join(bin, 'Qt6Core.dll')) ||
      fs.existsSync(path.join(bin, 'Qt5Core.dll'))
    ) {
      return bin;
    }
  }
  return null;
}

function qtEnv(extra) {
  const env = Object.assign({}, process.env, extra || {});
  const qtBin = findQtBin();
  env.PATH = [path.join(repoRoot, 'out', 'qt', 'output'), qtBin, env.PATH]
    .filter(Boolean)
    .join(path.delimiter);
  env.QT_QPA_PLATFORM = 'offscreen';
  if (process.platform === 'win32' && !env.QT_QPA_FONTDIR) {
    env.QT_QPA_FONTDIR = 'C:\\Windows\\Fonts';
  }
  env.KLOGG_TEST_DATA = path.join(repoRoot, 'out', 'testdata');
  return env;
}

function readJson(file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

function ensureFixture(scenario) {
  const mb = scenario.fixture.baselineMb;
  return {
    fixturePath: path.join(repoRoot, 'out', 'testdata', 'live-bench-' + mb + 'mb.log'),
    metaPath: path.join(repoRoot, 'out', 'testdata', 'live-bench-' + mb + 'mb.json'),
    meta: readJson(path.join(repoRoot, 'out', 'testdata', 'live-bench-' + mb + 'mb.json')),
  };
}

// Every case starts from the same baseline bytes: a previous case appended to
// the fixture, and the baseline prefix is deterministic, so cutting the tail
// back restores it without regenerating hundreds of megabytes.
function restoreFixture(fixture, scenario) {
  const size = fs.existsSync(fixture.fixturePath) ? fs.statSync(fixture.fixturePath).size : -1;
  if (fixture.meta && fixture.meta.seed === scenario.fixture.seed && size >= fixture.meta.bytes) {
    if (size > fixture.meta.bytes) {
      fs.truncateSync(fixture.fixturePath, fixture.meta.bytes);
    }
    return;
  }
  const { writeFixture } = require(path.join(repoRoot, 'tests', 'e2e', 'live-fixture.cjs'));
  console.log(
    'generating fixture ' + fixture.fixturePath + ' (' + scenario.fixture.baselineMb + ' MB)',
  );
  fs.mkdirSync(path.dirname(fixture.fixturePath), { recursive: true });
  writeFixture({
    targetBytes: scenario.fixture.baselineMb * 1024 * 1024,
    outPath: fixture.fixturePath,
    metaPath: fixture.metaPath,
    seed: scenario.fixture.seed,
  });
  fixture.meta = readJson(fixture.metaPath);
}

// The bytes the web benches append while the file grows, produced by the same
// factory and seed, so the Qt case reindexes the same lines.
function writeGrowthPayload(meta, scenario, outDir) {
  const { GROWTH_SEED, makeLineFactory } = require(
    path.join(repoRoot, 'tests', 'e2e', 'live-fixture.cjs'),
  );
  const makeLine = makeLineFactory(GROWTH_SEED);
  const payloadPath = path.join(outDir, 'growth.bin');
  const fd = fs.openSync(payloadPath, 'w');
  const CHUNK = 4 * 1024 * 1024;
  let written = 0;
  let lines = 0;
  let buffer = '';
  while (written < scenario.growth.bytes) {
    buffer += makeLine(meta.lines + lines);
    lines += 1;
    if (buffer.length >= CHUNK) {
      fs.writeSync(fd, buffer);
      written += Buffer.byteLength(buffer);
      buffer = '';
    }
  }
  if (buffer.length > 0) {
    fs.writeSync(fd, buffer);
    written += Buffer.byteLength(buffer);
  }
  fs.closeSync(fd);
  return payloadPath;
}

function resolveElectronBin() {
  if (process.env.KLOGG_ELECTRON_BIN) {
    const bin = process.env.KLOGG_ELECTRON_BIN;
    return {
      bin,
      mode: bin.includes(path.join('src', 'shell', 'electron')) ? 'dev' : 'custom',
    };
  }
  const dev = path.join(
    repoRoot,
    'src',
    'shell',
    'electron',
    'node_modules',
    'electron',
    'dist',
    process.platform === 'win32' ? 'electron.exe' : 'electron',
  );
  if (fs.existsSync(dev)) {
    return { bin: dev, mode: 'dev' };
  }
  const packaged = path.join(repoRoot, 'out', 'release', 'electron', 'win-unpacked', 'klogg.exe');
  if (process.platform === 'win32' && fs.existsSync(packaged)) {
    return { bin: packaged, mode: 'packaged' };
  }
  return { bin: null, mode: 'missing' };
}

function paramsLabel(scenario, suites, usesFixture, electron) {
  const parts = ['suites=' + suites.join('+')];
  if (usesFixture) {
    parts.push('pattern=' + scenario.pattern);
    parts.push(
      'growth=' + Math.round(scenario.growth.bytes / 1048576) + 'MB/' + scenario.growth.seconds + 's',
    );
    parts.push('drag=' + scenario.drag.steps);
    parts.push('window=' + scenario.window.width + 'x' + scenario.window.height);
  }
  if (suites.includes('electron')) {
    parts.push('app=' + (electron ? electron.mode : 'missing'));
  }
  return parts.join(' ');
}

function printList() {
  for (const suite of SUITES) {
    console.log(suite + ':');
    for (const caseDef of CASES.filter((entry) => entry.suite === suite)) {
      console.log('  ' + caseDef.id.padEnd(20) + caseDef.title);
    }
  }
}

function initRecords() {
  ensureSections(
    recordFile,
    CASES.map((caseDef) => ({
      heading: caseDef.suite + '/' + caseDef.id,
      header: columns(caseDef),
      rows: [],
    })),
  );
  console.log('record table ready: ' + recordFile);
}

function printValues(caseDef, values) {
  for (const [key, , label] of caseDef.fields) {
    console.log('  ' + label.padEnd(26) + formatValue(values[key]));
  }
}

function printPlan(selected, scenario, context, outDir, options) {
  console.log('run ' + context.runId + ' -> ' + outDir);
  console.log(
    'commit ' + context.commit + ' on ' + context.branch + ', ' + context.machine + ', ' + context.os + ', ' + context.cpu,
  );
  console.log('scenario ' + JSON.stringify(scenario));
  for (const caseDef of selected) {
    console.log('  ' + (caseDef.suite + '/' + caseDef.id).padEnd(28) + caseDef.title);
  }
  console.log('records: ' + (options.record ? recordFile : 'off'));
}

async function build(selected, outDir) {
  const suites = new Set(selected.map((caseDef) => caseDef.suite));
  const targets = [];
  if (suites.has('core')) {
    targets.push('klogg_engine_bench', 'ansi_parser_bench', 'quickfind_bench');
  }
  if (suites.has('qt')) {
    targets.push('klogg_itests');
  }
  if (targets.length) {
    if (process.platform === 'win32') {
      const script = path.join(repoRoot, 'build', 'perf.cmd');
      // cmd /s /c strips the outer pair of quotes, so the command line needs its own
      const commandLine = '""' + script + '" ' + targets.join(' ') + '"';
      const shell = process.env.ComSpec || 'cmd.exe';
      await startChild('build', shell, ['/d', '/s', '/c', commandLine], {
        windowsVerbatimArguments: true,
        logFile: path.join(outDir, 'build.log'),
      }).done;
    } else {
      await startChild('build', 'cmake', [
        '--build',
        path.join(repoRoot, 'out', 'qt'),
        '--target',
        ...targets,
      ], { logFile: path.join(outDir, 'build.log') }).done;
    }
  }
  if (suites.has('electron')) {
    const windows = process.platform === 'win32';
    await startChild('build', windows ? 'npm.cmd' : 'npm', ['run', 'build'], {
      cwd: path.join(repoRoot, 'src', 'shell', 'web'),
      shell: windows,
      logFile: path.join(outDir, 'build-web.log'),
    }).done;
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  if (options.list) {
    printList();
    return 0;
  }
  if (options.init) {
    initRecords();
    return 0;
  }

  const selected = selectCases(options);
  if (selected === null) {
    console.log(USAGE);
    console.log('\nNothing selected: pass --suite or --case (--list shows the cases).');
    return 2;
  }

  const scenario = loadScenario(options);
  const startedAt = new Date();
  const runId = options.runId || defaultRunId(startedAt);
  const outDir = path.join(repoRoot, 'out', 'tmp', 'perf', runId);
  const tmpDir = path.join(outDir, 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  // Keep every temp file the children create inside the workspace
  process.env.TEMP = tmpDir;
  process.env.TMP = tmpDir;

  const suites = SUITES.filter((suite) => selected.some((caseDef) => caseDef.suite === suite));
  const usesFixture = selected.some((caseDef) => caseDef.usesFixture);
  const electron = suites.includes('electron') ? resolveElectronBin() : null;
  const git = gitInfo();
  const machine = machineInfo();
  const context = {
    runId,
    date: dateLabel(startedAt),
    commit: git.commit,
    branch: git.branch,
    machine: machine.host,
    os: machine.os,
    cpu: machine.cpu,
    fixture: usesFixture
      ? scenario.fixture.baselineMb + 'MB seed=' + scenario.fixture.seed
      : 'n/a',
    params: paramsLabel(scenario, suites, usesFixture, electron),
    label: options.label,
  };

  if (options.dryRun) {
    printPlan(selected, scenario, context, outDir, options);
    return 0;
  }

  if (electron) {
    if (!electron.bin) {
      throw new Error(
        'no Electron binary: set KLOGG_ELECTRON_BIN or install the src/shell/electron dependencies',
      );
    }
    if (electron.mode === 'dev' && !fs.existsSync(path.join(repoRoot, 'out', 'web', 'index.html'))) {
      throw new Error('out/web is missing: run with --build');
    }
  }
  if (suites.includes('qt') && !findQtBin()) {
    console.log('warning: no Qt bin directory in out/qt/CMakeCache.txt; the Qt cases need the Qt DLLs on PATH');
  }
  if (options.build) {
    await build(selected, outDir);
  }
  if (options.record && !fs.existsSync(recordFile)) {
    initRecords();
  }

  const fixture = usesFixture ? ensureFixture(scenario) : null;
  if (fixture) {
    restoreFixture(fixture, scenario);
  }
  const fixtureEnv = fixture
    ? { KLOGG_BENCH_FILE: fixture.fixturePath, KLOGG_BENCH_META: fixture.metaPath }
    : {};
  const ctx = {
    repoRoot,
    outDir,
    scenario,
    fixturePath: fixture ? fixture.fixturePath : null,
    fixtureGeneric: fixture ? fixture.fixturePath.replace(/\\/g, '/') : null,
    growthPayload: null,
    async runBench(name) {
      const exe = path.join(repoRoot, 'out', 'qt', 'output', name + EXE);
      if (!fs.existsSync(exe)) {
        throw new Error('missing ' + exe + ' (run with --build)');
      }
      const result = await startChild(name, exe, [], {
        env: qtEnv(),
        timeoutMs: DEFAULT_TIMEOUT_MS,
      }).done;
      const metrics = result.metrics;
      if (!Object.keys(metrics).length) {
        throw new Error(name + ' printed no metric lines');
      }
      return metrics;
    },
    async runNodeBench(script, env, timeoutMs) {
      const scriptPath = path.join(repoRoot, 'tests', 'e2e', script);
      const childEnv = Object.assign(
        {},
        process.env,
        fixtureEnv,
        electron ? { KLOGG_ELECTRON_BIN: electron.bin } : {},
        env,
      );
      return startChild(script, process.execPath, [scriptPath], {
        env: childEnv,
        timeoutMs,
      }).done;
    },
    async runQt(tag, env, timeoutMs) {
      const exe = path.join(repoRoot, 'out', 'qt', 'output', 'klogg_itests' + EXE);
      if (!fs.existsSync(exe)) {
        throw new Error('missing ' + exe + ' (run with --build)');
      }
      const reportPath = env.KLOGG_PERF_COMPARE_REPORT;
      if (reportPath) {
        fs.rmSync(reportPath, { force: true });
      }
      const started = startChild('klogg_itests ' + tag, exe, [tag], {
        env: qtEnv(env),
        timeoutMs,
      });
      const samples = [];
      let sampling = true;
      const sampler = (async () => {
        while (sampling) {
          try {
            samples.push({ t: Date.now(), procs: await sampleTree(started.child.pid, repoRoot) });
          } catch (error) {
            // The process may already be gone; the summary uses what was collected
          }
          await delay(PROC_SAMPLE_MS);
        }
      })();
      let result;
      try {
        result = await started.done;
      } finally {
        sampling = false;
        await sampler;
      }
      const proc = summarize(samples);
      let report = null;
      if (reportPath) {
        if (!fs.existsSync(reportPath)) {
          throw new Error('klogg_itests ' + tag + ' wrote no report: it skipped or failed');
        }
        report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
      }
      return { report, proc, wallMs: result.wallMs };
    },
  };
  if (fixture && selected.some((caseDef) => caseDef.id === 'qt-scenario')) {
    ctx.growthPayload = writeGrowthPayload(fixture.meta, scenario, outDir);
  }

  const results = [];
  const failures = [];
  try {
    for (const caseDef of selected) {
      const heading = caseDef.suite + '/' + caseDef.id;
      console.log('\n=== ' + heading + ': ' + caseDef.title);
      const started = Date.now();
      const timeoutMs = caseDef.timeoutMs ? caseDef.timeoutMs(ctx) : DEFAULT_TIMEOUT_MS;
      const caseCtx = Object.assign({}, ctx, {
        runNodeBench: (script, env) => ctx.runNodeBench(script, env, timeoutMs),
        runQt: (tag, env) => ctx.runQt(tag, env, timeoutMs),
      });
      activeLogFile = path.join(outDir, caseDef.id + '.log');
      try {
        if (fixture && caseDef.usesFixture) {
          restoreFixture(fixture, scenario);
        }
        const outcome = await caseDef.run(caseCtx);
        const values = extract(caseDef, outcome.data);
        results.push({ caseDef, values, wallMs: Date.now() - started });
        printValues(caseDef, values);
        console.log('  (' + ((Date.now() - started) / 1000).toFixed(1) + ' s)');
      } catch (error) {
        const message = error && error.message ? error.message : String(error);
        failures.push({ id: caseDef.id, message });
        console.log('FAILED ' + heading + ': ' + message);
      }
    }
  } finally {
    activeLogFile = null;
    if (fixture) {
      restoreFixture(fixture, scenario);
    }
  }

  fs.writeFileSync(
    path.join(outDir, 'run.json'),
    JSON.stringify(
      {
        runId,
        date: context.date,
        git,
        machine,
        scenario,
        electron,
        cases: results.map((entry) => ({
          id: entry.caseDef.id,
          suite: entry.caseDef.suite,
          wallMs: entry.wallMs,
          values: entry.values,
        })),
        failures,
      },
      null,
      2,
    ),
  );

  if (options.record && results.length) {
    const sections = results.map((entry) => ({
      heading: entry.caseDef.suite + '/' + entry.caseDef.id,
      header: columns(entry.caseDef),
      rows: [
        [runId, ...entry.caseDef.fields.map(([key]) => entry.values[key])].map(cell),
      ],
    }));
    const note = [
      options.label,
      failures.length ? 'failed: ' + failures.map((failure) => failure.id).join(',') : '',
    ]
      .filter(Boolean)
      .join('; ');
    sections.push({
      heading: '运行索引',
      header: RUN_HEADER,
      rows: [
        [
          runId,
          context.date,
          context.commit,
          context.branch,
          context.machine,
          context.os,
          context.cpu,
          context.fixture,
          context.params,
          note,
        ].map(cell),
      ],
    });
    const written = appendRows(recordFile, sections);
    console.log('\nrecords: ' + written.join(', ') + ' -> ' + recordFile);
  }
  console.log('reports: ' + outDir);
  if (failures.length) {
    console.log('failed: ' + failures.map((failure) => failure.id).join(', '));
    return 1;
  }
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
