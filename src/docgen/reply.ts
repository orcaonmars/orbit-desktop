/** A reply split into ordinary text and the documents a model wrote between pdf tags. Orbit for Android reads the same tags. */
export type ReplyPart =
  | { kind: 'text'; text: string }
  /** complete is false until the closing tag arrives, also in a reply that was cut off. */
  | { kind: 'document'; title: string; text: string; complete: boolean };

const openTag = /<pdf(?:\s+title\s*=\s*["“'](.{0,160}?)["”'])?\s*>/gi;
const closeTag = /<\/pdf\s*>/gi;
interface Tag { start: number; end: number; title?: string; open: boolean }

/** Fenced blocks and inline code, where a tag is only an example. */
function codeRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  let fence: { mark: string; start: number } | undefined, clear = 0;
  const inline = (from: number, to: number) => {
    const runs = [...text.slice(from, to).matchAll(/`+/g)].map(run => ({ at: from + run.index, size: run[0].length }));
    // For each run, the next one of the same length. Read backwards, so a reply full of backticks stays quick.
    const next: number[] = [], last = new Map<number, number>();
    for (let i = runs.length - 1; i >= 0; i--) { next[i] = last.get(runs[i].size) ?? -1; last.set(runs[i].size, i); }
    for (let i = 0; i < runs.length; i++) {
      if (next[i] < 0 || escaped(text, runs[i].at)) continue;
      const end = runs[next[i]];
      ranges.push([runs[i].at, end.at + end.size]);
      i = next[i];
    }
  };
  for (const line of text.matchAll(/^[ \t]{0,3}(`{3,}|~{3,})([^\r\n]*)/gm)) {
    const [whole, mark, rest] = line;
    if (!fence) {
      if (mark[0] === '`' && rest.includes('`')) continue;
      inline(clear, line.index);
      fence = { mark, start: line.index };
    } else if (mark[0] === fence.mark[0] && mark.length >= fence.mark.length && !rest.trim()) {
      clear = line.index + whole.length;
      ranges.push([fence.start, clear]);
      fence = undefined;
    }
  }
  if (fence) ranges.push([fence.start, text.length]); else inline(clear, text.length);
  return ranges.sort((a, b) => a[0] - b[0]);
}

function escaped(text: string, at: number): boolean {
  let slashes = 0;
  while (text[at - 1 - slashes] === '\\') slashes++;
  return slashes % 2 === 1;
}

function tagsIn(text: string): Tag[] {
  const opens = [...text.matchAll(openTag)];
  if (!opens.length) return [];
  const all: Tag[] = [...opens.map(tag => ({ start: tag.index, end: tag.index + tag[0].length, title: tag[1], open: true })),
    ...Array.from(text.matchAll(closeTag), tag => ({ start: tag.index, end: tag.index + tag[0].length, open: false }))]
    .sort((a, b) => a.start - b.start);
  const code = codeRanges(text);
  let index = 0;
  return all.filter(tag => {
    while (index < code.length && code[index][1] <= tag.start) index++;
    return !escaped(text, tag.start) && !(code[index]?.[0] <= tag.start);
  });
}

/** A whole document inside one code fence would print as code, so a lone outer fence goes. */
function unwrapped(text: string): string {
  const inner = /^\s*```[a-z]*[ \t]*\n([^]*)\n\s*```\s*$/i.exec(text)?.[1];
  return inner !== undefined && !/^\s*`{3,}\s*$/m.test(inner) ? inner : text;
}

export function replyParts(text: string): ReplyPart[] {
  const tags = tagsIn(text);
  if (!tags.some(tag => tag.open)) return [{ kind: 'text', text }];
  const parts: ReplyPart[] = [];
  const add = (value: string) => { if (value.trim()) parts.push({ kind: 'text', text: value.trim() }); };
  let done = 0;
  for (let i = 0; i < tags.length; i++) {
    if (!tags[i].open) continue;
    const open = tags[i];
    add(text.slice(done, open.start));
    while (tags[i]?.open) i++;
    const close: Tag | undefined = tags[i];
    const body = unwrapped(text.slice(open.end, close?.start)).trim();
    parts.push({ kind: 'document', title: open.title?.trim() || titleOf(body), text: body, complete: Boolean(close) });
    if (!close) return parts;
    done = close.end;
  }
  add(text.slice(done));
  return parts;
}

/** The reply without its document tags, for places that show or save plain Markdown. */
export const withoutTags = (text: string) => replyParts(text).map(part => part.text).join('\n\n');

/** The first heading, or else the first line, at most 60 characters. */
export function titleOf(markdown: string): string {
  const lines = markdown.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('```'));
  const line = (lines.find(item => /^#{1,6}\s/.test(item)) ?? lines[0] ?? '')
    .replace(/^(?:#{1,6}\s+|>\s?|[-*+]\s+|\d{1,3}[.)]\s+)/, '').replace(/[*_`~]|\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
  const whole = Array.from(line);
  return whole.length > 60 ? whole.slice(0, 59).join('').trimEnd() + '…' : line;
}
