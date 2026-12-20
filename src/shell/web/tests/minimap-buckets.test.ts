import assert from 'node:assert/strict';
import test from 'node:test';

import { flagColor, sampleLines } from '../src/lib/minimap-buckets.ts';
import type { Palette } from '../src/lib/theme.ts';
import { LineFlagEvent, LineFlagMark, LineFlagMatch } from '../src/lib/types.ts';

const PALETTE = {
  event: '#fff9e2af',
  mark: '#ff74c7ec',
  matchBack: '#fff2c97d',
} as unknown as Palette;

test('an empty space has no samples', () => {
  assert.deepEqual(sampleLines(0), []);
  assert.deepEqual(sampleLines(-5), []);
});

test('the first and the last line are sampled', () => {
  assert.deepEqual(sampleLines(1), [0]);
  assert.deepEqual(sampleLines(10, 4), [0, 3, 6, 9]);
});

test('a space shorter than the sample count is sampled whole', () => {
  assert.deepEqual(sampleLines(3), [0, 1, 2]);
});

test('samples stay inside the space and never repeat', () => {
  for (const total of [1, 2, 7, 999, 1000, 1201, 1_000_000]) {
    for (const count of [1, 2, 17, 1200]) {
      const lines = sampleLines(total, count);
      const wanted = Math.min(count, total);
      assert.ok(lines.length <= wanted, `${total}/${count}: ${lines.length} samples`);
      assert.equal(lines[0], 0);
      if (wanted > 1) {
        assert.equal(lines[lines.length - 1], total - 1);
      }
      for (let i = 0; i < lines.length; i++) {
        assert.ok(lines[i] >= 0 && lines[i] < total);
        if (i > 0) {
          assert.ok(lines[i] > lines[i - 1], `${total}/${count}: not ascending`);
        }
      }
    }
  }
});

test('an event outranks a mark, a mark outranks a match', () => {
  assert.equal(
    flagColor(LineFlagEvent | LineFlagMark | LineFlagMatch, PALETTE),
    '#f9e2af',
  );
  assert.equal(flagColor(LineFlagMark | LineFlagMatch, PALETTE), '#74c7ec');
  assert.equal(flagColor(LineFlagMatch, PALETTE), '#f2c97d');
});

test('the #aarrggbb palette never reaches the canvas as it is', () => {
  // Eight digits read as #rrggbbaa in CSS: the alpha prefix has to go.
  for (const flag of [LineFlagEvent, LineFlagMark, LineFlagMatch]) {
    assert.match(flagColor(flag, PALETTE), /^#[0-9a-f]{6}$/i);
  }
});

test('a line without a known flag has no colour', () => {
  assert.equal(flagColor(0, PALETTE), '');
  assert.equal(flagColor(1 << 20, PALETTE), '');
});
