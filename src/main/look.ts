import type { ToolStep } from '../shared';

/** What a model gets when it looks around in a folder. Whatever is left out is named, so it never takes a part for the whole. */
export type Found = { path: string; kind: 'file' | 'folder' };
export interface Folder {
  survey(path: string, max: number): Promise<{ items: Found[]; more: boolean }>;
  whole(path: string): Promise<string>;
  search(pattern: string, path: string): Promise<string>;
}

export const lookLimits = { listed: 200, lines: 200, mostLines: 2000, text: 58_000, hits: 100 } as const;

const bytewise = (a: Found, b: Found) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
const depth = (path: string) => path.split('/').length;
const parent = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
/** The entries nearest to the folder come first. Folders on the same level share the room, so a full one can't hide the others. */
export function nearest(found: readonly Found[], max: number): Found[] {
  const sorted = [...found].sort(bytewise);
  if (sorted.length <= max) return sorted;
  const before = new Map<string, number>();
  const place = new Map(sorted.map(item => {
    const folder = parent(item.path), at = before.get(folder) ?? 0;
    before.set(folder, at + 1);
    return [item, at] as const;
  }));
  return sorted.sort((a, b) => depth(a.path) - depth(b.path) || place.get(a)! - place.get(b)! || bytewise(a, b)).slice(0, max).sort(bytewise);
}

export function checkRange(start: number, end: number) {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end - start >= lookLimits.mostLines) throw new Error('Choose a valid range of up to 2,000 lines.');
}

/** Numbered lines, and a last line that says where to go on when the file is longer. */
export function pageOf(text: string, start = 1, end?: number) {
  const last = end ?? start + lookLimits.lines - 1;
  checkRange(start, last);
  const lines = text.split(/\r?\n/);
  let page = '', to = start - 1;
  while (to < Math.min(last, lines.length)) {
    const line = (page && '\n') + (to + 1) + ': ' + lines[to];
    if (page.length + line.length > lookLimits.text) {
      if (page) break;
      return line.slice(0, lookLimits.text) + `\n[Line ${to + 1} is longer than Pagoda can show. The rest of it is left out.]`;
    }
    page += line;
    to++;
  }
  if (!page) return `No lines in this range. The file has ${lines.length} lines.`;
  // The owner's own range is complete when it was shown in full.
  return to >= lines.length || end !== undefined && to === end ? page : `${page}\n[Lines ${start} to ${to} of ${lines.length}. Read on with start ${to + 1}.]`;
}

/** What a search passed over, or nothing when it saw everything. */
export function searchResult(hits: readonly string[], seen: { searched: number; unread: number; more: boolean }) {
  const notes = [
    hits.length >= lookLimits.hits && `Stopped at ${lookLimits.hits} matches. Use a narrower pattern or a subfolder.`,
    seen.unread > 0 && `${seen.unread} ${seen.unread === 1 ? 'file was' : 'files were'} too large to search.`,
    seen.more && `Only the first ${seen.searched} files were searched. Search a subfolder to see the others.`,
  ].filter(Boolean);
  return (hits.join('\n') || 'No matching lines.') + (notes.length ? '\n[' + notes.join(' ') + ']' : '');
}

export async function lookFor(folder: Folder, name: 'list_files' | 'read_file' | 'search_files', params: ToolStep['params']) {
  const path = String(params.path ?? '.');
  if (name === 'read_file') return pageOf(await folder.whole(path), params.start as number | undefined, params.end as number | undefined);
  if (name === 'search_files') return folder.search(String(params.pattern), path);
  const { items, more } = await folder.survey(path, lookLimits.listed);
  return (items.map(item => (item.kind === 'folder' ? 'folder ' : 'file   ') + item.path).join('\n') || 'No discoverable files.')
    + (more ? `\n[Only ${items.length} entries are shown, the nearest first. List a subfolder to see what is in it.]` : '');
}
