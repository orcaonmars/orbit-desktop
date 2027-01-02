import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { localizeIssue } from '../src/ui/locales/zh-CN';
import { fileErrorMessage, mcpErrorMessage } from '../src/friendly-error';
import { issues } from '../src/ui/locales/zh-CN-issues';

const render = (text: string, args: readonly unknown[]) => text.replace(/\{(\d)\}/g, (_, index: string) => String(args[Number(index)]));
const chinese = (text: string) => localizeIssue(text, 'the model server', render);

const files = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap(item =>
  item.isDirectory() ? item.name === 'ui' ? [] : files(path.join(folder, item.name)) : /\.ts$/.test(item.name) ? [path.join(folder, item.name)] : []);
const flat = (text: string) => text.replaceAll('\\', '').replaceAll('’', '\'');

it('has Chinese only for messages that are still in the code', () => {
  const source = flat(files(path.resolve('src')).map(file => readFileSync(file, 'utf8')).join('\n'));
  const gone = Object.keys(issues).filter(english => !flat(english).split('{0}').every(part => source.includes(part)));
  expect(gone).toEqual([]);
});

it('keeps the changing part and uses Chinese punctuation', () => {
  for (const [english, text] of Object.entries(issues)) {
    expect(text.split('{0}').length, english).toBe(english.split('{0}').length);
    expect(text, english).toMatch(/[\u4e00-\u9fff].*。$/);
    expect(english, english).not.toMatch(/\w'\w/);
  }
});

it('translates whole messages from Orbit and nothing else', () => {
  expect(chinese('Choose a workspace folder first.')).toBe('请先选择工作文件夹。');
  expect(chinese('This task\'s work is already finished.')).toBe('此任务的工作已经完成。');
  expect(chinese('The goal is longer than 4,000 characters.')).toBe('目标超过了 4,000 个字符。');
  expect(chinese('A branch named orbit/a.b already exists.')).toBe('名为 orbit/a.b 的分支已存在。');
  for (const text of ['model overloaded', 'Plan', 'Best', 'constructor', 'Choose a workspace folder first. Code 7', 'toString']) expect(chinese(text)).toBe(text);
});

it.each([
  'Write a commit message first.',
  'Choose a model in Settings first.',
  'A file changed since review. Review a fresh proposal.',
  'This task reached its spending cap. Start a new task to spend more.',
  'Orbit could not complete this operation. Try again.',
  'The local server returned an unreadable model list. Check that the selected server is running.',
  'Your branch changed after this review. Review the changes again.',
  'Only HTTP servers can be signed in to.',
])('has Chinese for an error a person can meet: %s', text => {
  expect(chinese(text)).toMatch(/[\u4e00-\u9fff].*。$/);
});

it('names the file or tool server in Chinese errors', () => {
  const locked = Object.assign(new Error('busy'), { code: 'EBUSY' });
  expect(chinese(fileErrorMessage(locked)!)).toBe('该文件正被其他应用使用。请在该应用中关闭它，然后重试。');
  expect(chinese(fileErrorMessage(locked, 'report.pdf')!)).toBe('report.pdf正被其他应用使用。请在该应用中关闭它，然后重试。');
  expect(chinese(fileErrorMessage(Object.assign(new Error('full'), { code: 'ENOSPC' }))!)).toBe('磁盘可用空间不足。请释放一些空间，然后重试。');
  expect(chinese(mcpErrorMessage('Field guide', 'missing'))).toBe('Field guide 无法启动，因为找不到它的程序。请检查 mcp.json 中的命令，并确认程序已安装。');
});
