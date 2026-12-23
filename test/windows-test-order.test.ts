import { globSync } from 'node:fs';
import { expect, it } from 'vitest';
import { windowsProjects } from '../vitest.config.mjs';

it('runs every suite once and gives each Windows compiler fixture its own turn', () => {
  const expected = globSync('test/**/*.test.{ts,tsx,mjs}').sort();
  const runs = windowsProjects.flatMap(({ test }) => {
    const exclude = 'exclude' in test ? test.exclude : [];
    return globSync(test.include, { exclude }).map(file => ({ file, order: test.sequence.groupOrder }));
  });

  expect(runs.map(run => run.file).sort()).toEqual(expected);
  for (const name of ['drive-screen', 'sandbox', 'fleet-steps', 'fleet-lead-service', 'fleet-runtime', 'fleet-run-access']) {
    const fixture = runs.find(run => run.file.replaceAll('\\', '/') === `test/${name}.test.ts`);
    expect(fixture).toBeDefined();
    expect(runs.filter(run => run.order === fixture?.order)).toEqual([fixture]);
  }
});
