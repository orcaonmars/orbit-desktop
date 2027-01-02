import { basename, dirname } from 'node:path';

// Chromium ships about 55 UI locale packs; Pagoda's interface is English or Simplified Chinese only.
export const keptChromiumLocales = new Set(['en-us.pak', 'zh-cn.pak']);
const excludeFromPayload = new Set(['.cache', 'default_app.asar']);

/** True for a file or folder that belongs in the Windows payload copied from the Electron runtime or dist. */
export function includeInPayload(source) {
  const name = basename(source).toLowerCase();
  if (excludeFromPayload.has(name)) return false;
  if (basename(dirname(source)).toLowerCase() === 'locales' && name.endsWith('.pak')) return keptChromiumLocales.has(name);
  return true;
}
