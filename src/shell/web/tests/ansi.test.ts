import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  ANSI_PROCESSING_VALUES,
  DEFAULT_ANSI_PROCESSING,
  isAnsiProcessing,
  lineAnsiMode,
  normalizeAnsiProcessing,
  renderAnsiOption,
} from '../src/lib/ansi.ts';

test('the ansi setting defaults to rendered colours and rejects unknown modes', () => {
  assert.equal(DEFAULT_ANSI_PROCESSING, 'renderColors');
  assert.deepEqual([...ANSI_PROCESSING_VALUES], ['none', 'strip', 'renderColors']);
  for (const mode of ANSI_PROCESSING_VALUES) {
    assert.equal(isAnsiProcessing(mode), true);
    assert.equal(normalizeAnsiProcessing(mode), mode);
  }
  for (const value of [undefined, null, '', 'raw', 'RenderColors', 0, {}, []]) {
    assert.equal(isAnsiProcessing(value), false);
    assert.equal(normalizeAnsiProcessing(value), 'renderColors');
  }
});

test('the line requests map the mode to the server vocabulary', () => {
  assert.equal(lineAnsiMode('none'), 'raw');
  assert.equal(lineAnsiMode('strip'), 'strip');
  assert.equal(lineAnsiMode('renderColors'), 'segments');
});

test('the render requests pass the mode through unchanged', () => {
  for (const mode of ANSI_PROCESSING_VALUES) {
    assert.equal(renderAnsiOption(mode), mode);
  }
});
