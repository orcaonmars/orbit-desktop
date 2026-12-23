import { shell } from 'electron';

/** An address Orbit may hand to the default browser: http or https, with no user name or password in it. */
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

/** Opens a draft in the mail app. The owner still has to send it. */
export async function openCrashMail(address: string): Promise<void> {
  if (!address.startsWith('mailto:orcaonmars@gmail.com?')) throw new Error('Only a report to Orbit can be mailed.');
  await shell.openExternal(address);
}

/** An address that is not a web page. It takes no argument, so no page, model or phone can choose it. */
export async function openMicrophoneSettings(): Promise<void> {
  await shell.openExternal('ms-settings:privacy-microphone');
}
