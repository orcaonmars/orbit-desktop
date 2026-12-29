import { readFile } from 'node:fs/promises';
import { applyPatch } from 'diff';
import { describe, expect, it } from 'vitest';
import { caseDiff, casePrompt, caseSet, examples, languageCases, plan, readModel, rehearse, table, withTable, type Results } from './review-benchmark/benchmark';

function completeRun(): Results {
  return { format: 1, app: 'fixture', started: '', finished: '', complete: true, maxUsd: 0, rounds: 1,
    models: [readModel('mistral:fixture@1,1')], cases: caseSet(languageCases),
    answers: languageCases.flatMap(item => (['good', 'bad'] as const).map(change =>
      ({ model: 0, case: item.id, change, round: 1, micros: 0 }))) };
}

describe('the three-language review set', () => {
  it('fixes seven cases per language and keeps answers and examples out of both prompts', () => {
    expect(new Set(languageCases.map(item => item.id)).size).toBe(21);
    for (const ext of ['.ts', '.kt', '.py']) expect(languageCases.filter(item => item.path.endsWith(ext))).toHaveLength(7);
    for (const item of languageCases) {
      expect(item.names.test(item.finding), item.id).toBe(true);
      expect(item.names.test(item.path + ': Adjust the spacing.'), item.id).toBe(false);
      expect(item.good).not.toEqual(item.bad);
      for (const change of ['good', 'bad'] as const) {
        expect(applyPatch(item.before, caseDiff(item, change))).toBe(item[change]);
        const prompt = casePrompt(item, change).map(message => message.content).join('\n');
        for (const privateText of [item.id, item.witness, item.finding, String(item.names)]) expect(prompt).not.toContain(privateText);
        expect(prompt).not.toMatch(/\bbugs?\b|seeded|benchmark/i);
      }
    }
    const model = readModel('mistral:fixture@1,1');
    expect(plan([model], 3, languageCases).requests).toBe(126);
  });

  it('exports both native checks for every task without mixing in reviewer answers', () => {
    const files = examples();
    for (const item of languageCases) {
      const file = files[item.path.endsWith('.ts') ? 'cases.ts' : item.path.endsWith('.kt') ? 'Cases.kt' : 'cases.py'];
      expect(file.split(item.witness), item.id).toHaveLength(3);
      expect(file).not.toContain(item.finding);
    }
  });

  it('rejects incomplete or duplicated reviews even if the result says it finished', () => {
    const sample = completeRun();
    expect(table([sample], languageCases)).toContain('| 42 | 1 |');
    sample.answers.pop();
    expect(() => table([sample], languageCases)).toThrow('every case');
    sample.answers.push(sample.answers[0]);
    expect(() => table([sample], languageCases)).toThrow('duplicated');
  });

  it('refuses damaged costs and verdicts instead of publishing an inaccurate table', () => {
    const sample = completeRun();
    const row = sample.answers[0];
    for (const broken of [{ micros: undefined }, { micros: '2' }, { micros: -1 }, { micros: 0.5 },
      { micros: Number.MAX_SAFE_INTEGER + 1 }, { assumed: 'false' }, { verdict: null },
      { verdict: { accept: 'false', reason: 'lost' } }, { verdict: { accept: false } },
      { verdict: { accept: false, reason: '', findings: 'lost' } },
      { verdict: { accept: false, reason: '', findings: [7] } }]) {
      sample.answers[0] = { ...row, ...broken } as typeof row;
      expect(() => table([sample], languageCases), JSON.stringify(broken)).toThrow('damaged');
    }
    sample.answers[0] = { ...row, micros: Number.MAX_SAFE_INTEGER };
    sample.answers[1].micros = 1;
    expect(() => table([sample], languageCases)).toThrow('damaged');
  });

  it('runs the offline provider through the scorer and keeps the blank table tied to this case set', async () => {
    const before = globalThis.fetch;
    const output = await rehearse();
    expect(globalThis.fetch).toBe(before);
    expect(output).toContain('Simulation only');
    expect(output).toContain('| fixture-catches | Mistral | 21 of 21 | 0 | 0 of 21 | 0 | 1 |');
    expect(output).toContain('| fixture-accepts | Mistral | 0 of 21 | 0 | 0 of 21 | 0 | 1 |');
    const page = await readFile('docs/REVIEW-LANGUAGES.md', 'utf8');
    expect(page).toContain('Case set ' + caseSet(languageCases) + '.');
    expect(caseSet(languageCases)).not.toBe(caseSet());
    const header = output.split('\n').slice(2, 4);
    const newline = page.includes('\r\n') ? '\r\n' : '\n';
    expect(page).toContain(header.join(newline));
    expect(withTable(page, 'sample')).toContain('<!-- results -->\nsample\n<!-- /results -->');
    for (const eol of ['\n', '\r\n']) {
      const checkout = page.replace(/\r?\n/g, eol);
      expect(checkout).toContain(header.join(eol));
      expect(withTable(checkout, output)).toContain('<!-- results -->\n' + output + '\n<!-- /results -->');
    }
  }, 30_000);
});
