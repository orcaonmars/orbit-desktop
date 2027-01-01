import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';

/** A rename can reach the disk before the words in the file do. After a power cut the saved file is then empty. */
it('writes a file to the disk before it takes the place of the saved one', async () => {
  const main = join(import.meta.dirname, '..', 'src', 'main');
  const files = (await readdir(main, { recursive: true })).filter(file => file.endsWith('.ts'));
  let checked = 0;
  for (const file of files) {
    const text = await readFile(join(main, file), 'utf8');
    if (!/\brename\((?:temp|staged|temporary|path \+ '\.tmp')/.test(text)) continue;
    checked++;
    for (const [line] of text.matchAll(/\bwriteFile\((?:temp|staged|path \+ '\.tmp').*/g)) expect(line, file).toContain('flush: true');
    if (!/\bwriteFile\((?:temp|staged|path \+ '\.tmp')/.test(text)) expect(text, file).toContain('.sync()');
  }
  expect(checked).toBeGreaterThanOrEqual(8);
});
