import type { ContextMenuParams, MenuItemConstructorOptions } from 'electron';
import { answerLink } from '../answer-links';
import type { MessageMenuChoice, MessageMenuRequest } from '../shared';
import { nativeText } from './native-text';

type Place = Pick<ContextMenuParams, 'isEditable' | 'misspelledWord' | 'dictionarySuggestions' | 'editFlags' | 'selectionText' | 'linkURL' | 'mediaType' | 'hasImageContents'>;

export interface MenuActions {
  replace(word: string): void;
  learn(word: string): void;
  copyLink(address: string): void;
  openLink(address: string): void;
  copyImage(): void;
  saveImage(): void;
}

/** The menu for a right-click: only what can be done at that place. Empty when nothing can. */
export function contextMenu(place: Place, spellcheck: boolean, act: MenuActions): MenuItemConstructorOptions[] {
  const { editFlags: can, misspelledWord: word } = place, groups: MenuItemConstructorOptions[][] = [];
  if (place.isEditable && word && spellcheck) {
    const suggestions = place.dictionarySuggestions.slice(0, 6);
    groups.push(suggestions.length ? suggestions.map(label => ({ label, click: () => act.replace(label) }))
      : [{ label: nativeText('No suggestions'), enabled: false }],
    [{ label: nativeText('Add to dictionary'), click: () => act.learn(word) }]);
  }
  if (place.isEditable) groups.push([
    { label: nativeText('Cut'), role: 'cut', enabled: can.canCut },
    { label: nativeText('Copy'), role: 'copy', enabled: can.canCopy },
    { label: nativeText('Paste'), role: 'paste', enabled: can.canPaste },
    { label: nativeText('Select all'), role: 'selectAll', enabled: can.canSelectAll },
  ]);
  else if (place.selectionText.trim()) groups.push([{ label: nativeText('Copy'), role: 'copy', enabled: can.canCopy }]);
  const address = answerLink(place.linkURL);
  if (address) groups.push([
    { label: nativeText('Copy link'), click: () => act.copyLink(address) },
    { label: nativeText('Open link'), click: () => act.openLink(address) },
  ]);
  if (place.mediaType === 'image' && place.hasImageContents) groups.push([
    { label: nativeText('Copy image'), click: () => act.copyImage() },
    { label: nativeText('Save image'), click: () => act.saveImage() },
  ]);
  return groups.flatMap((group, index) => index ? [{ type: 'separator' as const }, ...group] : group);
}

export function messageMenuRequest(value: unknown): MessageMenuRequest {
  const { rewind, fork, forkAt } = (value ?? {}) as Partial<MessageMenuRequest>;
  return { rewind: rewind === true, fork: fork === true, ...(forkAt === true ? { forkAt: true } : {}) };
}

/** The menu for a right-click on a message. */
export function messageMenu({ rewind, fork, forkAt }: MessageMenuRequest, choose: (choice: MessageMenuChoice) => void): MenuItemConstructorOptions[] {
  const item = (label: string, choice: MessageMenuChoice) => ({ label: nativeText(label), click: () => choose(choice) });
  return [item('Copy text', 'text'), item('Copy as Markdown', 'markdown'),
    ...(rewind || fork || forkAt ? [{ type: 'separator' as const }] : []),
    ...(rewind ? [item('Rewind', 'rewind')] : []), ...(fork ? [item('Fork chat', 'fork')] : []),
    ...(forkAt ? [item('Fork from this message', 'fork-at')] : [])];
}

const extensions: Record<string, string> = { png: 'png', jpeg: 'jpg', gif: 'gif', webp: 'webp', 'svg+xml': 'svg' };

/** A picture held in its own address, such as a drawing. Any other address is refused. */
export function pictureInAddress(address: string): { bytes: Buffer; extension: string } | undefined {
  const [, type, options, data] = /^data:image\/([\w+.-]+)((?:;[^,;]*)*),([^]*)$/i.exec(address) ?? [];
  const extension = extensions[type?.toLowerCase()];
  if (!extension) return undefined;
  return { bytes: /;base64$/i.test(options) ? Buffer.from(data, 'base64') : Buffer.from(decodeURIComponent(data)), extension };
}
