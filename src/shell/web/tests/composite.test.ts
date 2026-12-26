import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  commonSegmentTitle,
  filenameDateKey,
  inferSegmentOrder,
  MAX_COMPOSITE_SEGMENTS,
  normalizeCompositeSelection,
  resolveOrigin,
  segmentOriginLabel,
} from '../src/lib/composite.ts';

test('composite selection is deduplicated and capped before metadata requests', () => {
  const paths = [
    ' C:\\logs\\app.log ',
    'c:/logs/app.log',
    '',
    ...Array.from({ length: 70 }, (_, index) => `C:\\logs\\part-${index}.log`),
  ];
  const selection = normalizeCompositeSelection(paths);

  assert.equal(selection.paths.length, MAX_COMPOSITE_SEGMENTS);
  assert.equal(selection.paths[0], 'C:\\logs\\app.log');
  assert.equal(selection.paths[1], 'C:\\logs\\part-0.log');
  assert.equal(selection.duplicates, 1);
  assert.equal(selection.truncated, 70 - (MAX_COMPOSITE_SEGMENTS - 1));
});

test('date stamps suggest chronological order regardless of input order', () => {
  const result = inferSegmentOrder([
    { path: 'D:\\logs\\app-2026-12-20.log' },
    { path: 'D:\\logs\\app-2026-12-19.log' },
  ]);
  assert.deepEqual(result.paths, ['D:\\logs\\app-2026-12-19.log', 'D:\\logs\\app-2026-12-20.log']);
  assert.equal(result.reasonKey, 'composite.reason.date');
  assert.equal(result.confidence, 'high');
});

test('compact date and time stamps are recognised', () => {
  assert.equal(filenameDateKey('app_20261220T101500.log'), '20261220101500');
  assert.equal(filenameDateKey('app-2026-12-19.log'), '20261219000000');
  assert.equal(filenameDateKey('part-20261399.log'), null);
  const result = inferSegmentOrder([
    { path: 'app_20261220T101500.log' },
    { path: 'app_20261219T235959.log' },
  ]);
  assert.deepEqual(result.paths, ['app_20261219T235959.log', 'app_20261220T101500.log']);
});

test('rotation suffixes run oldest to newest with the active file last', () => {
  const result = inferSegmentOrder([
    { path: '/var/log/app.log' },
    { path: '/var/log/app.log.10' },
    { path: '/var/log/app.log.2' },
    { path: '/var/log/app.log.1' },
  ]);
  assert.deepEqual(result.paths, [
    '/var/log/app.log.10',
    '/var/log/app.log.2',
    '/var/log/app.log.1',
    '/var/log/app.log',
  ]);
  assert.equal(result.reasonKey, 'composite.reason.rotation');
  assert.equal(result.confidence, 'high');
});

test('explicit numbered segments sort ascending numerically', () => {
  const result = inferSegmentOrder([
    { path: 'part-010.log' },
    { path: 'part-002.log' },
    { path: 'part-001.log' },
  ]);
  assert.deepEqual(result.paths, ['part-001.log', 'part-002.log', 'part-010.log']);
  assert.equal(result.reasonKey, 'composite.reason.chunks');
  assert.equal(result.confidence, 'high');
});

test('fallback uses modification time only as a low-confidence suggestion', () => {
  const result = inferSegmentOrder([
    { path: 'b.log', modifiedMs: 300 },
    { path: 'a.log', modifiedMs: 100 },
    { path: 'c.log', modifiedMs: 200 },
  ]);
  assert.deepEqual(result.paths, ['a.log', 'c.log', 'b.log']);
  assert.equal(result.reasonKey, 'composite.reason.modified');
  assert.equal(result.confidence, 'low');
});

test('no metadata falls back to deterministic natural names, not input order', () => {
  const result = inferSegmentOrder([{ path: 'log10.txt' }, { path: 'log2.txt' }]);
  assert.deepEqual(result.paths, ['log2.txt', 'log10.txt']);
  assert.equal(result.confidence, 'low');
});

test('the common segment title drops the varying numeric tail', () => {
  assert.equal(commonSegmentTitle(['/logs/app.log.2', '/logs/app.log.1', '/logs/app.log']), 'app.log');
  assert.equal(commonSegmentTitle(['part-001.log', 'part-002.log']), 'part');
  assert.equal(commonSegmentTitle(['alpha.log', 'beta.log']), null);
});

test('global lines resolve to a segment-local line without inserting separator rows', () => {
  const segments = [
    {
      path: '/logs/a.log',
      sizeBytes: 10,
      firstLine: 0,
      totalLines: 3,
      maxLineLength: 10,
      encoding: { name: 'UTF-8', confidence: 1 },
      lastModifiedMs: 0,
    },
    {
      path: '/logs/b.log',
      sizeBytes: 10,
      firstLine: 3,
      totalLines: 2,
      maxLineLength: 10,
      encoding: { name: 'UTF-8', confidence: 1 },
      lastModifiedMs: 0,
    },
  ];
  assert.deepEqual(resolveOrigin(segments, 2), {
    segment: segments[0],
    index: 0,
    localLine: 2,
  });
  assert.deepEqual(resolveOrigin(segments, 3), {
    segment: segments[1],
    index: 1,
    localLine: 0,
  });
  assert.equal(resolveOrigin(segments, 5), null);
  assert.equal(segmentOriginLabel(segments, 4), 'b.log:2');
});
