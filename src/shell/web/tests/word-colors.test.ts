import assert from 'node:assert/strict';
import test from 'node:test';

import { themeList, themes } from '../src/lib/theme.ts';
import { resolveWordHighlightColors } from '../src/lib/word-colors.ts';

const DEFAULTS = {
  customWordHighlightColors: false,
  wordHighlightBackground: '#89b4fa',
  wordHighlightForeground: '#1e1e2e',
};

test('without an override the selection highlight follows the theme palette', () => {
  for (const theme of themeList) {
    const colors = resolveWordHighlightColors(theme, DEFAULTS);
    assert.equal(
      colors.cssBack,
      `#${theme.palette.selectionBack.slice(3)}`,
      `${theme.id} background`,
    );
    assert.equal(
      colors.cssFore,
      `#${theme.palette.selectionText.slice(3)}`,
      `${theme.id} foreground`,
    );
  }
});

test('custom colours override the palette', () => {
  const colors = resolveWordHighlightColors(themes.latte, {
    customWordHighlightColors: true,
    wordHighlightBackground: '#ff0000',
    wordHighlightForeground: '#00ff00',
  });
  assert.equal(colors.cssBack, '#ff0000');
  assert.equal(colors.cssFore, '#00ff00');
});
