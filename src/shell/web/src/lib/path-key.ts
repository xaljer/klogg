/**
 * Key used to decide that two tab paths name the same log.
 *
 * The server returns paths in its own platform's spelling, while a path typed
 * by the user may use the other separator. Windows paths compare without case;
 * POSIX paths keep their case (two files may differ only by case); URLs compare
 * by their normalized href, whose path part is case-sensitive.
 */
export function pathKey(path: string): string {
  const trimmed = path.trim();
  if (!trimmed) {
    return '';
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed).href;
    } catch {
      return trimmed;
    }
  }
  const slashes = trimmed.replace(/\\/g, '/').replace(/\/+$/, '');
  const windowsStyle = /^[A-Za-z]:/.test(slashes) || trimmed.includes('\\');
  return windowsStyle ? slashes.toLowerCase() : slashes;
}
