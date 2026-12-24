/** Reads JSON a model wrote. It mends the slips models make most: a code fence, a trailing comma, a raw line break in a string and a missing end. */
export function readJson(text: string): unknown {
  const plain = text.replace(/^\s*```[a-z]*[ \t]*\r?\n/i, '').replace(/\r?\n[ \t]*```\s*$/, '').trim();
  try { return JSON.parse(plain); } catch (error) {
    try { return JSON.parse(mended(plain)); } catch { throw error; }
  }
}

function mended(text: string): string {
  let out = '', quoted = false;
  const open: string[] = [];
  const dropComma = () => { out = out.replace(/,\s*$/, ''); };
  for (let i = 0; i < text.length; i++) {
    const letter = text[i];
    if (quoted) {
      if (letter === '\\') { out += letter + (text[++i] ?? ''); continue; }
      if (letter === '"') quoted = false;
      out += letter === '\n' ? '\\n' : letter === '\t' ? '\\t' : letter < ' ' ? '' : letter;
      continue;
    }
    if (letter === '"') quoted = true;
    else if (letter === '{') open.push('}');
    else if (letter === '[') open.push(']');
    else if (letter === '}' || letter === ']') {
      dropComma();
      // A bracket that was left out just before this one.
      while (open.length && open[open.length - 1] !== letter && open.includes(letter)) out += open.pop();
      if (open[open.length - 1] !== letter) continue;
      open.pop();
    }
    out += letter;
  }
  if (quoted) out += '"';
  dropComma();
  return out + open.reverse().join('');
}
