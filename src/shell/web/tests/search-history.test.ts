import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import {
  clearSearchHistory,
  loadSearchHistory,
  mergeSearchHistory,
  rememberSearch,
  removeSearchHistory,
  searchHistoryFor,
} from '../src/lib/search-history.ts';
import { installMemoryStorage } from './support/local-storage.ts';

const memory = installMemoryStorage();

beforeEach(() => {
  memory.clear();
});

test('search history trims, deduplicates and moves entries to the front', () => {
  assert.deepEqual(rememberSearch('  INFO  '), ['INFO']);
  rememberSearch('WARN');
  assert.deepEqual(loadSearchHistory(), ['WARN', 'INFO']);
  rememberSearch('INFO');
  assert.deepEqual(loadSearchHistory(), ['INFO', 'WARN']);
});

test('search history ignores blank patterns', () => {
  rememberSearch('INFO');
  assert.deepEqual(rememberSearch('   '), ['INFO']);
});

test('search history removal keeps the rest of the list', () => {
  rememberSearch('one');
  rememberSearch('two');
  assert.deepEqual(removeSearchHistory('one'), ['two']);
  assert.deepEqual(loadSearchHistory(), ['two']);
});

test('the pane list leads with its own patterns and follows with the global ones', () => {
  rememberSearch('global-older');
  rememberSearch('global-newer');
  assert.deepEqual(mergeSearchHistory(['mine-1', 'mine-2'], loadSearchHistory()), [
    'mine-1',
    'mine-2',
    'global-newer',
    'global-older',
  ]);
});

test('a pattern both the pane and the global history know is listed once', () => {
  rememberSearch('shared');
  rememberSearch('other');
  assert.deepEqual(mergeSearchHistory(['shared'], loadSearchHistory()), ['shared', 'other']);
});

test('the merged list drops blanks, duplicates and respects the limit', () => {
  rememberSearch('a');
  rememberSearch('b');
  assert.deepEqual(mergeSearchHistory(['  ', 'a', 'a'], loadSearchHistory(), 5), ['a', 'b']);
});

test('what a pane shows picks up the searches another pane ran', () => {
  rememberSearch('from-tab-a');
  assert.deepEqual(searchHistoryFor([]), ['from-tab-a']);
  rememberSearch('from-tab-b');
  assert.deepEqual(searchHistoryFor([]), ['from-tab-b', 'from-tab-a']);
});

test('search history clear removes the storage key', () => {
  rememberSearch('one');
  clearSearchHistory();
  assert.deepEqual(loadSearchHistory(), []);
  assert.equal(localStorage.getItem('klogg.web.searchHistory'), null);
});

test('the limit is clamped to the range the stored list holds', () => {
  for (const pattern of ['a', 'b', 'c', 'd', 'e', 'f']) {
    rememberSearch(pattern);
  }
  // Below the floor a pane still gets five entries.
  assert.equal(loadSearchHistory(1).length, 5);
  // Above the ceiling the list never grows past what storage holds.
  const many = Array.from({ length: 250 }, (_, index) => `pattern-${index}`);
  assert.equal(mergeSearchHistory(many, [], 1000).length, 200);
});
