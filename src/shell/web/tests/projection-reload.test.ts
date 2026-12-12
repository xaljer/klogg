import assert from 'node:assert/strict';
import test from 'node:test';

import { keepsWindow, planReload } from '../src/lib/projection-reload.ts';

const PAGE = 200;

test('the window is kept only when the caller asks and rows are loaded', () => {
  assert.equal(keepsWindow(true, PAGE), true);
  assert.equal(keepsWindow(true, 0), false);
  assert.equal(keepsWindow(false, PAGE), false);
});

test('a reload that keeps the window keeps the first row', () => {
  const plan = planReload({
    keepWindow: true,
    follow: false,
    previousLine: 42,
    previousFirst: 240,
    rowsLength: PAGE,
    nextTotal: 500,
  });
  assert.equal(plan.revealLine, null);
  assert.equal(plan.target, 240);
});

test('a replaced result set reopens at the line the user was on', () => {
  const plan = planReload({
    keepWindow: false,
    follow: false,
    previousLine: 42,
    previousFirst: 240,
    rowsLength: PAGE,
    nextTotal: 500,
  });
  assert.equal(plan.revealLine, 42);
  assert.equal(plan.target, 0);
});

test('a replaced result set without a previous line opens at the top', () => {
  const plan = planReload({
    keepWindow: false,
    follow: false,
    previousLine: null,
    previousFirst: 240,
    rowsLength: PAGE,
    nextTotal: 500,
  });
  assert.equal(plan.revealLine, null);
  assert.equal(plan.target, 0);
});

test('an empty window cannot be kept even when the caller asks', () => {
  const plan = planReload({
    keepWindow: true,
    follow: false,
    previousLine: 42,
    previousFirst: 0,
    rowsLength: 0,
    nextTotal: 500,
  });
  assert.equal(plan.revealLine, 42);
  assert.equal(plan.target, 0);
});

test('follow mode reopens at the end and never reveals', () => {
  for (const keepWindow of [true, false]) {
    const plan = planReload({
      keepWindow,
      follow: true,
      previousLine: 42,
      previousFirst: 240,
      rowsLength: PAGE,
      nextTotal: 500,
    });
    assert.equal(plan.revealLine, null);
    assert.equal(plan.target, 500);
  }
});
