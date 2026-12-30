import type { BrowserWindow, MessageBoxOptions } from 'electron';
import type { LeadOpenTask, LeadPullReview, LeadWholeReview } from '../../fleet-lead';
import type { FleetEnvironment } from '../../fleet-types';
import { nativeText } from '../native-text';
import type { PreparedApply } from './lead-git';
import type { PreparedPull } from './lead-pull';
import type { PreparedUndo } from './lead-undo';
import { commandLine, type SavedAgent } from './agents';

export type Owner = Pick<BrowserWindow, 'isDestroyed' | 'isVisible' | 'isFocused' | 'isMinimized'>;

export type Show<T> = (owner: T, options: MessageBoxOptions) => Promise<{ response: number }>;

/** Only a window the owner is looking at can ask, and only its own second button is a yes. */
async function ask<T extends Owner>(getWindow: () => T | undefined, show: Show<T>, title: string, message: string, detail: string, yes: string) {
  const owner = getWindow();
  if (!owner || owner.isDestroyed() || !owner.isVisible() || !owner.isFocused() || owner.isMinimized()) return false;
  const result = await show(owner, { type: 'warning', noLink: true, title, message, detail, buttons: [nativeText('Cancel'), yes], defaultId: 0, cancelId: 0 });
  return result.response === 1 && getWindow() === owner && !owner.isDestroyed() && owner.isVisible() && !owner.isMinimized();
}

export { ask as askOwner };

/** The first files, and the exact commits this one answer is about. */
const listed = ({ files, from, to }: Pick<PreparedApply, 'files' | 'from' | 'to'>) => '\n' + files.slice(0, 8).map(file => file.path).join('\n') + (files.length > 8 ? '\n…' : '') + '\n\n' + from.slice(0, 12) + ' → ' + to.slice(0, 12);
const filesChange = ({ files }: Pick<PreparedApply, 'files'>) => nativeText('{0} files will change in your project folder. Nothing is pushed.', String(files.length)) + '\n';

/** The last step before the owner's branch changes. A native prompt: no page, phone request or lead decision can answer it. */
export function leadApplyDialog<T extends Owner>(getWindow: () => T | undefined, show: Show<T>) {
  return async (review: PreparedApply, tested: 'passed' | 'off', open: LeadOpenTask[] = [], whole?: LeadWholeReview) => ask(getWindow, show, nativeText('Apply Fleet work'), nativeText('Change your branch {0}?', review.branch),
    filesChange(review) + nativeText(tested === 'passed' ? 'Your checks passed on this exact result.' : 'This result has not been tested.') + '\n'
      + (tested === 'passed' && review.touched?.length ? nativeText('This work also changed files those checks rely on: {0}', review.touched.slice(0, 5).join(', ') + (review.touched.length > 5 ? '…' : '')) + '\n' : '')
      + (open.length ? nativeText('Unfinished or out-of-date tasks: {0}', open.map(item => item.task).join(', ')) + '\n' : '')
      + (whole?.state === 'problems' ? nativeText('The review of all changes together found problems.') + '\n' : '') + listed(review),
    nativeText('Apply to my branch'));
}

/** Before Orbit saves a program that the owner may start later. */
export function agentDialog<T extends Owner>(getWindow: () => T | undefined, show: Show<T>) {
  return async (agent: SavedAgent) => ask(getWindow, show, nativeText('Add an agent'), nativeText('Let Fleet start this program?'), commandLine(agent) + '\n\n'
    + nativeText('It runs as you, with its own tools, sign-in and bill. Orbit can’t limit what it does. It starts only when you choose it for a task.'), nativeText('Add agent'));
}

/** Before Orbit saves commands that every new copy of a project starts by itself. */
export function environmentDialog<T extends Owner>(getWindow: () => T | undefined, show: Show<T>) {
  return async ({ setup, services }: FleetEnvironment) => ask(getWindow, show, nativeText('Project environment'), nativeText('Let Fleet start these commands without asking?'), [...setup, ...services].join('\n') + '\n\n'
    + nativeText('They run in every new separate copy of this project, also for schedules and tasks from your phone. They can read your files and use the network, but write only in the copy.'), nativeText('Save'));
}

/** Files that later commits touched too, so the owner's yes covers them. */
function alsoChanged(later: string[]) {
  if (!later.length) return '';
  const names = later.slice(0, 5).join(', '), more = later.length - 5;
  return nativeText('Later commits also changed these files: {0}', more > 0 ? nativeText('{0} and {1} more', names, String(more)) : names) + '\n';
}

/** The same prompt before applied work is taken out again. */
export function leadUndoDialog<T extends Owner>(getWindow: () => T | undefined, show: Show<T>) {
  return async (review: PreparedUndo) => ask(getWindow, show, nativeText('Undo Fleet work'), nativeText('Undo the applied work on your branch {0}?', review.branch),
    filesChange(review) + nativeText('A new commit takes this work out. Your other commits stay.') + '\n' + alsoChanged(review.later) + listed(review), nativeText('Undo on my branch'));
}

const some = (list: string[]) => list.slice(0, 5).join(', ') + (list.length > 5 ? '…' : '');

/** The last step before anything leaves this PC for GitHub. */
export function leadPullDialog<T extends Owner>(getWindow: () => T | undefined, show: Show<T>) {
  return async (review: PreparedPull, title: string, tested: LeadPullReview['tested']) => ask(getWindow, show, nativeText('Publish Fleet work'),
    nativeText(review.update ? 'Push to {0} and update its pull request?' : 'Push to {0} and open a pull request?', review.repo),
    nativeText(review.visibility === 'public' ? 'This repository is public. Anyone can read what you push, and copies can stay after you delete it.' : 'Everyone with access to this repository can read what you push.') + '\n'
      + nativeText('Commits: {0}. Files: {1}. Branch: {2}', String(review.commits), String(review.files.length + review.earlier.length), review.branch) + '\n'
      + (review.fork ? nativeText('The branch is pushed to your fork {0}.', review.fork) + '\n' : '')
      + (review.own.length ? nativeText('Your own commits that aren’t on GitHub yet go along: {0}', String(review.own.length)) + '\n' : '')
      + (review.secrets.length ? nativeText('These files may hold keys or passwords: {0}', some(review.secrets)) + '\n' : '')
      + (tested === 'passed' ? nativeText('Your checks passed on this exact result.') : nativeText('This result has not been tested.')) + '\n'
      + (review.update ? '' : '\n' + title + '\n') + '\n' + review.commit.slice(0, 12) + ' → ' + review.base,
    nativeText('Push to GitHub'));
}
