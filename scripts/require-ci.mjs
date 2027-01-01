import { pathToFileURL } from 'node:url';

/** Checks that must have passed on the exact commit before it can become a release. */
export const required = ['check', 'tests (1)', 'tests (2)', 'package'];

/** The checks that are missing or whose newest run did not pass. Only GitHub Actions may vouch for a commit. */
export function unfinished(runs, names = required) {
  return names.flatMap(name => {
    const [last] = runs.filter(run => run.name === name && run.app?.slug === 'github-actions')
      .sort((a, b) => b.id - a.id);
    if (last?.status === 'completed' && last.conclusion === 'success') return [];
    return [name + ': ' + (!last ? 'not run' : last.status === 'completed' ? last.conclusion : 'still running')];
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GH_TOKEN, GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_API_URL = 'https://api.github.com' } = process.env;
  const runs = [];
  for (let page = 1; page <= 10; page++) {
    const response = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/commits/${GITHUB_SHA}/check-runs?per_page=100&page=${page}`,
      { headers: { Authorization: 'Bearer ' + GH_TOKEN, Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error('GitHub did not list the checks (' + response.status + ').');
    const found = (await response.json()).check_runs;
    runs.push(...found);
    if (found.length < 100) break;
  }
  const missing = unfinished(runs);
  if (missing.length) {
    console.error('::error title=Run CI on this commit first::' + missing.join(', '));
    process.exit(1);
  }
  console.log('Every required check passed on ' + GITHUB_SHA + '.');
}
