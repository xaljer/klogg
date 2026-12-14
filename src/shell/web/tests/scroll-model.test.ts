import assert from 'node:assert/strict';
import test from 'node:test';

import {
  clampFirst,
  createScrollModel,
  maxFirst,
  windowCount,
  windowCovers,
  windowFor,
  type WindowPolicy,
} from '../src/lib/scroll-model.ts';

const FILE: WindowPolicy = { lead: 0, overscan: 6, cap: 2000, floor: 0 };
const PAGE: WindowPolicy = { lead: 8, overscan: 12, cap: 2000, floor: 200 };

test('the range is the desktop one: the last line scrolls one row up', () => {
  assert.equal(maxFirst(100, 30), 71);
  assert.equal(maxFirst(10, 30), 0);
  assert.equal(maxFirst(0, 30), 0);
});

test('a position is clamped into the range and floored', () => {
  assert.equal(clampFirst(-5, 1000, 30), 0);
  assert.equal(clampFirst(10_000, 1000, 30), 971);
  assert.equal(clampFirst(12.9, 1000, 30), 12);
  assert.equal(clampFirst(Number.NaN, 1000, 30), 0);
});

test('a window is the visible rows plus the policy margins', () => {
  assert.equal(windowCount(30, FILE), 36);
  assert.equal(windowCount(30, { ...FILE, overscan: 24 }), 54);
  assert.equal(windowCount(2000, FILE), 2000);
  // The floor keeps a short pane from re-reading on every row.
  assert.equal(windowCount(30, PAGE), 200);
  assert.equal(windowCount(300, PAGE), 320);
});

test('a window that fits starts at the first row', () => {
  assert.deepEqual(windowFor(100, 30, 1000, FILE), { from: 100, count: 36 });
  assert.deepEqual(windowFor(0, 30, 10, FILE), { from: 0, count: 10 });
  assert.deepEqual(windowFor(0, 30, 0, FILE), { from: 0, count: 0 });
});

test('the tail window is pulled up so it stays full and still covers the row', () => {
  const tail = windowFor(995, 30, 1000, FILE);
  assert.deepEqual(tail, { from: 964, count: 36 });
  assert.ok(windowCovers(tail, 995));
});

test('a lead keeps rows above the first row and stops at the top', () => {
  assert.deepEqual(windowFor(500, 30, 1000, PAGE), { from: 492, count: 200 });
  assert.deepEqual(windowFor(3, 30, 1000, PAGE), { from: 0, count: 200 });
});

test('coverage is half open', () => {
  const window = { from: 10, count: 5 };
  assert.equal(windowCovers(window, 10), true);
  assert.equal(windowCovers(window, 14), true);
  assert.equal(windowCovers(window, 9), false);
  assert.equal(windowCovers(window, 15), false);
  assert.equal(windowCovers({ from: 0, count: 0 }, 0), false);
});

test('a policy change sizes the next seek and keeps the loaded window', () => {
  const model = createScrollModel(PAGE);
  model.setTotal(1000);
  model.setVisible(30);
  const first = model.seek(0);
  assert.ok(first);
  assert.equal(first.window.count, 200);
  model.settle(first.seq, first.window);

  // The rows already loaded still answer the current position.
  assert.equal(model.seek(0), null);

  model.setPolicy(FILE);
  const next = model.seek(500);
  assert.ok(next);
  assert.deepEqual(next.window, { from: 500, count: 36 });
});

function readyModel(total: number, visible: number, first: number) {
  const model = createScrollModel(PAGE);
  model.setTotal(total);
  model.setVisible(visible);
  const plan = model.seek(first);
  assert.ok(plan);
  model.settle(plan.seq, plan.window);
  return model;
}

test('a seek keeps the loaded window on screen until its answer lands', () => {
  const model = readyModel(1000, 30, 100);
  assert.equal(model.state.phase, 'ready');
  const plan = model.seek(900);
  assert.ok(plan);
  const seeking = model.state;
  assert.equal(seeking.phase, 'seeking');
  assert.equal(seeking.first, 100);
  assert.equal(seeking.target, 900);
  assert.deepEqual(seeking.window, { from: 92, count: 200 });
  model.settle(plan.seq, plan.window);
  assert.equal(model.state.phase, 'ready');
  assert.equal(model.state.first, 900);
});

