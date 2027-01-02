import { githubIssues, githubLimits, GithubProblem, mergeMethods, type MergeMethod, type PullChecks, type PullList, type PullMerge, type PullReview, type PullRow } from '../../github-work';
import { fullName, gh, ghJson, plainLine, sameRepo, shortName, type ProjectRepos, type Repo } from '../fleet/github';

type Json = Record<string, unknown>;
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const text = (value: unknown) => typeof value === 'string' ? value : '';
const unreadable = () => new GithubProblem('gh_unreadable');

export const commitId = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
export const pullNumber = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/** One check or commit status, in the same shape whichever part of GitHub's API it came from. */
export interface Check { name: string; state: 'passed' | 'failed' | 'running'; cancelled?: true; workflow: string; url: string; started: number }

const good = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
export function readCheck(value: unknown): Check {
  const item = object(value), status = text(item.status).toUpperCase(), conclusion = text(item.conclusion).toUpperCase(), plain = text(item.state).toUpperCase();
  const name = plainLine(text(item.name) || text(item.context)).slice(0, 200) || '?';
  // A commit status has one word. A check run has a status and, once it is completed, a conclusion. A word Pagoda doesn't know never counts as passed.
  const state = plain ? plain === 'PENDING' || plain === 'EXPECTED' ? 'running' : good.has(plain) ? 'passed' : 'failed'
    : status !== 'COMPLETED' ? 'running' : good.has(conclusion) ? 'passed' : 'failed';
  return { name, state, ...(conclusion === 'CANCELLED' || conclusion === 'STALE' ? { cancelled: true as const } : {}), workflow: text(item.workflowName),
    url: text(item.detailsUrl) || text(item.details_url) || text(item.targetUrl) || text(item.target_url), started: Date.parse(text(item.startedAt) || text(item.started_at)) || 0 };
}

const runOf = (check: Check) => /\/actions\/runs\/(\d+)/.exec(check.url)?.[1] ?? '';
/**
 * The checks that count. A job that was run again replaces its earlier try in the same run. A cancelled one is replaced by
 * any later run of the same job, because GitHub cancels a run when a newer one starts. Every other failure stays.
 */
export function currentChecks(list: Check[]) {
  return list.filter(check => !list.some(other => other !== check && other.name === check.name && other.workflow === check.workflow
    && other.started > check.started && (check.cancelled || runOf(check) !== '' && runOf(other) === runOf(check))));
}

export function sumChecks(list: Check[]): PullChecks {
  const now = currentChecks(list), failed = [...new Set(now.filter(check => check.state === 'failed').map(check => check.name))], running = now.filter(check => check.state === 'running').length;
  return { state: failed.length ? 'failed' : running ? 'running' : now.length ? 'passed' : 'none', total: now.length, running, failed };
}

const reviews: Record<string, PullReview> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes', REVIEW_REQUIRED: 'needed' };
function readMerge(mergeable: string, status: string): PullMerge {
  if (mergeable === 'CONFLICTING' || status === 'DIRTY') return 'conflict';
  if (status === 'BLOCKED') return 'blocked';
  if (status === 'BEHIND') return 'behind';
  return mergeable === 'MERGEABLE' && ['CLEAN', 'HAS_HOOKS', 'UNSTABLE', 'DRAFT'].includes(status) ? 'ready' : 'unknown';
}

const fields = 'number,title,author,url,isDraft,headRefName,headRefOid,headRepository,headRepositoryOwner,baseRefName,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup';

/** `state` is OPEN, CLOSED or MERGED. `checkList` holds the checks that count. */
export interface PullView extends PullRow { state: string; checkList: Check[]; merged?: string }

function readPull(value: unknown, push: Repo): PullView {
  const item = object(value), url = text(item.url), head = text(item.headRefOid), branch = text(item.headRefName), base = text(item.baseRefName);
  if (!pullNumber(item.number) || !commitId.test(head) || !branch || !base || !/^https:\/\/[\w.-]+\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(url)) throw unreadable();
  const checkList = currentChecks((Array.isArray(item.statusCheckRollup) ? item.statusCheckRollup : []).map(readCheck));
  const from = { host: push.host, owner: text(object(item.headRepositoryOwner).login), name: text(object(item.headRepository).name) };
  const merged = text(object(item.mergeCommit).oid);
  return { number: item.number, title: plainLine(text(item.title)).slice(0, 256), author: plainLine(text(object(item.author).login)).slice(0, 100), url, branch, base, head,
    draft: item.isDraft === true, fork: !sameRepo(from, push), merge: readMerge(text(item.mergeable), text(item.mergeStateStatus)),
    review: reviews[text(item.reviewDecision)] ?? 'none', checks: sumChecks(checkList), checkList, state: text(item.state) || 'OPEN', ...(commitId.test(merged) ? { merged } : {}) };
}

