import { get, writable, type Readable } from 'svelte/store';

import { ApiError } from './api.ts';

export type NoticeLevel = 'success' | 'warning' | 'error' | 'internal';
export type NoticeVars = Record<string, string | number>;

export interface Notice {
  id: number;
  level: NoticeLevel;
  /** i18n key of the message: the host translates it when it renders. */
  key: string;
  vars?: NoticeVars;
  /** Raw text of an internal notice; it is never translated. */
  detail?: string;
  /** Epoch ms at which the notice disappears. */
  expiresAt: number;
  /** What a repeat refreshes; the level and key unless a call site needs more. */
  identity?: string;
}

/** How long a notice stays on screen when the call site passes no timeout. */
const DEFAULT_TIMEOUT_MS = 5000;

const MAX_VISIBLE = 3;

export function resolveTimeout(timeoutMs?: number): number {
  return typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
    ? timeoutMs
    : DEFAULT_TIMEOUT_MS;
}

export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    return `${error.code}: ${error.message}`;
  }
  if (error instanceof Error) {
    return error.message || error.name;
  }
  return String(error);
}

/** The identity a repeated notice refreshes instead of stacking a second copy. */
export function noticeIdentity(level: NoticeLevel, key: string): string {
  return `${level}|${key}`;
}

function dropIndex(list: Notice[]): number {
  // Errors survive a full queue: the oldest notice of any other level goes first.
  const index = list.findIndex((item) => item.level !== 'error');
  return index >= 0 ? index : 0;
}

function identityOf(notice: Notice): string {
  return notice.identity ?? noticeIdentity(notice.level, notice.key);
}

export function mergeNotice(list: Notice[], notice: Notice): Notice[] {
  const identity = identityOf(notice);
  const existing = list.findIndex((item) => identityOf(item) === identity);
  const merged =
    existing >= 0 ? list.map((item, index) => (index === existing ? notice : item)) : [...list, notice];
  if (merged.length <= MAX_VISIBLE) {
    return merged;
  }
  const victim = dropIndex(merged);
  return merged.filter((_, index) => index !== victim);
}

const queue = writable<Notice[]>([]);
const timers = new Map<number, ReturnType<typeof setTimeout>>();
let nextId = 1;
let debugEnabled = false;

export const notices: Readable<Notice[]> = { subscribe: queue.subscribe };

function scheduleExpiry(notice: Notice): void {
  const pending = timers.get(notice.id);
  if (pending !== undefined) {
    clearTimeout(pending);
    timers.delete(notice.id);
  }
  timers.set(
    notice.id,
    setTimeout(() => dismissNotice(notice.id), Math.max(0, notice.expiresAt - Date.now())),
  );
}

function enqueue(
  level: NoticeLevel,
  key: string,
  vars?: NoticeVars,
  detail?: string,
  timeoutMs?: number,
  identity?: string,
): void {
  const list = get(queue);
  const resolved = identity ?? noticeIdentity(level, key);
  const previous = list.find((item) => identityOf(item) === resolved);
  const notice: Notice = {
    id: previous?.id ?? nextId++,
    level,
    key,
    vars,
    detail,
    expiresAt: Date.now() + resolveTimeout(timeoutMs),
    identity,
  };
  queue.set(mergeNotice(list, notice));
  scheduleExpiry(notice);
}

export function dismissNotice(id: number): void {
  const pending = timers.get(id);
  if (pending !== undefined) {
    clearTimeout(pending);
    timers.delete(id);
  }
  queue.update((list) => list.filter((item) => item.id !== id));
}

export function clearNotices(): void {
  for (const pending of timers.values()) {
    clearTimeout(pending);
  }
  timers.clear();
  queue.set([]);
}

export function setNoticeDebug(enabled: boolean): void {
  debugEnabled = enabled;
  if (enabled) {
    return;
  }
  const list = get(queue);
  for (const notice of list) {
    if (notice.level !== 'internal') {
      continue;
    }
    const pending = timers.get(notice.id);
    if (pending !== undefined) {
      clearTimeout(pending);
    }
    timers.delete(notice.id);
  }
  queue.set(list.filter((notice) => notice.level !== 'internal'));
}

export function noticeSnapshot(): Notice[] {
  return get(queue);
}

/**
 * The only way a notice reaches the user. The call site picks the level, so what
 * is worth telling the user stays a decision of the code that knows the
 * situation instead of a guess made here.
 */
export const notify = {
  success(key: string, vars?: NoticeVars, timeoutMs?: number): void {
    enqueue('success', key, vars, undefined, timeoutMs);
  },
  warning(key: string, vars?: NoticeVars, timeoutMs?: number): void {
    enqueue('warning', key, vars, undefined, timeoutMs);
  },
  error(key: string, vars?: NoticeVars, timeoutMs?: number): void {
    enqueue('error', key, vars, undefined, timeoutMs);
  },
  /** A bug or a race the user cannot act on: always logged, shown only with the debug switch on. */
  internal(error: unknown, context?: string): void {
    console.error(`[klogg] ${context ?? 'internal error'}`, error);
    if (!debugEnabled) {
      return;
    }
    const detail = describeError(error);
    // Two internal failures from different places must not hide each other, so
    // each context keeps its own slot.
    enqueue(
      'internal',
      'notice.internal',
      undefined,
      context ? `${context}: ${detail}` : detail,
      undefined,
      noticeIdentity('internal', context ?? ''),
    );
  },
};
