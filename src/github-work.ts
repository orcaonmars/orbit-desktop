/** Pull requests of a project the owner turned this on for, and the work Pagoda does on them. */
export const githubLimits = {
  projects: 50, pulls: 50, log: 60, works: 20,
  /** How long checks may take to appear on a new commit, and to finish. */
  noChecksMs: 10 * 60_000, waitMs: 6 * 60 * 60_000,
  /** How long GitHub may take to show a push, or to say whether a pull request can be merged. */
  settleMs: 5 * 60_000,
  /** Reads that fail in a row before the work stops. */
  failures: 10,
  attempts: 5, defaultAttempts: 3, note: 2000,
  /** How much of the logs of failed checks a model gets. */
  logs: 15_000, failedChecks: 6,
  reviewFiles: 300,
  /** Pull requests in one list, and how often main may be brought into one of them. */
  list: 20, updates: 5,
} as const;

export type CheckState = 'passed' | 'failed' | 'running' | 'none';
export interface PullChecks { state: CheckState; total: number; running: number; failed: string[] }
export type PullReview = 'approved' | 'changes' | 'needed' | 'none';
/** What GitHub says about merging. `blocked` is a rule of the repository, `behind` a rule that the branch must be up to date. */
export type PullMerge = 'ready' | 'conflict' | 'blocked' | 'behind' | 'unknown';
export const mergeMethods = ['squash', 'merge', 'rebase'] as const;
export type MergeMethod = (typeof mergeMethods)[number];

export interface PullRow {
  number: number; title: string; author: string; url: string;
  branch: string; base: string; head: string;
  draft: boolean; fork: boolean;
  merge: PullMerge; review: PullReview; checks: PullChecks;
}
export interface GithubProject { folder: string; repo: string }
export interface PullList {
  folder: string; repo: string; pulls: PullRow[];
  /** More are open than the list shows. */
  more?: true;
  methods: MergeMethod[];
  /** The repository deletes a branch once its pull request is merged. */
  deletes?: true;
}

/** `fix` ends once the checks pass. It never merges. `list` merges several, one after the other. */
export const workKinds = ['merge', 'fix', 'list'] as const;
export type WorkKind = (typeof workKinds)[number];
/** `fixing`: a Fleet task works in a separate copy. `review`: its result waits for the owner. `asking`: the merge does. `confirming`: merged, and the branch it went into has to pass. */
export const workSteps = ['waiting', 'checks', 'fixing', 'review', 'pushing', 'asking', 'merging', 'confirming', 'merged', 'passed'] as const;
export type WorkStep = (typeof workSteps)[number];
export interface WorkItem {
  number: number; title: string; url: string; branch: string; base: string;
  /** The commit this work is about. Only Pagoda's own reviewed push moves it. */
  head: string;
  step: WorkStep;
  /** Fixes started for its checks. */
  attempt?: number;
  /** The Fleet task that works on it, and the commit its copy started from. */
  task?: string; start?: string;
  /** The finished fix, not pushed yet. */
  commit?: string;
  /** What GitHub may still show right after a push. */
  previous?: string;
  /** How many checks there were before the push. */
  expected?: number;
  /** Conflicts that the task solves: the commit that is brought in, the commit with both sides marked, and the files. */
  merge?: { onto: string; marked: string; files: string[] };
  /** How often the target branch was brought in. */
  updates?: number;
  /** The commit whose merge the owner allowed by itself. */
  allowed?: string;
  /** Where the target branch was before the merge. */
  against?: string;
}
export interface WorkModel { provider: import('./shared').ProviderKind | 'any'; model: string; spendCapUsd?: number }
export type WorkState = 'working' | 'review' | 'stopped' | 'done';
export const workEvents = ['started', 'continued', 'merged', 'stopped', 'fix-started', 'fix-ready', 'fix-allowed', 'fix-returned', 'pushed', 'passed', 'updated', 'conflicts', 'merge-allowed', 'confirmed', 'phone-allowed'] as const;

/** What a push would add to a pull request. */
export interface PushReview {
  work: string; number: number; title: string; repo: string; branch: string; from: string; commit: string;
  files: { path: string; change?: import('./shared').WorkspaceChange }[];
  /** Files that decide what the checks do, such as tests and workflows. */
  touched: string[];
  /** Files that may hold keys. */
  secrets: string[];
  /** Files whose conflicts this solves. Then `files` shows them against the marked version, without what was merged cleanly. */
  conflicts?: string[]; base?: string;
}
export interface WorkEvent { at: number; number?: number; kind: (typeof workEvents)[number]; detail?: string }
export interface GithubWork {
  id: string; kind: WorkKind; folder: string; repo: string; method?: MergeMethod;
  /** Who fixes failed checks, and how often. */
  use?: WorkModel; attempts?: number;
  /** Ask before each merge of a list too. */
  each?: true;
  /** The target branch had no checks when the owner started the list, or how many it had. */
  mainless?: true; mainChecks?: number;
  state: WorkState; items: WorkItem[];
  /** The pull request it is at, as a place in `items`. */
  at: number;
  /** Why it stopped. */
  problem?: string;
  /** The owner can let it go on from here. */
  again?: true;
  log: WorkEvent[]; createdAt: number;
}
export interface GithubStatus { projects: GithubProject[]; works: GithubWork[] }

