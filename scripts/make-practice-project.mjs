// Makes the small Git project from docs/GETTING-STARTED.md, which the Fleet recording uses too.
// Usage: node scripts/make-practice-project.mjs [folder]
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const files = {
  'lists/packing.md': '# Packing list\n- Tent\n- Water\n',
  'guides/campfire.md': '# Campfire guide\nPick a clear spot.\n',
};

/** Never touches a folder that is already there. The commit has a made-up author, so no real name shows in a recording. */
export async function makePracticeProject(folder) {
  const root = resolve(folder);
  await mkdir(dirname(root), { recursive: true });
  await mkdir(root).catch(error => { throw error.code === 'EEXIST' ? new Error(root + ' already exists. Choose another folder.') : error; });
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), text);
  }
  const git = (...args) => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', '-c', 'user.name=Practice',
    '-c', 'user.email=practice@example.com', ...args], { cwd: root, encoding: 'utf8', windowsHide: true });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-q', '-m', 'Start the practice project');
  return root;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log('Made ' + await makePracticeProject(process.argv[2] ?? 'orbit-practice')); }
  catch (error) { console.error(error.message); process.exit(1); }
}
