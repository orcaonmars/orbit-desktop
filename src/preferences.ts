import { validBudget } from './time-budget';
import type { Connection, Thread } from './shared';

export const permissions = ['ask', 'allow', 'deny'] as const;
export type Permission = typeof permissions[number];
export const efforts = ['low', 'medium', 'high'] as const;
export type Effort = typeof efforts[number];
export interface Options {
  budgetMinutes?: number;
  plan?: string;
  fallback?: string;
  effort?: Record<string, Effort>;
  policy?: Record<string, Permission>;
  disabled?: string[];
  trusted?: string;
  output?: 'concise' | 'detailed';
  /** The provider searches the web for replies in this chat, when it can. */
  webSearch?: boolean;
}
export interface ProjectControls {
  rules: { id: string; name: string; paths: string[] }[];
  hooks: { event: string; command: string; timeout: number }[];
  digest: string;
  agents: string[];
}
export const modelKey = (id: string, model: string) => JSON.stringify([id, model]);
export const externalKey = (server: string, name: string, config?: string) => JSON.stringify([server, name, config]);
export function selectedModel(thread: Thread, current: Connection) {
  const model = thread.mode === 'plan' && thread.options?.plan || current.model;
  return { ...current, model, effort: thread.options?.effort?.[modelKey(current.id, model)], ...(thread.options?.webSearch ? { webSearch: true } : {}) };
}

export function optionsFor(input: unknown): Options {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const raw = input as Options;
  const model = (name?: string) => typeof name === 'string' && name.length <= 200 ? name.trim() || undefined : undefined;
  const map = <T extends string>(dict: Record<string,T> | undefined, values: readonly T[]) =>
    Object.fromEntries(Object.entries(dict ?? {}).filter(([key, value]) => key.length <= 512 && values.includes(value)).slice(0, 256));
  return { ...(validBudget(raw.budgetMinutes) ? { budgetMinutes: raw.budgetMinutes } : {}),
    plan: model(raw.plan), fallback: model(raw.fallback),
    output: raw.output === 'concise' || raw.output === 'detailed' ? raw.output : undefined,
    ...(raw.webSearch === true ? { webSearch: true } : {}),
    disabled: Array.isArray(raw.disabled) ? raw.disabled.filter(id => typeof id === 'string' && id.length <= 128).slice(0, 100) : [],
    trusted: typeof raw.trusted === 'string' && /^[a-f0-9]{64}$/.test(raw.trusted) ? raw.trusted : undefined,
    effort: map(raw.effort, efforts), policy: map(raw.policy, permissions) };
}

export function permissionFor(options: Options | undefined, tool: string, reads = false): Permission {
  const policy = options?.policy;
  if (policy && Object.hasOwn(policy, tool)) {
    if ((tool === 'browser_action' || tool === 'run_command') && policy[tool] === 'allow') return 'ask';
    return policy[tool];
  }
  // Delegated work sends task context to a provider, so it asks unless the owner allows it.
  // A visual only shows something in the chat, in a page that can't reach anything.
  return tool === 'use_skill' || tool === 'render_visualization' || (reads && ['list_files','read_file','search_files'].includes(tool)) ? 'allow' : 'ask';
}

export function forkChat(thread: Thread, id: string, now: number): Thread {
  if (thread.temporary || thread.mode !== 'chat') throw new Error('Choose a saved chat to fork.');
  const copy = structuredClone(thread);
  delete copy.forkOrigin;
  delete copy.resume;
  delete copy.queued;
  delete copy.phoneSync;
  // A file can remain visible without carrying the original chat's sharing decision.
  for (const message of [...copy.messages, ...Object.values(copy.nodes ?? {})]) {
    delete message.uploadReceipt;
    delete message.photoSources;
    delete message.firstPhoto;
  }
  return { ...copy, id, title: ('Fork of ' + thread.title).slice(0, 100), updated: now, archived: false, pinned: false };
}

/** Font choices. A missing field means the built-in default. */
export interface FontPrefs { ui?: string; code?: string; codeSize?: number }
export const interfaceFonts = ['Segoe UI', 'Segoe UI Variable', 'Calibri', 'Georgia', 'Verdana', 'Tahoma'] as const;
export const codeFonts = ['Cascadia Code', 'Cascadia Mono', 'Consolas', 'Courier New', 'Lucida Console'] as const;
export const codeSizes = [12, 13, 14, 15, 16] as const;
export const defaultUiStack = '"Schibsted Grotesk", "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
export const defaultCodeStack = '"Commit Mono", "Cascadia Code", "Cascadia Mono", Consolas, monospace';
export const fontNameLimit = 64;

/** A font family name Orbit will quote into CSS: letters, digits, single spaces and hyphens, at most 64 characters. */
export function sanitizeFontName(input: unknown): string | undefined {
  if (typeof input !== 'string' || input.length > 256) return undefined;
  const name = input.replace(/^ +| +$/g, '').replace(/ +/g, ' ');
  if (!name || name.length > fontNameLimit || !/^[A-Za-z0-9][A-Za-z0-9 -]*$/.test(name)) return undefined;
  return name;
}

/** The CSS font-family value for a chosen font, falling back to the default stack. */
export function fontStack(name: string | undefined, fallback: string): string {
  const safe = sanitizeFontName(name);
  return safe ? '"' + safe + '", ' + fallback : fallback;
}

/** CSS variables for the chosen fonts. Defaults are left out so the stylesheet values apply. */
export function fontVariables(prefs: FontPrefs | undefined): Record<string, string | undefined> {
  const fonts = fontsFor(prefs);
  return {
    '--ui-font': fonts.ui ? fontStack(fonts.ui, defaultUiStack) : undefined,
    '--code-font': fonts.code ? fontStack(fonts.code, defaultCodeStack) : undefined,
    '--code-size': fonts.codeSize ? fonts.codeSize + 'px' : undefined,
  };
}

/** Reads saved font choices. Anything missing or invalid becomes the default. */
export function fontsFor(input: unknown): FontPrefs {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const raw = input as Record<string, unknown>;
  const result: FontPrefs = {};
  const ui = sanitizeFontName(raw.ui);
  const code = sanitizeFontName(raw.code);
  if (ui) result.ui = ui;
  if (code) result.code = code;
  if (codeSizes.some(size => size === raw.codeSize)) result.codeSize = raw.codeSize as number;
  return result;
}
