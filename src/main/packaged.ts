import { basename } from 'node:path';

/**
 * Electron only looks at the name of the program, and the Linux and macOS packages keep Electron's own name.
 * Every package runs from app.asar and nothing else does, so that decides it there.
 */
export const isPackaged = (app: { isPackaged: boolean; getAppPath(): string }): boolean =>
  app.isPackaged || basename(app.getAppPath()) === 'app.asar';
