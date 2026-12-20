import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { themeList } from '../src/lib/theme.ts';

const stylesDir = path.resolve(import.meta.dirname, '../src/styles');
const styles = fs
  .readdirSync(stylesDir)
  .filter((name) => name.endsWith('.css'))
  .map((name) => fs.readFileSync(path.join(stylesDir, name), 'utf8'));

test('every stylesheet token is defined by tokens.css or by a theme', () => {
  const used = new Set<string>();
  for (const css of styles) {
    for (const match of css.matchAll(/var\((--[a-z0-9-]+)/g)) {
      used.add(match[1]);
    }
  }
  const defined = new Set<string>();
  for (const match of styles.join('\n').matchAll(/(--[a-z0-9-]+)\s*:/g)) {
    defined.add(match[1]);
  }
  for (const theme of themeList) {
    for (const name of Object.keys(theme.css)) {
      defined.add(name);
    }
  }
  const missing = [...used].filter((name) => !defined.has(name)).sort();
  assert.deepEqual(missing, []);
});

test('every theme defines the tokens the stylesheets read', () => {
  const required = new Set<string>();
  for (const css of styles) {
    for (const match of css.matchAll(/var\((--[a-z0-9-]+)/g)) {
      required.add(match[1]);
    }
  }
  // Tokens defined in tokens.css are theme independent; the rest must come
  // from every theme so no theme falls back to the first-paint values.
  const structural = new Set<string>();
  for (const match of styles.join('\n').matchAll(/(--[a-z0-9-]+)\s*:/g)) {
    structural.add(match[1]);
  }
  for (const theme of themeList) {
    for (const name of required) {
      if (structural.has(name)) {
        continue;
      }
      assert.ok(theme.css[name], `${theme.id} is missing ${name}`);
    }
  }
});

test('severity colours are API colours in every theme', () => {
  for (const theme of themeList) {
    for (const severity of ['error', 'warning'] as const) {
      assert.match(theme.severity[severity], /^#[0-9a-f]{8}$/i, `${theme.id} ${severity}`);
    }
  }
});
