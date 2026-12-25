import { permissionFor, type Options } from './preferences';

/** How much a task may do before it asks, as the permission chip offers it. */
export const accessLevels = ['ask', 'edit', 'full'] as const;
export type Access = typeof accessLevels[number];

const readTools = ['list_files', 'read_file', 'search_files'];
const editTools = ['edit_file', 'write_file'];
const workTools = [...readTools, ...editTools];

/** The level a task's settings amount to. Full access is never part of them: it lives only while Orbit is open. */
export function accessOf(options: Options | undefined, full: boolean): Access {
  if (full) return 'full';
  const edits = editTools.map(tool => permissionFor(options, tool));
  return edits.includes('allow') && !edits.includes('ask') ? 'edit' : 'ask';
}

/** The settings for Ask first or Auto-edit. A tool the owner blocked stays blocked. */
export function withAccess(options: Options | undefined, level: 'ask' | 'edit'): Options {
  const policy = { ...options?.policy };
  for (const tool of workTools) {
    if (policy[tool] === 'deny') continue;
    if (level === 'edit') policy[tool] = 'allow';
    else delete policy[tool];
  }
  return { ...options, policy };
}

/** What the owner's settings say about a step, once Full access has lifted the questions it covers. */
export function stepPermission(options: Options | undefined, tool: string, reads: boolean, full: boolean) {
  const permission = permissionFor(options, tool, reads);
  return full && permission === 'ask' && (workTools.includes(tool) || tool === 'run_command') ? 'allow' : permission;
}

const guarded = /(?:^|[^\w-])\.(?:orbit|git(?:hub|attributes|modules)?|vscode|idea|husky|claude|codex|clinerules)(?![\w-])|\b(?:AGENTS|ORBIT|CLAUDE)\.md\b/i;
const gitReads = /^\s+(?:status|diff|log|show|blame|ls-files|rev-parse|describe|shortlog|grep)(?![\w-])/i;

/** Whether Full access may run this command unseen. Risky ones, Git changes and files that steer Orbit or other tools still ask. */
export function runsUnseen(command: string, risks: readonly string[] = []) {
  if (risks.length || guarded.test(command) || /[`^]|--output\b|--ext-diff\b/.test(command)) return false;
  return command.split(/\bgit(?:\.exe)?\b/i).slice(1).every(rest => gitReads.test(rest));
}

/** Folders where the owner chose Auto-edit, by the folder's own id so a renamed or replaced one starts over. */
export type EditFolders = Record<string, string>;
export function editFolders(input: unknown): EditFolders {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return Object.fromEntries(Object.entries(input).filter(([id, folder]) => /^\d+:\d+$/.test(id) && typeof folder === 'string'
    && folder.length > 0 && folder.length <= 4096).slice(-256));
}
export function rememberEdit(folders: EditFolders | undefined, id: string, folder: string, edit: boolean): EditFolders {
  const { [id]: _old, ...rest } = folders ?? {};
  return editFolders(edit ? { ...rest, [id]: folder } : rest);
}
