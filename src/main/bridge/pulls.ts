import { createHash } from 'node:crypto';
import { GithubProblem, type GithubStatus, type PushReview, type WorkKind, type WorkState, type WorkStep } from '../../github-work';
import type { WorkspaceChange } from '../../shared';
import type { GithubWorks, MergeQuestion } from '../github/work';
import { phoneFiles, phoneName } from './fleet-lead';
import { ProtocolError } from './protocol';

/** What a phone may ask about pull requests. It can't start, stop or change any work, or send a fix back. */
export type PullsBridge = Pick<GithubWorks, 'review' | 'question' | 'allow'> & { status(): GithubStatus };

/** One piece of work as the phone sees it. `folder` is the shared folder's label, never its path. */
export interface PullPhoneWork {
  id: string; folder: string; repo: string; kind: WorkKind; state: WorkState; at: number;
  items: { number: number; title: string; step: WorkStep }[];
  /** Why it stopped, in Pagoda's own words. */
  problem?: string;
  attempt?: number; attempts?: number;
  /** What waits for the owner. */
  asks?: 'push' | 'merge';
}

/** Everything one yes covers. `review` is present only when all of it is shown here and this phone may allow it. */
export interface PullPhoneReview {
  work: string; kind: 'push' | 'merge'; review?: string; number: number; title: string; repo: string; branch: string; base: string; commit: string;
  /** For a push: the commit it goes on, and every changed file. */
  from?: string; files?: { path: string; patch?: string }[]; touched?: string[]; conflicts?: string[];
  /** For a merge. */
  method?: string; checks?: string; deletes?: true;
  /** Part of it can't be shown here, or may hold a key. Only the PC can allow it. */
  onPc?: true;
}

const line = (value: string, limit = 256) => phoneName(value).slice(0, limit);
const clean = (value: string) => phoneName(value) === value;

export function phoneWorks(status: GithubStatus, label: (path: string) => string | undefined): PullPhoneWork[] {
  return status.works.flatMap(work => {
    const folder = label(work.folder), item = work.items[work.at]!;
    return folder === undefined ? [] : [{ id: work.id, folder, repo: work.repo, kind: work.kind, state: work.state, at: work.at, items: work.items.map(({ number, title, step }) => ({ number, title: line(title), step })),
      ...(work.problem ? { problem: line(work.problem, 1000) } : {}), ...(item.attempt && work.attempts ? { attempt: item.attempt, attempts: work.attempts } : {}),
      ...(work.state === 'review' ? { asks: item.step === 'asking' ? 'merge' as const : 'push' as const } : {}) }];
  });
}

/** The name of exactly what the phone shows. Any difference, also in a file, gives another one. */
const named = (view: PullPhoneReview, commit: string, whole: boolean): PullPhoneReview =>
  whole ? { ...view, review: createHash('sha256').update(JSON.stringify([view, commit])).digest('base64url') } : { ...view, onPc: true };

export function pushView(review: PushReview, base: string, patch: (change: WorkspaceChange) => string | undefined): PullPhoneReview {
  const { files, whole } = phoneFiles(review.files, patch);
  return named({ work: review.work, kind: 'push', number: review.number, title: line(review.title), repo: review.repo, branch: line(review.branch), base: line(base), from: review.from.slice(0, 12), commit: review.commit.slice(0, 12), files,
    ...(review.touched.length ? { touched: review.touched.slice(0, 50).map(path => line(path, 300)) } : {}), ...(review.conflicts ? { conflicts: review.conflicts.slice(0, 50).map(path => line(path, 300)) } : {}) },
  review.commit, whole && files.length > 0 && !review.secrets.length && review.touched.length <= 50 && (review.conflicts?.length ?? 0) <= 50 && [review.branch, base].every(clean));
}

export function mergeView(work: string, { repo, pull, method, deletes }: MergeQuestion): PullPhoneReview {
  return named({ work, kind: 'merge', number: pull.number, title: line(pull.title), repo, branch: line(pull.branch), base: line(pull.base), commit: pull.head.slice(0, 12), method, checks: pull.checks.state, ...(deletes ? { deletes: true as const } : {}) },
    pull.head, [pull.branch, pull.base].every(clean));
}

const words = async <T>(work: () => Promise<T>): Promise<T> => {
  try { return await work(); } catch (error) { throw error instanceof GithubProblem ? new ProtocolError('denied', error.message) : error; }
};

export class PhonePulls {
  constructor(private readonly pulls: PullsBridge, private readonly patch: (change: WorkspaceChange) => string | undefined) {}

  list(label: (path: string) => string | undefined) { return phoneWorks(this.pulls.status(), label); }

  /** Only work in a folder that is shared now, and only while it waits for the owner. */
  #waiting(id: string, label: (path: string) => string | undefined) {
    const work = this.pulls.status().works.find(item => item.id === id && label(item.folder) !== undefined), item = work?.items[work.at];
    if (!work || !item || work.state !== 'review') throw new ProtocolError('denied', 'This is no longer waiting. Look at the PC.');
    return { work, item };
  }

  async review(id: string, label: (path: string) => string | undefined, allowed: () => boolean): Promise<PullPhoneReview> {
    const { item } = this.#waiting(id, label);
    this.#check(allowed);
    const view = await words(async () => item.step === 'asking' ? mergeView(id, await this.pulls.question(id)) : pushView(await this.pulls.review(id), item.base, this.patch));
    this.#waiting(id, label);
    this.#check(allowed);
    return view;
  }

  /** A yes to exactly what the phone showed. It is built again here, and has to come out the same. */
  async allow(id: string, review: string, label: (path: string) => string | undefined, allowed: () => boolean): Promise<void> {
    const { item } = this.#waiting(id, label);
    this.#check(allowed);
    const same = async (view: PullPhoneReview) => { this.#waiting(id, label); return allowed() && view.review === review; };
    const yes = await words(() => this.pulls.allow(id, item.step === 'asking' ? item.head : item.commit,
      push => same(pushView(push, item.base, this.patch)), question => same(mergeView(id, question)), true));
    if (!yes) throw new ProtocolError('denied', 'This changed after your phone showed it. Open it again.');
  }

  #check(allowed: () => boolean) { if (!allowed()) throw new ProtocolError('denied', 'Allow pushes and merges on the Phone page on the PC.'); }
}

