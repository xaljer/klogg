import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyViewHandoff,
  readViewHandoff,
  stripViewHandoff,
  viewHandoffState,
  type ViewHandoffState,
} from '../src/lib/view-handoff.ts';

/** A pane session record as `CrawlerPane.getSession()` returns it, plus split. */
function session(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    opened: true,
    firstLine: 42,
    currentLine: 50,
    wrap: true,
    follow: false,
    visibility: 'matches',
    split: 37.5,
    searchPattern: 'ERROR & "warn"',
    searchRegex: false,
    searchCase: true,
    searchInvert: true,
    chipMode: false,
    chips: [],
    marks: [1, 2, 3],
    ...overrides,
  };
}

function state(overrides: Partial<ViewHandoffState> = {}): ViewHandoffState {
  return {
    line: 42,
    wrap: true,
    visibility: 'matches',
    split: 37.5,
    search: 'ERROR & "warn"',
    searchCase: true,
    searchRegex: false,
    searchInvert: true,
    ...overrides,
  };
}

test('a session becomes a validated handoff state', () => {
  assert.deepEqual(viewHandoffState(session()), state());
});

test('the handoff keeps only the state the web can express', () => {
  const handoff = viewHandoffState(session());
  assert.ok(handoff);
  for (const key of ['marks', 'chips', 'chipMode', 'currentLine', 'follow', 'opened']) {
    assert.ok(!(key in handoff), `${key} must not be handed over`);
  }
});

test('a missing or empty session has nothing to hand over', () => {
  assert.equal(viewHandoffState(null), null);
  assert.equal(viewHandoffState(undefined), null);
  assert.equal(viewHandoffState({}), null);
});

test('malformed session values are ignored one by one', () => {
  const handoff = viewHandoffState(
    session({
      firstLine: '42',
      wrap: 'yes',
      visibility: 'everything',
      split: 101,
      searchPattern: 42,
      searchCase: null,
      searchRegex: undefined,
      searchInvert: 0,
    }),
  );
  assert.equal(handoff, null);
});

test('the context window travels with the view handoff', () => {
  const handoff = viewHandoffState(
    session({ searchContextMode: 'around', searchContextCount: 12 }),
  );
  assert.equal(handoff?.contextMode, 'around');
  assert.equal(handoff?.contextCount, 12);
  const url = applyViewHandoff(new URL('http://host/?file=a.log'), handoff);
  assert.equal(readViewHandoff(url.search)?.contextMode, 'around');
  assert.equal(readViewHandoff(url.search)?.contextCount, 12);
});

test('malformed context handoff values are dropped', () => {
  const handoff = viewHandoffState(
    session({ searchContextMode: 'sideways', searchContextCount: 1001 }),
  );
  assert.equal(handoff?.contextMode, undefined);
  assert.equal(handoff?.contextCount, undefined);
  assert.equal(readViewHandoff('?contextMode=sideways&contextCount=1001'), null);
});

test('a line 0 is a real top position, not a missing value', () => {
  const handoff = viewHandoffState(session({ firstLine: 0 }));
  assert.equal(handoff?.line, 0);
});

test('line values must be non-negative integers', () => {
  for (const firstLine of [1.5, -1, Number.NaN, Number.POSITIVE_INFINITY, '3']) {
    assert.equal(viewHandoffState(session({ firstLine }))?.line, undefined);
  }
});

test('the split is kept inside 0..100 and rounded to two decimals', () => {
  assert.equal(viewHandoffState(session({ split: 62.3456 }))?.split, 62.35);
  assert.equal(viewHandoffState(session({ split: 0 }))?.split, 0);
  assert.equal(viewHandoffState(session({ split: 100 }))?.split, 100);
  assert.equal(viewHandoffState(session({ split: 100.5 }))?.split, undefined);
  assert.equal(viewHandoffState(session({ split: -0.5 }))?.split, undefined);
});

test('only non-empty search text is handed over', () => {
  assert.equal(viewHandoffState(session({ searchPattern: '' }))?.search, undefined);
  assert.equal(viewHandoffState(session({ searchPattern: '  ' }))?.search, '  ');
  assert.equal(viewHandoffState(session({ searchPattern: 'a'.repeat(4000) }))?.search?.length, 4000);
});

test('only known visibility values are handed over', () => {
  for (const visibility of [
    'marks-matches',
    'marks-matches-events',
    'marks',
    'matches',
    'events',
  ]) {
    assert.equal(viewHandoffState(session({ visibility }))?.visibility, visibility);
  }
  assert.equal(viewHandoffState(session({ visibility: 'Marks' }))?.visibility, undefined);
});

