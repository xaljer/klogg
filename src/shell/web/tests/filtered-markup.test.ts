import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  composeRowMarkup,
  type RowMarkupInput,
  type StyledRange,
} from '../src/lib/filtered-markup.ts';
import type { AnsiSegment } from '../src/lib/types.ts';

function row(overrides: Partial<RowMarkupInput>): RowMarkupInput {
  return {
    text: '',
    segments: [],
    wordRanges: [],
    searchRanges: [],
    ruleRanges: [],
    labelRanges: [],
    ansiColors: true,
    rawControls: false,
    ...overrides,
  };
}

function segment(start: number, end: number, fg: string): AnsiSegment {
  return { start, end, fg, bg: '', bold: false, italic: false, underline: false };
}

function styled(start: number, end: number, style: string): StyledRange {
  return { start, end, style };
}

test('ANSI foreground colours the covered run and nothing else', () => {
  const markup = composeRowMarkup(
    row({ text: 'red line', segments: [segment(0, 3, '#ff0000')] }),
  );
  assert.equal(markup, '<span style="color:#ff0000">red</span> line');
});

test('ANSI colours are accepted with or without the alpha/leading hash forms', () => {
  const cases: [string, string][] = [
    ['#ff0000', '<span style="color:#ff0000">red</span>'],
    ['ff0000', '<span style="color:#ff0000">red</span>'],
    ['#80ff0000', '<span style="color:#ff0000">red</span>'],
    ['80ff0000', '<span style="color:#ff0000">red</span>'],
    ['#FF0000', '<span style="color:#ff0000">red</span>'],
  ];
  for (const [fg, expected] of cases) {
    assert.equal(
      composeRowMarkup(row({ text: 'red', segments: [segment(0, 3, fg)] })),
      expected,
      fg,
    );
  }
  for (const fg of ['#ff00', '#ff00000', 'not-a-colour', '#ff0000ff00']) {
    assert.equal(composeRowMarkup(row({ text: 'red', segments: [segment(0, 3, fg)] })), 'red', fg);
  }
});

test('text without ANSI colours is only escaped', () => {
  assert.equal(
    composeRowMarkup(row({ text: 'plain <b> & "q"' })),
    'plain &lt;b&gt; &amp; &quot;q&quot;',
  );
});

test('ANSI spans escape the text they colour', () => {
  const markup = composeRowMarkup(
    row({ text: '<red & "x">', segments: [segment(0, 11, '#ff0000')] }),
  );
  assert.equal(
    markup,
    '<span style="color:#ff0000">&lt;red &amp; &quot;x&quot;&gt;</span>',
  );
});

test('a search match wins over the ANSI colour', () => {
  const markup = composeRowMarkup(
    row({
      text: 'red line',
      segments: [segment(0, 8, '#ff0000')],
      searchRanges: [{ start: 0, end: 3 }],
    }),
  );
  assert.equal(markup, '<mark>red</mark><span style="color:#ff0000"> line</span>');
});

test('ANSI outranks an overlapping highlight rule, like the main view', () => {
  const markup = composeRowMarkup(
    row({
      text: 'red line',
      segments: [segment(0, 3, '#ff0000')],
      ruleRanges: [styled(0, 3, 'color:#00ff00;background:#003300')],
    }),
  );
  assert.equal(markup, '<span style="color:#ff0000">red</span> line');
});

test('an ANSI run drops the rule background it covers', () => {
  const markup = composeRowMarkup(
    row({
      text: 'red line',
      segments: [segment(0, 3, '#ff0000')],
      ruleRanges: [styled(0, 3, 'background:#003300')],
    }),
  );
  assert.equal(markup, '<span style="color:#ff0000">red</span> line');
});

test('a colour label wins over the search match and the ANSI colour', () => {
  const markup = composeRowMarkup(
    row({
      text: 'red line',
      segments: [segment(0, 3, '#ff0000')],
      searchRanges: [{ start: 0, end: 3 }],
      labelRanges: [styled(0, 3, 'color:#000080;background:#a1b7ff')],
    }),
  );
  assert.equal(
    markup,
    '<span class="color-label" style="color:#000080;background:#a1b7ff">red</span> line',
  );
});

test('a word hit outranks every other layer and keeps the rule style', () => {
  const markup = composeRowMarkup(
    row({
      text: 'word rest',
      wordRanges: [{ start: 0, end: 4 }],
      searchRanges: [{ start: 0, end: 4 }],
      ruleRanges: [styled(0, 4, 'color:#111111')],
      labelRanges: [styled(0, 4, 'color:#222222;background:#333333')],
    }),
  );
  assert.equal(markup, '<span class="word-hit" style="color:#111111">word</span> rest');
});

test('strip mode ignores the segments that come with the text', () => {
  const markup = composeRowMarkup(
    row({ text: 'red line', segments: [segment(0, 3, '#ff0000')], ansiColors: false }),
  );
  assert.equal(markup, 'red line');
});

test('unsorted, overlapping and out of range segments stay usable', () => {
  const markup = composeRowMarkup(
    row({
      text: 'red line',
      segments: [
        segment(2, 5, '#00FF00'),
        segment(0, 4, '#FF0000'),
        segment(6, 99, '#123456'),
        segment(5, 5, '#999999'),
        segment(Number.NaN, 2, '#000000'),
      ],
    }),
  );
  assert.equal(
    markup,
    '<span style="color:#ff0000">re</span>' +
      '<span style="color:#00ff00">d </span>' +
      '<span style="color:#00ff00">l</span>' +
      'i<span style="color:#123456">ne</span>',
  );
});

test('a styled run can carry a presentation class next to its style', () => {
  const markup = composeRowMarkup(
    row({
      text: 'red line',
      ruleRanges: [
        { ...styled(0, 3, 'color:#001e80;background:#a1b7ff'), className: 'color-label' },
      ],
    }),
  );
  assert.equal(
    markup,
    '<span class="color-label" style="color:#001e80;background:#a1b7ff">red</span> line',
  );
});

test('invalid colours are dropped instead of reaching the style attribute', () => {
  const markup = composeRowMarkup(
    row({
      text: 'red',
      segments: [segment(0, 3, 'red;background:url(x)'), segment(0, 3, '#ff0000;color:blue')],
    }),
  );
  assert.equal(markup, 'red');
});

test('raw escape sequences are shown as symbols in the raw mode', () => {
  const markup = composeRowMarkup(
    row({ text: '\u001b[31mred\u001b[0m', ansiColors: false, rawControls: true }),
  );
  assert.equal(markup, '␛[31mred␛[0m');
});
