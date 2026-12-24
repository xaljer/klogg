const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const bootPage = fs.readFileSync(path.join(__dirname, '..', 'electron', 'boot.html'), 'utf8');

test('the startup page is self-contained and follows the system colour scheme', () => {
  assert.match(bootPage, /Content-Security-Policy/);
  assert.match(bootPage, /default-src 'none'/);
  assert.match(bootPage, /prefers-color-scheme: dark/);
  assert.match(bootPage, /role="status"/);
  assert.doesNotMatch(bootPage, /<script\b/i);
  assert.doesNotMatch(bootPage, /\bhttps?:\/\//i);
  assert.doesNotMatch(bootPage, /\b(?:src|href)\s*=/i);
});
