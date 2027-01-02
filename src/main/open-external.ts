import { shell } from 'electron';
import { crashMailAddress } from './crash-report';

/** An address Pagoda may hand to the default browser: http or https, with no user name or password in it. */
export function webAddress(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 8192) return undefined;
  let url: URL;
  try { url = new URL(value); } catch { return undefined; }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname || url.username || url.password) return undefined;
  return url.href;
}

/** Links written by a model must also be confirmed by the owner first. See the openLink handler. */
export async function openWebPage(value: unknown): Promise<void> {
  const address = webAddress(value);
  if (!address) throw new Error('Only web links can be opened.');
  await shell.openExternal(address);
}

/** Accept report text only. Pagoda sets the recipient and subject, and the owner reviews the draft. */
export async function openCrashMail(report: string): Promise<void> {
  await shell.openExternal(crashMailAddress(report));
}

/** Where Pagoda's privacy page lives. Fixed here, so no page, model or phone can choose it. */
export const privacyPage = 'https://github.com/orcaonmars/orbit-desktop/blob/main/PRIVACY.md';

export async function openPrivacyPage(): Promise<void> {
  await openWebPage(privacyPage);
}

/** Pagoda's own downloads. Fixed here like the privacy page. */
export const releasesPage = 'https://github.com/orcaonmars/orbit-desktop/releases/latest';

export async function openReleasesPage(): Promise<void> {
  await openWebPage(releasesPage);
}

/** An address that is not a web page. It takes no argument, so no page, model or phone can choose it. */
export async function openMicrophoneSettings(): Promise<void> {
  await shell.openExternal('ms-settings:privacy-microphone');
}
