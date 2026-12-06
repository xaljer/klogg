import assert from 'node:assert/strict';
import test from 'node:test';

import { keepsWindow, planReload } from '../src/lib/projection-reload.ts';

const PAGE = 200;

test('the window is kept only when the caller asks and rows are loaded', () => {
  assert.equal(keepsWindow(true, PAGE), true);
  assert.equal(keepsWindow(true, 0), false);
  assert.equal(keepsWindow(false, PAGE), false);
});

test('a reload that keeps the window keeps the scroll position', () => {
  const plan = planReload({
    keepWindow: true,
    follow: false,
    previousLine: 42,
    nextTotal: 500,
    loadedFrom: 200,
    rowsLength: PAGE,
    page: PAGE,
  });
  assert.equal(plan.revealLine, null);
  assert.equal(plan.targetFrom, 200);
});

test('keeping the window clamps it when the projection shrank', () => {
  const plan = planReload({
    keepWindow: true,
    follow: false,
    previousLine: null,
    nextTotal: 250,
    loadedFrom: 400,
    rowsLength: PAGE,
    page: PAGE,
  });
  assert.equal(plan.targetFrom, 50);
});

test('a replaced result set reopens at the line the user was on', () => {
  const plan = planReload({
    keepWindow: false,
    follow: false,
    previousLine: 42,
    nextTotal: 500,
    loadedFrom: 200,
    rowsLength: PAGE,
    page: PAGE,
  });
  assert.equal(plan.revealLine, 42);
  assert.equal(plan.targetFrom, 0);
});

test('a replaced result set without a previous line opens at the top', () => {
  const plan = planReload({
    keepWindow: false,
    follow: false,
    previousLine: null,
    nextTotal: 500,
    loadedFrom: 200,
    rowsLength: PAGE,
    page: PAGE,
  });
  assert.equal(plan.revealLine, null);
  assert.equal(plan.targetFrom, 0);
});

test('an empty window cannot be kept even when the caller asks', () => {
  const plan = planReload({
    keepWindow: true,
    follow: false,
    previousLine: 42,
    nextTotal: 500,
    loadedFrom: 0,
    rowsLength: 0,
    page: PAGE,
  });
  assert.equal(plan.revealLine, 42);
  assert.equal(plan.targetFrom, 0);
});

test('follow mode keeps the newest page and never reveals', () => {
  for (const keepWindow of [true, false]) {
    const plan = planReload({
      keepWindow,
      follow: true,
      previousLine: 42,
      nextTotal: 500,
      loadedFrom: 200,
      rowsLength: PAGE,
      page: PAGE,
    });
    assert.equal(plan.revealLine, null);
    assert.equal(plan.targetFrom, 300);
  }
});
