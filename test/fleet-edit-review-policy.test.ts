import { describe, expect, it } from 'vitest';
import { criticalEditReason, type CriticalEditReason } from '../src/main/fleet/edit-review-policy';

describe('Fleet critical edit classification (no authority)', () => {
  const critical = [
    ['.github/workflows/ci.yml', 'automation'],
    ['widgets\\.GiTHub\\Actions\\Prepare\\Action.YML', 'automation'],
    ['.github/scripts/check_discovery.py', 'automation'],
    ['.circleci/config.yml', 'automation'],
    ['.buildkite/pipeline.yml', 'automation'],
    ['.husky/pre-commit', 'automation'],
    ['.gitlab-ci.yml', 'automation'],
    ['app/Jenkinsfile', 'automation'],
    ['ui/PACKAGE.JSON', 'package'],
    ['pnpm-lock.yaml', 'package'],
    ['apps/web/.npmrc', 'package'],
    ['tooling/.pnpmfile.cjs', 'package'],
    ['service/pyproject.toml', 'package'],
    ['services/foo/go.mod', 'package'],
    ['desktop/electron-builder.yml', 'build'],
    ['desktop/electron.vite.config.mts', 'build'],
    ['packages/ui/tsconfig.build.json', 'build'],
    ['gradle/wrapper/gradle-wrapper.properties', 'build'],
    ['deploy/Dockerfile.prod', 'build'],
    ['scripts/native-package.mjs', 'script'],
    ['tooling/scripts/check', 'script'],
    ['tools/update.PS1', 'script'],
    ['work/run.sh', 'script'],
    ['.github/workflows/package.json', 'automation'],
    ['scripts/package.json', 'package'],
  ] satisfies readonly (readonly [string, CriticalEditReason])[];

  it.each(critical)('classifies %s as %s', (path, reason) => {
    expect(criticalEditReason(path)).toBe(reason);
  });

  it.each([
    'src/main.ts', 'src/utils/runner.js', 'assets/orbit.png', 'docs/搭建.md',
    '.github/ISSUE_TEMPLATE/bug.yml', 'docs/workflows/ci.yml', 'docs/example-package.json',
    'scripts-notes/example.js', 'src/build.ts', 'src/config/vite.config.ts.txt',
    'test/tool.sh.fixture', 'packaging/package.json/example.md',
  ])('does not classify ordinary or lookalike paths: %s', path => {
    expect(criticalEditReason(path)).toBeUndefined();
  });

  it.each([
    '', '.', './package.json', '../package.json', 'dir/../package.json',
    '/package.json', 'C:/package.json', 'C:package.json', '\\\\server\\package.json',
    'dir//package.json', 'dir\\\\package.json', 'dir /package.json', 'package.json.',
    'package.json:extra', 'package.json\u0000',
  ])('does not canonicalize malformed or nonrelative paths: %s', path => {
    expect(criticalEditReason(path)).toBeUndefined();
  });
});
