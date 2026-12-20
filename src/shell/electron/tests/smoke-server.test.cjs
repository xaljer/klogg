const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { buildSmokeArgs, parseServerUrl, runSmoke } = require('../scripts/smoke-server.cjs');

// A stub that speaks the same startup line and API shape as klogg_server, so
// the smoke contract can be exercised without a built binary.
function fakeServerSource(mode) {
  return [
    "const http = require('node:http');",
    `const mode = ${JSON.stringify(mode)};`,
    'const server = http.createServer((request, response) => {',
    "  let body = '';",
    "  request.on('data', (chunk) => { body += chunk; });",
    "  request.on('end', () => {",
    "    const method = request.url.replace('/api/', '');",
    "    if (method === 'search.run' && mode === 'crash-on-search') {",
    '      process.exit(9);',
    '    }',
    "    if (method === 'search.run' && JSON.parse(body).params.isRegex !== false) {",
    '      // The server reads isRegex (default true); reject the request so a',
    '      // smoke that sends the wrong key cannot silently run a regex search.',
    "      response.writeHead(400, { 'Content-Type': 'application/json' });",
    "      response.end(JSON.stringify({ ok: false, error: { code: 'InvalidRequest' } }));",
    '      return;',
    '    }',
    '    const value = {',
    "      'session.connect': { clientId: 'c1', apiVersion: '1.0' },",
    "      'file.open': { fileId: 1 },",
    "      'search.run': { searchId: 1 },",
    "      'search.progress': { searchId: 1, progress: 1, totalMatches: 2 },",
    "      'search.matches': { matches: [1, 4] },",
    '    }[method];',
    '    if (!value) {',
    "      response.writeHead(404, { 'Content-Type': 'application/json' });",
    "      response.end(JSON.stringify({ ok: false, error: { code: 'MethodNotFound' } }));",
    '      return;',
    '    }',
    "    response.writeHead(200, { 'Content-Type': 'application/json' });",
    '    response.end(JSON.stringify({ ok: true, value }));',
    '  });',
    '});',
    "server.listen(0, '127.0.0.1', () => {",
    "  console.log('klogg_server 26.12.06 listening on http://127.0.0.1:' + server.address().port);",
    '});',
    '',
  ].join('\n');
}

function writeFakeServer(mode) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'klogg-smoke-test-'));
  const script = path.join(directory, 'fake-server.cjs');
  fs.writeFileSync(script, fakeServerSource(mode));
  return {
    script,
    cleanup: () => fs.rmSync(directory, { recursive: true, force: true }),
  };
}

test('parses the listening line and rejects anything else', () => {
  assert.equal(
    parseServerUrl('klogg_server 26.12.06 listening on http://127.0.0.1:49152'),
    'http://127.0.0.1:49152',
  );
  assert.equal(parseServerUrl('some other line'), null);
  assert.equal(parseServerUrl('klogg_server listening on http://127.0.0.1'), null);
});

test('builds loopback smoke arguments with a root allowlist', () => {
  assert.deepEqual(buildSmokeArgs({ token: 'secret', root: 'C:\\smoke' }), [
    '--port',
    '0',
    '--listen',
    '127.0.0.1',
    '--token',
    'secret',
    '--root',
    'C:\\smoke',
  ]);
});

test('rejects a binary that cannot be started', async () => {
  await assert.rejects(
    runSmoke({ serverPath: path.join(os.tmpdir(), 'klogg-missing-server'), timeoutMs: 5000 }),
    /cannot start/,
  );
});

test('rejects a server that exits before listening', async () => {
  await assert.rejects(
    runSmoke({ serverPath: process.execPath, timeoutMs: 5000 }),
    /klogg_server exited before the smoke finished/,
  );
});

test('accepts a server that answers the search', async () => {
  const fake = writeFakeServer('ok');
  try {
    const summary = await runSmoke({
      serverPath: process.execPath,
      prefixArgs: [fake.script],
      timeoutMs: 15000,
    });
    assert.equal(summary.matches.length, 2);
  } finally {
    fake.cleanup();
  }
});

test('rejects a server that dies while searching', async () => {
  const fake = writeFakeServer('crash-on-search');
  try {
    await assert.rejects(
      runSmoke({ serverPath: process.execPath, prefixArgs: [fake.script], timeoutMs: 15000 }),
      /klogg_server exited/,
    );
  } finally {
    fake.cleanup();
  }
});
