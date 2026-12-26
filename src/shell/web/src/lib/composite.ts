import type { FileSegmentInfo } from './types';
import { pathKey } from './path-key.ts';

export const MAX_COMPOSITE_SEGMENTS = 64;

export interface NormalizedCompositeSelection {
  paths: string[];
  duplicates: number;
  truncated: number;
}

/** Normalizes a picker selection once, before it fans out into metadata RPCs. */
export function normalizeCompositeSelection(
  paths: readonly string[],
): NormalizedCompositeSelection {
  const unique: string[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  for (const candidate of paths) {
    const trimmed = candidate.trim();
    if (!trimmed) {
      continue;
    }
    const key = pathKey(trimmed);
    if (seen.has(key)) {
      duplicates += 1;
      continue;
    }
    seen.add(key);
    unique.push(trimmed);
  }
  const accepted = unique.slice(0, MAX_COMPOSITE_SEGMENTS);
  return { paths: accepted, duplicates, truncated: unique.length - accepted.length };
}

export interface SegmentFile {
  path: string;
  sizeBytes?: number;
  modifiedMs?: number;
}

export type SegmentConfidence = 'high' | 'low';

export interface SegmentOrder {
  paths: string[];
  reasonKey: string;
  confidence: SegmentConfidence;
}

const nameCollator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export function pathBaseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

function naturalCompare(left: string, right: string): number {
  return (
    nameCollator.compare(pathBaseName(left), pathBaseName(right)) ||
    nameCollator.compare(left, right)
  );
}

function validDateKey(match: RegExpMatchArray): string | null {
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4] ?? 0);
  const minute = Number(match[5] ?? 0);
  const second = Number(match[6] ?? 0);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 60
  ) {
    return null;
  }
  return [year, month, day, hour, minute, second]
    .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0'))
    .join('');
}

/** Extracts a sortable date/time token from a filename, or null when absent. */
export function filenameDateKey(path: string): string | null {
  const name = pathBaseName(path);
  const separated = name.match(
    /(?:^|[^\d])((?:19|20)\d{2})[-_.](\d{1,2})[-_.](\d{1,2})(?:[T _.-]?(\d{1,2})[:_.-]?(\d{2})(?:[:_.-]?(\d{2}))?)?(?!\d)/,
  );
  if (separated) {
    const key = validDateKey(separated);
    if (key) {
      return key;
    }
  }
  const compact = name.match(
    /(?:^|[^\d])((?:19|20)\d{2})(\d{2})(\d{2})(?:[-_T ]?(\d{2})(\d{2})(\d{2})?)?(?!\d)/,
  );
  return compact ? validDateKey(compact) : null;
}

function rotationPart(path: string): { base: string; index: number | null } {
  const m = pathBaseName(path).match(/^(.*)\.(\d+)$/);
  if (!m) {
    return { base: pathBaseName(path), index: null };
  }
  return { base: m[1], index: Number(m[2]) };
}

function numberedPart(path: string): { template: string; number: number } | null {
  const name = pathBaseName(path);
  const m = name.match(
    /(?:^|[._\-\s])(part|chunks?|segments?|shards?|pieces?|slices?|blocks?|vol(?:ume)?|split|分段|分片|部分)([._\-\s]*)(\d+)(?=[._\-\s]|$)/i,
  );
  if (!m) {
    return null;
  }
  const numberText = m[3];
  const numberStart = m.index! + m[0].length - numberText.length;
  const template = (
    name.slice(0, numberStart) +
    '#' +
    name.slice(numberStart + numberText.length)
  ).toLowerCase();
  return { template, number: Number(numberText) };
}

/**
 * Suggests a reading order (oldest/earliest chunk first) without treating the
 * file dialog's return order as meaningful. The caller must still present the
 * result for confirmation; mtime and ambiguous names are low confidence.
 */
