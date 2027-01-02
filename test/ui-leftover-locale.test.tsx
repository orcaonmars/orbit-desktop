import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Connection, Project, Thread } from '../src/shared';
import { relayTarget, type RelayRoute } from '../src/relay';
import { chooseLanguage } from '../src/ui/locale';
import { ArchivedChats } from '../src/ui/personal';
import { ProjectPage } from '../src/ui/projects';
import { speakable } from '../src/ui/speech';
import { SummaryNotice } from '../src/ui/agent-panels';
import { BranchArrows } from '../src/ui/message-actions';
import RelaySettings from '../src/ui/relay-settings';
import { ScreenshotPresets, ScreenshotReview } from '../src/ui/screenshot-review';
import { AttachmentList } from '../src/ui/uploads';

const noop = () => {};
const source = new File(['Demo data'], '收据 {0}.txt', { type: 'text/plain' });
const connections: Connection[] = [
  { id: 'one', name: 'Museum provider', url: 'https://museum.invalid/v1', kind: 'custom', model: 'demo-model', contextTokens: 128 },
  { id: 'two', name: 'Gallery provider', url: 'https://gallery.invalid/v1', kind: 'custom', model: 'gallery-model' },
];
const saved: RelayRoute = { enabled: true, carry: 'balanced', order: connections.map(connection => relayTarget(connection)!) };

async function useLanguage(language: 'en' | 'zh-CN') {
  vi.stubGlobal('localStorage', { setItem: noop });
  await chooseLanguage(language);
}

afterEach(async () => {
  await useLanguage('en');
  vi.unstubAllGlobals();
});

describe.each([
  ['en', {
    summary: 'Earlier messages summarized', version: 'Version 2 of 3', tokens: '128 tokens',
    review: 'Receipts review', table: 'Receipts table', labels: ['Photo', 'Merchant', 'Date', 'Total', 'Currency'],
    texts: ['Chat timeline', 'Notes'], textFile: 'Save as text file',
    retry: 'Retry 收据 {0}.txt', remove: 'Remove 收据 {0}.txt',
  }],
  ['zh-CN', {
    summary: '较早的消息已整理为摘要', version: '第 2 个版本，共 3 个', tokens: '128 个词元',
    review: '收据核对', table: '收据表格', labels: ['照片', '商家', '日期', '总额', '币种'],
    texts: ['聊天时间线', '笔记'], textFile: '另存为 文本文件',
    retry: '重试 收据 {0}.txt', remove: '移除 收据 {0}.txt',
  }],
] as const)('%s presentation labels', (language, words) => {
  it('localizes the summary divider without changing the summary text', async () => {
    await useLanguage(language);
    const html = renderToStaticMarkup(<SummaryNotice text="Museum plans"/>);
    expect(html).toContain(words.summary);
    expect(html).toContain('Museum plans');
  });

  it('localizes the accessible version position without changing the visible numbers or arrows', async () => {
    await useLanguage(language);
    const html = renderToStaticMarkup(<BranchArrows id="b" siblings={['a', 'b', 'c']} onMove={noop} disabled={false}/>);
    expect(html).toContain('aria-label="' + words.version + '"');
    expect(html).toContain('<span>2 / 3</span>');
    expect(html).not.toContain('disabled=');
  });

  it('localizes token units and leaves the chosen connection data intact', async () => {
    await useLanguage(language);
    const commit = vi.fn<Parameters<typeof RelaySettings>[0]['commit']>();
    const html = renderToStaticMarkup(<RelaySettings connections={connections} saved={saved} disabled={false} commit={commit}/>);
    expect(html).toContain(' · ' + words.tokens);
    expect(html).toContain('<bdi>demo-model</bdi> · <bdi>https://museum.invalid/v1</bdi>');
    expect(commit).not.toHaveBeenCalled();
  });

  it('localizes screenshot headings and review labels without translating result cells', async () => {
    await useLanguage(language);
    const receipt = renderToStaticMarkup(<ScreenshotReview result={{kind: 'receipts', missing: 0,
      rows: [{photo: 3, fields: ['Gallery Shop', '2026-12-19', '42.00', 'CAD']}]}} canSave save={noop}/>);
    expect(receipt).toContain('aria-label="' + words.review + '"');
    expect(receipt).toContain('aria-label="' + words.table + '"');
    for (const label of words.labels) expect(receipt).toContain('<th scope="col">' + label + '</th>');
    for (const cell of ['3', 'Gallery Shop', '2026-12-19', '42.00', 'CAD']) expect(receipt).toContain('<td>' + cell + '</td>');
    const timeline = renderToStaticMarkup(<ScreenshotReview result={{kind: 'timeline', rows: [], missing: 1}} canSave save={noop}/>);
    expect(timeline).toContain(words.textFile);
    const presets = renderToStaticMarkup(<ScreenshotPresets draft="" setDraft={noop}/>);
    for (const text of words.texts) expect(presets).toContain('>' + text + '</button>');
  });

  it('localizes Retry and Remove names and tooltips without rewriting the filename or error', async () => {
    await useLanguage(language);
    const html = renderToStaticMarkup(<AttachmentList rows={[{key: 'doc', name: source.name, source, error: 'Demo read error'}]}
      retry={noop} remove={noop} open={noop}/>);
    for (const name of [words.retry, words.remove]) {
      expect(html).toContain('aria-label="' + name + '"');
      expect(html).toContain('title="' + name + '"');
    }
    expect(html).toContain('Demo read error');
    expect(html).toContain('收据 {0}.txt');
  });
});

it.each([['en', 'New chat', 'New task', 'Trip'], ['zh-CN', '新对话', '新建任务', 'Trip']] as const)('shows a chat without a name in %s', async (language, chat, task, own) => {
  await useLanguage(language);
  const chats = ['New chat', 'New task', 'Trip'].map((title, index): Thread => ({ id: String(index), title, mode: 'chat', created: 1, updated: 1, messages: [] }));
  const project: Project = { id: 'p', name: 'Museum', color: 'stone', instructions: '', files: [], created: 1, updated: 1 };
  for (const html of [renderToStaticMarkup(<ArchivedChats chats={chats} unarchive={noop as never} remove={noop}/>),
    renderToStaticMarkup(<ProjectPage project={project} chats={chats} update={noop} openChat={noop} openFile={noop as never} deleteProject={noop as never}/>)]) {
    for (const title of [chat, task, own]) expect(html).toContain('>' + title + '<');
  }
});

it('reads aloud in Chinese what it leaves out', async () => {
  await useLanguage('zh-CN');
  const text = speakable('看这里：\n\n```js\n1\n```\n\n| a |\n|---|\n| b |');
  expect(text).toContain('代码块已略过');
  expect(text).toContain('表格已略过');
});
