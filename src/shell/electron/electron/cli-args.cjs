const fs = require('node:fs');
const path = require('node:path');

function looksLikePath(arg) {
  return (
    path.isAbsolute(arg) ||
    /^[A-Za-z]:[\\/]/.test(arg) ||
    arg.includes('/') ||
    arg.includes('\\')
  );
}

/**
 * Files named on the command line. Electron and Chromium switches (and their
 * values) are not files; a bare word is only taken as a file when it exists, so
 * an unknown flag cannot create a spurious tab.
 */
function fileArguments(argv, { appPath = '', exists = fs.existsSync } = {}) {
  const files = [];
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg || arg.startsWith('-')) {
      continue;
    }
    if (appPath) {
      try {
        if (path.resolve(arg) === path.resolve(appPath)) {
          continue;
        }
      } catch {
        // Keep scanning: a non-path argument is filtered below.
      }
    }
    if (arg === '.') {
      continue;
    }
    if (looksLikePath(arg) || exists(arg)) {
      files.push(arg);
    }
  }
  return files;
}

module.exports = {
  fileArguments,
  looksLikePath,
};
