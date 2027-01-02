import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { isPackaged } from '../src/main/packaged';

const app = (named: boolean, ...path: string[]) => ({ isPackaged: named, getAppPath: () => join(...path) });

it('counts every package as packaged, also when the program is still named Electron', () => {
  expect(isPackaged(app(false, 'opt', 'orbit-desktop', 'resources', 'app.asar'))).toBe(true);
  expect(isPackaged(app(false, 'Applications', 'Pagoda Desktop.app', 'Contents', 'Resources', 'app.asar'))).toBe(true);
  expect(isPackaged(app(true, 'Pagoda', 'resources', 'app.asar'))).toBe(true);
});

it('counts a source folder as unpackaged', () => {
  expect(isPackaged(app(false, 'projects', 'orbit-desktop'))).toBe(false);
  expect(isPackaged(app(false, 'projects', 'app.asar', 'orbit-desktop'))).toBe(false);
});

it('is the only check the app makes', () => {
  expect(readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8')).not.toContain('app.isPackaged');
});