export function inferSegmentOrder(files: readonly SegmentFile[]): SegmentOrder {
  if (files.length === 0) {
    return { paths: [], reasonKey: 'composite.reason.name', confidence: 'low' };
  }

  const dates = files.map((file) => filenameDateKey(file.path));
  if (dates.every((date): date is string => date !== null)) {
    const unique = new Set(dates).size === dates.length;
    const sorted = files
      .map((file, index) => ({ file, date: dates[index] }))
      .sort(
      (left, right) =>
        left.date.localeCompare(right.date) || naturalCompare(left.file.path, right.file.path),
    );
    return {
      paths: sorted.map((entry) => entry.file.path),
      reasonKey: 'composite.reason.date',
      confidence: unique ? 'high' : 'low',
    };
  }

  const rotation = files.map((file) => rotationPart(file.path));
  const rotationBase = rotation[0].base;
  const hasPlain = rotation.some((part) => part.index === null);
  if (rotation.every((part) => part.base === rotationBase) && hasPlain) {
    const sorted = files
      .map((file, index) => ({ file, part: rotation[index] }))
      .sort((left, right) => {
        if (left.part.index === null) {
          return 1;
        }
        if (right.part.index === null) {
          return -1;
        }
        return right.part.index - left.part.index;
      });
    return {
      paths: sorted.map((entry) => entry.file.path),
      reasonKey: 'composite.reason.rotation',
      confidence: 'high',
    };
  }

  const numbered = files.map((file) => numberedPart(file.path));
  if (numbered.every((part): part is NonNullable<typeof part> => part !== null)) {
    const template = numbered[0].template;
    if (numbered.every((part) => part.template === template)) {
      const unique = new Set(numbered.map((part) => part.number)).size === numbered.length;
      const sorted = files
        .map((file, index) => ({ file, number: numbered[index].number }))
        .sort(
          (left, right) =>
            left.number - right.number || naturalCompare(left.file.path, right.file.path),
        );
      return {
        paths: sorted.map((entry) => entry.file.path),
        reasonKey: 'composite.reason.chunks',
        confidence: unique ? 'high' : 'low',
      };
    }
  }

  const haveModified = files.every(
    (file) =>
      typeof file.modifiedMs === 'number' &&
      Number.isFinite(file.modifiedMs) &&
      file.modifiedMs > 0,
  );
  if (haveModified) {
    const sorted = [...files].sort(
      (left, right) =>
        left.modifiedMs! - right.modifiedMs! || naturalCompare(left.path, right.path),
    );
    return {
      paths: sorted.map((file) => file.path),
      reasonKey: 'composite.reason.modified',
      confidence: 'low',
    };
  }

  return {
    paths: [...files]
      .sort((left, right) => naturalCompare(left.path, right.path))
      .map((file) => file.path),
    reasonKey: 'composite.reason.name',
    confidence: 'low',
  };
}

/** Short, non-misleading tab title shared by the segment filenames. */
export function commonSegmentTitle(paths: readonly string[]): string | null {
  if (paths.length === 0) {
    return null;
  }
  const names = paths.map(pathBaseName);
  let prefix = names[0];
  for (const name of names.slice(1)) {
    let length = 0;
    while (length < prefix.length && length < name.length && prefix[length] === name[length]) {
      length += 1;
    }
    prefix = prefix.slice(0, length);
    if (!prefix) {
      return null;
    }
  }
  prefix = prefix.replace(/[._\-\s]+$/, '');
  prefix = prefix.replace(/[._\-\s]*\d+[._\-\s]*$/, '').replace(/[._\-\s]+$/, '');
  return prefix.length >= 2 ? prefix : null;
}

export interface ResolvedOrigin {
  segment: FileSegmentInfo;
  index: number;
  localLine: number;
}

export function resolveOrigin(
  segments: readonly FileSegmentInfo[] | null | undefined,
  line: number,
): ResolvedOrigin | null {
  if (!segments || segments.length === 0 || !Number.isFinite(line)) {
    return null;
  }
  let low = 0;
  let high = segments.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (segments[middle].firstLine <= line) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  if (found < 0) {
    return null;
  }
  const segment = segments[found];
  if (line >= segment.firstLine + segment.totalLines) {
    return null;
  }
  return { segment, index: found, localLine: line - segment.firstLine };
}

export function segmentOriginLabel(
  segments: readonly FileSegmentInfo[] | null | undefined,
  line: number,
): string {
  const origin = resolveOrigin(segments, line);
  return origin ? `${pathBaseName(origin.segment.path)}:${origin.localLine + 1}` : '';
}
