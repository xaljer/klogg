import assert from 'node:assert/strict';
import test from 'node:test';

import { measureFont } from '../src/lib/font-metrics.ts';

test('measuring without a DOM still yields a usable box', () => {
  const box = measureFont(13, 'monospace');
  assert.ok(box.width > 0 && box.height > 0);
  assert.ok(measureFont(26, 'monospace').height > box.height);
});
