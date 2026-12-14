const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function newToken() {
  return crypto.randomBytes(24).toString('hex');
}

function defaultDesktopSettings() {
  return {
    serverMode: false,
    listenAddress: '0.0.0.0',
    port: 8080,
    token: newToken(),
    tempDir: '',
  };
}

function normalizePort(value) {
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 8080;
}

function normalizeSettings(value) {
  const defaults = defaultDesktopSettings();
  return {
    serverMode: value?.serverMode === true,
    listenAddress:
      typeof value?.listenAddress === 'string' && value.listenAddress.trim()
        ? value.listenAddress.trim()
        : defaults.listenAddress,
    port: normalizePort(value?.port),
    token:
      typeof value?.token === 'string' && value.token.length > 0 ? value.token : defaults.token,
    tempDir: typeof value?.tempDir === 'string' ? value.tempDir.trim() : defaults.tempDir,
  };
}

function loadDesktopSettings(filePath) {
  try {
    return normalizeSettings(JSON.parse(fs.readFileSync(filePath, 'utf8')));
  } catch {
    return defaultDesktopSettings();
  }
}

function saveDesktopSettings(filePath, settings) {
  const normalized = normalizeSettings(settings);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');
}

/**
 * Closing the last window ends a local-only app, but a server-mode sidecar is
 * still serving remote clients and the tray keeps it reachable.
 */
function keepRunningWithoutWindows(settings) {
  return settings?.serverMode === true;
}

module.exports = {
  defaultDesktopSettings,
  keepRunningWithoutWindows,
  loadDesktopSettings,
  saveDesktopSettings,
};
