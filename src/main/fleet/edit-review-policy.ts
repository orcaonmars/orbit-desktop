export type CriticalEditReason = 'automation' | 'package' | 'build' | 'script';

const packageFiles = new Set([
  'package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml',
  'pnpm-workspace.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb',
  '.npmrc', '.yarnrc', '.yarnrc.yml', '.pnpmfile.cjs',
  'pyproject.toml', 'poetry.lock', 'uv.lock', 'cargo.toml', 'cargo.lock',
  'go.mod', 'go.sum',
]);

/**
 * Extra review reasons only. Feed workspace-validated relative file paths, not
 * paths supplied by a model. An absent reason is not permission to edit and
 * never overrides existing always-review rules or workspace checks.
 */
export function criticalEditReason(path: string): CriticalEditReason | undefined {
  if (typeof path !== 'string' || /[\u0000-\u001f:<>|"*?]/.test(path)) return;
  const parts = path.replaceAll('\\', '/').toLowerCase().split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || /[ .]$/.test(part))) return;
  const name = parts[parts.length - 1];
  const folders = parts.slice(0, -1);

  if (folders.some((part, index) =>
    (part === '.github' && ['workflows', 'actions', 'scripts'].includes(folders[index + 1])) ||
    part === '.buildkite' || part === '.circleci' || part === '.husky') ||
    name === '.gitlab-ci.yml' || name === 'jenkinsfile') return 'automation';

  if (packageFiles.has(name)) return 'package';

  if (/^(?:dockerfile(?:\..+)?|makefile|cmakelists\.txt|gradlew(?:\.bat)?|gradle-wrapper\.(?:jar|properties)|(?:build|settings)\.gradle(?:\.kts)?|gradle\.properties)$/.test(name) ||
      /^(?:(?:[^.]+\.)?tsconfig(?:\.[\w-]+)*\.json|(?:vite|vitest|webpack|rollup|esbuild|electron\.vite)\.config\.(?:[cm]?[jt]s|json)|electron-builder\.(?:ya?ml|json|json5|toml|[cm]?js))$/.test(name)) return 'build';

  if (folders.includes('scripts') || /\.(?:sh|bash|zsh|fish|cmd|bat|ps1|psm1)$/.test(name)) return 'script';
}
