/**
 * Splits a PowerShell, cmd or POSIX command line into the programs it would start. It never runs or expands
 * anything. A part whose value is only known when the command runs carries `unknown` in its text.
 */
export type Dialect = 'ps' | 'cmd' | 'sh';
export interface Word { text: string; quoted: boolean }
export interface Stage {
  words: Word[];
  /** PowerShell's `&`, which runs a string or variable as a program. */
  call: boolean;
  /** The stage whose output is piped into this one. */
  from?: Stage;
  /** Text given to the program with a here-document or here-string. */
  stdin?: string;
  /** Method calls such as `[IO.Directory]::Delete(...)`: the name and the raw arguments. */
  methods: { name: string; args: string }[];
  /** Files named by a redirection. `out` means the command writes the file. */
  files: { text: string; out: boolean }[];
  /** What stands inside it: brackets, substitutions and script blocks. */
  parts: Stage[];
  /** The stage it stands inside. */
  within?: Stage;
}

export const unknown = '\uE000';

const blockWords = new Set(['if', 'elseif', 'else', 'while', 'foreach', 'for', 'do', 'try', 'catch', 'finally', 'switch', 'function', 'filter', 'begin', 'process', 'end']);

/** `broken` is called when a quote or bracket never closes, so what follows may be read wrongly. */
export function readStages(input: string, dialect: Dialect, broken: () => void = () => {}): Stage[] {
  let source = input.replaceAll(unknown, '').replace(/\r\n?/g, '\n');
  // PowerShell reads typographic quotes and dashes like the plain ones.
  if (dialect === 'ps') source = source.replace(/[\u2018-\u201b]/g, "'").replace(/[\u201c-\u201e]/g, '"').replace(/[\u2013-\u2015]/g, '-');
  const stages: Stage[] = [];
  const at = (pattern: RegExp) => { pattern.lastIndex = i; return pattern.exec(source); };
  let i = 0;

  /** A variable or substitution at `i`. Moves past it and returns its text, or nothing when `$` is an ordinary character. */
  function expansion(): string | undefined {
    if (dialect === 'cmd') {
      const found = at(/%[^%\s"]+%|%%?~?[a-z0-9*]+|![^!\s"]+!/iy);
      if (!found) return;
      i += found[0].length;
      return unknown + found[0];
    }
    if (source.startsWith('$(', i)) { i += 2; block(')'); return unknown; }
    if (dialect === 'sh' && source.startsWith('$\'', i)) {
      const end = source.indexOf("'", i + 2);
      const text = source.slice(i + 2, end < 0 ? undefined : end);
      i = end < 0 ? source.length : end + 1;
      return text.includes('\\') ? unknown : text;
    }
    const found = at(dialect === 'ps' ? /\$(?:\{[^}]*\}|(?:\w+:)?\w+|[$?^])/iy : /\$(?:\{[^}]*\}|\w+|[$?!@*#-])/y);
    if (!found) return;
    i += found[0].length;
    if (/^\$(?:true|false|null)$/i.test(found[0])) return found[0];
    return /^\$\{?pwd\}?$/i.test(found[0]) ? '.' : unknown + found[0];
  }

  /** PowerShell writes a line break as `n. */
  const escaped = (letter: string) => dialect !== 'ps' ? letter : letter === 'n' || letter === 'r' ? '\n' : letter === 't' ? '\t' : letter === 'u' && source[i + 2] === '{' ? unknown : letter;

  function doubleQuoted(): string {
    let text = '';
    i++;
    while (i < source.length) {
      const c = source[i];
      if (c === '"') {
        if (dialect !== 'sh' && source[i + 1] === '"') { text += '"'; i += 2; continue; }
        i++;
        return text;
      }
      if (dialect === 'ps' && c === '`' || dialect === 'sh' && c === '\\' && /["\\$`\n]/.test(source[i + 1] ?? '')) {
        if (source[i + 1] !== '\n') text += escaped(source[i + 1] ?? '');
        i += 2;
        continue;
      }
      if (dialect === 'sh' && c === '`') { i++; block('`'); text += unknown; continue; }
      if (c === (dialect === 'cmd' ? '%' : '$')) {
        const value = expansion();
        if (value !== undefined) { text += value; continue; }
      }
      text += c;
      i++;
    }
    broken();
    return text;
  }

  function singleQuoted(): string {
    let text = '';
    i++;
    while (i < source.length) {
      if (source[i] === "'") {
        if (dialect === 'ps' && source[i + 1] === "'") { text += "'"; i += 2; continue; }
        i++;
        return text;
      }
      text += source[i++];
    }
    broken();
    return text;
  }

  /** Reads commands up to `end`, or to the end of the source. */
  function block(end: string) {
    const fresh = (): Stage => ({ words: [], call: false, methods: [], files: [], parts: [] });
    let first = stages.length;
    let stage = fresh();
    let text = '', has = false, quoted = false;
    let target: '' | 'in' | 'out' | 'text' = '';
    const heredocs: { stage: Stage; name: string; tabs: boolean }[] = [];
    const word = () => {
      if (!has) return;
      if (target === 'text') stage.stdin = text;
      else if (target) stage.files.push({ text, out: target === 'out' });
      else stage.words.push({ text, quoted });
      target = ''; text = ''; has = quoted = false;
    };
    const finish = (pipe = false) => {
      word();
      target = '';
      const done = stage;
      done.parts = stages.slice(first);
      for (const part of done.parts) part.within ??= done;
      if (done.words.length || done.stdin !== undefined || done.call || done.files.length) stages.push(done);
      first = stages.length;
      stage = fresh();
      if (pipe) stage.from = done;
    };
    const add = (value: string) => { text += value; has = true; };
    while (i < source.length) {
      const c = source[i];
      if (end && c === end) { i++; finish(); return; }
      if (c === '\n') {
        i++;
        finish();
        for (const doc of heredocs.splice(0)) {
          const lines: string[] = [];
          while (i < source.length) {
            const stop = source.indexOf('\n', i);
            const line = source.slice(i, stop < 0 ? undefined : stop);
            i = stop < 0 ? source.length : stop + 1;
            if ((doc.tabs ? line.replace(/^\t+/, '') : line) === doc.name) break;
            lines.push(line);
          }
          doc.stage.stdin = lines.join('\n');
        }
        continue;
      }
      if (/\s/.test(c) || dialect !== 'sh' && c === ',' || dialect === 'cmd' && c === ';') { word(); i++; continue; }
      if (dialect === 'ps' && c === '`' || dialect === 'sh' && c === '\\' || dialect === 'cmd' && c === '^') {
        if (source[i + 1] !== '\n') add(escaped(source[i + 1] ?? ''));
        i += 2;
        continue;
      }
      if (dialect === 'ps' && !has && c === '@' && /['"]/.test(source[i + 1] ?? '') && /^[ \t]*\n/.test(source.slice(i + 2, i + 40))) {
        const mark = source[i + 1];
        const start = source.indexOf('\n', i) + 1;
        const stop = source.indexOf('\n' + mark + '@', start - 1);
        quoted = true;
        add(source.slice(start, stop < 0 ? undefined : Math.max(start, stop)));
        i = stop < 0 ? source.length : stop + 3;
        continue;
      }
      if (c === '"' || c === "'" && dialect !== 'cmd') {
        if (!has) quoted = true;
        add(c === '"' ? doubleQuoted() : singleQuoted());
        continue;
      }
      if (dialect === 'ps' && source.startsWith('<#', i)) { const stop = source.indexOf('#>', i); i = stop < 0 ? source.length : stop + 2; continue; }
      if (c === '#' && !has && dialect !== 'cmd') { const stop = source.indexOf('\n', i); i = stop < 0 ? source.length : stop; continue; }
      if (dialect === 'sh' && (source.startsWith('<(', i) || source.startsWith('>(', i))) { i += 2; block(')'); add(unknown); continue; }
      const redirect = /[<>]/.test(c) || !has && /[\d*&]/.test(c) ? at(/(?:\d|\*|&)?(?:>>?\|?|<<<|<<-?|<)(?:&(?:\d|-))?/y) : null;
      if (redirect && !(c === '&' && dialect !== 'sh')) {
        word();
        i += redirect[0].length;
        if (dialect === 'sh' && /^<<-?$/.test(redirect[0])) {
          const name = at(/[ \t]*(['"]?)([\w.-]+)\1/y);
          if (name) { i += name[0].length; heredocs.push({ stage, name: name[2], tabs: redirect[0].endsWith('-') }); }
        } else if (redirect[0] === '<<<') target = 'text';
        else if (!/&(?:\d|-)$/.test(redirect[0])) target = redirect[0].includes('>') ? 'out' : 'in';
        continue;
      }
      if (c === ';' || c === '|' || c === '&') {
        const twice = source[i + 1] === c;
        // A leading `&` in PowerShell calls what follows. Anywhere else it separates commands.
        if (dialect === 'ps' && c === '&' && !twice && !has && !stage.words.length) { stage.call = true; i++; continue; }
        const pipe = c === '|' && !twice;
        i += twice ? 2 : 1;
        if (pipe && dialect === 'sh' && source[i] === '&') i++;
        finish(pipe);
        if (pipe && source[i] === '\n') i++;
        continue;
      }
      if (c === '(' || dialect === 'ps' && c === '@' && !has && /[({]/.test(source[i + 1] ?? '')) {
        if (dialect === 'cmd') {
          const last = stage.words.at(-1)?.text.toLowerCase();
          if (has || stage.words.length && last !== 'do' && last !== 'else' && last !== 'in' && !/^(?:if|for)$/i.test(stage.words[0].text)) { add(c); i++; continue; }
          i++;
          block(')');
          continue;
        }
        // PowerShell reads `iex(...)` as a command and its argument, not as a method.
        if (dialect === 'ps' && has && !stage.words.length && !quoted && /^[\w-]+$/.test(text)) word();
        const name = has ? text : '';
        if (c === '@') i++;
        const start = ++i;
        block(source[start - 1] === '{' ? '}' : ')');
        if (name) stage.methods.push({ name, args: source.slice(start, Math.max(start, i - 1)) });
        if (dialect === 'ps' || stage.words.length || has) add(unknown);
        continue;
      }
      if (dialect === 'ps' && !has && source.startsWith('{}', i)) { add('{}'); i += 2; continue; }
      if (c === '{' && dialect === 'ps') {
        word();
        i++;
        block('}');
        if (!stage.words.length || blockWords.has(stage.words[0].text.toLowerCase())) finish();
        continue;
      }
      if (c === ')' || c === '}' && dialect === 'ps') { i++; finish(); continue; }
      if (dialect === 'sh' && !has && /[{}]/.test(c) && /^(?:[\s;]|$)/.test(source.slice(i + 1, i + 2))) { i++; finish(); continue; }
      if (dialect === 'sh' && c === '`') { i++; if (end === '`') { finish(); return; } block('`'); add(unknown); continue; }
      if (dialect === 'ps' && c === '@' && !has && /\w/.test(source[i + 1] ?? '')) { add(unknown); i++; continue; }
      if (c === (dialect === 'cmd' ? '%' : '$') || dialect === 'cmd' && c === '!') {
        const value = expansion();
        if (value !== undefined) { add(value); continue; }
      }
      add(c);
      i++;
    }
    if (end) broken();
    finish();
  }
  while (i < source.length) block('');
  return stages;
}
