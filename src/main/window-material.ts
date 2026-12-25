import { BrowserWindow, nativeTheme, systemPreferences, type BrowserWindowConstructorOptions } from 'electron';
import { release } from 'node:os';
import type { Theme } from '../shared';

// Electron supports the system backdrop starting with Windows 11 22H2.
function supportsMica(version: string) {
  const build = /^10\.0\.(\d+)(?:\.\d+)?$/.exec(version);
  return !!build && Number(build[1]) >= 22621;
}

function contrast() {
  return nativeTheme.shouldUseHighContrastColors || nativeTheme.inForcedColorsMode;
}

/** The same height as --caption-height in theme.css. */
const captionHeight = 40;

function caption(theme: Theme, windows: boolean) {
  if (windows && contrast()) {
    return { color: systemPreferences.getColor('window'), symbolColor: systemPreferences.getColor('window-text'), height: captionHeight };
  }
  if (theme === 'midnight') return { color: '#000000', symbolColor: '#ECEEF0', height: captionHeight };
  return nativeTheme.shouldUseDarkColors
    ? { color: '#111315', symbolColor: '#ECEEF0', height: captionHeight }
    : { color: '#F6F7F8', symbolColor: '#15181B', height: captionHeight };
}

/** Only the desktop shell uses a system backdrop. Keep offscreen captures reproducible. */
export function createShellWindow(options: BrowserWindowConstructorOptions, theme: () => Theme,
  windowsVersion = process.platform === 'win32' ? release() : '') {
  const windows = !!windowsVersion;
  let supported = !options.webPreferences?.offscreen && supportsMica(windowsVersion);
  const enabled = () => supported && !contrast() && !nativeTheme.prefersReducedTransparency;
  let mica = enabled();
  const overlay = () => {
    const colors = caption(theme(), windows);
    return mica ? { ...colors, color: '#00000000' } : colors;
  };
  function create() {
    const titleBarOverlay = overlay();
    return new BrowserWindow({
      ...options, titleBarStyle: 'hidden', titleBarOverlay,
      // Centred in the bar. Only macOS draws these.
      ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 16, y: 13 } } : {}),
      ...(mica ? { backgroundMaterial: 'mica' as const } : { backgroundColor: titleBarOverlay.color }),
    });
  }
  let target: BrowserWindow;
  try {
    target = create();
  } catch (error) {
    if (!mica) throw error;
    supported = mica = false;
    target = create();
  }
  const announce = () => target.webContents.send('orbit:mica', mica);
  if (supported) target.webContents.on('dom-ready', announce);
  function refresh() {
    if (target.isDestroyed()) return;
    const next = enabled();
    if (next !== mica) {
      try {
        target.setBackgroundMaterial(next ? 'mica' : 'none');
        mica = next;
      } catch {
        // An opaque native surface and opaque CSS also cover a partially applied backdrop.
        supported = mica = false;
      }
      announce();
    }
    const colors = overlay();
    // Electron resets the native surface to white on setBackgroundMaterial('none').
    if (!mica) target.setBackgroundColor(colors.color);
    target.setTitleBarOverlay(colors);
  }
  if (!options.webPreferences?.offscreen) {
    nativeTheme.on('updated', refresh);
    target.once('closed', () => nativeTheme.off('updated', refresh));
  }
  return { target, refresh };
}
