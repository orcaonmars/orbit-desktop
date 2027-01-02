import { homedir } from 'node:os';
import { join } from 'node:path';
import { planLimits } from '../../fleet-plan';
import type { LeadIssue, LeadIssueRow } from '../../fleet-lead';
import { hideSecrets } from '../../private-text';
import { gitIn } from '../git';
import { cliEnvironment, runCli } from '../installed-cli';
import { findProgram } from './agents';

export interface Repo { host: string; owner: string; name: string }
export interface ProjectRepos {
  /** Where a finished branch is pushed. */
  push: Repo; pushRemote: string;
  /** Where issues live and pull requests go. The same repository unless the project is a fork with an `upstream` remote. */
  base: Repo; baseRemote: string;
}

const outputLimit = 4 * 1024 * 1024;
/** gh's own settings. A token among them goes to gh and nowhere else: Pagoda never reads or saves it. */
const ghSettings = ['GH_CONFIG_DIR', 'XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'XDG_DATA_HOME', 'GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'];

/** Where gh's installers put it. An app that starts from a menu often has a shorter PATH than a terminal. */
function ghPlaces() {
  const { LOCALAPPDATA, ProgramFiles } = process.env;
  if (process.platform === 'win32') return [ProgramFiles && join(ProgramFiles, 'GitHub CLI', 'gh.exe'), LOCALAPPDATA && join(LOCALAPPDATA, 'Programs', 'GitHubCLI', 'bin', 'gh.exe')].filter(Boolean) as string[];
  return ['/opt/homebrew/bin/gh', '/usr/local/bin/gh', join(homedir(), '.local', 'bin', 'gh')];
}

async function findGh() {
  for (const place of ['gh', ...ghPlaces()]) {
    const found = await findProgram(place);
    if (found) return found;
  }
  throw new Error('Install GitHub’s own program, gh, from cli.github.com. Then sign in with “gh auth login” in a terminal.');
}

/** One request through the owner's own gh program, with no shell and no questions. It uses gh's sign-in, which Pagoda never sees. With `tail`, only the end of a long answer is kept. */
export async function gh(args: string[], input?: string, tail?: number) {
  const program = await findGh();
  const env = cliEnvironment();
  for (const name of ghSettings) if (process.env[name] !== undefined) env[name] = process.env[name];
  Object.assign(env, { GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' });
  let out = '', problem = '';
  const code = await runCli({ executable: program.executable, prefix: program.args }, args, AbortSignal.timeout(60_000), {
    env, input, stdout: chunk => { out += chunk; if (tail) { if (out.length > tail * 2) out = out.slice(-tail); } else if (out.length > outputLimit) throw new Error('GitHub sent more than Pagoda can read.'); },
    stderr: chunk => { problem = (problem + chunk).slice(-8000); },
  });
  if (code === 0) return tail ? out.slice(-tail) : out;
  if (code === 4) throw new Error('gh isn’t signed in to this GitHub server. Run “gh auth login” in a terminal, then try again.');
  const line = hideSecrets(problem.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 300);
  throw Object.assign(new Error('gh couldn’t finish. ' + line), { cause: problem });
}

export async function ghJson(args: string[]): Promise<unknown> {
  const text = await gh(args);
  try { return JSON.parse(text); } catch { throw new Error('gh gave an answer Pagoda can’t read. Update gh, then try again.'); }
}

/** A repository's place on its server. Any name or password in the address is left out. */
export function readRemote(url: string): Repo | undefined {
  const scp = /^(?:[\w.-]+@)?([\w.-]+):(?!\/\/)\/?(.+)$/.exec(url);
  let host: string, path: string;
  if (scp) [, host, path] = scp;
  else {
    let address: URL;
    try { address = new URL(url); } catch { return; }
    if (address.protocol !== 'https:' && address.protocol !== 'ssh:') return;
    host = address.hostname; path = address.pathname;
  }
  const parts = /^\/?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(path);
  // A single letter before the colon is a Windows drive.
  if (!parts || host.length < 2 || [host, parts[1], parts[2]].some(part => /^[.-]/.test(part))) return;
  host = host.toLowerCase();
  return { host: host === 'ssh.github.com' || host === 'www.github.com' ? 'github.com' : host, owner: parts[1], name: parts[2] };
}

/** The full name leaves gh nothing to guess from its settings. */
export const fullName = ({ host, owner, name }: Repo) => host + '/' + owner + '/' + name;
export const shortName = (repo: Repo) => repo.host === 'github.com' ? repo.owner + '/' + repo.name : fullName(repo);
export const sameRepo = (a: Repo, b: Repo) => fullName(a).toLowerCase() === fullName(b).toLowerCase();

/** Read with the owner's Git settings, which can rewrite an address. What is shown has to be where a push really goes. */
export async function projectRepos(folder: string): Promise<ProjectRepos> {
  const git = gitIn(folder);
  const names = (await git(['remote'])).split(/\r?\n/).filter(Boolean);
  const pushRemote = names.includes('origin') ? 'origin' : names.length === 1 ? names[0] : undefined;
  if (!pushRemote) throw new Error('This project has no Git remote named origin. Add its GitHub repository as origin first.');
  const read = async (remote: string, push: boolean) => {
    const urls = (await git(['remote', 'get-url', '--all', ...(push ? ['--push'] : []), '--', remote])).split(/\r?\n/).filter(Boolean);
    if (urls.length !== 1) throw new Error('The remote ' + remote + ' has more than one address. Pagoda pushes to one place only.');
    const repo = readRemote(urls[0]);
    if (!repo) throw new Error('The remote ' + remote + ' isn’t a GitHub repository that Pagoda can use. Its address must start with https:// or use SSH.');
    return repo;
  };
  const baseRemote = names.includes('upstream') ? 'upstream' : pushRemote;
  return { push: await read(pushRemote, true), pushRemote, base: await read(baseRemote, false), baseRemote };
}

/** One readable line. Anyone can write an issue, so marks that hide text or turn it around are dropped, and so are comments GitHub doesn't show. */
export const plainLine = (value: string) => value.replace(/<!--[\s\S]*?(?:-->|$)/g, ' ').replace(/[\p{Default_Ignorable_Code_Point}\p{Cf}]/gu, '').replace(/[\p{Cc}\s]+/gu, ' ').trim();

const issueNumber = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

export async function listIssues(folder: string): Promise<{ repo: string; issues: LeadIssueRow[] }> {
  const { base } = await projectRepos(folder);
  const list = await ghJson(['issue', 'list', '--repo', fullName(base), '--state', 'open', '--limit', '50', '--json', 'number,title']);
  if (!Array.isArray(list)) throw new Error('gh gave an answer Pagoda can’t read. Update gh, then try again.');
  return { repo: shortName(base), issues: list.filter(item => issueNumber(item?.number) && typeof item.title === 'string').map(({ number, title }) => ({ number, title: plainLine(title).slice(0, 256) })) };
}

/** The issue as a goal the owner can still change before anything starts. */
export async function readIssue(folder: string, number: unknown): Promise<LeadIssue> {
  if (!issueNumber(number)) throw new Error('Choose an issue from the list.');
  const { base } = await projectRepos(folder);
  const issue = await ghJson(['issue', 'view', String(number), '--repo', fullName(base), '--json', 'number,title,body']) as { number?: unknown; title?: unknown; body?: unknown } | null;
  if (issue?.number !== number || typeof issue.title !== 'string' || typeof issue.body !== 'string') throw new Error('gh gave an answer Pagoda can’t read. Update gh, then try again.');
  const title = plainLine(issue.title).slice(0, 256), whole = 'Resolve issue #' + number + ': ' + title + (/[.!?。！？]$/.test(title) ? ' ' : '. ') + plainLine(issue.body);
  const cut = whole.trim().length > planLimits.goal;
  return { repo: shortName(base), number, title, goal: whole.trim().slice(0, planLimits.goal).replace(/[\uD800-\uDBFF]$/, ''), ...(cut ? { cut } : {}) };
}
