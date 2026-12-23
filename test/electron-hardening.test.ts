import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { helperPath } from '../src/main/helper-path';
// @ts-expect-error The packaging script is plain JavaScript.
import { checkFuses, headerHash, packApp, setFuses } from '../scripts/electron-hardening.mjs';

const folders: string[] = [];
async function folder() {
  const path = await mkdtemp(join(tmpdir(), 'orbit-hardening-'));
  folders.push(path);
  return path;
}
afterEach(async () => { for (const path of folders.splice(0)) await rm(path, { recursive: true, force: true }); });

// Electron's fuse layout: a marker, the version, the number of fuses, then one character per fuse.
const marker = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
const binary = (wire: string) => Buffer.concat([Buffer.from('program ' + marker), Buffer.from([1, wire.length]), Buffer.from(wire + ' end')]);

it('sets exactly the six agreed fuses and leaves the others alone', async () => {
  const file = join(await folder(), 'electron');
  await writeFile(file, binary('101100011'));
  await setFuses(file);
  // RunAsNode, cookies, NODE_OPTIONS, --inspect, asar integrity, only app.asar; then the three Electron defaults.
  expect(await readFile(file)).toEqual(binary('010011011'));
});

it('fails when any fuse differs, is missing or cannot be read', async () => {
  const file = join(await folder(), 'electron');
  await writeFile(file, binary('010011011'));
  await expect(checkFuses(file)).resolves.toBeUndefined();
  for (let index = 0; index < 6; index++) {
    const wire = [...'010011011'];
    for (const value of [wire[index] === '1' ? '0' : '1', 'r']) {
      wire[index] = value;
      await writeFile(file, binary(wire.join('')));
      await expect(checkFuses(file), index + value).rejects.toThrow('Wrong Electron fuses');
    }
  }
  await writeFile(file, binary('01001'));
  await expect(checkFuses(file)).rejects.toThrow('OnlyLoadAppFromAsar should be on');
  await writeFile(file, 'no fuses here');
  await expect(checkFuses(file)).rejects.toThrow();
  await expect(checkFuses(file + '-missing')).rejects.toThrow();
});

it('packs the app into app.asar, keeps programs beside it, and changes the hash with the content', async () => {
  const root = await folder();
  const source = join(root, 'code');
  await mkdir(join(source, 'dist', 'main'), { recursive: true });
  await writeFile(join(source, 'package.json'), '{}');
  await writeFile(join(source, 'dist', 'main', 'index.cjs'), 'one');
  await writeFile(join(source, 'dist', 'main', 'OrbitDrive.exe'), 'MZ');
  const hash = await packApp(source, root);
  expect(hash).toMatch(/^[a-f0-9]{64}$/);
  expect(headerHash(join(root, 'app.asar'))).toBe(hash);
  expect(await readFile(helperPath('OrbitDrive.exe', join(root, 'app.asar', 'dist', 'main')), 'utf8')).toBe('MZ');
  expect(existsSync(join(root, 'app.asar.unpacked', 'dist', 'main', 'index.cjs'))).toBe(false);
  await writeFile(join(source, 'dist', 'main', 'index.cjs'), 'two');
  expect(await packApp(source, root)).not.toBe(hash);
});

it('finds helpers beside the archive in a package and in place otherwise', () => {
  expect(helperPath('OrbitSnip.exe', join('C', 'resources', 'app.asar', 'dist', 'main')))
    .toBe(join('C', 'resources', 'app.asar.unpacked', 'dist', 'main', 'OrbitSnip.exe'));
  expect(helperPath('OrbitSnip.exe', join('C', 'orbit', 'dist', 'main'))).toBe(join('C', 'orbit', 'dist', 'main', 'OrbitSnip.exe'));
});