test('a seek is clamped into the range', () => {
  const model = readyModel(1000, 30, 100);
  assert.ok(model.seek(10_000));
  assert.equal(model.state.target, 971);
  assert.ok(model.seek(-5));
  assert.equal(model.state.target, 0);
});

test('a shrinking space pulls the position and the window back in', () => {
  const model = readyModel(1000, 30, 900);
  model.setTotal(100);
  const state = model.state;
  assert.equal(state.target, 71);
  assert.equal(state.first, 71);
  assert.ok(state.window.from + state.window.count <= 100);
});

test('an answer for an older plan changes nothing', () => {
  const model = readyModel(1000, 30, 100);
  const stale = model.seek(400);
  const fresh = model.seek(800);
  assert.ok(stale && fresh);
  assert.equal(model.settle(stale.seq, stale.window), false);
  assert.equal(model.state.phase, 'seeking');
  assert.equal(model.state.first, 100);
  assert.equal(model.settle(fresh.seq, fresh.window), true);
  assert.equal(model.state.first, 800);
});

test('a failed read keeps the last window and recovers on the next seek', () => {
  const model = readyModel(1000, 30, 100);
  const plan = model.seek(600);
  assert.ok(plan);
  model.fail(plan.seq);
  const failed = model.state;
  assert.equal(failed.phase, 'failed');
  assert.deepEqual(failed.window, { from: 92, count: 200 });
  // The failed window covers 600, but its rows never arrived.
  const retry = model.seek(600);
  assert.ok(retry);
  model.settle(retry.seq, retry.window);
  assert.equal(model.state.phase, 'ready');
});

test('a row inside the loaded window needs no read', () => {
  const model = readyModel(1000, 30, 100);
  const seq = model.state.seq;
  assert.equal(model.seek(150), null);
  assert.equal(model.state.seq, seq);
  assert.equal(model.state.first, 150);
  assert.equal(model.state.phase, 'ready');
});

test('a taller pane asks for a larger window', () => {
  const model = readyModel(1000, 30, 100);
  // The loaded window covers the row but not the rows the taller pane shows.
  assert.equal(model.seek(100), null);
  model.setVisible(300);
  const plan = model.seek(100);
  assert.ok(plan);
  assert.equal(plan.window.count, 320);
});

test('invalidating keeps the position but reads the window again', () => {
  const model = readyModel(1000, 30, 100);
  model.invalidate();
  assert.equal(model.state.first, 100);
  assert.deepEqual(model.state.window, { from: 0, count: 0 });
  const plan = model.seek(100);
  assert.ok(plan);
  assert.deepEqual(plan.window, { from: 92, count: 200 });
});

test('going back inside the loaded window voids the read in flight', () => {
  const model = readyModel(1000, 30, 100);
  const plan = model.seek(600);
  assert.ok(plan);
  // The user went back inside the window that is still on screen: no new read.
  assert.equal(model.seek(150), null);
  assert.equal(model.state.first, 150);
  assert.equal(model.state.phase, 'ready');
  // The rows for 600 must not replace the window that is on screen.
  assert.equal(model.settle(plan.seq, plan.window), false);
  const state = model.state;
  assert.deepEqual(state.window, { from: 92, count: 200 });
  assert.equal(state.first, 150);
  assert.equal(state.phase, 'ready');
});

test('asking twice for a position a read already covers reads once', () => {
  const model = readyModel(1000, 30, 100);
  const plan = model.seek(600);
  assert.ok(plan);
  const seq = model.state.seq;
  // A second click on the same spot, and a nudge inside the window that is
  // already being read, are answered by that one read.
  assert.equal(model.seek(600), null);
  assert.equal(model.seek(610), null);
  assert.equal(model.state.seq, seq);
  assert.equal(model.state.target, 610);
  assert.equal(model.settle(plan.seq, plan.window), true);
  assert.equal(model.state.phase, 'ready');
  assert.equal(model.state.first, 610);
});

test('an answer that no longer covers the target leaves the pane seeking', () => {
  const model = readyModel(1000, 30, 100);
  const plan = model.seek(600);
  assert.ok(plan);
  // A short answer: the rows are real, but they stop before the target.
  assert.equal(model.settle(plan.seq, { from: plan.window.from, count: 5 }), true);
  const state = model.state;
  assert.equal(state.phase, 'seeking');
  assert.equal(state.first, 100);
  assert.deepEqual(state.window, { from: plan.window.from, count: 5 });
});
