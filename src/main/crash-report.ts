import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const maxReport = 4000;
const maxCauses = 3;
/** Windows opens addresses of at most 2,081 characters. */
export const maxAddress = 2000;
const title = 'Pagoda Desktop closed or stopped unexpectedly';

const plain = (value: unknown, pattern: RegExp, otherwise: string) => typeof value === 'string' && pattern.test(value) ? value : otherwise;

/** Function, file name and line only. A full path would hold the Windows user name. */
function frames(error: Error): string[] {
  const stack = typeof error.stack === 'string' ? error.stack : '';
  const message = String(error.message);
  // The stack starts with the message, which can quote a chat and can even look like a frame. Without a clear end, drop it all.
  const start = message ? stack.indexOf(message) : 0;
  if (start < 0) return [];
  return stack.slice(start + message.length).split('\n').flatMap(line => {
    const match = /^\s+at (?:(.+?) \()?(.+?):(\d+):\d+\)?$/.exec(line);
    if (!match) return [];
    const file = plain(match[2].split(/[\\/]/).pop(), /^[\w.-]{1,60}$/, 'unknown');
    return ['  at ' + plain(match[1], /^[\w$.<>[\] ]{1,80}$/, 'anonymous') + ' (' + file + ':' + match[3] + ')'];
  });
}

/**
 * What went wrong and where in the code. An error's own message is left out, because it can quote a chat, a key, a
 * path or an address.
 */
export function describeCrash(versions: string, event: string, error?: unknown): string {
  const lines = [versions, '', event];
  const seen = new Set<unknown>();
  for (let current = error; current instanceof Error && !seen.has(current) && seen.size < maxCauses; current = current.cause) {
    const code = plain((current as { code?: unknown }).code, /^[A-Z][A-Z0-9_]{1,40}$/, '');
    lines.push((seen.size ? 'Caused by ' : '') + plain(current.name, /^[A-Za-z]{1,60}$/, 'Error') + (code && ' ' + code));
    lines.push(...frames(current).slice(0, seen.size ? 8 : 20));
    seen.add(current);
  }
  return lines.join('\n').slice(0, maxReport);
}

/** The whole report when it fits in an address, otherwise its first lines. */
function fitted(report: string, address: (text: string) => string) {
  const lines = report.split('\n');
  let result = address(report);
  while (result.length > maxAddress && lines.length > 1) {
    lines.pop();
    result = address(lines.join('\n') + '\n(cut short)');
  }
  return result.length <= maxAddress ? result : address('(cut short)');
}

export const crashIssueAddress = (report: string) => fitted(report, text => 'https://github.com/orcaonmars/orbit-desktop/issues/new?title='
  + encodeURIComponent(title) + '&body=' + encodeURIComponent('**What were you doing?** (This issue is public.)\n\n\n**Report**\n```\n' + text + '\n```'));

export const crashMailAddress = (report: string) => fitted(report, text => 'mailto:orcaonmars@gmail.com?subject='
  + encodeURIComponent(title) + '&body=' + encodeURIComponent('What were you doing?\n\n\nReport\n' + text));

/** One report, kept on this PC until the owner sends or drops it. Pagoda never uploads it. */
export class CrashReports {
  constructor(private readonly path: string, private readonly versions: string) {}

  get pending(): string | undefined {
    try {
      if (statSync(this.path).size > maxReport * 4) return undefined;
      return readFileSync(this.path, 'utf8').trim() || undefined;
    } catch { return undefined; }
  }

  record(event: string, error?: unknown): void {
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      writeFileSync(this.path, describeCrash(this.versions, event, error));
    } catch { /* A report that can't be saved must not hide the crash itself. */ }
  }

  clear(): void {
    try { rmSync(this.path, { force: true }); } catch { /* Offered again next time. */ }
  }

  /** For Copy diagnostics. The log holds only times and fixed event names. */
  diagnostics(events: string[]): string {
    const report = this.pending;
    return [this.versions, '', 'Recent events', ...events, ...(report ? ['', 'Last crash report', report] : [])].join('\n');
  }
}

/** Memory dumps written by crashReporter. They can hold private text, so none is kept longer than its report. */
export function takeDumps(folder: string): number {
  let found = 0;
  for (const name of ['reports', 'new', 'pending', 'completed']) {
    let files: string[];
    try { files = readdirSync(join(folder, name)); } catch { continue; }
    for (const file of files) {
      if (!/\.(?:dmp|meta)$/i.test(file)) continue;
      if (/\.dmp$/i.test(file)) found++;
      try { rmSync(join(folder, name, file), { force: true }); } catch { /* Tried again at the next start. */ }
    }
  }
  return found;
}
