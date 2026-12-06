import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ApiClient } from '../src/lib/api.ts';
import { applyLocale, trNow } from '../src/lib/i18n.ts';
import { checkLocalOpen, isRemoteTarget } from '../src/lib/open-guard.ts';
import type { PathStat } from '../src/lib/types.ts';

function clientAnswering(answer: PathStat | Error): ApiClient {
  const client = new ApiClient();
  client.call = (async () => {
    if (answer instanceof Error) {
      throw answer;
    }
    return answer;
  }) as unknown as ApiClient['call'];
  return client;
}

const missing: PathStat = {
  exists: false,
  isRegularFile: false,
  isDirectory: false,
  sizeBytes: 0,
};
const regularFile: PathStat = {
  exists: true,
  isRegularFile: true,
  isDirectory: false,
  sizeBytes: 120,
};
const folder: PathStat = {
  exists: true,
  isRegularFile: false,
  isDirectory: true,
  sizeBytes: 0,
};

test('a URL is left to the server', async () => {
  assert.equal(isRemoteTarget('http://host/app.log'), true);
  assert.equal(isRemoteTarget('HTTPS://host/app.log'), true);
  assert.equal(isRemoteTarget('D:\\logs\\app.log'), false);
  assert.equal(isRemoteTarget('/var/log/app.log'), false);
  // The server never sees the path, so a missing answer cannot block the open.
  assert.deepEqual(await checkLocalOpen(clientAnswering(missing), 'http://host/app.log'), {
    ok: true,
  });
});

test('a file that exists may be opened', async () => {
  assert.deepEqual(await checkLocalOpen(clientAnswering(regularFile), 'D:\\logs\\app.log'), {
    ok: true,
  });
});

test('a path that does not exist is blocked', async () => {
  assert.deepEqual(await checkLocalOpen(clientAnswering(missing), 'D:\\logs\\gone.log'), {
    ok: false,
    key: 'open.missing',
    vars: { path: 'D:\\logs\\gone.log' },
  });
});

test('a path that is not a file is blocked', async () => {
  assert.deepEqual(await checkLocalOpen(clientAnswering(folder), 'D:\\logs'), {
    ok: false,
    key: 'open.notAFile',
    vars: { path: 'D:\\logs' },
  });
});

test('a server that cannot answer leaves the open to itself', async () => {
  const refusal = new Error('Forbidden: path is outside the configured root');
  assert.deepEqual(await checkLocalOpen(clientAnswering(refusal), 'D:\\elsewhere.log'), {
    ok: true,
  });
});

test('both languages translate the blocking keys', () => {
  for (const key of ['open.missing', 'open.notAFile'] as const) {
    for (const language of ['zh-CN', 'en'] as const) {
      applyLocale(language);
      const text = trNow(key, { path: 'D:\\logs\\gone.log' });
      assert.ok(text !== key, language + ' has no translation for ' + key);
      assert.ok(text.includes('D:\\logs\\gone.log'), language + ' dropped the path: ' + text);
    }
  }
});
