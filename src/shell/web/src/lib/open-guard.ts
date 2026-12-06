import type { ApiClient } from './api';

export type LocalOpenCheck =
  | { ok: true }
  | { ok: false; key: 'open.missing' | 'open.notAFile'; vars: { path: string } };

/** A URL is fetched by the server, so there is no local path to look at. */
export function isRemoteTarget(target: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(target);
}

/**
 * Whether an open the user asked for can go ahead: the target has to be a file
 * that already exists on the server. A server that cannot answer (a path outside
 * its root, an older build without the method) is left to the open itself, which
 * reports the real reason.
 */
export async function checkLocalOpen(api: ApiClient, target: string): Promise<LocalOpenCheck> {
  if (isRemoteTarget(target)) {
    return { ok: true };
  }
  try {
    const stat = await api.statPath(target);
    if (!stat.exists) {
      return { ok: false, key: 'open.missing', vars: { path: target } };
    }
    if (!stat.isRegularFile) {
      return { ok: false, key: 'open.notAFile', vars: { path: target } };
    }
  } catch {
    // Not an answer about the path.
  }
  return { ok: true };
}
