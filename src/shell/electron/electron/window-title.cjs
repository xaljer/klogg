/**
 * The browser build keeps its "Klogg Web" page title. The desktop shell owns
 * the native window caption and shows the app version there instead.
 */
function windowTitle(version) {
  const value = typeof version === 'string' ? version.trim() : '';
  return value ? `Klogg ${value}` : 'Klogg';
}

module.exports = { windowTitle };
