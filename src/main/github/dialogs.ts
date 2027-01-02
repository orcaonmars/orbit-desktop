import { ask, type Owner, type Show } from '../fleet/lead-apply-dialog';
import { shortName, type ProjectRepos } from '../fleet/github';
import { nativeText } from '../native-text';
import type { PushReview } from '../../github-work';
import type { ListQuestion, MergeQuestion } from './work';

/** Once for each project, before Pagoda works with its pull requests. */
export function enableDialog<T extends Owner>(getWindow: () => T | undefined, show: Show<T>) {
  return async ({ base }: ProjectRepos, folder: string) => ask(getWindow, show, nativeText('Pull requests'), nativeText('Work with pull requests of {0}?', shortName(base)),
    folder + '\n\n' + nativeText('Pagoda lists them through your gh program. It asks you before it merges one. It never forces a push and never skips a check.'), nativeText('Turn on'));
}

/** The last step before a pull request is merged. */
export function mergeDialog<T extends Owner>(getWindow: () => T | undefined, show: Show<T>) {
  return async ({ repo, pull, method, wait, deletes }: MergeQuestion) => ask(getWindow, show, nativeText('Merge a pull request'),
    nativeText(wait ? 'Merge #{0} into {1} when its checks pass?' : 'Merge #{0} into {1}?', String(pull.number), pull.base),
    pull.title + '\n' + repo + ', ' + pull.branch + ', ' + pull.head.slice(0, 12) + '\n\n'
      + nativeText(method === 'squash' ? 'All its commits become one commit.' : method === 'rebase' ? 'Its commits are added one by one.' : 'Its commits stay, with a merge commit.') + '\n'
      + nativeText(pull.checks.state === 'none' ? 'GitHub shows no checks for it.' : pull.checks.state === 'passed' ? 'Its checks have passed.' : 'Its checks are still running.') + '\n'
      + (wait ? nativeText('Pagoda stops if anyone adds another commit or a check fails.') + '\n' : '')
      + (deletes ? nativeText('This repository deletes the branch after merging.') + '\n' : ''),
    nativeText(wait ? 'Merge when checks pass' : 'Merge'));
}

/** One yes for a whole list, with every commit it covers. */
export function listDialog<T extends Owner>(getWindow: () => T | undefined, show: Show<T>) {
  return async ({ repo, base, pulls, method, each, model, mainless, deletes }: ListQuestion) => ask(getWindow, show, nativeText('Merge pull requests'),
    pulls.length === 1 ? nativeText('Merge #{0} into {1}?', String(pulls[0]!.number), base) : nativeText('Merge these {0} pull requests into {1}, in this order?', String(pulls.length), base),
    repo + '\n' + pulls.map((pull, index) => (index + 1) + '. #' + pull.number + ' ' + (pull.title.length > 60 ? pull.title.slice(0, 59) + '…' : pull.title) + ' (' + pull.head.slice(0, 12) + ')').join('\n') + '\n\n'
      + nativeText('Pagoda adds the newest {0} to each branch, pushes it, waits for its checks and merges it. Then it waits for the checks of {0}. It stops when something fails or anyone else adds a commit.', base) + '\n'
      + nativeText(method === 'squash' ? 'All its commits become one commit.' : method === 'rebase' ? 'Its commits are added one by one.' : 'Its commits stay, with a merge commit.') + '\n'
      + nativeText(model ? 'A model may work on failed checks and conflicts. You review each change before it is pushed.' : 'Without a model, it stops at a failed check or a conflict.') + '\n'
      + (each ? nativeText('It asks you again before each merge.') + '\n' : '')
      + (mainless ? nativeText('{0} has no checks, so Pagoda can’t tell whether it still works after a merge.', base) + '\n' : '')
      + (deletes ? nativeText('This repository deletes the branch after merging.') + '\n' : ''), nativeText('Merge in this order'));
}

const some = (list: string[]) => list.slice(0, 5).join(', ') + (list.length > 5 ? '…' : '');

/** The last step before a fix is added to somebody's pull request. */
export function pushDialog<T extends Owner>(getWindow: () => T | undefined, show: Show<T>) {
  return async ({ repo, number, title, branch, from, commit, files, touched, secrets }: PushReview) => ask(getWindow, show, nativeText('Push a fix'),
    nativeText('Add this fix to pull request #{0}?', String(number)),
    title + '\n' + repo + ', ' + branch + '\n\n' + nativeText('Changed files: {0}', String(files.length)) + '\n' + files.slice(0, 8).map(file => file.path).join('\n') + (files.length > 8 ? '\n…' : '') + '\n'
      + (touched.length ? '\n' + nativeText('These files decide what the checks do: {0}', some(touched)) + '\n' : '')
      + (secrets.length ? '\n' + nativeText('These files may hold keys or passwords: {0}', some(secrets)) + '\n' : '')
      + '\n' + from.slice(0, 12) + ' → ' + commit.slice(0, 12), nativeText('Push to GitHub'));
}
