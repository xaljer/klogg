import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { ApiError } from '../src/lib/api.ts';
import {
  clearNotices,
  describeError,
  dismissNotice,
  mergeNotice,
  noticeIdentity,
  noticeSnapshot,
  notify,
  resolveTimeout,
  setNoticeDebug,
  type Notice,
} from '../src/lib/notice.ts';

afterEach(() => {
  clearNotices();
  setNoticeDebug(false);
});

function notice(level: Notice['level'], key: string, id: number): Notice {
  return { id, level, key, expiresAt: 0 };
}

test('every notice disappears after five seconds unless the call site overrides it', () => {
  assert.equal(resolveTimeout(), 5000);
  assert.equal(resolveTimeout(4000), 4000);
  assert.equal(resolveTimeout(0), 5000);
  assert.equal(resolveTimeout(Number.NaN), 5000);
});

test('a notice keeps its key and vars so the host can translate it', () => {
  notify.error('crawler.openFailed', { reason: 'FileNotFound: missing.log' });
  const [only] = noticeSnapshot();
  assert.equal(only.level, 'error');
  assert.equal(only.key, 'crawler.openFailed');
  assert.deepEqual(only.vars, { reason: 'FileNotFound: missing.log' });
  assert.ok(only.expiresAt > Date.now(), 'a notice must expire on its own');
});

test('the same level and key refresh one notice instead of stacking', () => {
  notify.warning('crawler.invalidPattern');
  const first = noticeSnapshot()[0];
  notify.warning('crawler.invalidPattern', { reason: 'unbalanced (' });
  const list = noticeSnapshot();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, first.id);
  assert.deepEqual(list[0].vars, { reason: 'unbalanced (' });
});

test('a full queue drops the oldest notice that is not an error', () => {
  notify.error('e1');
  notify.warning('w1');
  notify.warning('w2');
  notify.warning('w3');
  assert.deepEqual(
    noticeSnapshot().map((item) => item.key),
    ['e1', 'w2', 'w3'],
  );
  const merged = mergeNotice(
    [notice('error', 'e1', 1), notice('error', 'e2', 2), notice('error', 'e3', 3)],
    notice('error', 'e4', 4),
  );
  assert.deepEqual(
    merged.map((item) => item.key),
    ['e2', 'e3', 'e4'],
  );
  assert.equal(noticeIdentity('error', 'x'), 'error|x');
});

test('an internal failure is logged and stays hidden until the debug switch is on', (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  notify.internal(new Error('boom'), 'search.matches');
  assert.equal(noticeSnapshot().length, 0);
  assert.equal(logged.mock.callCount(), 1);

  setNoticeDebug(true);
  notify.internal(new ApiError('SearchCancelled', 'search cancelled: 3', 409), 'search.matches');
  const [only] = noticeSnapshot();
  assert.equal(only.level, 'internal');
  assert.equal(only.key, 'notice.internal');
  assert.equal(only.detail, 'search.matches: SearchCancelled: search cancelled: 3');
  assert.ok(only.expiresAt > Date.now(), 'a notice must expire on its own');

  setNoticeDebug(false);
  assert.equal(noticeSnapshot().length, 0);
});

test('internal failures from different places stay side by side', (t) => {
  t.mock.method(console, 'error', () => {});
  setNoticeDebug(true);
  notify.internal(new Error('boom'), 'marks.list');
  notify.internal(new Error('boom'), 'filtered.count');
  notify.internal(new Error('boom again'), 'marks.list');
  assert.deepEqual(
    noticeSnapshot().map((item) => item.detail),
    ['marks.list: boom again', 'filtered.count: boom'],
  );
});

test('describeError keeps the server code and message', () => {
  assert.equal(describeError(new ApiError('FileNotFound', 'missing.log', 404)), 'FileNotFound: missing.log');
  assert.equal(describeError(new Error('plain')), 'plain');
  assert.equal(describeError('text'), 'text');
  assert.equal(describeError(undefined), 'undefined');
});

test('dismiss and clear remove notices', () => {
  notify.error('e1');
  notify.warning('w1');
  dismissNotice(noticeSnapshot()[0].id);
  assert.deepEqual(
    noticeSnapshot().map((item) => item.key),
    ['w1'],
  );
  clearNotices();
  assert.equal(noticeSnapshot().length, 0);
});

test('a notice with a timeout disappears on its own', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  notify.success('crawler.copied');
  assert.equal(noticeSnapshot().length, 1);
  t.mock.timers.tick(4999);
  assert.equal(noticeSnapshot().length, 1);
  t.mock.timers.tick(1);
  assert.equal(noticeSnapshot().length, 0);
});
