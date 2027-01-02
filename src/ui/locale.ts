import type { ChatExportFailure, Connection, HistoryImportFailure, LibraryFileImportFailure, LibraryImportFailure, SetupFailure } from '../shared';
import type * as en from './locales/en';
export type Language = 'en' | 'zh-CN';
export type LanguageChoice = 'system' | Language;

export function matchLanguage(choice: LanguageChoice, systemLanguage: string | undefined): Language {
  if (choice !== 'system') return choice;
  if (!systemLanguage) return 'en';
  try {
    const locale = new Intl.Locale(systemLanguage);
    if (locale.language === 'zh' && locale.maximize().script === 'Hans') return 'zh-CN';
  } catch { /* A missing or invalid renderer locale falls back to English. */ }
  return 'en';
}

export type English = (typeof en)[keyof typeof en];
type ChineseModule = typeof import('./locales/zh-CN');
const key = 'orbit.interface-language.v1';
const listeners = new Set<() => void>();
let chinese: ChineseModule | undefined;
let loading: Promise<ChineseModule> | undefined;
let version = 0;
let request = 0;

export function asChoice(value: unknown): LanguageChoice {
  return value === 'zh-CN' || value === 'en' ? value : 'system';
}


function readChoice(): LanguageChoice {
  try { return asChoice(localStorage.getItem(key)); } catch { return 'system'; }
}

// Electron exposes its locale to the renderer. There is no IPC, native bridge or new permission.
function rendererLanguage(): string | undefined {
  return typeof navigator === 'undefined' ? undefined : navigator.language;
}

let choice = readChoice();
let language: Language = 'en';
export const languageChoice = () => choice;
export const interfaceLanguage = () => language;
/** English dates read the way this PC's own English does. Another system language would mix two languages in one line. */
export const dateLocale = () => {
  if (language === 'zh-CN') return 'zh-CN';
  const system = rendererLanguage();
  return system && /^en(?:-[a-z0-9]+)*$/i.test(system) ? system : 'en-US';
};
/** How a list of things reads in a sentence. The texts of the app leave out the comma before "and", whatever the dates look like. */
export const listLocale = () => language === 'zh-CN' ? 'zh-CN' : 'en-GB';
/** "09:05" on a 24-hour clock and "9:05 AM" on a 12-hour one. */
export function clockTime(date: Date): string {
  const hour12 = new Intl.DateTimeFormat(dateLocale(), { hour: 'numeric' }).resolvedOptions().hour12;
  return date.toLocaleTimeString(dateLocale(), { hour: hour12 ? 'numeric' : '2-digit', minute: '2-digit' });
}
export const localeVersion = () => version;
export function subscribeLocale(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

async function resolveLanguage(): Promise<void> {
  const token = ++request;
  const target = matchLanguage(choice, rendererLanguage());
  if (target === 'zh-CN' && !chinese) {
    loading ??= import('./locales/zh-CN').catch(error => { loading = undefined; throw error; });
    chinese = await loading;
  }
  if (token !== request) return;
  language = target;
  if (typeof document !== 'undefined') document.documentElement.lang = target;
  // Native menus and dialogs follow the same language. Older or test bridges may not offer it.
  if (typeof window !== 'undefined') void window.orbit?.setInterfaceLanguage?.(target, choice)?.catch(() => {});
  version++;
  listeners.forEach(listener => listener());
}

export async function chooseLanguage(next: LanguageChoice): Promise<void> {
  // Write only a fixed enum; conversation content never enters the preference or catalog.
  localStorage.setItem(key, asChoice(next));
  choice = asChoice(next);
  await resolveLanguage();
}

export async function startLocale(): Promise<void> {
  window.addEventListener('storage', event => {
    if (event.key !== key && event.key !== null) return;
    choice = readChoice();
    void resolveLanguage().catch(() => {});
  });
  window.orbit?.onChooseLanguage?.(next => { void chooseLanguage(next).catch(() => {}); });
  window.addEventListener('languagechange', () => { void resolveLanguage().catch(() => {}); });
  await resolveLanguage();
}

export function interpolate(pattern: string, args: readonly unknown[]): string {
  return pattern.replace(/\{(\d+)\}/g, (placeholder, index: string) => {
    if (!(Number(index) in args)) return placeholder;
    const value = args[Number(index)];
    return value == null || typeof value === 'boolean' ? '' : String(value);
  });
}

/** Call with catalog constants only, never arbitrary text from conversations, files or a provider. */
export function message(english: English, ...args: readonly unknown[]): string {
  return interpolate(language === 'zh-CN' ? chinese?.default[english] ?? english : english, args);
}

/** A chat or task without a name of its own is saved under its English one. */
export function chatTitle(title: string): string {
  return title === 'New chat' || title === 'New task' ? message(title) : title;
}

/** Match only our completed error templates; unknown provider diagnostics stay verbatim. */
export function translatedIssue(original: string, provider = 'the model server'): string {
  return language === 'zh-CN' ? chinese?.localizeIssue(original, provider, interpolate) ?? original : original;
}

/** A failed setup step, model test or phone setting. What a model server said itself stays as it is. */
export function translatedSetupIssue({ error, errorKey, errorArgs }: Omit<SetupFailure, 'ok'>, provider?: string): string {
  const chosen = language === 'zh-CN' && errorKey ? chinese?.localizeSetupIssue(errorKey) : undefined;
  return chosen ? interpolate(chosen, errorArgs ?? []) : translatedIssue(error, provider);
}

/** Only this picker receives history import keys. Keep older or unknown replies readable verbatim. */
export function translatedHistoryIssue({ error, errorKey }: HistoryImportFailure): string {
  return language === 'zh-CN' && errorKey ? chinese?.localizeHistoryIssue(errorKey) ?? error : error;
}

/** Only the Save chat action receives these keys. Older and unknown errors keep their original copy. */
export function translatedChatExportIssue({ error, errorKey }: ChatExportFailure): string {
  return language === 'zh-CN' && errorKey ? chinese?.localizeChatExportIssue(errorKey) ?? error : error;
}

/** Only Library import-code replies carry these keys; other alerts keep their original wording. */
export function translatedLibraryImportIssue({ error, errorKey }: LibraryImportFailure): string {
  return language === 'zh-CN' && errorKey ? chinese?.localizeLibraryImportIssue(errorKey) ?? error : error;
}

export function translatedLibraryFileImportIssue({ error, errorKey }: LibraryFileImportFailure): string {
  return language === 'zh-CN' && errorKey ? chinese?.localizeLibraryFileImportIssue(errorKey) ?? error : error;
}

/** Only the rewind sentences written by ../rewind are translated. */
export function translatedRewind(original: string): string {
  return language === 'zh-CN' ? chinese?.localizeRewind(original) ?? original : original;
}

export function translatedWatch(original: string): string {
  return language === 'zh-CN' ? chinese?.localizeWatch(original, interpolate) ?? original : original;
}

export function translatedCommandDescription(original: string): string {
  return language === 'zh-CN' ? chinese?.localizeCommandDescription(original) ?? original : original;
}

export function localizedUploadReview<T extends { note: string; confirmation?: string }>(
  review: T | undefined, count: number, connection?: Connection,
): T | undefined {
  if (!review || language !== 'zh-CN' || !chinese) return review;
  return { ...review, note: chinese.localizeUploadNote(review, count, connection, interpolate) };
}
