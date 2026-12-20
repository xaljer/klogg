// Node runs the unit tests on the sources directly, so runtime imports need the
// explicit extension (see allowImportingTsExtensions in tsconfig.json).
import { toHtmlColor } from './highlighters.ts';
import type { WebSettings } from './settings';
import type { ThemeDefinition } from './theme';

export interface WordHighlightColors {
  /** `#rrggbb` colours for the CSS variables and the xterm selection. */
  cssBack: string;
  cssFore: string;
}

type WordHighlightSettings = Pick<
  WebSettings,
  'customWordHighlightColors' | 'wordHighlightBackground' | 'wordHighlightForeground'
>;

/**
 * The selection highlight pair. Without an override it comes from the theme
 * palette, so a light theme never inherits the dark theme's colours.
 */
export function resolveWordHighlightColors(
  theme: ThemeDefinition,
  settings: WordHighlightSettings,
): WordHighlightColors {
  if (settings.customWordHighlightColors) {
    return {
      cssBack: settings.wordHighlightBackground,
      cssFore: settings.wordHighlightForeground,
    };
  }
  return {
    cssBack: toHtmlColor(theme.palette.selectionBack),
    cssFore: toHtmlColor(theme.palette.selectionText),
  };
}
