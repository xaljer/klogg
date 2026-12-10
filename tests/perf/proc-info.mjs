// CPU seconds and working set of a process tree. Windows goes through the
// PowerShell helper the live benches already use; POSIX reads `ps`.
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export async function sampleTree(rootPid, repoRoot) {
  if (process.platform === 'win32') {
    const script = path.join(repoRoot, 'tests', 'e2e', 'live-proc-tree.ps1');
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-RootPid', String(rootPid)],
      { maxBuffer: 8 * 1024 * 1024 },
    );
    const parsed = JSON.parse(stdout.trim() || '[]');
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    return rows.map((row) => ({
      name: row.name,
      pid: row.pid,
      cpuSec: row.cpuSec === undefined ? 0 : row.cpuSec,
      wsMb: row.wsMb === undefined ? 0 : row.wsMb,
    }));
  }

  const { stdout } = await execFileAsync('ps', ['-eo', 'pid=,ppid=,times=,rss=,comm='], {
    maxBuffer: 8 * 1024 * 1024,
  });
  const rows = [];
  for (const line of stdout.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (match) {
      rows.push({
        pid: Number(match[1]),
        ppid: Number(match[2]),
        cpuSec: Number(match[3]),
        wsMb: Number(match[4]) / 1024,
        name: match[5].trim(),
      });
    }
  }
  const ids = new Set([rootPid]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const row of rows) {
      if (!ids.has(row.pid) && ids.has(row.ppid)) {
        ids.add(row.pid);
        changed = true;
      }
    }
  }
  return rows
    .filter((row) => ids.has(row.pid))
    .map((row) => ({ name: row.name, pid: row.pid, cpuSec: row.cpuSec, wsMb: row.wsMb }));
}

// samples: [{ procs: [{ pid, cpuSec, wsMb }] }]
// CPU is the per-process delta between the first and the last snapshot, so a
// process that appeared or disappeared in between cannot make the total go
// backwards.
export function summarize(samples) {
  if (!samples.length) {
    return { cpuSec: null, peakWsMb: null, samples: 0 };
  }
  const first = new Map(samples[0].procs.map((proc) => [proc.pid, proc]));
  let cpuSec = 0;
  for (const proc of samples[samples.length - 1].procs) {
    const before = first.get(proc.pid);
    if (!before) {
      continue;
    }
    const delta = (proc.cpuSec || 0) - (before.cpuSec || 0);
    if (delta > 0) {
      cpuSec += delta;
    }
  }
  const totalWs = (snapshot) => snapshot.procs.reduce((acc, proc) => acc + (proc.wsMb || 0), 0);
  const peakWsMb = Number(Math.max(...samples.map(totalWs)).toFixed(1));
  return { cpuSec: Number(cpuSec.toFixed(2)), peakWsMb, samples: samples.length };
}
