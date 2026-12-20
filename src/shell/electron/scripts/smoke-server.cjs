const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// A packaged server that cannot search is worse than no package: the shell
// starts it, the UI opens a file and the first search takes the process down.
// The smoke runs one search against the binary that is about to ship and fails
// when the process dies or the API answers with an error.

const LISTENING = /listening on (https?:\/\/(?:\[[^\]]+\]|[^:\s/]+):\d+)\s*$/;
const OUTPUT_LIMIT = 4000;
const POLL_INTERVAL_MS = 50;
const STOP_TIMEOUT_MS = 3000;
const EXIT_GRACE_MS = 500;

const SMOKE_LOG = ['alpha', 'needle one', 'beta', 'gamma', 'needle two', 'delta'].join('\n') + '\n';
const SMOKE_PATTERN = 'needle';
const SMOKE_MATCHES = 2;

class SmokeError extends Error {
  constructor(message, output = '') {
    const detail = output.trim();
    super(detail ? `${message}\n--- server output ---\n${detail.slice(-OUTPUT_LIMIT)}` : message);
    this.name = 'SmokeError';
  }
}

function parseServerUrl(line) {
  const match = LISTENING.exec(String(line).trim());
  if (!match) {
    return null;
  }
  try {
    const url = new URL(match[1]);
    if (!['http:', 'https:'].includes(url.protocol) || !url.port) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

function buildSmokeArgs({ token, root }) {
  // --root keeps the generated log inside the allowlist file.open enforces and
  // parks the server's own temporary files in the same throwaway directory.
  return ['--port', '0', '--listen', '127.0.0.1', '--token', token, '--root', root];
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function post(baseUrl, method, body, { token, clientId }) {
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  if (clientId) {
    headers['X-Klogg-Client-Id'] = clientId;
  }
  const response = await fetch(`${baseUrl}/api/${method}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // An error page is not JSON; the status and the raw text are reported.
  }
  return { status: response.status, json, text };
}

function expectValue(method, response, fail) {
  const value = response.json && response.json.value;
  if (response.status !== 200 || !value) {
    throw fail(`${method} answered ${response.status}: ${response.text.slice(0, 400)}`);
  }
  return value;
}

async function waitForListening({ readOutput, deadline, fail }) {
  for (;;) {
    for (const line of readOutput().split(/\r?\n/)) {
      const url = parseServerUrl(line);
      if (url) {
        return url;
      }
    }
    if (Date.now() >= deadline) {
      throw fail('timed out waiting for klogg_server to listen');
    }
    await sleep(POLL_INTERVAL_MS);
  }
}

async function waitForSearch(baseUrl, { searchId, token, clientId, deadline, fail }) {
  for (;;) {
    const progress = await post(baseUrl, 'search.progress', { searchId }, { token, clientId });
    expectValue('search.progress', progress, fail);
    if (progress.json.value.progress >= 1) {
      return;
    }
    if (Date.now() >= deadline) {
      throw fail('search did not finish before the timeout');
    }
    await sleep(POLL_INTERVAL_MS);
  }
}

async function stopChild(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  const finished = new Promise((resolve) => child.once('exit', resolve));
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
    });
    killer.once('error', () => {
      try {
        child.kill();
      } catch {
        // The process already exited.
      }
    });
  } else {
    try {
      child.kill('SIGTERM');
    } catch {
      // The process already exited.
    }
  }
  await Promise.race([finished, sleep(STOP_TIMEOUT_MS)]);
}

function removeRoot(root) {
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (error) {
    console.warn(`cannot remove ${root}: ${error.message}`);
  }
}

// prefixArgs exists for tests: it lets a stub server run under the same
// argument contract as the real binary.
async function runSmoke({ serverPath, prefixArgs = [], timeoutMs = 30000 }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'klogg-pack-smoke-'));
  const logPath = path.join(root, 'smoke.log');
  fs.writeFileSync(logPath, SMOKE_LOG);

  const token = crypto.randomBytes(16).toString('hex');
  const child = spawn(serverPath, [...prefixArgs, ...buildSmokeArgs({ token, root })], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let output = '';
  const collect = (chunk) => {
    output += chunk;
    if (output.length > OUTPUT_LIMIT * 2) {
      output = output.slice(-OUTPUT_LIMIT);
    }
  };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);

  const fail = (message) => new SmokeError(message, output);

  let exitReason = '';
  const crashed = new Promise((_, reject) => {
    child.once('error', (error) => {
      exitReason = `cannot start ${serverPath}: ${error.message}`;
      reject(fail(exitReason));
    });
    child.once('exit', (code, signal) => {
      exitReason = `klogg_server exited before the smoke finished (code=${code ?? 'null'}, signal=${signal ?? 'null'})`;
      reject(fail(exitReason));
    });
  });
  crashed.catch(() => {}); // The race below owns this rejection.

  let timer = null;
  const timedOut = new Promise((_, reject) => {
    timer = setTimeout(() => reject(fail(`server smoke timed out after ${timeoutMs} ms`)), timeoutMs);
    timer.unref?.();
  });
  timedOut.catch(() => {});

  const deadline = Date.now() + timeoutMs;

  const sequence = async () => {
    const baseUrl = await waitForListening({ readOutput: () => output, deadline, fail });

    const connect = await post(baseUrl, 'session.connect', { name: 'pack-smoke', role: 'human' }, { token });
    const clientId = expectValue('session.connect', connect, fail).clientId;

    const open = await post(baseUrl, 'file.open', { path: logPath }, { token, clientId });
    const fileId = expectValue('file.open', open, fail).fileId;

    const search = await post(
      baseUrl,
      'search.run',
      {
        fileId,
        params: {
          pattern: SMOKE_PATTERN,
          isRegex: false,
          caseSensitive: false,
          invertMatch: false,
        },
      },
      { token, clientId },
    );
    const searchId = expectValue('search.run', search, fail).searchId;

    await waitForSearch(baseUrl, { searchId, token, clientId, deadline, fail });

    const result = await post(baseUrl, 'search.matches', { searchId, from: 0, count: 10 }, { token, clientId });
    const matches = expectValue('search.matches', result, fail).matches;
    if (!Array.isArray(matches) || matches.length !== SMOKE_MATCHES) {
      throw fail(
        `search.matches returned ${JSON.stringify(matches)}, expected ${SMOKE_MATCHES} matches for "${SMOKE_PATTERN}"`,
      );
    }
    if (exitReason) {
      throw fail(exitReason);
    }
    return { baseUrl, fileId, searchId, matches };
  };

  try {
    return await Promise.race([sequence(), crashed, timedOut]);
  } catch (error) {
    if (error instanceof SmokeError) {
      throw error;
    }
    // A socket error can land before the child's exit event; wait briefly so a
    // crash is reported with its exit code instead of a bare network failure.
    if (!exitReason) {
      await Promise.race([crashed.then(() => {}, () => {}), sleep(EXIT_GRACE_MS)]);
    }
    throw fail(exitReason ? `${exitReason}: ${error.message}` : `server smoke failed: ${error.message}`);
  } finally {
    clearTimeout(timer);
    await stopChild(child);
    removeRoot(root);
  }
}

module.exports = {
  SMOKE_LOG,
  SMOKE_MATCHES,
  SMOKE_PATTERN,
  SmokeError,
  buildSmokeArgs,
  parseServerUrl,
  runSmoke,
};

if (require.main === module) {
  const serverPath = process.argv[2] || process.env.KLOGG_SERVER_BIN || '';
  if (!serverPath) {
    console.error('usage: node smoke-server.cjs <klogg_server path>');
    process.exit(1);
  }
  runSmoke({ serverPath })
    .then((summary) => {
      console.log(`server smoke: ok (${summary.matches.length} matches for "${SMOKE_PATTERN}")`);
    })
    .catch((error) => {
      console.error(`server smoke failed: ${error.message}`);
      process.exit(1);
    });
}
