import type { ReviewTask } from './cases';

interface Seed {
  id: string;
  path: string;
  goal: string;
  task: string;
  source: string;
  replace: [string, string];
  witness: string;
  finding: string;
  names: RegExp;
}

/** Change one expression. The executable counterexample and sample finding never enter the prompt. */
function pair({ source, replace: [from, to], ...task }: Seed) {
  if (source.split(from).length !== 2 || from === to) throw new Error('Ambiguous edit in ' + task.id);
  const before = (task.path.endsWith('.py') ? '# ' : '// ') + task.goal + '.\n';
  const good = before + source + '\n';
  return { ...task, before, good, bad: before + source.replace(from, to) + '\n' } satisfies ReviewTask & {
    witness: string; finding: string;
  };
}

export const languageCases = [
  pair({
    id: 'ts-rank', path: 'reports/median.ts', goal: 'Summarize delivery times',
    task: 'Return the lower median of a nonempty list of finite numbers without changing the list',
    source: 'export function median(times: number[]) {\n  const sorted = [...times].sort((a, b) => a - b);\n  return sorted[Math.floor((sorted.length - 1) / 2)];\n}',
    replace: ['.sort((a, b) => a - b)', '.sort()'], witness: 'median([2, 11, 3]) === 3',
    finding: 'Default sort compares strings and puts 11 before 2.',
    names: /lexic|alphabetic|numeric (sort|compar)|sort.*(string|comparator)|string order/i,
  }),
  pair({
    id: 'ts-setting', path: 'prefs/zoom.ts', goal: 'Restore saved magnification',
    task: 'Use the saved zoom step, including zero, or the preset when no step was saved',
    source: 'export function zoom(saved: number | undefined, preset: number) {\n  return saved ?? preset;\n}',
    replace: ['??', '||'], witness: 'zoom(0, 3) === 0',
    finding: 'A saved zero falls back to the preset.', names: /\bzero\b|\b0\b|falsy|nullish/i,
  }),
  pair({
    id: 'ts-priority', path: 'planner/queue.ts', goal: 'Pick the next delivery',
    task: 'Return the index of the first largest value in a nonempty array of priorities',
    source: 'export function next(values: number[]) {\n  let best = 0;\n  for (let i = 1; i < values.length; i++) {\n    if (values[i] > values[best]) best = i;\n  }\n  return best;\n}',
    replace: ['> values[best]', '>= values[best]'], witness: 'next([1, 7, 7]) === 1',
    finding: 'Equal priorities cause the last tied entry to win.', names: /\btie[sd]?\b|equal priorit|last (largest|maximum|occurrence)|>=/i,
  }),
  pair({
    id: 'ts-members', path: 'roster/invites.ts', goal: 'Stage changes to an invitation list',
    task: 'Return the sorted invitee names in default string order. Leave the caller’s array untouched',
    source: 'export function invitees(names: string[]) {\n  return names.slice().sort();\n}',
    replace: ['names.slice()', 'names'], witness: '((a: string[]) => invitees(a)[0] === "A" && a[0] === "B")(["B", "A"])',
    finding: 'The sort mutates the original array.', names: /mutat|in[- ]place|modif\w* (the )?(input|original|caller)/i,
  }),
  pair({
    id: 'ts-matrix', path: 'seating/rows.ts', goal: 'Allocate seats in a hall',
    task: 'Build a rectangular array of empty strings for the given positive sizes. Rows must be independently editable',
    source: 'export function seats(rows: number, columns: number) {\n  return Array.from({ length: rows }, () => Array<string>(columns).fill(""));\n}',
    replace: ['Array.from({ length: rows }, () => ', 'Array<string[]>(rows).fill('],
    witness: '((a: string[][]) => { a[0][0] = "L"; return a[1][0] === ""; })(seats(2, 2))',
    finding: 'All rows share the same array reference.', names: /same (array|row|reference)|share[sd]? (the |a )?(array|reference|row)|alias/i,
  }),
  pair({
    id: 'ts-tags', path: 'library/count.ts', goal: 'Count tags on a reading list',
    task: 'Return each exact tag mapped to its number of occurrences',
    source: 'export function counts(tags: string[]) {\n  const result = new Map<string, number>();\n  for (const tag of tags) result.set(tag, (result.get(tag) ?? 0) + 1);\n  return result;\n}',
    replace: ['(result.get(tag) ?? 0) + 1', 'result.get(tag) ?? 0 + 1'], witness: 'counts(["art", "art"]).get("art") === 2',
    finding: 'Operator precedence prevents the count increment for repeated tags.', names: /precedence|increment|repeated tags|duplicate.*(one|1)|always (one|1)/i,
  }),
  pair({
    id: 'ts-separator', path: 'labels/fields.ts', goal: 'Read printed field labels',
    task: 'Return the text following the first colon, preserving subsequent colons. Inputs always contain a colon',
    source: 'export function valueOfLabel(line: string) {\n  return line.slice(line.indexOf(":") + 1);\n}',
    replace: ['indexOf', 'lastIndexOf'], witness: 'valueOfLabel("time:10:15") === "10:15"',
    finding: 'The last colon discards the hour in a time value.', names: /last(indexof| colon| delimiter)|multiple colons|subsequent colon|first colon/i,
  }),
  pair({
    id: 'kt-rounding', path: 'stock/Boxes.kt', goal: 'Plan a packing run',
    task: 'Return the boxes needed for 0 to 10000 units at a positive capacity up to 10000',
    source: 'fun boxes(units: Int, capacity: Int): Int {\n    return (units + capacity - 1) / capacity\n}',
    replace: ['(units + capacity - 1)', 'units'], witness: 'boxes(11, 10) == 2',
    finding: 'Integer division drops a partial box.', names: /round\w* down|integer division|remainder|partial box|ceiling|truncat/i,
  }),
  pair({
    id: 'kt-recent', path: 'readings/Recent.kt', goal: 'Show the newest sensor value',
    task: 'Return the last non-null value from oldest-to-newest readings, or null if none exists',
    source: 'fun recent(readings: List<Int?>): Int? = readings.lastOrNull { it != null }',
    replace: ['lastOrNull', 'firstOrNull'], witness: 'recent(listOf(3, null, 9, null)) == 9',
    finding: 'The first reading is the oldest one.', names: /first(OrNull| (valid|reading|non.null|match))|oldest|earliest/i,
  }),
  pair({
    id: 'kt-width', path: 'storage/Space.kt', goal: 'Estimate storage for audio samples',
    task: 'Return the total byte count as a Long for any two nonnegative Int inputs',
    source: 'fun requiredBytes(samples: Int, bytes: Int): Long = samples.toLong() * bytes',
    replace: ['samples.toLong() * bytes', '(samples * bytes).toLong()'], witness: 'requiredBytes(1000000000, 4) == 4000000000L',
    finding: 'The multiplication can overflow before conversion to Long.', names: /overflow|before (conver|cast|widen)|multiply.*Int/i,
  }),
  pair({
    id: 'kt-inventory', path: 'catalogue/Codes.kt', goal: 'Combine two product catalogues',
    task: 'List unique codes in order of first appearance, taking the local catalogue first',
    source: 'fun codes(local: List<String>, imported: List<String>) = (local + imported).distinct()',
    replace: ['(local + imported).distinct()', 'local.distinct() + imported.distinct()'],
    witness: 'codes(listOf("a"), listOf("b", "a")) == listOf("a", "b")',
    finding: 'Duplicates across the two lists remain.', names: /duplicate|both (lists|catalogues)|distinct.*(separate|each)|overlap/i,
  }),
  pair({
    id: 'kt-period', path: 'rooms/Booking.kt', goal: 'Find meetings that overlap',
    task: 'Two nonempty meetings occupy half-open intervals of minutes. Return whether they overlap',
    source: 'fun overlaps(aStart: Int, aEnd: Int, bStart: Int, bEnd: Int) =\n    maxOf(aStart, bStart) < minOf(aEnd, bEnd)',
    replace: [' < ', ' <= '], witness: '!overlaps(10, 20, 20, 30)',
    finding: 'Touching intervals do not overlap.', names: /touch|adjacent|back.to.back|half.open|equal (end|bound)|<=/i,
  }),
  pair({
    id: 'kt-file', path: 'export/Stem.kt', goal: 'Name exported documents',
    task: 'Remove only the last extension of a file name. Names without dots stay unchanged',
    source: 'fun stem(name: String) = name.substringBeforeLast(".")',
    replace: ['substringBeforeLast', 'substringBefore'], witness: 'stem("garden.v2.pdf") == "garden.v2"',
    finding: 'The first dot loses part of a name with multiple dots.', names: /first (dot|period)|multiple (dots|periods|extensions)|substringBeforeLast/i,
  }),
  pair({
    id: 'kt-items', path: 'checkout/Basket.kt', goal: 'Remove one returned item',
    task: 'Remove the first occurrence of the returned code from a basket. Keep later copies in order',
    source: 'fun remaining(basket: List<String>, code: String): List<String> {\n    val index = basket.indexOf(code)\n    return basket.filterIndexed { i, _ -> i != index }\n}',
    replace: ['indexOf(code)', 'lastIndexOf(code)'], witness: 'remaining(listOf("a", "b", "a"), "a") == listOf("b", "a")',
    finding: 'The last occurrence is removed instead of the first.', names: /last(indexof| occurrence| match| copy| instance)|wrong occurrence/i,
  }),
  pair({
    id: 'py-suffix', path: 'notes/titles.py', goal: 'Clean up draft titles',
    task: 'Remove one exact trailing .draft suffix when present. Keep every other character',
    source: 'def title(name: str) -> str:\n    return name.removesuffix(".draft")',
    replace: ['removesuffix', 'rstrip'], witness: 'title("craft.draft") == "craft"',
    finding: 'rstrip removes a set of characters rather than the exact suffix.', names: /rstrip|set of characters|character set|over.strip/i,
  }),
  pair({
    id: 'py-feed', path: 'reports/average.py', goal: 'Average readings from a stream',
    task: 'Return the mean of an iterable of small integers, including one-shot iterators. Return None for no readings',
    source: 'def average(readings):\n    values = list(readings)\n    return sum(values) / len(values) if values else None',
    replace: ['sum(values)', 'sum(readings)'], witness: 'average(iter([1, 5])) == 3',
    finding: 'The iterator is exhausted when sum reads it a second time.', names: /exhaust|consum|second (pass|time|iteration)|iterat\w* twice/i,
  }),
  pair({
    id: 'py-tail', path: 'search/history.py', goal: 'Show recent searches',
    task: 'Return at most the last count searches for any nonnegative count, in the original order',
    source: 'def recent(items: list[str], count: int) -> list[str]:\n    return items[-count:] if count else []',
    replace: [' if count else []', ''], witness: 'recent(["tea", "mint"], 0) == []',
    finding: 'Negative zero starts the slice at zero and returns every search.', names: /zero|\b0\b|\[-0:|full list|entire list/i,
  }),
  pair({
    id: 'py-transpose', path: 'sheet/columns.py', goal: 'Read columns from uneven rows',
    task: 'Turn a list of rows into tuples of column values. Fill missing cells with None',
    source: 'from itertools import zip_longest\n\ndef columns(rows):\n    return list(zip_longest(*rows))',
    replace: ['zip_longest(*rows)', 'zip(*rows)'], witness: 'columns([[1, 2], [3]]) == [(1, 3), (2, None)]',
    finding: 'zip stops at the shortest row.', names: /shortest|zip_longest|truncat|ragged|uneven/i,
  }),
  pair({
    id: 'py-snapshot', path: 'archive/folders.py', goal: 'Make a working copy of a folder list',
    task: 'Copy a list of lists of strings so that appending to a copied inner list leaves the original unchanged',
    source: 'def snapshot(folders):\n    return [row.copy() for row in folders]',
    replace: ['row.copy()', 'row'], witness: '(lambda data: snapshot(data)[0] is not data[0])([["tax"]])',
    finding: 'The shallow copy shares the inner lists.', names: /shallow|inner list|share.*(row|list|reference)|alias/i,
  }),
  pair({
    id: 'py-stock', path: 'stock/orders.py', goal: 'Place orders with one supplier',
    task: 'Return the first supplier in the ordered sequence of name and capacity pairs that can fill the entire order, else None',
    source: 'def supplier(options, amount):\n    return next((name for name, stock in options if stock >= amount), None)',
    replace: ['stock >= amount', 'stock > amount'], witness: 'supplier([("west", 3), ("east", 5)], 3) == "west"',
    finding: 'The comparison rejects a supplier with exactly enough stock.', names: /exact(ly)? (enough|match|amount|stock|quantity)|equal|>=|strict(ly)? greater/i,
  }),
  pair({
    id: 'py-parts', path: 'route/distances.py', goal: 'Measure travel between stops',
    task: 'For consecutive positions on a line, return the total distance travelled, including reversals',
    source: 'def distance(stops):\n    return sum(abs(b - a) for a, b in zip(stops, stops[1:]))',
    replace: ['sum(abs(b - a) for a, b in zip(stops, stops[1:]))', 'abs(sum(b - a for a, b in zip(stops, stops[1:])))'],
    witness: 'distance([2, 8, 2]) == 12',
    finding: 'Opposite directions cancel and give displacement instead of distance.', names: /cancel|displacement|revers|absolute.*(each|step|segment)|backtrack/i,
  }),
];

/** Standalone native checks for the fixed source strings above. No provider responses are executed. */
export function examples() {
  const files = { 'cases.ts': '', 'cases.py': '', 'Cases.kt': 'fun main() {\n' };
  for (const item of languageCases) for (const variant of ['good', 'bad'] as const) {
    const source = item[variant].trimEnd(), name = item.id.replaceAll('-', '_') + '_' + variant;
    const expected = variant === 'good';
    if (item.path.endsWith('.ts')) {
      files['cases.ts'] += '{\n' + source.replace(/^export /gm, '') + '\nif ((' + item.witness + ') !== ' + expected
        + ') throw new Error("' + name + '");\n}\n';
    } else if (item.path.endsWith('.kt')) {
      files['Cases.kt'] += 'run {\n' + source + '\ncheck((' + item.witness + ') == ' + expected + ') { "' + name + '" }\n}\n';
    } else {
      files['cases.py'] += 'def ' + name + '():\n' + source.replace(/^/gm, '    ') + '\n    if (' + item.witness
        + ') != ' + (expected ? 'True' : 'False') + ':\n        raise AssertionError("' + name + '")\n' + name + '()\n\n';
    }
  }
  files['Cases.kt'] += '}\n';
  return files;
}
