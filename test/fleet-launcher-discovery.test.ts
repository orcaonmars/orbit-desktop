import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readNpmShim } from '../src/main/fleet/agents';

it('reads a small installed wrapper without starting it and declines a large or missing file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orbit-launcher-')), file = join(dir, 'local.cmd');
  try {
    expect(await readNpmShim(file)).toBeUndefined();
    const valid = '@echo off\r\n"%~dp0\\node_modules\\fixture\\tool.exe" %*\r\n';
    await writeFile(file, valid);
    expect(await readNpmShim(file)).toMatchObject({ target: 'node_modules\\fixture\\tool.exe', node: false });
    await writeFile(file, ' '.repeat(32 * 1024) + valid);
    expect(await readNpmShim(file)).toBeUndefined();
  } finally { await rm(dir, { recursive: true, force: true }); }
});
