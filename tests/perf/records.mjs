// Markdown record table: one section per case, one row per run. Appending is
// the only mutation, and a section whose columns no longer match the case
// registry is refused so a metric change is a deliberate edit of this file.
import fs from 'node:fs';

export const RUN_HEADER = [
  'run',
  'date',
  'commit',
  'branch',
  'machine',
  'os',
  'cpu',
  'fixture',
  'params',
  'note',
];

const INTRO = [
  '# Klogg 性能记录',
  '',
  '由 `tests/perf/run-perf.cmd` 追加，不要手改列。指标定义见各用例在',
  '`tests/perf/cases.mjs` 里的 `fields`；完整报告在 `out/tmp/perf/<run>/`。',
  '',
  'Qt 侧的 `frames`/`ticks` 是 16 ms 定时器间隔加主视图 paint 事件，不是浏览器',
  '的合成帧，两边不能直接等价比较。',
];

function splitRow(line) {
  return line
    .replace(/^\s*\|/, '')
    .replace(/\|\s*$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function formatRow(cells) {
  return '| ' + cells.join(' | ') + ' |';
}

function separatorRow(header) {
  return formatRow(header.map(() => '---'));
}

function findSection(lines, heading) {
  const start = lines.findIndex((line) => line.trim() === '## ' + heading);
  if (start < 0) {
    return null;
  }
  let headerIndex = -1;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (lines[index].startsWith('## ')) {
      break;
    }
    if (lines[index].trimStart().startsWith('|')) {
      headerIndex = index;
      break;
    }
  }
  if (headerIndex < 0) {
    return null;
  }
  const header = splitRow(lines[headerIndex]);
  let insertAt = headerIndex + 2;
  while (insertAt < lines.length && lines[insertAt].trimStart().startsWith('|')) {
    insertAt += 1;
  }
  return { header, insertAt };
}

function readLines(file) {
  if (!fs.existsSync(file)) {
    return null;
  }
  return fs.readFileSync(file, 'utf8').split('\n');
}

function appendSection(lines, heading, header, rows) {
  if (lines.length && lines[lines.length - 1].trim() !== '') {
    lines.push('');
  }
  lines.push('## ' + heading, '', formatRow(header), separatorRow(header));
  for (const row of rows) {
    lines.push(formatRow(row));
  }
}

// Creates the file (or any missing section) with the headers the registry
// declares. Existing rows are never touched.
export function ensureSections(file, sections) {
  let lines = readLines(file);
  if (lines === null) {
    lines = [...INTRO, '', '## 运行索引', '', formatRow(RUN_HEADER), separatorRow(RUN_HEADER)];
  }
  for (const section of sections) {
    if (findSection(lines, section.heading) === null) {
      appendSection(lines, section.heading, section.header, []);
    }
  }
  fs.writeFileSync(file, lines.join('\n').replace(/\n+$/, '\n'));
}

// sections: [{ heading, header, rows }]
export function appendRows(file, sections) {
  const lines = readLines(file);
  if (lines === null) {
    throw new Error('record file ' + file + ' is missing; run with --init first');
  }
  const written = [];
  for (const section of sections) {
    if (!section.rows.length) {
      continue;
    }
    const found = findSection(lines, section.heading);
    if (found === null) {
      appendSection(lines, section.heading, section.header, section.rows);
      written.push(section.heading + ' (new section, ' + section.rows.length + ' row(s))');
      continue;
    }
    const sameHeader =
      found.header.length === section.header.length &&
      found.header.every((cell, index) => cell === section.header[index]);
    if (!sameHeader) {
      throw new Error(
        'record section "' +
          section.heading +
          '" has columns [' +
          found.header.join(', ') +
          '] but the case reports [' +
          section.header.join(', ') +
          ']; update ' +
          file +
          ' by hand',
      );
    }
    const rows = section.rows.map(formatRow);
    lines.splice(found.insertAt, 0, ...rows);
    written.push(section.heading + ' (+' + rows.length + ')');
  }
  fs.writeFileSync(file, lines.join('\n').replace(/\n+$/, '\n'));
  return written;
}
