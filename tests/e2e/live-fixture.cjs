'use strict';
// Deterministic log fixture for the live-growth benchmark: the same seed always
// produces the same bytes, so a report can be compared across runs.
const fs = require('node:fs');
const path = require('node:path');

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Seed of the bytes the live benches append while the file grows. The perf
// runner reuses it so the Qt case appends the same lines.
const GROWTH_SEED = 20261207;

// First timestamp of a generated fixture; every line is one second later.
const FIXTURE_EPOCH_MS = Date.parse('2026-12-06T12:00:00.000Z');

const LEVELS = ['DEBUG', 'INFO', 'WARN', 'ERROR'];
const MODULES = ['api', 'db', 'auth', 'cache', 'worker', 'scheduler'];
const CJK =
  '大供型払活刊乗情著強後訪挙貫行禁保年設会済産任技肉動載並細需康女項非韓慶支了科割律掲検真必闘世多紙称昌注連率筋川評系残源雨入完読転投去州代趣方信邦属男問月吉利治接定急健';

function levelOf(rng) {
  const r = rng() * 100;
  if (r < 8) return 0;
  if (r < 90) return 1;
  if (r < 98) return 2;
  return 3;
}

// One line per call; `seq` keeps every line unique so the engine cannot
// benefit from repeated content. A few long and CJK lines exercise the wrap
// and cell-width paths.
function makeLineFactory(seed) {
  const rng = mulberry32(seed);
  return function makeLine(seq) {
    const level = LEVELS[levelOf(rng)];
    const module = MODULES[(rng() * MODULES.length) | 0];
    const kind = rng();
    let message;
    if (kind < 0.01) {
      message = 'trace=' + 'x'.repeat(480) + ' seq=' + seq;
    } else if (kind < 0.06) {
      const user = ((rng() * 9000) | 0) + 1000;
      const ip = ((rng() * 240) | 0) + 2;
      const tail = CJK[(rng() * CJK.length) | 0] + CJK[(rng() * CJK.length) | 0];
      message = '用户 ' + user + ' 登录成功 来源=10.0.0.' + ip + ' ' + tail;
    } else if (kind < 0.4) {
      const id = ((rng() * 9000) | 0) + 1000;
      const ms = ((rng() * 900) | 0) + 5;
      message = 'request ' + id + ' completed status=200 duration_ms=' + ms;
    } else if (kind < 0.65) {
      const id = ((rng() * 9000) | 0) + 1000;
      const rows = ((rng() * 5000) | 0) + 1;
      const worker = ((rng() * 8) | 0) + 1;
      message = 'job ' + id + ' processed rows=' + rows + ' worker=' + worker;
    } else if (kind < 0.85) {
      const id = ((rng() * 9000) | 0) + 1000;
      const hit = rng() < 0.5 ? 'true' : 'false';
      message = 'cache lookup key=user:' + id + ' hit=' + hit;
    } else {
      const id = ((rng() * 9000) | 0) + 1000;
      const ip = ((rng() * 240) | 0) + 2;
      message = 'user ' + id + ' signed in from 10.0.0.' + ip;
    }
    // The wall clock advances one second per line, like a real log: a fixture whose
    // time runs backwards makes every time-based tool look broken.
    const stamp = new Date(FIXTURE_EPOCH_MS + seq * 1000 + (seq % 1000)).toISOString();
    return stamp + ' ' + level.padEnd(5) + ' [' + module + '] ' + message + '\n';
  };
}

function writeFixture({ targetBytes, outPath, metaPath, seed = 20261206 }) {
  const makeLine = makeLineFactory(seed);
  const started = Date.now();
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const fd = fs.openSync(outPath, 'w');
  let written = 0;
  let lines = 0;
  let buffer = '';
  const CHUNK = 4 * 1024 * 1024;
  while (written < targetBytes) {
    buffer += makeLine(lines);
    lines += 1;
    if (buffer.length >= CHUNK) {
      const bytes = Buffer.byteLength(buffer);
      fs.writeSync(fd, buffer);
      written += bytes;
      buffer = '';
    }
  }
  if (buffer.length > 0) {
    const bytes = Buffer.byteLength(buffer);
    fs.writeSync(fd, buffer);
    written += bytes;
  }
  fs.closeSync(fd);
  const meta = { bytes: written, lines, seed };
  if (metaPath) {
    fs.mkdirSync(path.dirname(metaPath), { recursive: true });
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
  }
  return { outPath, bytes: written, lines, seconds: (Date.now() - started) / 1000 };
}

module.exports = { GROWTH_SEED, makeLineFactory, mulberry32, writeFixture };

if (require.main === module) {
  const repoRoot = path.resolve(__dirname, '..', '..');
  const mb = Number(process.argv[2] || 800);
  const outPath = process.argv[3] || path.join(repoRoot, 'out', 'testdata', `live-bench-${mb}mb.log`);
  const metaPath = process.argv[4] || path.join(repoRoot, 'out', 'testdata', `live-bench-${mb}mb.json`);
  const result = writeFixture({ targetBytes: mb * 1024 * 1024, outPath, metaPath });
  console.log(JSON.stringify(result));
}
