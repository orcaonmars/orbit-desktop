// Stands in for GitHub's gh program. What it knows and what it was asked are in one JSON file.
import { readFileSync, writeFileSync } from 'node:fs';

const [, , path, ...args] = process.argv;
const state = JSON.parse(readFileSync(path, 'utf8'));
const value = name => args[args.indexOf(name) + 1];
const input = args.includes('--body-file') ? readFileSync(0, 'utf8') : undefined;
state.calls.push({ args, input, env: Object.keys(process.env).filter(name => /^GH_|TOKEN|KEY/i.test(name)).sort() });
const end = (code, out = '', problem = '') => {
  writeFileSync(path, JSON.stringify(state));
  process.stdout.write(out);
  process.stderr.write(problem);
  process.exitCode = code;
};
const what = args.slice(0, 2).join(' ');
if (state.signedOut) end(4, '', 'To get started with GitHub CLI, please run:  gh auth login\n');
else if (state.fail?.[what]) {
  const problem = state.fail[what];
  // The answer can be lost after GitHub did the work.
  if (state.openAnyway) state.pulls.push({ url: 'https://github.com/museum/receipts/pull/8', headRepositoryOwner: { login: 'museum' }, baseRefName: value('--base'), head: value('--head') });
  end(1, '', problem + '\n');
} else if (what === 'issue list') end(0, JSON.stringify(state.issues.map(({ number, title }) => ({ number, title }))));
else if (what === 'issue view') {
  const issue = state.issues.find(item => String(item.number) === args[2]);
  end(issue ? 0 : 1, issue ? JSON.stringify(issue) : '', issue ? '' : 'GraphQL: Could not resolve to an issue.\n');
} else if (what === 'repo view') end(0, JSON.stringify({ visibility: state.visibility, defaultBranchRef: { name: 'main' } }));
else if (what === 'pr list') end(0, JSON.stringify(state.pulls.filter(item => item.head.split(':').at(-1) === value('--head'))));
else if (what === 'pr create') {
  const url = 'https://github.com/museum/receipts/pull/7';
  state.pulls.push({ url, headRepositoryOwner: { login: value('--head').includes(':') ? value('--head').split(':')[0] : 'museum' }, baseRefName: value('--base'), head: value('--head') });
  end(0, url + '\n');
} else end(1, '', 'unknown command ' + what + '\n');
