import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { projectGit } from './goal-review';

export const fixtureGuide = 'Reviewed guide result.\n';
export const fixtureExamples = 'Reviewed examples result.\n';
const fixtureOwner = 'Current guide note.\n';
const guide = 'guide/lead-result.txt';
const examples = 'examples/lead-result.txt';
const oid = '[a-f0-9]{40}(?:[a-f0-9]{24})?';
const isOid = (value: string) => new RegExp('^(?:' + oid + ')$').test(value);
const unavailable = () => new Error('lead native proof unavailable');
type Git = ReturnType<typeof projectGit>;
export type Candidate = Readonly<{ ref: string; commit: string; reviewedCommit: string }>;
type File = Readonly<{ path: string; text: string }>;
export type Resolution = Readonly<{
  candidate: Candidate;
  targetCommit: string;
  conflict: Readonly<{ path: string; base: null; candidate: string; target: string }>;
  files: readonly File[];
}>;

async function text(git: Git, commit: string, path: string) {
  const entry = await git(['ls-tree', '-z', commit, '--', ':(literal)' + path]);
  if (!entry) return;
  const [meta, name, ...extra] = entry.split('\t');
  const blob = new RegExp('^100644 blob (' + oid + ')$').exec(meta)?.[1];
  if (!blob || name !== path + '\0' || extra.length) throw unavailable();
  const size = Number((await git(['cat-file', '-s', blob])).trim());
  if (!Number.isSafeInteger(size) || size < 0 || size > 256) throw unavailable();
  const content = await git(['cat-file', 'blob', blob]);
  if (Buffer.byteLength(content) !== size) throw unavailable();
  return content;
}

const delta = (git: Git, before: string, after: string) =>
  git(['diff-tree', '--no-commit-id', '--no-renames', '--name-status', '-r', '-z', before, after]);

// Sample live heads only when gathering or initially admitting the review. A separate preview cannot
// promise the checkout is still current. From here on, all validation uses immutable snapshot objects.
export async function captureConflict(git: Git, candidate: Candidate) {
  const { commit, ref } = candidate;
  if (!/^refs\/orbit\/candidates\/[a-f0-9-]{36}$/.test(ref) ||
      await git(['for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)', ref]) !== ref + '\0' + commit + '\0\n')
    throw unavailable();
  const targetCommit = (await git(['rev-parse', '--verify', 'HEAD^{commit}'])).trim();
  return inspectConflict(git, candidate, targetCommit);
}

/** Only the fixed synthetic add/add, against the immutable snapshot. No checkout or merge driver. */
export async function inspectConflict(git: Git, candidate: Candidate, targetCommit: string): Promise<Resolution> {
  const { reviewedCommit: base, commit } = candidate;
  if (![base, commit, targetCommit].every(isOid) ||
      (await git(['rev-list', '--parents', '-1', targetCommit])).trim() !== targetCommit + ' ' + base ||
      (await git(['rev-parse', '--verify', commit + '~2'])).trim() !== base ||
      await delta(git, base, targetCommit) !== 'A\0' + guide + '\0' ||
      await delta(git, base, commit) !== 'A\0' + examples + '\0A\0' + guide + '\0' ||
      await text(git, targetCommit, guide) !== fixtureOwner ||
      await text(git, commit, guide) !== fixtureGuide || await text(git, commit, examples) !== fixtureExamples) throw unavailable();
  return Object.freeze({ candidate: Object.freeze({ ...candidate }), targetCommit,
    conflict: Object.freeze({ path: guide, base: null, candidate: fixtureGuide, target: fixtureOwner }),
    files: Object.freeze([Object.freeze({ path: guide, text: fixtureOwner + fixtureGuide }),
      Object.freeze({ path: examples, text: fixtureExamples })]) });
}

/** Build invisible objects from the reviewed target; no ref is created by this function. */
export async function prepareResolution(folder: string, profile: string, proposal: Resolution, admit: () => void) {
  admit();
  const scratch = await mkdtemp(join(profile, 'fleet-lead-resolution-'));
  const git = projectGit(folder, false, { GIT_INDEX_FILE: join(scratch, 'index'),
    GIT_AUTHOR_NAME: 'Orbit Fixture', GIT_AUTHOR_EMAIL: 'fixture@orbit.invalid',
    GIT_COMMITTER_NAME: 'Orbit Fixture', GIT_COMMITTER_EMAIL: 'fixture@orbit.invalid' });
  try {
    admit();
    await git(['read-tree', proposal.targetCommit]);
    for (const [index, file] of proposal.files.entries()) {
      admit();
      const source = join(scratch, 'file-' + index);
      await writeFile(source, file.text, { flag: 'wx', mode: 0o600 });
      admit();
      const blob = (await git(['hash-object', '-w', '--no-filters', '--', source])).trim();
      if (!isOid(blob)) throw unavailable();
      await git(['update-index', '--add', '--cacheinfo', '100644,' + blob + ',' + file.path]);
    }
    admit();
    const tree = (await git(['write-tree'])).trim();
    if (!isOid(tree)) throw unavailable();
    const result = (await git(['commit-tree', tree, '-p', proposal.targetCommit, '-m', 'Reviewed fixture resolution'])).trim();
    if (!isOid(result) || (await git(['rev-list', '--parents', '-1', result])).trim() !== result + ' ' + proposal.targetCommit ||
        await delta(git, proposal.targetCommit, result) !== 'A\0' + examples + '\0M\0' + guide + '\0') throw unavailable();
    for (const file of proposal.files) if (await text(git, result, file.path) !== file.text) throw unavailable();
    return result;
  } finally { await rm(scratch, { force: true, recursive: true }); }
}
