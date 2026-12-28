import type { LeadPull, LeadPullReview } from '../../fleet-lead';
import { hideSecrets } from '../../private-text';
import { gitIn } from '../git';
import { isSecret } from '../workspace';
import { fullName, gh, ghJson, projectRepos, sameRepo, shortName, type ProjectRepos } from './github';
import { changedPaths, currentBranch, fileChanges, leadBranch, openPinned, readRef, type LeadPin } from './lead-git';

/** Everything one yes is about. `known` is where the branch stood on GitHub. */
export interface PreparedPull extends Omit<LeadPullReview, 'id' | 'expires' | 'tested' | 'title' | 'body'> { repos: ProjectRepos; known?: string }

const network = { timeout: 120_000 };
/** The owner's Git settings and sign-in, but no hooks and only the two kinds of address that Orbit reads. */
const online = ['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '-c', 'protocol.ssh.allow=always'];
const maxFiles = 500, maxCommits = 200;
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const lines = (text: string) => text.split(/\r?\n/).filter(Boolean);

const unreachable = (remote: string) => (error: unknown): never => {
  throw new Error('Git couldn’t read ' + remote + '. Check your connection and your Git sign-in for it, then try again.', { cause: error });
};

async function remoteHeads(folder: string, remote: string, branches: string[]) {
  const refs = branches.map(branch => 'refs/heads/' + branch);
  const rows = lines(await gitIn(folder)([...online, 'ls-remote', '--heads', '--', remote, ...refs], network).catch(unreachable(remote)));
  return new Map(rows.map(row => row.split('\t')).filter(([commit, ref]) => oid.test(commit) && refs.includes(ref)).map(([commit, ref]) => [ref.slice('refs/heads/'.length), commit]));
}

/** The open pull request for this branch, if there is one. */
async function openPull({ base, push }: ProjectRepos, branch: string) {
  const list = await ghJson(['pr', 'list', '--repo', fullName(base), '--head', branch, '--state', 'open', '--limit', '30', '--json', 'url,headRepositoryOwner,baseRefName']);
  const found = Array.isArray(list) ? list.find(item => String(item?.headRepositoryOwner?.login).toLowerCase() === push.owner.toLowerCase()) : undefined;
  return found && typeof found.baseRefName === 'string' ? { url: pullUrl(found.url), base: found.baseRefName as string } : undefined;
}

function pullUrl(value: unknown) {
  const url = typeof value === 'string' && /https:\/\/[\w.-]+\/[\w.-]+\/[\w.-]+\/pull\/\d+/.exec(value)?.[0];
  if (!url) throw new Error('gh gave an answer Orbit can’t read. Look for the pull request on GitHub.');
  return url;
}

/** Work out what would become visible on GitHub. This downloads the target branch's commits and changes nothing else, here or there. */
export async function preparePull(pin: LeadPin, id: string, tip: string): Promise<PreparedPull | { url: string }> {
  const branch = leadBranch(id), git = await openPinned(pin), mine = gitIn(pin.folder);
  const repos = await projectRepos(pin.folder), { base: target, baseRemote, push, pushRemote } = repos;
  const about = await ghJson(['repo', 'view', fullName(target), '--json', 'visibility,defaultBranchRef']) as { visibility?: unknown; defaultBranchRef?: { name?: unknown } } | null;
  const visibility = String(about?.visibility).toLowerCase() as PreparedPull['visibility'], main = about?.defaultBranchRef?.name;
  if (!['public', 'private', 'internal'].includes(visibility)) throw new Error('gh didn’t say who can see this repository, so Orbit won’t push to it.');
  if (typeof main !== 'string' || !main) throw new Error('This GitHub repository is empty. Push your main branch to it first.');
  const existing = await openPull(repos, branch);
  // The branch the project is on, when GitHub has it. A pull request that is already open keeps its own target.
  const here = await currentBranch(pin.folder).then(now => now.branch, () => main);
  const heads = await remoteHeads(pin.folder, baseRemote, [...new Set([existing?.base ?? here, main])]);
  const base = existing?.base ?? (heads.has(here) && here !== branch ? here : main), from = heads.get(base);
  if (!from) throw new Error('The branch ' + base + ' isn’t on GitHub.');
  const known = (await remoteHeads(pin.folder, pushRemote, [branch])).get(branch);
  if (known === tip && existing) return { url: existing.url };
  const missing = async (commit: string) => !await git(['cat-file', '-e', commit + '^{commit}']).then(() => true, () => false);
  if (await missing(from)) await mine([...online, 'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--refmap=', '--', baseRemote, 'refs/heads/' + base], network).catch(unreachable(baseRemote));
  if (known && (await missing(known) || !await git(['merge-base', '--is-ancestor', known, tip]).then(() => true, () => false))) {
    throw new Error('The branch ' + branch + ' on GitHub has other commits. Orbit never overwrites them, so finish this one yourself.');
  }
  const start = (await git(['merge-base', from, tip]).catch(() => '')).trim();
  if (!oid.test(start)) throw new Error('This project and the branch ' + base + ' on GitHub have no common history.');
  const files = await changedPaths(pin.folder, start, tip);
  if (!files.length) throw new Error('The branch ' + base + ' on GitHub already has this work.');
  const range = [tip, '^' + from], log = (format: string, ...more: string[]) => git(['log', '--no-show-signature', '--no-color', '--format=' + format, ...more, ...range, '--']);
  const commits = Number((await git(['rev-list', '--count', ...range])).trim());
  if (commits > maxCommits || files.length > maxFiles) throw new Error('This would publish ' + (commits > maxCommits ? commits + ' commits' : files.length + ' files') + '. Push your own earlier work first, then try again.');
  const touched = (await log('', '-m', '--name-only', '--no-renames', '-z')).split('\0').map(path => path.replace(/^\n/, '')).filter(Boolean);
  const own = lines(await git(['log', '--no-show-signature', '--no-color', '--format=%H %s', pin.commit, '^' + from, '--'])).map(row => ({ commit: row.slice(0, row.indexOf(' ')), subject: row.slice(row.indexOf(' ') + 1, 300) }));
  const earlier = [...new Set(touched)].filter(path => !files.includes(path)).sort();
  return { repo: shortName(target), visibility, ...(sameRepo(target, push) ? {} : { fork: shortName(push) }), base, branch, commit: tip, commits, own,
    files: await fileChanges(pin.folder, start, tip, files), earlier, secrets: [...files, ...earlier].filter(path => path.split('/').some(isSecret)),
    authors: [...new Set(lines(await log('%an <%ae>%n%cn <%ce>')))], ...(existing ? { update: existing.url } : {}), repos, ...(known ? { known } : {}) };
}

/** Why GitHub refused, in fixed words where Orbit knows the reason. */
function refusal(error: unknown) {
  const { cause, message } = (error ?? {}) as { cause?: unknown; message?: string }, text = typeof cause === 'string' ? cause : '';
  if (/GH007|private email/i.test(text)) return 'Your GitHub settings block commits that show your private email address.';
  if (/GH013|GH006|protected branch|rule violations/i.test(text)) return 'A rule of this repository blocked it.';
  if (/permission|denied|403|not found|authentication|could not read username/i.test(text)) return 'Your Git sign-in may not have write access to it.';
  if (/non-fast-forward|fetch first/i.test(text)) return 'The branch on GitHub has other commits.';
  return hideSecrets(message ?? '').slice(0, 300);
}

export interface PullText { title: string; body: string }

/**
 * Publish exactly the reviewed commit: one branch, never forced, no tags and no hooks. Then open its pull request.
 * `pushed` runs in between, so a run that stops there still says that the branch is on GitHub.
 */
export async function publishPull(pin: LeadPin, review: PreparedPull, text: PullText, pushed: (pull: LeadPull) => Promise<void>): Promise<LeadPull> {
  await openPinned(pin);
  const { branch, commit, repos, known, base } = review, now = await projectRepos(pin.folder);
  if (await readRef(pin.folder, 'refs/heads/' + branch) !== commit || now.pushRemote !== repos.pushRemote || now.baseRemote !== repos.baseRemote || !sameRepo(now.push, repos.push) || !sameRepo(now.base, repos.base)) {
    throw new Error('The branch or the project’s remotes changed after this review. Review it again.');
  }
  const pull: LeadPull = { repo: review.repo, head: shortName(repos.push), branch, commit };
  if (known !== commit) {
    try {
      await gitIn(pin.folder)([...online, 'push', '--quiet', '--no-verify', '--no-follow-tags', '--no-signed', '--recurse-submodules=no', '--no-force', '--', repos.pushRemote, commit + ':refs/heads/' + branch], network);
    } catch (error) {
      // The answer can be lost after the branch arrived, so GitHub has the last word.
      const there = await remoteHeads(pin.folder, repos.pushRemote, [branch]).catch(() => undefined);
      if (!there) throw new Error('Orbit couldn’t confirm whether the branch reached GitHub. Review the pull request again when you are online.', { cause: error });
      if (there.get(branch) !== commit) throw new Error('GitHub didn’t take the branch, so nothing was published. ' + refusal(error), { cause: error });
    }
  }
  await pushed(pull);
  if (review.update) return { ...pull, url: review.update };
  try {
    const head = sameRepo(repos.base, repos.push) ? branch : repos.push.owner + ':' + branch;
    return { ...pull, url: pullUrl(await gh(['pr', 'create', '--repo', fullName(repos.base), '--base', base, '--head', head, '--title', text.title, '--body-file', '-'], text.body)) };
  } catch (error) {
    // gh names the pull request that is already there, and an answer can be lost after GitHub opened it.
    const found = await openPull(repos, branch).catch(() => undefined);
    if (found) return { ...pull, url: found.url };
    throw new Error('The branch ' + branch + ' is on GitHub now, but the pull request isn’t open. Review it again to retry. ' + (error instanceof Error ? error.message : ''), { cause: error });
  }
}
