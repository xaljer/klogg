/**
 * Font measurement for the cell geometry in `typography.ts`.
 *
 * The only part of the row geometry that needs a DOM: canvas text metrics when
 * they expose the em box, a DOM span otherwise, and a ratio fallback when
 * neither is available.
 */
import type { FontBox } from './typography';

type FontMeasurer = (fontSize: number, fontFamily: string) => FontBox | null;

// Only reachable without a DOM (unit tests, SSR): the app always measures.
const FALLBACK_CELL_WIDTH_RATIO = 0.6;
const FALLBACK_EM_BOX_RATIO = 1.2;

const DOM_MEASURE_REPEAT = 32;

let measurer: FontMeasurer | null | undefined;

/**
 * Measures the font the way xterm's CharSizeService does: canvas text metrics
 * when they expose the em box, a DOM span otherwise. The weight is left out on
 * purpose, because xterm measures without it: a bold font must not change the
 * row height in either pane.
 */
export function measureFont(fontSize: number, fontFamily: string): FontBox {
  measurer ??= textMetricsMeasurer() ?? domMeasurer();
  return (
    measurer?.(fontSize, fontFamily) ?? {
      width: fontSize * FALLBACK_CELL_WIDTH_RATIO,
      height: fontSize * FALLBACK_EM_BOX_RATIO,
    }
  );
}

function textMetricsMeasurer(): FontMeasurer | null {
  try {
    const canvas = new OffscreenCanvas(100, 100);
    const context = canvas.getContext('2d');
    if (!context) {
      return null;
    }
    const probe = context.measureText('W');
    if (!('fontBoundingBoxAscent' in probe && 'fontBoundingBoxDescent' in probe)) {
      return null;
    }
    return (fontSize, fontFamily) => {
      context.font = `${fontSize}px ${fontFamily}`;
      const metrics = context.measureText('W');
      const height = metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent;
      return metrics.width > 0 && height > 0 ? { width: metrics.width, height } : null;
    };
  } catch {
    return null;
  }
}

function domMeasurer(): FontMeasurer | null {
  if (typeof document === 'undefined' || !document.body) {
    return null;
  }
  const element = document.createElement('span');
  element.textContent = 'W'.repeat(DOM_MEASURE_REPEAT);
  element.setAttribute('aria-hidden', 'true');
  element.style.position = 'absolute';
  element.style.top = '-9999em';
  element.style.whiteSpace = 'pre';
  element.style.fontKerning = 'none';
  element.style.visibility = 'hidden';
  document.body.appendChild(element);
  return (fontSize, fontFamily) => {
    element.style.fontFamily = fontFamily;
    element.style.fontSize = `${fontSize}px`;
    const width = element.offsetWidth / DOM_MEASURE_REPEAT;
    const height = element.offsetHeight;
    return width > 0 && height > 0 ? { width, height } : null;
  };
}
