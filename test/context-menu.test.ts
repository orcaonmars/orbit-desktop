import type { ContextMenuParams } from 'electron';
import { afterEach, expect, it, vi } from 'vitest';
import { contextMenu, messageMenu, messageMenuRequest, pictureInAddress } from '../src/main/context-menu';
import { setNativeLanguage } from '../src/main/native-text';

const flags = { canUndo: false, canRedo: false, canCut: true, canCopy: true, canPaste: true, canDelete: true, canSelectAll: true, canEditRichly: false };
const place = (values: Partial<ContextMenuParams> = {}) => ({ isEditable: false, misspelledWord: '', dictionarySuggestions: [], editFlags: flags,
  selectionText: '', linkURL: '', mediaType: 'none' as const, hasImageContents: false, ...values });
const actions = () => ({ replace: vi.fn(), learn: vi.fn(), copyLink: vi.fn(), openLink: vi.fn(), copyImage: vi.fn(), saveImage: vi.fn() });
const labels = (items: { label?: string; type?: string }[]) => items.map(item => item.type === 'separator' ? '-' : item.label);
const press = (items: ReturnType<typeof contextMenu>, label: string) => (items.find(item => item.label === label)!.click as () => void)();
afterEach(() => setNativeLanguage('en'));

it('shows no menu where nothing can be done', () => {
  expect(contextMenu(place(), true, actions())).toEqual([]);
  expect(contextMenu(place({ selectionText: ' \n' }), true, actions())).toEqual([]);
});

it('offers editing in a text box, and only what works there', () => {
  const items = contextMenu(place({ isEditable: true, editFlags: { ...flags, canCut: false, canCopy: false } }), true, actions());
  expect(labels(items)).toEqual(['Cut', 'Copy', 'Paste', 'Select all']);
  expect(items.map(item => item.enabled)).toEqual([false, false, true, true]);
  expect(items.map(item => item.role)).toEqual(['cut', 'copy', 'paste', 'selectAll']);
});

it('puts spelling first and leaves it out when the check is off', () => {
  const act = actions(), word = place({ isEditable: true, misspelledWord: 'sundail', dictionarySuggestions: ['sundial', 'sundae'] });
  const items = contextMenu(word, true, act);
  expect(labels(items)).toEqual(['sundial', 'sundae', '-', 'Add to dictionary', '-', 'Cut', 'Copy', 'Paste', 'Select all']);
  press(items, 'sundial'); press(items, 'Add to dictionary');
  expect(act.replace).toHaveBeenCalledWith('sundial');
  expect(act.learn).toHaveBeenCalledWith('sundail');
  expect(labels(contextMenu(word, false, act))[0]).toBe('Cut');
  expect(labels(contextMenu({ ...word, dictionarySuggestions: [] }, true, act))[0]).toBe('No suggestions');
});

it('copies selected words and opens only plain https links', () => {
  const act = actions();
  expect(labels(contextMenu(place({ selectionText: 'words' }), true, act))).toEqual(['Copy']);
  const items = contextMenu(place({ linkURL: 'https://example.com/a b' }), true, act);
  expect(labels(items)).toEqual(['Copy link', 'Open link']);
  press(items, 'Copy link'); press(items, 'Open link');
  expect(act.copyLink).toHaveBeenCalledWith('https://example.com/a%20b');
  expect(act.openLink).toHaveBeenCalledWith('https://example.com/a%20b');
  for (const linkURL of ['http://example.com', 'orbit://app/index.html', 'https://user:pass@example.com', 'file:///C:/a']) expect(contextMenu(place({ linkURL }), true, act)).toEqual([]);
});

it('copies and saves a picture that has loaded', () => {
  expect(labels(contextMenu(place({ mediaType: 'image', hasImageContents: true }), true, actions()))).toEqual(['Copy image', 'Save image']);
  expect(contextMenu(place({ mediaType: 'image' }), true, actions())).toEqual([]);
});

it('offers rewind and fork only where the message has them', () => {
  const choose = vi.fn();
  expect(labels(messageMenu(messageMenuRequest(undefined), choose))).toEqual(['Copy text', 'Copy as Markdown']);
  expect(messageMenuRequest({ rewind: 1, fork: true })).toEqual({ rewind: false, fork: true });
  const items = messageMenu({ rewind: true, fork: true }, choose);
  expect(labels(items)).toEqual(['Copy text', 'Copy as Markdown', '-', 'Rewind', 'Fork chat']);
  press(items, 'Rewind');
  expect(choose).toHaveBeenCalledExactlyOnceWith('rewind');
});

it('separates a whole-chat fork from the selected-message fork', () => {
  const choose = vi.fn(), request = messageMenuRequest({ rewind: true, fork: true, forkAt: true });
  expect(request).toEqual({ rewind: true, fork: true, forkAt: true });
  expect(messageMenuRequest({ forkAt: 'yes' })).toEqual({ rewind: false, fork: false });
  const items = messageMenu(request, choose);
  expect(labels(items)).toEqual(['Copy text', 'Copy as Markdown', '-', 'Rewind', 'Fork chat', 'Fork from this message']);
  press(items, 'Fork from this message');
  expect(choose).toHaveBeenCalledExactlyOnceWith('fork-at');
  setNativeLanguage('zh-CN');
  expect(labels(messageMenu(request, choose))).toContain('从此消息创建分支');
});

it('follows the language of the window', () => {
  setNativeLanguage('zh-CN');
  const all = [...contextMenu(place({ isEditable: true, linkURL: 'https://example.com', mediaType: 'image', hasImageContents: true }), true, actions()),
    ...messageMenu({ rewind: true, fork: true }, vi.fn())];
  for (const label of labels(all)) expect(label === '-' || /\p{Script=Han}/u.test(label!), label).toBe(true);
});

it('reads a picture out of its address and refuses anything else', () => {
  expect(pictureInAddress('data:image/png;base64,iVBORw==')).toEqual({ bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47]), extension: 'png' });
  expect(pictureInAddress('data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E')).toEqual({ bytes: Buffer.from('<svg/>'), extension: 'svg' });
  for (const address of ['', 'data:text/html,hi', 'https://example.com/a.png', 'file:///C:/a.png', 'data:image/x-icon;base64,AA==']) expect(pictureInAddress(address)).toBeUndefined();
});
