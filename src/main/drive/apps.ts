import { appKey as key, appList } from '../../app-list';
import type { DriveApps } from '../../drive-types';

export { appList };

// Apps Drive never reads or drives, whatever the lists in Settings say: shells, system tools,
// sign-in and permission prompts, password managers, remote sessions and Pagoda itself.
// Screen.cs refuses the same executables before it reads a single control.
export const neverDriven = ['cmd', 'powershell', 'pwsh', 'windowsterminal', 'wt', 'openconsole', 'conhost',
  'regedit', 'mmc', 'taskmgr', 'consent', 'logonui', 'lockapp', 'credentialuibroker', 'sechealthui',
  'securityhealthhost', 'useraccountcontrolsettings', 'keepass', 'keepassxc', '1password', 'bitwarden', 'dashlane',
  'lastpass', 'enpass', 'mstsc', 'msrdc', 'pagoda', 'orbit', 'orbitdrive', 'orbitsnip', 'electron'] as const;

export function driveApps(value: unknown): DriveApps {
  const record = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return { only: appList(record.only), never: appList(record.never) };
}

/** The app a request such as "open Calculator" names, if the owner put that very name on the "only" list. Nothing else can be opened. */
export function appToOpen(goal: string, policy: DriveApps) {
  const wanted = /^(?:open|launch|start) (.+?)[.!]*$/i.exec(goal.trim())?.[1];
  const entry = wanted && policy.only.find(item => key(item) === key(wanted));
  return entry && appAllowed({ app: entry, exe: entry }, policy) ? entry : undefined;
}

/**
 * Whether Drive may work in this app. The app is matched by its display name or its executable,
 * without .exe and ignoring case. An empty "only" list means any app that is not refused.
 */
export function appAllowed(app: { app: string; exe: string }, policy: DriveApps) {
  const names = new Set([key(app.app), key(app.exe)]);
  const listed = (list: readonly string[]) => list.some(entry => names.has(key(entry)));
  if ((neverDriven as readonly string[]).some(entry => names.has(entry))) return false;
  if (listed(policy.never)) return false;
  return !policy.only.length || listed(policy.only);
}
