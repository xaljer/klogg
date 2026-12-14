const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { createServerManager } = require('../electron/server.cjs');
const { resolveResources, serverExeName } = require('../electron/paths.cjs');

const repoRoot = path.resolve(__dirname, '..', '..', '..', '..');
const serverPath =
  process.env.KLOGG_SERVER_BIN ||
  path.join(repoRoot, 'out', 'server', 'output', serverExeName);
// Same resolution the app uses in development: the built UI lives in out/web,
// not in a src/shell/web/dist tree.
const webRoot = resolveResources({
  isPackaged: false,
  resourcesPath: '',
  appDir: path.resolve(__dirname, '..'),
}).webRoot;

const canRun = fs.existsSync(serverPath) && fs.existsSync(path.join(webRoot, 'index.html'));

test('starts a real server on an ephemeral port and stops it', { skip: !canRun }, async () => {
  const manager = createServerManager({ serverPath, webRoot });
  try {
    const url = await manager.start({ listenAddress: '127.0.0.1', port: 0 });
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
    const health = await fetch(`${url}/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).ok, true);
    assert.ok(manager.pid > 0);
  } finally {
    await manager.stop();
  }
  assert.equal(manager.pid, 0);
});

test('writes the child output to the log file asynchronously', { skip: !canRun }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'klogg-server-log-'));
  const logFile = path.join(directory, 'server.log');
  const manager = createServerManager({ serverPath, webRoot, logFile });
  try {
    const url = await manager.start({
      listenAddress: '127.0.0.1',
      port: 0,
      token: 'secret-token',
    });
    const response = await fetch(`${url}/health`);
    assert.equal(response.status, 200);
  } finally {
    await manager.stop();
  }

  // stop() resolves after the stream flushed, so the file is complete here.
  const log = fs.readFileSync(logFile, 'utf8');
  assert.match(log, /listening on http:\/\/127\.0\.0\.1:\d+/);
  assert.match(log, /--token <redacted>/);
  assert.equal(log.includes('secret-token'), false);
  fs.rmSync(directory, { recursive: true, force: true });
});
