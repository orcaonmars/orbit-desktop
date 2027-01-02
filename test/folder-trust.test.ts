import { expect, it } from 'vitest';
import { folderTrusts, trustedBefore, trustOf, trustQuestion, withTrust } from '../src/main/folder-trust';
import { decodeHistory } from '../src/main/history-codec';
import { setNativeLanguage } from '../src/main/native-text';

const guide = { id: '1:20', directory: 'D:\\Projects\\guide' };

it('knows a folder by its id and its place, so a replaced one is asked about again', () => {
  const trusts = withTrust(undefined, guide, 'trusted');
  expect(trustOf(trusts, guide)).toBe('trusted');
  expect(trustOf(trusts, { ...guide, directory: 'D:\\Projects\\other' })).toBeUndefined();
  expect(trustOf(trusts, { ...guide, id: '1:21' })).toBeUndefined();
  expect(trustOf(undefined, guide)).toBeUndefined();
  expect(trustOf(withTrust(trusts, guide, 'read-only'), guide)).toBe('read-only');
});

it('reads only well-formed answers', () => {
  const good = { folder: guide.directory, level: 'trusted' };
  expect(folderTrusts({ '1:20': { ...good, extra: 1 }, fixture: good, '1:21': { ...good, level: 'full' }, '1:22': { level: 'trusted' }, '1:23': null }))
    .toEqual({ '1:20': good });
  for (const bad of [undefined, null, [], 'x']) expect(folderTrusts(bad)).toEqual({});
  const long = 'D:\\' + 'x'.repeat(4093);
  expect(Object.keys(folderTrusts({ '1:30': { folder: long, level: 'trusted' }, '1:31': { folder: long + 'x', level: 'trusted' }, '1:32': { folder: '', level: 'trusted' } }))).toEqual(['1:30']);
  const many = folderTrusts(Object.fromEntries(Array.from({ length: 600 }, (_, index) => ['1:' + index, good])));
  expect(Object.keys(many)).toHaveLength(512);
  expect(many['1:599']).toEqual(good);
});

it('counts folders from before the question as trusted once, and never again after that', () => {
  const thread = { id: 't', title: 'Task', mode: 'plan', created: 1, updated: 1, messages: [], workspace: guide.directory, workspaceId: guide.id };
  expect(trustedBefore([thread, { workspace: 'D:\\x' }])).toEqual({ '1:20': { folder: guide.directory, level: 'trusted' } });
  expect(trustOf(decodeHistory(JSON.stringify({ threads: [thread] })).data.folderTrust, guide)).toBe('trusted');
  expect(trustOf(decodeHistory(JSON.stringify({ threads: [thread], folderTrust: {} })).data.folderTrust, guide)).toBeUndefined();
  const saved = decodeHistory(JSON.stringify({ threads: [thread], folderTrust: withTrust(undefined, guide, 'read-only') })).data;
  expect(trustOf(saved.folderTrust, guide)).toBe('read-only');
});

it('names the folder and what Pagoda may do there, with one answer for each button', () => {
  const first = trustQuestion(guide.directory, 'first');
  expect(first.message).toBe('Trust this folder?');
  expect(first.detail.split('\n')[0]).toBe(guide.directory);
  for (const part of ['read files', 'follows the notes', 'run commands', 'changes nothing']) expect(first.detail).toContain(part);
  expect(first.buttons).toEqual(['Trust and continue', 'Open read-only', 'Cancel']);
  expect(first.levels).toEqual(['trusted', 'read-only', undefined]);
  expect(trustQuestion(guide.directory, 'again')).toMatchObject({ buttons: ['Trust and continue', 'Keep read-only'], levels: ['trusted', undefined] });
  const work = trustQuestion(guide.directory, 'work');
  expect(work).toMatchObject({ buttons: ['Trust and continue', 'Cancel'], levels: ['trusted', undefined] });
  expect(work.detail).not.toContain('Read-only');
});

it('asks in Chinese too', () => {
  setNativeLanguage('zh-CN');
  try {
    const { message, detail, buttons } = trustQuestion('D:\\guide', 'first');
    expect([message, ...detail.split('\n').slice(2).filter(Boolean), ...buttons].filter(text => !/[\u4e00-\u9fff]/.test(text))).toEqual([]);
  } finally { setNativeLanguage('en'); }
});
