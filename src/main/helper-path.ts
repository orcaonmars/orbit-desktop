import { join } from 'node:path';

/** Windows can't start a program inside app.asar, so packaging leaves Pagoda's helpers beside it in app.asar.unpacked. */
export function helperPath(name: string, folder = __dirname) {
  return join(folder.replace(/([\\/]app\.asar)(?=[\\/]|$)/, '$1.unpacked'), name);
}
