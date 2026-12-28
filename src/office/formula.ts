// Excel refuses a whole file over one formula it can't read, so every formula is read here first. Only functions on this
// list are kept: none of them can reach a network, another file or a program.

/** Name, fewest and most arguments. A star marks the ones a file must name with a prefix, or Excel shows #NAME?. */
const known = `ABS 1 1,ACOS 1 1,ADDRESS 2 5,AND 1 255,ASIN 1 1,ATAN 1 1,ATAN2 2 2,AVERAGE 1 255,AVERAGEA 1 255,AVERAGEIF 2 3,
AVERAGEIFS 3 255,CEILING 2 2,CHAR 1 1,CHOOSE 2 255,CLEAN 1 1,CODE 1 1,COLUMN 0 1,COLUMNS 1 1,COMBIN 2 2,*CONCAT 1 255,
CONCATENATE 1 255,CORREL 2 2,COS 1 1,COUNT 1 255,COUNTA 1 255,COUNTBLANK 1 1,COUNTIF 2 2,COUNTIFS 2 254,CUMIPMT 6 6,CUMPRINC 6 6,
DATE 3 3,DATEDIF 3 3,DATEVALUE 1 1,DAY 1 1,*DAYS 2 2,DAYS360 2 3,DB 4 5,DDB 4 5,DEGREES 1 1,EDATE 2 2,EOMONTH 2 2,EVEN 1 1,
EXACT 2 2,EXP 1 1,FACT 1 1,FALSE 0 0,FIND 2 3,FIXED 1 3,FLOOR 2 2,FORECAST 3 3,FV 3 5,GCD 1 255,GEOMEAN 1 255,GROWTH 1 4,
HLOOKUP 3 4,HOUR 1 1,IF 2 3,IFERROR 2 2,*IFNA 2 2,*IFS 2 254,INDEX 2 4,INT 1 1,INTERCEPT 2 2,IPMT 4 6,IRR 1 2,ISBLANK 1 1,
ISERROR 1 1,ISEVEN 1 1,ISNA 1 1,ISNUMBER 1 1,ISODD 1 1,ISTEXT 1 1,*ISOWEEKNUM 1 1,LARGE 2 2,LCM 1 255,LEFT 1 2,LEN 1 1,LN 1 1,LOG 1 2,
LOG10 1 1,LOOKUP 2 3,LOWER 1 1,MATCH 2 3,MAX 1 255,*MAXIFS 3 253,MEDIAN 1 255,MID 3 3,MIN 1 255,*MINIFS 3 253,MINUTE 1 1,MOD 2 2,
MODE 1 255,MONTH 1 1,MROUND 2 2,NA 0 0,NETWORKDAYS 2 3,NOT 1 1,NOW 0 0,NPER 3 5,NPV 2 255,ODD 1 1,OR 1 255,PERCENTILE 2 2,
PERCENTRANK 2 3,PI 0 0,PMT 3 5,POWER 2 2,PPMT 4 6,PRODUCT 1 255,PROPER 1 1,PV 3 5,QUARTILE 2 2,QUOTIENT 2 2,RADIANS 1 1,RAND 0 0,
RANDBETWEEN 2 2,RANK 2 3,*RANK.EQ 2 3,RATE 3 6,REPLACE 4 4,REPT 2 2,RIGHT 1 2,ROUND 2 2,ROUNDDOWN 2 2,ROUNDUP 2 2,ROW 0 1,ROWS 1 1,
RSQ 2 2,SEARCH 2 3,SECOND 1 1,SIGN 1 1,SIN 1 1,SLN 3 3,SLOPE 2 2,SMALL 2 2,SQRT 1 1,STDEV 1 255,*STDEV.P 1 255,*STDEV.S 1 255,
STDEVP 1 255,SUBSTITUTE 3 4,SUBTOTAL 2 255,SUM 1 255,SUMIF 2 3,SUMIFS 3 255,SUMPRODUCT 1 255,SUMSQ 1 255,*SWITCH 3 254,SYD 4 4,T 1 1,
TAN 1 1,TEXT 2 2,*TEXTJOIN 3 252,TIME 3 3,TIMEVALUE 1 1,TODAY 0 0,TRIM 1 1,TRUE 0 0,TRUNC 1 2,UPPER 1 1,VALUE 1 1,VAR 1 255,
*VAR.P 1 255,*VAR.S 1 255,VARP 1 255,VLOOKUP 3 4,WEEKDAY 1 2,WEEKNUM 1 2,WORKDAY 2 3,XIRR 2 3,*XLOOKUP 3 6,*XMATCH 2 4,XNPV 3 3,YEAR 1 1,YEARFRAC 2 3`;
const functions = new Map(known.split(/,\s*/).map(entry => {
  const [name, least, most] = entry.split(' ');
  return [name.replace('*', ''), { file: name.replace('*', '_xlfn.'), least: Number(least), most: Number(most) }];
}));

/** Cells a formula reads, on the sheet it names or its own. Rows and columns count from 1. */
export interface Area { sheet?: string; top: number; left: number; bottom: number; right: number }
/** The formula as the file needs it, without its equals sign. */
export interface Formula { text: string; reads: Area[] }

const lastRow = 1_048_576, lastColumn = 16_384;
const token = /\s*(?:("(?:[^"]|"")*")|('(?:[^']|'')+'!)|([\p{L}_][\p{L}\p{N}_.]*!)|(\$?[A-Za-z]{1,3}\$?[1-9]\d{0,6}(?![\p{L}\p{N}_.(])|\$?[A-Za-z]{1,3}(?=:\$?[A-Za-z]{1,3}(?![\p{L}\p{N}_.(]))|\$?[1-9]\d{0,6}(?=:\$?[1-9])|\$[A-Za-z]{1,3}(?![\p{L}\p{N}_.(])|\$[1-9]\d{0,6})|(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|([A-Za-z][A-Za-z0-9.]*)|(<>|<=|>=|[-+*/^&=<>%(),;:]))/uy;
type Kind = 'text' | 'sheet' | 'cell' | 'number' | 'name' | 'sign' | 'end';

