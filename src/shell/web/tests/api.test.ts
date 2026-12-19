import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { ApiClient, ApiError } from '../src/lib/api.ts';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test('API requests send a bearer token when configured', async () => {
  let authorization = '';
  globalThis.fetch = async (_input, init) => {
    authorization = (init?.headers as Record<string, string>).Authorization;
    return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 });
  };

  await new ApiClient('local-token').call('system.info');

  assert.equal(authorization, 'Bearer local-token');
});

test('API requests omit authorization when no token is configured', async () => {
  let authorization: string | undefined;
  globalThis.fetch = async (_input, init) => {
    authorization = (init?.headers as Record<string, string>).Authorization;
    return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 });
  };

  await new ApiClient().call('system.info');

  assert.equal(authorization, undefined);
});

test('fs.stat posts the path', async () => {
  let url = '';
  let body = '';
  globalThis.fetch = async (input, init) => {
    url = String(input);
    body = String(init?.body ?? '');
    return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 });
  };

  await new ApiClient().statPath('D:\\logs\\app.log');

  assert.equal(url, '/api/fs.stat');
  assert.deepEqual(JSON.parse(body), { path: 'D:\\logs\\app.log' });
});

test('search.extend posts the search id and exclusive end line', async () => {
  let url = '';
  let body = '';
  globalThis.fetch = async (input, init) => {
    url = String(input);
    body = String(init?.body ?? '');
    return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 });
  };

  await new ApiClient().extendSearch(7, 1234);

  assert.equal(url, '/api/search.extend');
  assert.deepEqual(JSON.parse(body), { searchId: 7, toLine: 1234 });
});

test('search.setContext posts the replacement window', async () => {
  let url = '';
  let body = '';
  globalThis.fetch = async (input, init) => {
    url = String(input);
    body = String(init?.body ?? '');
    return new Response(JSON.stringify({ ok: true, value: { lineCount: 9 } }), { status: 200 });
  };

  const result = await new ApiClient().setSearchContext(7, 2, 3);

  assert.equal(url, '/api/search.setContext');
  assert.deepEqual(JSON.parse(body), { searchId: 7, before: 2, after: 3 });
  assert.equal(result.lineCount, 9);
});

test('search.run carries context options through the params object', async () => {
  let body = '';
  globalThis.fetch = async (_input, init) => {
    body = String(init?.body ?? '');
    return new Response(JSON.stringify({ ok: true, value: { searchId: 9 } }), { status: 200 });
  };

  await new ApiClient().runSearch(3, {
    pattern: 'error',
    caseSensitive: false,
    isRegex: true,
    invertMatch: false,
    contextBefore: 2,
    contextAfter: 4,
  });

  assert.deepEqual(JSON.parse(body).params, {
    pattern: 'error',
    caseSensitive: false,
    isRegex: true,
    invertMatch: false,
    contextBefore: 2,
    contextAfter: 4,
  });
});

test('adopts the client id the server echoes in the response header', async () => {
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ ok: true, value: {} }), {
      status: 200,
      headers: { 'x-klogg-client-id': 'c9' },
    });

  const api = new ApiClient();
  api.clientId = 'c1';
  await api.call('system.info');

  assert.equal(api.clientId, 'c9');
});

test('sends the adopted client id on the following request', async () => {
  const seen: (string | undefined)[] = [];
  let calls = 0;
  globalThis.fetch = async (_input, init) => {
    seen.push((init?.headers as Record<string, string>)['X-Klogg-Client-Id']);
    calls += 1;
    return new Response(JSON.stringify({ ok: true, value: {} }), {
      status: 200,
      headers: calls === 1 ? { 'x-klogg-client-id': 'c7' } : undefined,
    });
  };

  const api = new ApiClient();
  await api.call('system.info');
  await api.call('system.info');

  assert.deepEqual(seen, [undefined, 'c7']);
});

test('disconnect posts session.disconnect with keepalive', async () => {
  let url = '';
  let keepalive: boolean | undefined;
  globalThis.fetch = async (input, init) => {
    url = String(input);
    keepalive = init?.keepalive;
    return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 });
  };

  const api = new ApiClient();
  api.clientId = 'c3';
  api.disconnect();

  assert.equal(url, '/api/session.disconnect');
  assert.equal(keepalive, true);
});

test('a token handed over later is used by the following requests', async () => {
  let authorization = '';
  globalThis.fetch = async (_input, init) => {
    authorization = (init?.headers as Record<string, string>).Authorization;
    return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 });
  };

  const api = new ApiClient();
  api.setToken('from-preload');
  await api.call('system.info');

  assert.equal(authorization, 'Bearer from-preload');
});

test('a request that never answers fails with a Timeout error', async () => {
  globalThis.fetch = (_input, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(new DOMException('The operation was aborted', 'AbortError')),
      );
    });

  const api = new ApiClient();
  api.timeoutMs = 20;

  await assert.rejects(api.call('system.info'), (error: unknown) => {
    return error instanceof ApiError && error.code === 'Timeout';
  });
});