/**
 * Every sentence this work can stop or refuse with. The window finds them again in the language the owner reads, so they are
 * written once, here.
 */
export const githubIssues = {
  off: 'Turn on pull requests for this project first.',
  moved: 'This project now belongs to another GitHub repository. Turn pull requests on again.',
  busy: 'Pagoda is already working on a pull request in this project.',
  gone: 'This work is no longer here.',
  root: 'Choose the main folder of a Git project, not one inside it.',
  full: 'Pagoda keeps up to {0} projects here. Turn one off first.',
  unreadable: 'Pagoda couldn’t read its saved pull request work, so nothing was changed.',
  pick: 'Choose a pull request from the list.',
  method: 'This repository doesn’t allow this way of merging.',
  closed: 'Pull request #{0} was closed.',
  changed: 'Pull request #{0} got other commits after you allowed this. Look at it again first.',
  retargeted: 'Pull request #{0} now goes into another branch. Look at it again first.',
  draft: 'Pull request #{0} is still a draft.',
  conflict: 'Pull request #{0} has conflicts with the branch it goes into.',
  behind: 'Pull request #{0} has to be brought up to date with the branch it goes into first.',
  review_needed: 'Pull request #{0} still needs a review on GitHub.',
  review_changes: 'A reviewer asked for changes on pull request #{0}.',
  blocked: 'A rule of this repository blocks pull request #{0}. Open it on GitHub to see which one.',
  unsettled: 'GitHub hasn’t said whether pull request #{0} can be merged. Try again in a minute.',
  checks_failed: 'Checks failed on pull request #{0}: {1}',
  checks_running: 'Checks are still running on pull request #{0}.',
  checks_none: 'No checks started on pull request #{0}.',
  checks_slow: 'Checks on pull request #{0} took longer than {1} hours.',
  refused: 'GitHub didn’t merge pull request #{0}. {1}',
  no_failure: 'No check has failed on pull request #{0}.',
  fork: 'Pull request #{0} comes from a repository this project doesn’t push to, so Pagoda can’t change it.',
  attempts: 'Choose between 1 and {0} attempts.',
  model: 'Choose a provider and a model first.',
  no_log: 'GitHub gave no log for the failed checks of pull request #{0}.',
  fix_stopped: 'The task for pull request #{0} ended without finishing. Look at it under Tasks.',
  fix_gone: 'The task for pull request #{0} or its copy is gone.',
  fix_empty: 'The task for pull request #{0} changed no files.',
  fix_large: 'The result for pull request #{0} changes more than {1} files.',
  fix_link: 'The result for pull request #{0} holds a link that leads out of its copy: {1}',
  fix_limit: 'The checks of pull request #{0} still fail after {1} attempts: {2}',
  review_gone: 'Open the review again. Something changed in the meantime.',
  note: 'Write what should change, in up to {0} characters.',
  push_refused: 'GitHub didn’t take the fix for pull request #{0}. {1}',
  push_unknown: 'Pagoda couldn’t confirm whether the fix for pull request #{0} reached GitHub.',
  list_size: 'Choose between 1 and {0} different pull requests.',
  list_base: 'All pull requests in a list have to go into the same branch.',
  conflict_model: 'Pull request #{0} has conflicts with {1}. Solve them yourself, or start again with a model.',
  git_old: 'Update Git to version 2.38 or newer first.',
  merge_driver: 'This project has its own merge program in its Git settings, so Pagoda doesn’t merge here.',
  merge_failed: 'Git couldn’t bring {1} into pull request #{0}.',
  markers: 'The result for pull request #{0} still has conflict markers: {1}',
  main_failed: 'Checks failed on {0}: {1}',
  main_none: 'No checks started on {0} after the merge.',
  main_slow: 'Checks on {0} took longer than {1} hours.',
  main_moving: '{1} changed again each time Pagoda brought it into pull request #{0}.',
  restarted: 'Pagoda was closed while it worked on this.',
  offline: 'Pagoda couldn’t reach GitHub several times in a row. {0}',
  gh_missing: 'Install GitHub’s own program, gh, from cli.github.com. Then sign in with “gh auth login” in a terminal.',
  gh_signed_out: 'gh isn’t signed in to this GitHub server. Run “gh auth login” in a terminal, then try again.',
  gh_unreadable: 'gh gave an answer Pagoda can’t read. Update gh, then try again.',
} as const;
export type GithubIssue = keyof typeof githubIssues;

export const issueText = (issue: GithubIssue, ...args: (string | number)[]) =>
  githubIssues[issue].replace(/\{(\d)\}/g, (_, at: string) => String(args[Number(at)] ?? ''));
/** A refusal in Pagoda's own words. */
export class GithubProblem extends Error {
  constructor(readonly issue: GithubIssue, ...args: (string | number)[]) { super(issueText(issue, ...args)); }
}

const patterns = (Object.keys(githubIssues) as GithubIssue[]).map(issue => ({ issue,
  pattern: new RegExp('^' + githubIssues[issue].replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\d\}/g, '([\\s\\S]*?)') + '$') }));
/** Which of the sentences above this is, and what was filled in. Anything else came from a program and stays as it is. */
export function readIssue(text: string): { issue: GithubIssue; args: string[] } | undefined {
  for (const { issue, pattern } of patterns) {
    const found = pattern.exec(text);
    if (found) return { issue, args: found.slice(1) };
  }
}
