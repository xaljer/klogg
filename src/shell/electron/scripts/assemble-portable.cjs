const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const desktopRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopRoot, '..', '..', '..');

const defaultRoot = path.join(repoRoot, 'out', 'release', 'electron', 'win-unpacked');
const defaultLauncher = path.join(repoRoot, 'out', 'electron', 'launcher', 'klogg.exe');

const ROOT_ENTRIES = ['klogg.exe', 'runtime', 'userdata'];
const RUNTIME_DIR = 'runtime';
const USER_DATA_DIR = 'userdata';
const ELECTRON_EXE = 'klogg.exe';
const RUNTIME_EXE = 'klogg-desktop.exe';

function isFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function assemblePortable({ rootDir = defaultRoot, launcherPath = defaultLauncher } = {}) {
  assert.ok(isFile(launcherPath), `portable launcher not found: ${launcherPath}`);

  const entries = fs.readdirSync(rootDir, { withFileTypes: true }).map((entry) => entry.name);
  if (entries.includes(RUNTIME_DIR) || entries.includes(USER_DATA_DIR)) {
    throw new Error(
      `${rootDir} is already arranged as a portable package; run the electron-builder pack step before assembling it`,
    );
  }
  assert.ok(isFile(path.join(rootDir, ELECTRON_EXE)), `electron executable not found: ${rootDir}`);
  assert.ok(
    isFile(path.join(rootDir, 'resources', 'app.asar')),
    `electron-builder output not found: ${rootDir}`,
  );

  const runtimeDir = path.join(rootDir, RUNTIME_DIR);
  fs.mkdirSync(runtimeDir);
  for (const entry of entries) {
    fs.renameSync(path.join(rootDir, entry), path.join(runtimeDir, entry));
  }
  fs.renameSync(
    path.join(runtimeDir, ELECTRON_EXE),
    path.join(runtimeDir, RUNTIME_EXE),
  );
  fs.copyFileSync(launcherPath, path.join(rootDir, 'klogg.exe'));
  fs.mkdirSync(path.join(rootDir, USER_DATA_DIR));

  verifyPortable({ rootDir });
  return {
    rootDir,
    launcherPath,
    runtimeDir,
    runtimeExecutable: path.join(runtimeDir, RUNTIME_EXE),
    userDataDir: path.join(rootDir, USER_DATA_DIR),
  };
}

function verifyPortable({ rootDir = defaultRoot } = {}) {
  assert.deepEqual(
    fs.readdirSync(rootDir).sort(),
    [...ROOT_ENTRIES].sort(),
    'portable root must contain exactly klogg.exe, runtime and userdata',
  );
  assert.ok(isFile(path.join(rootDir, 'klogg.exe')), 'missing root launcher');
  assert.ok(fs.statSync(path.join(rootDir, RUNTIME_DIR)).isDirectory(), 'missing runtime');
  assert.ok(fs.statSync(path.join(rootDir, USER_DATA_DIR)).isDirectory(), 'missing userdata');
  assert.ok(isFile(path.join(rootDir, RUNTIME_DIR, RUNTIME_EXE)), 'missing runtime executable');
  assert.equal(
    fs.existsSync(path.join(rootDir, RUNTIME_DIR, ELECTRON_EXE)),
    false,
    'the Electron executable must only exist inside runtime',
  );
  assert.ok(
    isFile(path.join(rootDir, RUNTIME_DIR, 'resources', 'app.asar')),
    'missing runtime resources',
  );
  assert.deepEqual(
    fs.readdirSync(path.join(rootDir, USER_DATA_DIR)),
    [],
    'userdata must ship empty; upgrades must not overwrite user files',
  );
  return rootDir;
}

function main() {
  if (process.argv.includes('--verify')) {
    verifyPortable();
    console.log(`portable layout: ok (${defaultRoot})`);
    return;
  }
  const result = assemblePortable();
  console.log(`portable root: ${result.rootDir}`);
  console.log(`runtime:       ${result.runtimeExecutable}`);
  console.log(`userdata:      ${result.userDataDir}`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

module.exports = {
  assemblePortable,
  verifyPortable,
};
