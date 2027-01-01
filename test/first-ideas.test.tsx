import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Message, Persona } from '../src/shared';
import { EmptyChat, isNew } from '../src/ui/empty-chat';
import { settingsSections, shownSections, sourceCode } from '../src/ui/settings';

const chats = (count: number, role: Message['role'] = 'user') =>
  Array.from({ length: count }, (_, index) => ({ messages: [{ id: String(index), role, text: 'Hi' } as Message] }));
const show = (props: Partial<Parameters<typeof EmptyChat>[0]>) =>
  renderToStaticMarkup(<EmptyChat model="m" setPrompt={vi.fn()} ideas={isNew([])} {...props}/>);

it('offers four ideas to someone new and stops after five chats', () => {
  expect(show({}).match(/class="empty-row"/g)).toHaveLength(4);
  expect(show({})).toContain('Turn receipts into a table');
  expect(isNew(chats(4))).toBe(true);
  expect(isNew([...chats(4), { messages: [] }, ...chats(3, 'assistant')])).toBe(true);
  expect(isNew(chats(5))).toBe(false);
  expect(show({ ideas: isNew(chats(5)) })).not.toContain('empty-row');
});

it('leaves the ideas out with an assistant or in a project', () => {
  const persona: Persona = { name: 'Chef', starters: [{ title: 'Dinner', hint: '', prompt: 'Dinner?', icon: 'bulb' }] } as unknown as Persona;
  expect(show({ persona })).toContain('Dinner');
  expect(show({ persona })).not.toContain('receipts');
  expect(show({ persona: { ...persona, starters: [] } })).not.toContain('empty-row');
  expect(show({ projectName: 'Garden' })).not.toContain('receipts');
});

it('fills the message box and sends nothing', () => {
  const setPrompt = vi.fn();
  const buttons: { title: string; click: () => void }[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const props = (node as { props?: { className?: string; onClick?: () => void; children?: unknown } } | null)?.props;
    if (props?.className === 'empty-row') buttons.push({ title: '', click: props.onClick! });
    if (props) walk(props.children);
  };
  walk(EmptyChat({ model: 'm', setPrompt, ideas: true }));
  buttons[1].click();
  expect(setPrompt).toHaveBeenCalledExactlyOnceWith('Draw a diagram that shows how this works:\n');
});

it('lists Drive only where it works, and links the source of this version', () => {
  expect(shownSections('win32')).toEqual(settingsSections);
  expect(shownSections('linux').map(([id]) => id)).not.toContain('drive-title');
  expect(shownSections('darwin')).toHaveLength(settingsSections.length - 1);
  expect(sourceCode('0.5.1')).toBe('https://github.com/orcaonmars/orbit-desktop/tree/v0.5.1');
});
