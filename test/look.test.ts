import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lookFor, nearest, pageOf } from '../src/main/look';
import { Workspace } from '../src/main/workspace';

let root: string, scope: Workspace;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'orbit-look-'));
  scope = await Workspace.open(root);
});
afterEach(() => rm(root, { recursive: true, force: true }));
const put = async (path: string, text: string) => {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
};
const many = (folder: string, count: number) => Promise.all(Array.from({ length: count }, (_, i) => put(folder + '/part-' + String(i).padStart(3, '0') + '.txt', 'line ' + i)));

describe('a project with more files than fit in one list', () => {
  beforeEach(async () => {
    await many('assets', 320);
    await put('src/deep/app.ts', 'export const needle = 1;');
    await put('README.md', 'Hello');
  });

  it('shows the folders next to a large one, and says that the list is not complete', async () => {
    const text = await lookFor(scope, 'list_files', {});
    for (const line of ['folder assets', 'folder src', 'folder src/deep', 'file   README.md']) expect(text.split('\n')).toContain(line);
    expect(text).toContain('[Only 200 entries are shown, the nearest first. List a subfolder to see what is in it.]');
    expect(await lookFor(scope, 'list_files', { path: 'src' })).toBe('folder src/deep\nfile   src/deep/app.ts');
  });

  it('finds a word in the files behind it', async () => {
    expect(await lookFor(scope, 'search_files', { pattern: 'needle' })).toBe('src/deep/app.ts:1: export const needle = 1;');
    expect(await lookFor(scope, 'search_files', { pattern: 'nothing like this' })).toBe('No matching lines.');
  });
});

it('searches source files of any ordinary size, and names what it could not read', async () => {
  await put('big.ts', 'x\n'.repeat(150_000) + 'needle');
  expect(await lookFor(scope, 'search_files', { pattern: 'needle' })).toBe('big.ts:150001: needle');
  await put('huge.log', 'x'.repeat(1_100_000) + 'hidden');
  await put('photo.png', 'hidden');
  expect(await lookFor(scope, 'search_files', { pattern: 'hidden' })).toBe('No matching lines.\n[1 file was too large to search.]');
});

describe('reading a part of a file', () => {
  const text = Array.from({ length: 450 }, (_, i) => 'row ' + (i + 1)).join('\n');

  it('says how long the file is and where to go on', () => {
    const page = pageOf(text).split('\n');
    expect(page).toHaveLength(201);
    expect(page[199]).toBe('200: row 200');
    expect(page[200]).toBe('[Lines 1 to 200 of 450. Read on with start 201.]');
    expect(pageOf(text, 401).split('\n').at(-1)).toBe('450: row 450');
  });

  it('adds nothing to a range that was asked for and shown in full', () => {
    expect(pageOf(text, 3, 4)).toBe('3: row 3\n4: row 4');
    expect(pageOf('one\ntwo')).toBe('1: one\n2: two');
    expect(pageOf(text, 900)).toBe('No lines in this range. The file has 450 lines.');
  });

  it('cuts between lines, and says when one line is too long', () => {
    const wide = Array.from({ length: 100 }, () => 'a'.repeat(999)).join('\n');
    const page = pageOf(wide, 1, 100);
    expect(page.length).toBeLessThan(60_000);
    expect(page.split('\n').at(-1)).toMatch(/^\[Lines 1 to (\d+) of 100\. Read on with start \d+\.\]$/);
    expect(pageOf('b'.repeat(70_000)).split('\n')[1]).toContain('Line 1 is longer than Pagoda can show.');
  });
});

it('keeps the nearest entries in the order of their names', () => {
  const found = ['a', 'a/1', 'a/2', 'b', 'c.txt'].map(path => ({ path, kind: 'file' as const }));
  expect(nearest(found, 3).map(item => item.path)).toEqual(['a', 'b', 'c.txt']);
  expect(nearest(found, 9)).toHaveLength(5);
  expect(nearest([...'123'].map(name => ({ path: 'a/' + name, kind: 'file' as const })).concat({ path: 'z/1', kind: 'file' }), 2).map(item => item.path)).toEqual(['a/1', 'z/1']);
});
