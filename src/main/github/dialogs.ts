import { ask, type Owner, type Show } from '../fleet/lead-apply-dialog';
import { shortName, type ProjectRepos } from '../fleet/github';
import { nativeText } from '../native-text';
import type { MergeQuestion } from './work';

/** Once for each project, before Orbit works with its pull requests. */
export function enableDialog<T extends Owner>(getWindow: () => T | undefined, show: Show<T>) {
  return async ({ base }: ProjectRepos, folder: string) => ask(getWindow, show, nativeText('Pull requests'), nativeText('Work with pull requests of {0}?', shortName(base)),
    folder + '\n\n' + nativeText('Orbit lists them through your gh program. It asks you before it merges one. It never forces a push and never skips a check.'), nativeText('Turn on'));
}

/** The last step before a pull request is merged. */
export function mergeDialog<T extends Owner>(getWindow: () => T | undefined, show: Show<T>) {
  return async ({ repo, pull, method, wait, deletes }: MergeQuestion) => ask(getWindow, show, nativeText('Merge a pull request'),
    nativeText(wait ? 'Merge #{0} into {1} when its checks pass?' : 'Merge #{0} into {1}?', String(pull.number), pull.base),
    pull.title + '\n' + repo + ', ' + pull.branch + ', ' + pull.head.slice(0, 12) + '\n\n'
      + nativeText(method === 'squash' ? 'All its commits become one commit.' : method === 'rebase' ? 'Its commits are added one by one.' : 'Its commits stay, with a merge commit.') + '\n'
      + nativeText(pull.checks.state === 'none' ? 'GitHub shows no checks for it.' : pull.checks.state === 'passed' ? 'Its checks have passed.' : 'Its checks are still running.') + '\n'
      + (wait ? nativeText('Orbit stops if anyone adds another commit or a check fails.') + '\n' : '')
      + (deletes ? nativeText('This repository deletes the branch after merging.') + '\n' : ''),
    nativeText(wait ? 'Merge when checks pass' : 'Merge'));
}
