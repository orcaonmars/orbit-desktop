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

type English = (typeof en)[keyof typeof en];
type Catalog = Record<English, string>;
const key = 'orbit.interface-language.v1';
const listeners = new Set<() => void>();
let chinese: Catalog | undefined;
let loading: Promise<Catalog> | undefined;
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
export const dateLocale = () => language === 'zh-CN' ? 'zh-CN' : 'en-GB';
export const localeVersion = () => version;
export function subscribeLocale(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

async function resolveLanguage(): Promise<void> {
  const token = ++request;
  const target = matchLanguage(choice, rendererLanguage());
  if (target === 'zh-CN' && !chinese) {
    loading ??= import('./locales/zh-CN').then(module => module.default).catch(error => { loading = undefined; throw error; });
    chinese = await loading;
  }
  if (token !== request) return;
  language = target;
  if (typeof document !== 'undefined') document.documentElement.lang = target;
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
  return interpolate(language === 'zh-CN' ? chinese?.[english] ?? english : english, args);
}
