const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const { fileArguments } = require('../electron/cli-args.cjs');

test('files on the command line become tabs', () => {
  const appPath = path.resolve('app');
  const existing = new Set(['notes.log']);
  const files = fileArguments(
    [path.resolve('klogg.exe'), '--user-data-dir=C:\\data', '-v', 'C:\\logs\\a.log', 'notes.log', 'some-flag-value'],
    { appPath, exists: (file) => existing.has(file) },
  );
  assert.deepEqual(files, ['C:\\logs\\a.log', 'notes.log']);
});

test('the application path and bare words are not files', () => {
  const appPath = path.resolve('app');
  const files = fileArguments([path.resolve('klogg.exe'), appPath, 'random', '.'], {
    appPath,
    exists: () => false,
  });
  assert.deepEqual(files, []);
});

test('relative paths reach the file list even before they exist', () => {
  const files = fileArguments(['klogg.exe', 'logs/today.log', './other.log'], {
    appPath: path.resolve('app'),
    exists: () => false,
  });
  assert.deepEqual(files, ['logs/today.log', './other.log']);
});
