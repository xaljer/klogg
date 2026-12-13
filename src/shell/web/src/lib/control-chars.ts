/**
 * Log text is arbitrary bytes: C0 controls would move the terminal cursor or
 * vanish inside HTML. Both views therefore show them as the desktop symbols
 * instead of letting the renderer interpret them.
 */

const CONTROL_SYMBOLS: Record<string, string> = {
  '\u0000': '␀',
  '\u0007': '␇',
  '\u0008': '␈',
  '\u000b': '␋',
  '\u000c': '␌',
  '\u000d': '␍',
  '\u001b': '␛',
};

/** One visible character per control character: the offsets of the text stay usable. */
export function sanitizeControlText(text: string): string {
  return text.replace(/[\u0000-\u0008\u000a-\u001f\u007f]/g, (ch) => CONTROL_SYMBOLS[ch] ?? '·');
}

/** Terminal frames expand tabs first: xterm has no tab stops. */
export function sanitizeForTerminal(text: string): string {
  return sanitizeControlText(text.replace(/\t/g, '    '));
}
