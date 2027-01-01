import type { DriveApps } from '../../drive-types';
import { nativeText } from '../native-text';
import { appAllowed, appToOpen, neverDriven } from './apps';

/** Something a request starts with opening. Only the owner's own words in Settings get here, never a model, a task or the screen. */
export type Opening = { name: string; rest: string } & (
  | { what: 'app'; /** On the "Only these apps" list. */ listed?: true; /** Said to be an app, so it can't be something in the window. */ named?: true }
  | { what: 'folder'; folder: DriveFolder }
  | { what: 'link'; address: string });

const folders = { downloads: 'Downloads', documents: 'Documents', desktop: 'Desktop', pictures: 'Pictures', music: 'Music', videos: 'Videos' } as const;
export type DriveFolder = keyof typeof folders;

const browsers = ['chrome', 'msedge', 'firefox', 'brave', 'vivaldi', 'opera', 'arc', 'zen', 'librewolf', 'waterfox', 'chromium'];
// Names of Windows apps that are also buttons in many programs. "Open the app Settings" still means the app.
const buttons = new Set(['settings', 'calendar', 'mail', 'photos', 'people', 'help', 'phone', 'file', 'home', 'search', 'history']);
const sites = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|org|net|edu|gov|io|dev|app|ai|co|info|tv|me|uk|de|fr|cn|ca|au|eu)(?:\/\S*)?$/i;
const appName = /^[\p{L}\p{N} _.()&+-]{1,60}$/u;
const stem = (value: string) => value.trim().toLowerCase().replace(/\.exe$/, '');

/** "Open Notepad, then type …" as its first part and the rest. Each place where it could be cut: nowhere, then from the left. */
function cuts(text: string) {
  const list = [{ name: text, rest: '' }];
  for (const match of text.matchAll(/,? and then |,? then |,? and |, /gi))
    list.push({ name: text.slice(0, match.index), rest: text.slice(match.index + match[0].length) });
  return list.map(({ name, rest }) => ({ name: name.trim(), rest: rest.trim() }));
}

/** The address as a browser would open it, or undefined for anything but a plain web page. */
function webPage(value: string) {
  let url: URL;
  try { url = new URL(/^https?:/i.test(value) ? value : 'https://' + value); } catch { return undefined; }
  return value.length <= 1000 && /^https?:$/.test(url.protocol) && url.hostname && !url.username && !url.password ? url : undefined;
}

/** The web page a request starts with. Read before the request is checked, because an address has characters no other request may have. */
export function linkToOpen(goal: string): Opening & { what: 'link' } | undefined {
  const match = /^(?:open|visit|go to)\s+(\S+)(.*)$/i.exec(goal.trim());
  if (!match) return undefined;
  const word = match[1].replace(/[.,!]+$/, '');
  if (!/^https?:/i.test(word) && !sites.test(word)) return undefined;
  const url = webPage(word);
  if (!url) throw new Error(nativeText('Drive can only open a plain web address, without a user name or password in it.'));
  const rest = match[2].trim() ? /^,?\s*(?:and then|then|and)\s+(.+)$/i.exec(match[2].trim())?.[1] ?? (/,$/.test(match[1]) ? match[2].trim() : undefined) : '';
  return rest === undefined ? undefined : { what: 'link', name: url.hostname, address: url.href, rest };
}

/** What else a request may start with opening, what is certain first. Of the others, the first app that Windows knows counts. */
export function placesToOpen(goal: string, policy: DriveApps): Opening[] {
  const match = /^(open|launch|start|go to) (.+?)[.!]*$/i.exec(goal.trim());
  if (!match) return [];
  const [, verb, text] = match;
  const list: Opening[] = [];
  for (const { name, rest } of cuts(text)) {
    if (!name) continue;
    const place = /^(?:the |my )?(?:folder )?([a-z]+)( folder)?$/i.exec(name);
    const id = place?.[1].toLowerCase() as DriveFolder;
    // "Open Pictures" alone could be a tab or a button. "My pictures" or "the Pictures folder" can't.
    if (place && Object.hasOwn(folders, id)) {
      const clear = id === 'downloads' || place[2] || /^(?:the )?folder |^my /i.test(name);
      if (clear && appAllowed({ app: 'File Explorer', exe: 'explorer.exe' }, policy)) list.push({ what: 'folder', folder: id, name: folders[id], rest });
      continue;
    }
    if (/^go to$/i.test(verb)) continue;
    const listed = appToOpen('open ' + name, policy);
    if (listed) { list.push({ what: 'app', name: listed, rest, listed: true }); continue; }
    const plain = name.replace(/^the (?:app|program) |^the (?=.* (?:app|program)$)| (?:app|program)$/gi, '');
    const named = plain !== name || /^launch$/i.test(verb);
    if (!appName.test(plain) || (neverDriven as readonly string[]).includes(stem(plain)) || !appAllowed({ app: plain, exe: plain }, policy)) continue;
    // "Open the Home tab" and "start a new game" name something in the window.
    if (!named && (/^(?:the|a|an|my|this|that) | (?:button|link|tab|menu|item|folder|checkbox|option|file)$/i.test(plain) || buttons.has(stem(plain)))) continue;
    list.push({ what: 'app', name: plain, rest, ...(named && { named }) });
  }
  // Each name takes the helper a moment to look up.
  return [...list.filter(item => item.what !== 'app' || item.listed), ...list.filter(item => item.what === 'app' && !item.listed).slice(0, 4)];
}

/** Whether the window in front is the place that was opened. `before` is what was in front until then, `twice` whether it was seen there again. */
export function arrived(opening: Opening, found: { app: string; exe: string }, before: string | undefined, twice: boolean) {
  const program = stem(found.exe);
  if (opening.what === 'folder') return program === 'explorer';
  if (opening.what === 'link') return browsers.includes(program);
  const wanted = stem(opening.name), shown = stem(found.app);
  return wanted === shown || wanted === program || (shown.length > 2 && wanted.length > 2 && (wanted.includes(shown) || shown.includes(wanted)))
    // Word may call itself by another name. Something new that stays in front is it.
    || (twice && program !== before);
}

/** Opens a folder or a page the way Windows does. Both come from the fixed list and the address check above. */
export async function openPlace(opening: Opening & { what: 'folder' | 'link' }) {
  const { app, shell } = require('electron') as typeof import('electron');
  if (opening.what === 'link') await shell.openExternal(opening.address);
  else if (await shell.openPath(app.getPath(opening.folder))) throw new Error();
}