test('state round-trips through the URL', () => {
  const url = new URL(
    'http://127.0.0.1:18080/?file=C%3A%5Clogs%5Ca.log&window=w2&token=secret',
  );
  applyViewHandoff(url, state());
  assert.deepEqual(readViewHandoff(url.search), state());
  assert.equal(url.searchParams.get('file'), 'C:\\logs\\a.log');
  assert.equal(url.searchParams.get('window'), 'w2');
  assert.equal(url.searchParams.get('token'), 'secret');
});

test('all parameters survive values full of URL syntax', () => {
  const search = 'Ünïcode 中文 🙂 & a=b? #tag +100% / [x] {y}\nsecond line';
  const handoff = state({ search, visibility: 'marks-matches-events', split: 12.25 });
  const url = applyViewHandoff(new URL('http://host/'), handoff);
  assert.deepEqual(readViewHandoff(url.search), handoff);
});

test('a long search pattern is encoded without truncation', () => {
  const search = `${'INFO|'.repeat(2000)}done`;
  const url = applyViewHandoff(new URL('http://host/'), state({ search }));
  assert.equal(readViewHandoff(url.search)?.search, search);
});

test('false booleans are encoded and read back as false, not omitted', () => {
  const handoff = state({ wrap: false, searchCase: false, searchRegex: false, searchInvert: false });
  const url = applyViewHandoff(new URL('http://host/'), handoff);
  for (const key of ['wrap', 'searchCase', 'searchRegex', 'searchInvert']) {
    assert.equal(url.searchParams.get(key), '0');
  }
  assert.deepEqual(readViewHandoff(url.search), handoff);
});

test('applying a missing state clears stale handoff parameters', () => {
  const url = new URL(
    'http://host/?file=a.log&line=5&wrap=1&visibility=marks&split=10&search=x&searchCase=1&searchRegex=0&searchInvert=1&keep=1',
  );
  applyViewHandoff(url, null);
  assert.equal(url.searchParams.get('file'), 'a.log');
  assert.equal(url.searchParams.get('keep'), '1');
  assert.deepEqual(readViewHandoff(url.search), null);
});

test('applying a state replaces stale handoff values', () => {
  const url = new URL('http://host/?file=a.log&line=5&visibility=events&search=old');
  applyViewHandoff(url, state({ line: 7 }));
  assert.equal(url.searchParams.get('line'), '7');
  assert.equal(url.searchParams.get('visibility'), 'matches');
  assert.equal(url.searchParams.get('search'), 'ERROR & "warn"');
  assert.equal(url.searchParams.get('file'), 'a.log');
});

test('stripping removes exactly the handoff parameters', () => {
  const url = new URL(
    'http://host/?file=a.log&line=5&wrap=1&visibility=marks&split=10&search=x&searchCase=1&searchRegex=0&searchInvert=1&window=w1&token=t',
  );
  stripViewHandoff(url);
  assert.equal(url.search, '?file=a.log&window=w1&token=t');
});

test('stripping a clean URL keeps it unchanged', () => {
  const url = new URL('http://host/?file=a.log&window=w1');
  stripViewHandoff(url);
  assert.equal(url.search, '?file=a.log&window=w1');
});

test('an empty query string has no handoff', () => {
  assert.equal(readViewHandoff(''), null);
  assert.equal(readViewHandoff('?'), null);
  assert.equal(readViewHandoff('?file=a.log'), null);
});

test('invalid lines are dropped instead of clamped', () => {
  for (const value of ['-1', '1.5', 'abc', '1e3', '0x10', '']) {
    assert.equal(readViewHandoff(`?line=${value}`), null, `line=${value}`);
  }
  assert.equal(readViewHandoff('?line=0')?.line, 0);
  assert.equal(readViewHandoff('?line=9007199254740992'), null);
});

test('invalid splits and booleans are dropped', () => {
  assert.equal(readViewHandoff('?split=100.5'), null);
  assert.equal(readViewHandoff('?split=-1'), null);
  assert.equal(readViewHandoff('?split=abc'), null);
  assert.equal(readViewHandoff('?wrap=true'), null);
  assert.equal(readViewHandoff('?wrap=yes'), null);
  assert.equal(readViewHandoff('?searchCase=2'), null);
});

test('the split is rounded when read back', () => {
  assert.equal(readViewHandoff('?split=33.333')?.split, 33.33);
});

test('unknown visibility is ignored but the rest is kept', () => {
  assert.deepEqual(readViewHandoff('?visibility=all&line=3'), { line: 3 });
});

test('an empty search parameter is ignored', () => {
  assert.equal(readViewHandoff('?search='), null);
  assert.deepEqual(readViewHandoff('?search=&wrap=1'), { wrap: true });
});

test('a handoff with only the search text round-trips', () => {
  const handoff: ViewHandoffState = { search: 'needle' };
  const url = applyViewHandoff(new URL('http://host/?file=a.log'), handoff);
  assert.deepEqual(readViewHandoff(url.search), handoff);
  assert.equal(url.searchParams.get('line'), null);
});
