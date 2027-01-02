import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { githubIssues, issueText, type GithubIssue, type GithubWork, type PullList, type PullRow } from '../src/github-work';
import * as en from '../src/ui/locales/en';
import { chooseLanguage } from '../src/ui/locale';
import { FixReview, githubText, mergeChoice, MergeList, pullFacts, PullRequests } from '../src/ui/pull-requests';

const folder = 'C:\\Projects\\Receipts';
const pull = (patch: Partial<PullRow> = {}): PullRow => ({ number: 1, title: 'Fix totals', author: 'guide', url: 'https://github.com/museum/receipts/pull/1', branch: 'totals', base: 'main', head: 'a'.repeat(40),
  draft: false, fork: false, merge: 'ready', review: 'none', checks: { state: 'passed', total: 2, running: 0, failed: [] }, ...patch });
const list = (...pulls: PullRow[]): PullList => ({ folder, repo: 'museum/receipts', pulls, methods: ['squash', 'merge'] });
const work = (patch: Partial<GithubWork> = {}): GithubWork => ({ id: 'w', kind: 'merge', folder, repo: 'museum/receipts', method: 'squash', state: 'working', at: 0, createdAt: 1,
  items: [{ number: 1, title: 'Fix totals', url: 'https://github.com/museum/receipts/pull/1', branch: 'totals', base: 'main', head: 'a'.repeat(40), step: 'checks' }], log: [{ at: 1, kind: 'started' }], ...patch });
const render = (pulls?: PullList, ...works: GithubWork[]) => renderToStaticMarkup(<PullRequests first={{ status: { projects: [{ folder, repo: 'museum/receipts' }], works }, list: pulls }}/>);
const language = (value: 'en' | 'zh-CN') => {
  vi.stubGlobal('localStorage', { getItem: () => value, setItem: () => {} });
  vi.stubGlobal('document', { documentElement: { lang: '' } });
  return chooseLanguage(value);
};
afterEach(async () => { await language('en'); vi.unstubAllGlobals(); });

it('has every sentence the work can stop with, in both languages', async () => {
  for (const issue of Object.keys(githubIssues) as GithubIssue[]) expect((en as Record<string, string>)['github_issue_' + issue], issue).toBe(githubIssues[issue]);
  expect(githubText(issueText('closed', 12))).toBe('Pull request #12 was closed.');
  await language('zh-CN');
  expect(githubText(issueText('closed', 12))).toBe('拉取请求 #12 已关闭。');
  expect(githubText('fatal: no such ref')).toBe('fatal: no such ref');
});

it('offers only what GitHub would take', () => {
  expect(mergeChoice(pull())).toBe('now');
  expect(mergeChoice(pull({ merge: 'blocked', checks: { state: 'running', total: 2, running: 1, failed: [] } }))).toBe('later');
  for (const patch of [{ draft: true }, { merge: 'conflict' }, { merge: 'behind' }, { merge: 'blocked' }, { review: 'changes' }, { review: 'needed' }, { checks: { state: 'failed', total: 1, running: 0, failed: ['test'] } }] as Partial<PullRow>[]) {
    expect(mergeChoice(pull(patch)), JSON.stringify(patch)).toBeUndefined();
  }
  expect(pullFacts(pull({ merge: 'conflict', review: 'changes', fork: true, checks: { state: 'failed', total: 4, running: 0, failed: ['a', 'b', 'c', 'd'] } })).map(fact => fact.text))
    .toEqual(['Checks failed: a, b, c…', 'Conflicts', 'Changes requested', 'From a fork']);
});

it('shows a title as plain text and never as a link', () => {
  const html = render(list(pull({ title: '<a href="https://x.example">click</a> **bold**' })));
  expect(html).toContain('&lt;a href=&quot;https://x.example&quot;&gt;click&lt;/a&gt; **bold**');
  expect(html).not.toContain('<a ');
  expect(html).toContain('>Merge…</button>');
});

it('says what it waits for, why it stopped and how to go on', () => {
  const going = render(list(pull()), work());
  expect(going).toContain('Waiting for its checks');
  expect(going).toContain('Keep Pagoda open');
  expect(going).toMatch(/disabled="">Merge…/);
  const stopped = render(undefined, work({ state: 'stopped', problem: issueText('checks_failed', 1, 'test'), again: true }));
  expect(stopped).toContain('Checks failed on pull request #1: test');
  expect(stopped).toContain('>Continue</button>');
  expect(render(undefined, work({ state: 'stopped', problem: issueText('changed', 1) }))).not.toContain('>Continue</button>');
});

it('asks GitHub for nothing until the owner does', () => {
  expect(render()).toContain('Show open pull requests');
  expect(renderToStaticMarkup(<PullRequests first={{ status: { projects: [], works: [] } }}/>)).toContain('Add a project…');
});

it('offers a fix only for failed checks in the project’s own repository', () => {
  const failed = { state: 'failed' as const, total: 1, running: 0, failed: ['test'] };
  expect(render(list(pull({ checks: failed })))).toContain('<summary>Fix failed checks</summary>');
  expect(render(list(pull({ checks: failed, fork: true })))).not.toContain('Fix failed checks');
  expect(render(list(pull()))).not.toContain('Fix failed checks');
});

it('shows the whole fix, with what it could hide, before a push', () => {
  const item = { ...work().items[0]!, step: 'review' as const, attempt: 2, commit: 'c'.repeat(40) }, fixing = work({ kind: 'fix', method: undefined, attempts: 3, state: 'review', items: [item] });
  expect(render(undefined, fixing)).toMatch(/Attempt 2 of 3[\s\S]*>Review changes<\/button>/);
  const html = renderToStaticMarkup(<FixReview work={fixing} busy={false} act={async () => undefined} first={{ work: 'w', number: 1, title: 'Fix totals', repo: 'museum/receipts', branch: 'totals', from: 'a'.repeat(40), commit: 'c'.repeat(40),
    files: [{ path: 'a.ts', change: { path: 'a.ts', before: 'old', after: 'new' } }, { path: 'photo.png' }], touched: ['a.test.ts'], secrets: ['.env'] }}/>);
  for (const text of ['Changed files: 2', 'a.ts', 'photo.png', 'a.test.ts', '.env', 'Push to GitHub…', 'Send back']) expect(html).toContain(text);
});

it('shows the chosen order and lets only complete choices start', () => {
  const second = pull({ number: 2, title: 'Second', head: 'b'.repeat(40) }), draft = pull({ number: 3, title: 'Later', draft: true });
  const html = renderToStaticMarkup(<MergeList list={list(pull(), second, draft)} method="squash" folder={folder} act={async () => undefined} busy={false} working={false} start={[2, 1]} helper={{ choice: { model: '', cap: '', attempts: 3 }, change: () => {}, keys: [] }}/>);
  expect(html.indexOf('Second')).toBeLessThan(html.indexOf('Fix totals'));
  expect(html).toContain('aria-label="Move up #1"');
  expect(html).not.toContain('Later');
  expect(html).toMatch(/class="primary">Merge in this order…/);
  expect(render(list(pull(), second))).toMatch(/disabled="">Merge in this order…/);
  expect(render(undefined, work({ kind: 'list', each: true, state: 'review', items: [{ ...work().items[0]!, step: 'asking' }] }))).toMatch(/Waiting for you to allow the merge[\s\S]*>Merge…<\/button>/);
});
