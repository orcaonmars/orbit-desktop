import { afterEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixtureZip } from '../src/main/docx-fixture';

// #249: the Electron runtime is unpacked without extract-zip, and nothing may land or point outside the folder.
const extract = createRequire(import.meta.url)('../scripts/safe-extract/index.cjs') as {
  (archive: string, options: { dir: string }): Promise<void>; check(root: string): Promise<void>;
};
const made: string[] = [];
const folder = async () => { const dir = await mkdtemp(join(tmpdir(), 'orbit-unzip-')); made.push(dir); return dir; };
afterEach(async () => { for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true }); });

describe('safe extract', () => {
  it('unpacks an ordinary archive with folders', async () => {
    const work = await folder();
    const archive = join(work, 'runtime.zip');
    await writeFile(archive, fixtureZip({ 'electron.exe': 'MZ', 'resources/default_app.asar': 'asar' }));
    const out = join(work, 'out');
    await extract(archive, { dir: out });
    expect(await readFile(join(out, 'electron.exe'), 'utf8')).toBe('MZ');
    expect(await readFile(join(out, 'resources', 'default_app.asar'), 'utf8')).toBe('asar');
  });

  it('refuses an entry that climbs out of the folder', async () => {
    const work = await folder();
    const archive = join(work, 'evil.zip');
    await writeFile(archive, fixtureZip({ 'ok.txt': 'fine', '../escaped.txt': 'outside' }));
    const outcome = await extract(archive, { dir: join(work, 'out') }).then(() => 'unpacked', () => 'refused');
    // .NET refuses the whole archive on Windows; Info-ZIP and ditto drop the "../" instead. Either way nothing escapes.
    if (process.platform === 'win32') expect(outcome).toBe('refused');
    expect(await readdir(work)).not.toContain('escaped.txt');
  });

  it('removes a link that points outside and says so, but keeps one that stays inside', async () => {
    const root = await folder();
    const outside = await folder();
    await mkdir(join(root, 'inner'));
    // A junction needs no special rights on Windows; elsewhere this is an ordinary directory link.
    const type = process.platform === 'win32' ? 'junction' : 'dir';
    await symlink(join(root, 'inner'), join(root, 'near'), type);
    await expect(extract.check(root)).resolves.toBeUndefined();
    await symlink(outside, join(root, 'far'), type);
    await expect(extract.check(root)).rejects.toThrow('points outside');
    expect(await readdir(root)).not.toContain('far');
  });

  it('wants an absolute folder', async () => {
    await expect(extract('x.zip', { dir: 'relative' })).rejects.toThrow('absolute');
  });
});
