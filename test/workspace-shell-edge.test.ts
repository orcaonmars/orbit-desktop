import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Workspace, isSecret, relativeWorkspacePath, requiresReview } from '../src/main/workspace';
import { commandEnvironment, outputForModel, reviewShellCommand } from '../src/main/shell';

const folders: string[] = [];
afterEach(async () => { await Promise.all(folders.splice(0).map(folder => rm(folder, { recursive: true, force: true }))); });
async function project() {
  const made = await mkdtemp(path.join(tmpdir(), 'orbit-ws-edge-'));
  folders.push(made);
  return made;
}

describe('workspace paths with the POSIX rules', () => {
  const root = path.posix.join(path.posix.sep, 'repo');
  const posix = (input: string) => relativeWorkspacePath(root, input, path.posix);

  it('turns backslashes into folders and normalizes dot segments', () => {
    expect(posix('src\\main\\index.ts')).toBe('src/main/index.ts');
    expect(posix('./src/./x.ts')).toBe('src/x.ts');
    expect(posix('src//x.ts')).toBe('src/x.ts');
    expect(posix('.')).toBe('');
  });

  it('accepts absolute paths inside the root and refuses those outside or beside it', () => {
    expect(posix(root + '/src/a.ts')).toBe('src/a.ts');
    expect(posix(root)).toBe('');
    expect(() => posix(path.posix.join(path.posix.sep, 'repo-two', 'a.ts'))).toThrow('outside this workspace');
    expect(() => posix(path.posix.join(path.posix.sep, 'etc', 'hosts'))).toThrow('outside this workspace');
  });

  it('refuses Windows absolute and drive-relative paths', () => {
    expect(() => posix('C:\\Windows\\win.ini')).toThrow('Windows absolute path');
    expect(() => posix('C:file.txt')).toThrow('drive-relative');
    expect(() => posix('//server/share')).toThrow('Network');
  });

  it('refuses empty, long and control-character input', () => {
    expect(() => posix('')).toThrow('Invalid workspace path.');
    expect(() => posix('a'.repeat(4097))).toThrow('Invalid workspace path.');
    for (const bad of ['a\u0000b', 'a\nb', 'a<b', 'a>b', 'a|b', 'a"b', 'a*b', 'a?b']) expect(() => posix(bad), JSON.stringify(bad)).toThrow('Invalid workspace path.');
  });

  it('refuses names Windows cannot hold even on other systems', () => {
    for (const bad of ['notes.', 'notes ', 'dir./file', 'src/a:b', 'COM1', 'lpt9.txt', 'con', 'aux.log', 'COM¹'])
      expect(() => posix(bad), bad).toThrow('This Windows path is blocked.');
    expect(posix('CONFIG.ts')).toBe('CONFIG.ts');
    expect(posix('com10')).toBe('com10');
  });

  it('refuses parent traversal however it is written', () => {
    for (const bad of ['..', '../x', 'a/../../x', 'a\\..\\x']) expect(() => posix(bad), bad).toThrow('Parent traversal is blocked.');
    expect(posix('..hidden/x')).toBe('..hidden/x');
  });

  it('allows unicode file names', () => {
    expect(posix('文档/说明.md')).toBe('文档/说明.md');
  });
});

describe('secret and review names', () => {
  it('treats environment files, keys and credential stores as secret', () => {
    for (const name of ['.env', '.env.example', '.ENV.production', 'server.KEY', 'cert.pem', 'id_ed25519.pub', 'credentials', 'credentials.json', '.npmrc', 'store.p12', 'signing-release.properties', '.git'])
      expect(isSecret(name), name).toBe(true);
  });

  it('does not flag names that only look similar', () => {
    for (const name of ['environment.ts', 'keys.json', 'my-credentials.json', 'env', 'pem.txt', 'id_rsa_notes', 'keyboard.key.txt', '.gitignore'])
      expect(isSecret(name), name).toBe(name === 'id_rsa_notes');
  });

  it('flags tool and repository configuration in any folder and either slash', () => {
    for (const file of ['.github/workflows/ci.yml', 'pkg\\.vscode\\settings.json', 'docs/AGENTS.md', 'claude.md', '.orbit', 'sub/.husky/pre-commit', '.gitattributes', '.git',
      '.cursor/rules/a.mdc', '.cursorrules', '.windsurfrules', 'GEMINI.md', '.gemini/settings.json', '.agents/skills/a/SKILL.md', '.mcp.json', '.devcontainer/devcontainer.json', 'CLAUDE.local.md', 'src/AGENTS.override.md'])
      expect(requiresReview(file), file).toBe(true);
  });

  it('leaves look-alike names alone', () => {
    for (const file of ['AGENTS.md.bak', 'my.vscode/x', '.gitignore', 'src/orbit.ts', 'github/readme.md', 'notes/CLAUDE.mdx', 'src/cursor.ts', 'mcp.json', 'agents/list.ts', 'docs/gemini.html'])
      expect(requiresReview(file), file).toBe(false);
  });
});

