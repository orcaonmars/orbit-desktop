// Stands in for GitHub and its gh program. Branches and merges are real, in a bare repository of this test. Everything else
// that GitHub would know is in one JSON file, and what gh was asked goes to another.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [, , folder, ...args] = process.argv;
const state = JSON.parse(readFileSync(join(folder, 'hub.json'), 'utf8'));
const save = () => { const next = join(folder, 'hub.json.' + process.pid); writeFileSync(next, JSON.stringify(state)); renameSync(next, join(folder, 'hub.json')); };
appendFileSync(join(folder, 'calls.jsonl'), JSON.stringify(args) + '\n');
const value = name => args[args.indexOf(name) + 1];
const git = (...command) => execFileSync('git', ['-C', join(folder, 'museum', 'receipts.git'), ...command], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, GIT_AUTHOR_NAME: 'Hub', GIT_AUTHOR_EMAIL: 'hub@example.com', GIT_COMMITTER_NAME: 'Hub', GIT_COMMITTER_EMAIL: 'hub@example.com' } }).trim();
const quiet = (...command) => { try { return git(...command); } catch { return undefined; } };
const end = (code, out = '', problem = '') => { process.stdout.write(out); process.stderr.write(problem); process.exitCode = code; };
const json = data => end(0, JSON.stringify(data));

const passed = [{ __typename: 'CheckRun', name: 'test', workflowName: 'CI', status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: '2026-01-01T00:00:00Z', detailsUrl: 'https://github.com/museum/receipts/actions/runs/1/job/1' }];
const checksOf = (commit, branch) => state.checks[commit] ?? state.checks[branch] ?? passed;
const clean = (base, head) => quiet('merge-tree', '--write-tree', base, head) !== undefined;
function view(pull) {
  const head = pull.state === 'MERGED' ? pull.head : git('rev-parse', 'refs/heads/' + pull.branch), fits = clean(pull.base, head);
  const list = checksOf(head, pull.branch), open = list.some(item => item.status !== 'COMPLETED'), failed = list.some(item => item.conclusion === 'FAILURE');
  return { number: pull.number, title: pull.title, author: { login: 'guide' }, url: 'https://github.com/museum/receipts/pull/' + pull.number, isDraft: Boolean(pull.draft), state: pull.state,
    headRefName: pull.branch, headRefOid: head, headRepository: { name: 'receipts' }, headRepositoryOwner: { login: pull.owner ?? 'museum' }, baseRefName: pull.base,
    mergeable: pull.mergeable ?? (fits ? 'MERGEABLE' : 'CONFLICTING'), mergeStateStatus: pull.status ?? (!fits ? 'DIRTY' : open || failed ? 'BLOCKED' : 'CLEAN'), reviewDecision: pull.review ?? '',
    statusCheckRollup: list, mergeCommit: pull.merged ? { oid: pull.merged } : null };
}
const what = args.slice(0, 2).join(' ');
const pull = state.pulls.find(item => String(item.number) === args[2]);
if (state.signedOut) end(4, '', 'To get started with GitHub CLI, please run:  gh auth login\n');
else if (state.fail?.[what]) end(1, '', state.fail[what] + '\n');
else if (what === 'repo view') json({ squashMergeAllowed: true, mergeCommitAllowed: true, rebaseMergeAllowed: false, viewerDefaultMergeMethod: 'SQUASH', deleteBranchOnMerge: false, ...state.rules });
else if (what === 'pr list') json(state.pulls.filter(item => item.state === 'OPEN').map(view));
else if (what === 'pr view' && pull) json(view(pull));
else if (what === 'api graphql') {
  const branch = args.find(item => item.startsWith('ref='))?.slice('ref=refs/heads/'.length), oid = git('rev-parse', 'refs/heads/' + branch);
  // GitHub answers in pages. This one has one check on each.
  const list = state.checks[oid] ?? state.checks[branch] ?? passed, at = Number(args.find(item => item.startsWith('after='))?.slice(6) ?? 0);
  const nodes = list.slice(at, at + 1).map(({ workflowName, ...item }) => ({ ...item, checkSuite: { workflowRun: { workflow: { name: workflowName } } } }));
  json({ data: { repository: { ref: { target: { oid, statusCheckRollup: list.length ? { contexts: { pageInfo: { hasNextPage: at + 1 < list.length, endCursor: String(at + 1) }, nodes } } : null } } } } });
}
else if (what === 'run view') { const log = state.logs?.[value('--job')]; if (log === undefined) end(1, '', 'log not found\n'); else end(0, log); }
else if (what === 'pr merge' && pull) {
  const now = view(pull);
  if (args.includes('--admin') || args.includes('--delete-branch') || args.includes('--auto')) end(1, '', 'This test never allows that\n');
  else if (value('--match-head-commit') !== now.headRefOid) end(1, '', 'Head branch was modified. Review and try the merge again.\n');
  else if (now.mergeStateStatus !== 'CLEAN') end(1, '', 'X Pull request is not mergeable: the base branch policy prohibits the merge.\n');
  else if (state.queued) end(0);
  else {
    const base = git('rev-parse', 'refs/heads/' + pull.base), tree = git('merge-tree', '--write-tree', base, now.headRefOid);
    const merged = git('commit-tree', tree, '-p', base, ...(args.includes('--merge') ? ['-p', now.headRefOid] : []), '-m', pull.title);
    git('update-ref', 'refs/heads/' + pull.base, merged, base);
    Object.assign(pull, { state: 'MERGED', head: now.headRefOid, merged });
    save();
    // The answer can be lost after GitHub did the work.
    if (state.loseAnswer) end(1, '', 'connection reset\n'); else end(0);
  }
} else end(1, '', 'unknown command ' + args.join(' ') + '\n');