export function columnNumber(letters: string): number {
  let number = 0;
  for (const letter of letters.toUpperCase()) number = number * 26 + letter.charCodeAt(0) - 64;
  return number;
}
export function columnName(number: number): string {
  let name = '';
  for (let left = number; left > 0; left = Math.floor((left - 1) / 26)) name = String.fromCharCode(65 + (left - 1) % 26) + name;
  return name;
}

/** Reads one formula. [sheet] gives a sheet's name in the file, or nothing when there is no such sheet. */
export function readFormula(source: string, sheet: (name: string) => string | undefined): Formula {
  const input = source.replace(/^\s*=/, '').trim();
  if (!input) throw new Error('The formula is empty.');
  if (input.length > 4000) throw new Error('The formula is too long.');
  let at = 0, kind: Kind = 'end', value = '', depth = 0;
  let text = '';
  const reads: Area[] = [];
  const wrong = (): never => { throw new Error(kind === 'end' ? 'The formula stops too early.' : 'The formula can’t be read at “' + value.slice(0, 40) + '”.'); };
  function next() {
    token.lastIndex = at;
    const found = token.exec(input);
    if (!found) {
      kind = 'end'; value = input.slice(at).trim();
      if (value) throw new Error('The formula can’t be read at “' + value.slice(0, 40) + '”.');
      return;
    }
    at = token.lastIndex;
    const index = found.slice(1).findIndex(part => part !== undefined);
    kind = (['text', 'sheet', 'sheet', 'cell', 'number', 'name', 'sign'] as const)[index];
    value = found[index + 1];
  }
  const is = (...signs: string[]) => kind === 'sign' && signs.includes(value);
  const keep = (part = value) => { text += part; next(); };
  const corner = () => {
    const [, letters, digits] = /^\$?([A-Za-z]*)\$?(\d*)$/.exec(value)!;
    const column = letters ? columnNumber(letters) : 0, row = Number(digits);
    if (column > lastColumn || row > lastRow) throw new Error(value + ' is outside the sheet.');
    return { column, row };
  };
  function area() {
    let on: string | undefined;
    if (kind === 'sheet') {
      const name = value.startsWith('\'') ? value.slice(1, -2).replace(/''/g, '\'') : value.slice(0, -1);
      on = sheet(name);
      if (on === undefined) throw new Error('There is no sheet named “' + name.slice(0, 60) + '”.');
      // Quotes are needed for spaces and signs, and for a name that looks like a cell.
      keep(/^\p{L}[\p{L}\p{N}_]*$/u.test(on) && !/^(?:[a-z]{1,3}\d+|r\d*(?:c\d*)?|c\d*|true|false)$/i.test(on) ? on + '!' : '\'' + on.replace(/'/g, '\'\'') + '\'!');
    }
    if (kind !== 'cell') wrong();
    const first = corner();
    let second = first;
    keep(value.toUpperCase());
    if (is(':')) {
      keep();
      if (kind !== 'cell' && kind !== 'number' && kind !== 'name') wrong();
      if (!/^\$?(?:[A-Za-z]{1,3})?\$?\d{0,7}$/.test(value)) wrong();
      second = corner();
      if (!first.column !== !second.column || !first.row !== !second.row) wrong();
      keep(value.toUpperCase());
    } else if (!first.column || !first.row) wrong();
    reads.push({ sheet: on, top: Math.min(first.row, second.row) || 1, bottom: Math.max(first.row, second.row) || lastRow,
      left: Math.min(first.column, second.column) || 1, right: Math.max(first.column, second.column) || lastColumn });
  }
  function call() {
    const name = value.toUpperCase().replace(/^_XLFN\./, '');
    next();
    if (!is('(')) {
      if (name === 'TRUE' || name === 'FALSE') { text += name; return; }
      throw new Error('“' + name.slice(0, 40) + '” is not a cell or a function.');
    }
    const found = functions.get(name);
    if (!found) throw new Error('The function ' + name.slice(0, 40) + ' can’t be used here.');
    text += found.file;
    keep();
    let count = 0;
    if (!is(')')) for (;;) {
      count++;
      // An argument can be left out, as in IF(A2,,0).
      if (!is(',', ';', ')')) expression();
      if (!is(',', ';')) break;
      keep(',');
    }
    if (!is(')')) wrong();
    keep();
    if (count < found.least || count > found.most) throw new Error(name + ' has ' + count + (count === 1 ? ' value' : ' values') + ', which is not what it takes.');
  }
  function primary() {
    if (++depth > 60) throw new Error('The formula is nested too deeply.');
    if (is('+', '-')) { keep(); primary(); }
    else if (is('(')) { keep(); expression(); if (!is(')')) wrong(); keep(); }
    else if (kind === 'text' || kind === 'number') keep();
    else if (kind === 'sheet' || kind === 'cell') area();
    else if (kind === 'name') call();
    else wrong();
    while (is('%')) keep();
    depth--;
  }
  function expression() {
    primary();
    while (is('+', '-', '*', '/', '^', '&', '=', '<>', '<', '>', '<=', '>=')) { keep(); primary(); }
  }
  next();
  expression();
  if ((kind as Kind) !== 'end') wrong();
  return { text, reads };
}
