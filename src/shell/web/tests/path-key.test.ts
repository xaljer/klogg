import assert from 'node:assert/strict';
import { test } from 'node:test';

import { pathKey } from '../src/lib/path-key.ts';

test('Windows paths compare without case and regardless of the separator', () => {
  assert.equal(pathKey('C:\\Logs\\App.log'), pathKey('c:/logs/app.log'));
  assert.equal(pathKey('C:\\Logs\\App.log'), pathKey('C:\\Logs\\App.log\\'));
  assert.equal(pathKey('C:/Logs/App.log'), 'c:/logs/app.log');
});

test('POSIX paths keep their case', () => {
  assert.notEqual(pathKey('/var/log/App.log'), pathKey('/var/log/app.log'));
  assert.equal(pathKey('/var/log/app.log'), pathKey('/var/log/app.log/'));
  assert.equal(pathKey('/var//log/app.log'), '/var//log/app.log');
});

test('URLs compare by their normalized href, keeping the path case', () => {
  assert.equal(pathKey('HTTP://Example.COM/a/b'), pathKey('http://example.com/a/b'));
  assert.notEqual(pathKey('http://example.com/A'), pathKey('http://example.com/a'));
});

test('an empty path has an empty key', () => {
  assert.equal(pathKey('   '), '');
});
