import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_LINE_HEIGHT,
  cellHeight,
  cellWidth,
  type FontBox,
} from '../src/lib/typography.ts';

const BOX: FontBox = { width: 7.8, height: 15.6 };

test('default line height matches the value both views start from', () => {
  assert.equal(DEFAULT_LINE_HEIGHT, 1.2);
});

test('cell height rounds the em box the way xterm does', () => {
  // ceil(15.6) = 16 device px, 16 * 1.2 = 19.2, floored to 19.
  assert.equal(cellHeight(BOX, 1.2, 1), 19);
  assert.equal(cellHeight(BOX, 1, 1), 16);
  assert.equal(cellHeight(BOX, 1.5, 1), 24);
});

test('cell height follows the device pixel ratio', () => {
  // ceil(15.6 * 1.25) = 20 device px, 20 * 1.2 = 24, so 24 / 1.25 CSS px.
  assert.equal(cellHeight(BOX, 1.2, 1.25), 19.2);
  // ceil(15.6 * 2) = 32 device px, 32 * 1.2 = 38.4, floored to 38, so 19 CSS px.
  assert.equal(cellHeight(BOX, 1.2, 2), 19);
});

test('cell height grows with the em box, not with the font size alone', () => {
  const taller: FontBox = { width: 7.8, height: 17 };
  assert.ok(cellHeight(taller, 1.2, 1) > cellHeight(BOX, 1.2, 1));
});

test('cell width keeps the advance and adds letter spacing in device pixels', () => {
  assert.equal(cellWidth(BOX, 1), 7.8);
  assert.equal(cellWidth(BOX, 1, 1), 8.8);
  assert.equal(cellWidth(BOX, 2), 7.8);
  assert.equal(cellWidth(BOX, 2, 1), 8.3);
});
