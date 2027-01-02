import { nativeText } from './native-text';

export type TrustLevel = 'trusted' | 'read-only';
/** The owner's answer for each folder, by the folder's own id so a renamed or replaced one is asked about again. */
export type FolderTrusts = Record<string, { folder: string; level: TrustLevel }>;
export interface Folder { id: string; directory: string }

const limit = 512;
export const noTrust = 'This folder is open read-only. Trust it on the PC to change files or run commands.';

export function folderTrusts(input: unknown): FolderTrusts {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const kept = Object.entries(input).filter(([id, value]) => /^\d+:\d+$/.test(id) && value && typeof value === 'object'
    && typeof value.folder === 'string' && value.folder.length > 0 && value.folder.length <= 4096
    && (value.level === 'trusted' || value.level === 'read-only')).map(([id, { folder, level }]) => [id, { folder, level }] as const);
  return Object.fromEntries(kept.slice(-limit));
}

/** Folders that tasks worked in before Pagoda asked. Their owner opened them already. */
export function trustedBefore(threads: readonly { workspace?: string; workspaceId?: string }[]): FolderTrusts {
  return folderTrusts(Object.fromEntries(threads.filter(thread => thread.workspace && thread.workspaceId)
    .map(thread => [thread.workspaceId, { folder: thread.workspace, level: 'trusted' }])));
}

/** Nothing for a folder that was never asked about, or that now stands where another one was. */
export function trustOf(trusts: FolderTrusts | undefined, { id, directory }: Folder): TrustLevel | undefined {
  const known = trusts && Object.hasOwn(trusts, id) ? trusts[id] : undefined;
  return known?.folder === directory ? known.level : undefined;
}

export function withTrust(trusts: FolderTrusts | undefined, { id, directory }: Folder, level: TrustLevel): FolderTrusts {
  const { [id]: _old, ...rest } = trusts ?? {};
  return folderTrusts({ ...rest, [id]: { folder: directory, level } });
}

/** first: a task opens the folder. again: it is open read-only and something needs more. work: the task is there to change files. */
export type TrustMoment = 'first' | 'again' | 'work';
export interface TrustQuestion { message: string; detail: string; buttons: string[]; levels: (TrustLevel | undefined)[] }

export function trustQuestion(directory: string, moment: TrustMoment): TrustQuestion {
  const readOnly = moment !== 'work';
  return {
    message: nativeText('Trust this folder?'),
    detail: [directory, '',
      nativeText('Pagoda can read files here and send what a task needs to the model you chose.'),
      nativeText('It follows the notes, commands and assistants kept in this folder, so trust only files whose source you know.'),
      nativeText('It can change files and run commands. It asks first, unless you allow otherwise.'),
      ...(readOnly ? ['', nativeText('Read-only: Pagoda reads files, leaves their instructions out and changes nothing.')] : [])].join('\n'),
    buttons: [nativeText('Trust and continue'), ...(moment === 'first' ? [nativeText('Open read-only')] : []),
      nativeText(moment === 'again' ? 'Keep read-only' : 'Cancel')],
    levels: ['trusted', ...(moment === 'first' ? ['read-only' as const] : []), undefined],
  };
}
