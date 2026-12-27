const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  assemblePortable,
  verifyPortable,
} = require('../scripts/assemble-portable.cjs');

function makeFakeElectronOutput() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'klogg-portable-test-'));
  const rootDir = path.join(temp, 'win-unpacked');
  const launcherPath = path.join(temp, 'launcher.exe');

  fs.mkdirSync(path.join(rootDir, 'resources', 'server'), { recursive: true });
  fs.mkdirSync(path.join(rootDir, 'resources', 'web'), { recursive: true });
  fs.mkdirSync(path.join(rootDir, 'locales'));
  fs.writeFileSync(path.join(rootDir, 'klogg.exe'), 'electron');
  fs.writeFileSync(path.join(rootDir, 'ffmpeg.dll'), 'dll');
  fs.writeFileSync(path.join(rootDir, 'resources.pak'), 'pak');
  fs.writeFileSync(path.join(rootDir, 'resources', 'app.asar'), 'asar');
  fs.writeFileSync(path.join(rootDir, 'resources', 'tray.png'), 'tray');
  fs.writeFileSync(path.join(rootDir, 'resources', 'server', 'klogg_server.exe'), 'server');
  fs.writeFileSync(path.join(rootDir, 'resources', 'web', 'index.html'), 'web');
  fs.writeFileSync(path.join(rootDir, 'locales', 'zh-CN.pak'), 'locale');
  fs.writeFileSync(launcherPath, 'launcher');

  return { temp, rootDir, launcherPath };
}

function removeTemp(temp) {
  fs.rmSync(temp, { recursive: true, force: true });
}

test('moves the Electron runtime into runtime and leaves three root entries', () => {
  const { temp, rootDir, launcherPath } = makeFakeElectronOutput();
  try {
    const result = assemblePortable({ rootDir, launcherPath });

    assert.deepEqual(fs.readdirSync(rootDir).sort(), ['klogg.exe', 'runtime', 'userdata']);
    assert.equal(fs.readFileSync(path.join(rootDir, 'klogg.exe'), 'utf8'), 'launcher');
    assert.equal(
      fs.readFileSync(path.join(rootDir, 'runtime', 'klogg-desktop.exe'), 'utf8'),
      'electron',
    );
    assert.equal(fs.existsSync(path.join(rootDir, 'runtime', 'klogg.exe')), false);
    assert.equal(fs.readFileSync(path.join(rootDir, 'runtime', 'ffmpeg.dll'), 'utf8'), 'dll');
    assert.equal(
      fs.readFileSync(path.join(rootDir, 'runtime', 'resources', 'web', 'index.html'), 'utf8'),
      'web',
    );
    assert.equal(
      fs.readFileSync(path.join(rootDir, 'runtime', 'resources', 'server', 'klogg_server.exe'), 'utf8'),
      'server',
    );
    assert.deepEqual(fs.readdirSync(path.join(rootDir, 'userdata')), []);
    assert.equal(result.runtimeExecutable, path.join(rootDir, 'runtime', 'klogg-desktop.exe'));
    assert.equal(verifyPortable({ rootDir }), rootDir);
  } finally {
    removeTemp(temp);
  }
});

test('refuses to assemble an already arranged package again', () => {
  const { temp, rootDir, launcherPath } = makeFakeElectronOutput();
  try {
    assemblePortable({ rootDir, launcherPath });
    assert.throws(() => assemblePortable({ rootDir, launcherPath }), /already arranged/);
    assert.deepEqual(fs.readdirSync(rootDir).sort(), ['klogg.exe', 'runtime', 'userdata']);
  } finally {
    removeTemp(temp);
  }
});

test('fails early when the launcher has not been built', () => {
  const { temp, rootDir } = makeFakeElectronOutput();
  try {
    assert.throws(
      () => assemblePortable({ rootDir, launcherPath: path.join(temp, 'missing.exe') }),
      /portable launcher not found/,
    );
    assert.equal(fs.existsSync(path.join(rootDir, 'runtime')), false);
  } finally {
    removeTemp(temp);
  }
});