describe('workspace files on disk', () => {
  it('refuses network folders, files and a changed folder identity', async () => {
    const root = await project();
    await expect(Workspace.open('\\\\server\\share')).rejects.toThrow('Choose a local workspace folder.');
    await writeFile(path.join(root, 'file.txt'), 'x');
    await expect(Workspace.open(path.join(root, 'file.txt'))).rejects.toThrow('Choose a local workspace folder.');
    await expect(Workspace.open(root, '0:0')).rejects.toThrow('The workspace folder changed.');
    const scope = await Workspace.open(root);
    expect((await Workspace.open(root, scope.id)).id).toBe(scope.id);
  });

  it('keeps a byte order mark, splits CRLF lines and refuses bad line ranges', async () => {
    const root = await project();
    await writeFile(path.join(root, 'bom.txt'), '\uFEFFfirst\r\nsecond\r\nthird');
    const scope = await Workspace.open(root);
    expect((await scope.text('bom.txt')).charCodeAt(0)).toBe(0xfeff);
    expect(await scope.lines('bom.txt', 2, 3)).toBe('2: second\n3: third');
    expect(await scope.lines('bom.txt', 10, 12)).toBe('');
    for (const [start, end] of [[0, 1], [3, 2], [1.5, 2], [1, 2001]]) await expect(scope.lines('bom.txt', start, end)).rejects.toThrow('2,000 lines');
  });

  it('enforces the reading limit to the byte and refuses invalid UTF-8', async () => {
    const root = await project();
    await writeFile(path.join(root, 'four.txt'), 'abcd');
    await writeFile(path.join(root, 'latin.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9]));
    const scope = await Workspace.open(root);
    expect(await scope.text('four.txt', 4)).toBe('abcd');
    await expect(scope.text('four.txt', 3)).rejects.toThrow('reading limit');
    await expect(scope.text('latin.txt')).rejects.toThrow('not UTF-8');
  });

  it('resolves a missing last part only when creating', async () => {
    const root = await project();
    await mkdir(path.join(root, 'src'));
    const scope = await Workspace.open(root);
    const made = await scope.resolve('src/new.ts', true);
    expect(made.stat).toBeUndefined();
    expect(made.local).toBe(path.join('src', 'new.ts'));
    await expect(scope.resolve('src/new.ts')).rejects.toThrow();
    await expect(scope.resolve('missing/new.ts', true)).rejects.toThrow();
  });

  it('refuses to read through a file used as a folder', async () => {
    const root = await project();
    await writeFile(path.join(root, 'plain'), 'x');
    const scope = await Workspace.open(root);
    await expect(scope.text('plain/inner.txt')).rejects.toThrow();
    await expect(scope.list('plain')).rejects.toThrow('Choose a workspace folder.');
  });

  it('stops listing at the maximum and honours a nested gitignore that re-includes a file', async () => {
    const root = await project();
    await mkdir(path.join(root, 'logs'));
    await writeFile(path.join(root, '.gitignore'), '*.log\n');
    await writeFile(path.join(root, 'logs', '.gitignore'), '!keep.log\n');
    await writeFile(path.join(root, 'logs', 'keep.log'), 'kept');
    await writeFile(path.join(root, 'logs', 'drop.log'), 'dropped');
    for (const name of ['a.txt', 'b.txt', 'c.txt']) await writeFile(path.join(root, name), name);
    const scope = await Workspace.open(root);
    const all = (await scope.list('.', 200, true)).map(entry => entry.path).sort();
    expect(all).toEqual(['.gitignore', 'a.txt', 'b.txt', 'c.txt', 'logs', 'logs/.gitignore', 'logs/keep.log']);
    expect(await scope.list('.', 2)).toHaveLength(2);
    expect((await scope.list('logs')).map(entry => entry.path).sort()).toEqual(['logs/.gitignore', 'logs/keep.log']);
  });

  it('rejects bad search patterns before inspecting the workspace', async () => {
    const scope = await Workspace.open(await project());
    const resolve = vi.spyOn(scope, 'resolve');
    await expect(scope.search('')).rejects.toThrow('short regular expression');
    await expect(scope.search('x'.repeat(181))).rejects.toThrow('short regular expression');
    await expect(scope.search('(unclosed')).rejects.toThrow('Invalid regular expression.');
    await expect(scope.search(42 as unknown as string)).rejects.toThrow('short regular expression');
    expect(resolve).not.toHaveBeenCalled();
  });

  it('reports no matches plainly and matches without regard to case', async () => {
    const root = await project();
    await writeFile(path.join(root, 'a.txt'), 'alpha\nbeta');
    const scope = await Workspace.open(root);
    expect(await scope.search('gamma')).toBe('No matching lines.');
    expect(await scope.search('BETA')).toBe('a.txt:2: beta');
  });

  it('bounds the lines searched, previews and number of results', async () => {
    const root = await project();
    const line = 'Blue '.repeat(105);
    const rows = [' '.repeat(4000) + 'Blue', ...Array(101).fill(line)];
    await writeFile(path.join(root, 'notes.txt'), rows.join('\n'));
    const scope = await Workspace.open(root);
    const hits = (await scope.search('bl[ue]e', 'notes.txt')).split('\n');
    expect(hits).toHaveLength(101);
    expect(hits[100]).toContain('Stopped at 100 matches.');
    expect(hits[0]).toBe('notes.txt:2: ' + line.slice(0, 500));
    expect(hits[99]).toBe('notes.txt:101: ' + line.slice(0, 500));
  });
});

describe('shell command review edge cases', () => {
  const root = 'C:\\work\\demo';
  const risks = (source: string) => reviewShellCommand(source, root).risks ?? [];

  it('accepts a command of exactly 800 characters and blocks a NUL or carriage return', () => {
    const exact = 'echo ' + 'a'.repeat(795);
    expect(exact).toHaveLength(800);
    expect(reviewShellCommand(exact, root).blocked).toBeUndefined();
    expect(reviewShellCommand('echo a\u0000b', root).blocked).toMatch(/single line/);
    expect(reviewShellCommand('echo a\rb', root).blocked).toMatch(/single line/);
  });

  it('refuses commands that are not strings', () => {
    expect(reviewShellCommand(undefined as unknown as string, root).blocked).toMatch(/empty/);
  });

  it('lists each risk once even when it matches twice', () => {
    const found = risks('rm -rf a; Remove-Item b -Recurse');
    expect(found.filter(reason => reason === 'Deletes folders and everything inside them')).toHaveLength(1);
  });

  it('is case-insensitive and finds several risks in one command', () => {
    const found = risks('GIT PUSH; DOCKER RM x; TASKKILL /im node.exe');
    expect(found).toEqual(expect.arrayContaining(['Deletes containers, images or their data', 'Publishes to a remote service', 'Stops other programs']));
  });

  it('flags port 1234 only as a whole number', () => {
    expect(risks('npx serve -l 1234')).toContain('Touches port 1234, which LM Studio uses');
    expect(risks('npx serve -l 12345')).not.toContain('Touches port 1234, which LM Studio uses');
    expect(risks('echo 61234')).toEqual([]);
  });

  it('treats a sibling folder with the same prefix and the home shortcut as outside', () => {
    expect(risks('type C:\\work\\demo-other\\a.txt')).toContain('Uses paths outside the workspace');
    expect(risks('type c:\\WORK\\DEMO\\a.txt')).toEqual([]);
    expect(risks('cd ~/projects')).toContain('Uses paths outside the workspace');
    expect(risks('npm run build -- --out=..')).toContain('Uses paths outside the workspace');
    expect(risks('echo a..b')).toEqual([]);
  });

  it('puts the outside-workspace label after the other risks', () => {
    const found = risks('git clean -f; Copy-Item a C:\\Windows\\Temp\\x');
    expect(found.at(-1)).toBe('Uses paths outside the workspace');
    expect(found).toContain('Deletes files git does not track');
  });
});

describe('command environment and output', () => {
  it('matches safe names in any case and skips undefined values', () => {
    expect(commandEnvironment({ path: '/bin', Temp: 'x', HOME: undefined })).toEqual({ path: '/bin', Temp: 'x' });
  });

  it('drops even allowlisted-looking names that contain a secret word', () => {
    expect(commandEnvironment({ HOME_TOKEN: 'x', PATH_AUTH: 'y', LANG: 'en_US.UTF-8' })).toEqual({ LANG: 'en_US.UTF-8' });
  });

  it('returns an empty environment for an empty source', () => {
    expect(commandEnvironment({})).toEqual({});
  });

  it('keeps output at exactly the limit and formats the count of characters left out', () => {
    expect(outputForModel('x'.repeat(100), 100)).toBe('x'.repeat(100));
    const cut = outputForModel('a'.repeat(1_234_567), 1000);
    expect(cut).toContain('[1,233,567 characters left out by Pagoda]');
    const [head, tail] = cut.split(/\n\[[^\]]+\]\n/);
    expect(head).toHaveLength(375);
    expect(tail).toHaveLength(625);
  });

  it('keeps multi-line output intact on each side of the cut', () => {
    const lines = Array.from({ length: 2_000 }, (_, index) => 'line ' + index).join('\n');
    const cut = outputForModel(lines, 400);
    expect(cut.startsWith('line 0\nline 1\n')).toBe(true);
    expect(cut.endsWith('line 1998\nline 1999')).toBe(true);
  });
});
