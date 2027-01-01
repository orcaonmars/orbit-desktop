import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { files, makePracticeProject } from '../scripts/make-practice-project.mjs';

it('makes the project from the guide, once, with nobody’s name in it', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'orbit-practice-'));
  try {
    const root = await makePracticeProject(join(folder, 'orbit-practice'));
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    expect(git('status', '--porcelain')).toBe('');
    expect(git('log', '--format=%an <%ae> %s')).toBe('Practice <practice@example.com> Start the practice project');
    expect(git('ls-files').split('\n')).toEqual(Object.keys(files).sort());
    await expect(makePracticeProject(root)).rejects.toThrow('already exists');
    const guide = await readFile('docs/GETTING-STARTED.md', 'utf8');
    for (const text of Object.values(files)) for (const line of text.trim().split('\n')) expect(guide).toContain('"' + line + '"');
  } finally { await rm(folder, { recursive: true, force: true, maxRetries: 5 }); }
});