/** Only what the window shows. */
export function pullRow({ state: _state, checkList: _checks, merged: _merged, ...row }: PullView): PullRow { return row; }

export async function repoRules(base: Repo): Promise<{ methods: MergeMethod[]; deletes: boolean }> {
  const about = object(await ghJson(['repo', 'view', fullName(base), '--json', 'mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed,viewerDefaultMergeMethod,deleteBranchOnMerge']));
  const allowed = { squash: about.squashMergeAllowed === true, merge: about.mergeCommitAllowed === true, rebase: about.rebaseMergeAllowed === true };
  const first = text(about.viewerDefaultMergeMethod).toLowerCase();
  return { methods: mergeMethods.filter(method => allowed[method]).sort((a, b) => Number(b === first) - Number(a === first)), deletes: about.deleteBranchOnMerge === true };
}

export async function listPulls(folder: string, { base, push }: ProjectRepos): Promise<PullList> {
  const [list, { methods, deletes }] = await Promise.all([
    ghJson(['pr', 'list', '--repo', fullName(base), '--state', 'open', '--limit', String(githubLimits.pulls + 1), '--json', fields]), repoRules(base)]);
  if (!Array.isArray(list)) throw unreadable();
  return { folder, repo: shortName(base), pulls: list.slice(0, githubLimits.pulls).map(item => pullRow(readPull(item, push))),
    ...(list.length > githubLimits.pulls ? { more: true as const } : {}), methods, ...(deletes ? { deletes: true as const } : {}) };
}

/** One pull request with all of its checks. The list only has the first hundred of each. */
export async function viewPull({ base, push }: ProjectRepos, number: number): Promise<PullView> {
  const pull = readPull(await ghJson(['pr', 'view', String(number), '--repo', fullName(base), '--json', fields + ',state,mergeCommit']), push);
  if (pull.number !== number) throw unreadable();
  return pull;
}

const branchQuery = 'query($owner:String!,$name:String!,$ref:String!,$after:String){repository(owner:$owner,name:$name){ref(qualifiedName:$ref){target{oid ... on Commit{statusCheckRollup{contexts(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{__typename'
  + ' ... on CheckRun{name status conclusion startedAt detailsUrl checkSuite{workflowRun{workflow{name}}}} ... on StatusContext{context state targetUrl startedAt:createdAt}}}}}}}}}';

/** The newest commit of a branch on GitHub with all of its checks. */
export async function branchState(base: Repo, branch: string): Promise<{ head: string; checks: PullChecks }> {
  const list: Check[] = [];
  let head = '', after = '';
  for (let page = 0; page < 20; page++) {
    const answer = object(await ghJson(['api', 'graphql', '--hostname', base.host, '-f', 'owner=' + base.owner, '-f', 'name=' + base.name, '-f', 'ref=refs/heads/' + branch, ...(after ? ['-f', 'after=' + after] : []), '-f', 'query=' + branchQuery]));
    const target = object(object(object(object(answer.data).repository).ref).target), contexts = object(object(target.statusCheckRollup).contexts), next = object(contexts.pageInfo), oid = text(target.oid);
    if (!commitId.test(oid)) throw unreadable();
    // Another commit arrived between two pages, so start again with that one.
    if (head && head !== oid) { list.length = 0; head = after = ''; continue; }
    head = oid;
    for (const node of Array.isArray(contexts.nodes) ? contexts.nodes : []) list.push(readCheck({ ...object(node), workflowName: object(object(object(object(node).checkSuite).workflowRun).workflow).name }));
    if (next.hasNextPage !== true) return { head, checks: sumChecks(list) };
    after = text(next.endCursor);
    if (!after) break;
  }
  throw unreadable();
}

/**
 * Merge exactly this commit. Without `--admin` GitHub applies every rule of the repository, and without `--delete-branch`
 * the branch stays unless the repository itself deletes it.
 */
export async function mergePull({ base }: ProjectRepos, number: number, head: string, method: MergeMethod) {
  await gh(['pr', 'merge', String(number), '--repo', fullName(base), '--' + method, '--match-head-commit', head]);
}

/** gh's own line, without Pagoda's words in front of it. */
export const ghReason = (error: unknown) => {
  const message = error instanceof Error ? error.message : '';
  return Object.values(githubIssues).includes(message as never) ? message : message.replace(/^gh couldn’t finish\. /, '').slice(0, 300);
};
