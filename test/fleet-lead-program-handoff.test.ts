import { describe, expect, it } from 'vitest';
import { programHandoffInstruction, readProgramHandoff } from '../src/main/fleet/lead-program-handoff';

const taskId = 'work-81';
const record = { version: 1, taskId, status: 'done', summary: '检查了一处变化。' };
const line = (data: unknown) => 'ORBIT_HANDOFF ' + JSON.stringify(data);

describe('program worker handoff', () => {
  it('gives the program an exact example for this attempt', () => {
    const instruction = programHandoffInstruction(taskId);
    const example = instruction.split('\n').find(item => item.startsWith('ORBIT_HANDOFF '))!;
    expect(readProgramHandoff(example, taskId)).toEqual({ ...record, summary: 'Describe the result.' });
    expect(instruction).toContain('blocked');
    expect(() => programHandoffInstruction('bad\nid')).toThrow();
  });

  it('accepts one terminal report after progress without treating the summary as evidence', () => {
    expect(readProgramHandoff('Working now\r\n' + line(record) + '\r\n', taskId)).toEqual(record);
    expect(readProgramHandoff(line({ ...record, status: 'blocked', summary: '  Missing fixture.  ' }), taskId))
      .toEqual({ ...record, status: 'blocked', summary: 'Missing fixture.' });
  });

  it('keeps the summary to one displayed line without rejecting multilingual text or progress lines', () => {
    const summary = '已修复。 Café — สวัสดี · ✅';
    expect(readProgramHandoff('First note\nSecond note\r\n' + line({ ...record, summary }), taskId)?.summary).toBe(summary);
    for (const code of [0x2028, 0x2029]) {
      const separator = String.fromCodePoint(code);
      const report = line({ ...record, summary: 'first' + separator + 'second' });
      expect(readProgramHandoff(report, taskId)).toBeUndefined();
      expect(readProgramHandoff(report.replace(separator, '\\u' + code.toString(16)), taskId)).toBeUndefined();
    }
  });

  it('rejects shadowed fields, including escaped spellings, without counting punctuation inside strings', () => {
    const payload = JSON.stringify(record);
    for (const first of ['"status":"blocked",', '"taskId":"previous",', '"su\\u006dmary":"shadowed",', '"version":{"nested":1},']) {
      expect(readProgramHandoff('ORBIT_HANDOFF {' + first + payload.slice(1), taskId)).toBeUndefined();
    }
    const summary = 'File: updated the "key": "value" example and C:\\work.';
    expect(readProgramHandoff(line({ ...record, summary }), taskId)?.summary).toBe(summary);
  });

  it.each([
    '', JSON.stringify(record), 'Report: ' + line(record), 'ORBIT_HANDOFF {', line([]), line(null), line('done'),
    line({ version: 1, taskId, status: 'done' }), line({ ...record, version: 2 }),
    line({ ...record, taskId: 'previous-attempt' }), line({ ...record, status: 'accepted' }),
    line({ ...record, summary: 1 }), line({ ...record, summary: '  ' }),
    line({ ...record, summary: 'multi\nline' }), line({ ...record, summary: 'ab\u202ecd' }),
    line({ ...record, summary: 'a'.repeat(1001) }), line({ ...record, checksPassed: true }),
    line({ ...record, cost: 0 }), line(record) + '\nStill working', line(record) + '\n' + line(record),
    'x'.repeat(20_000) + '\n' + line(record),
  ])('refuses invalid, stale or incomplete output (case %#)', (text) => {
    expect(readProgramHandoff(text, taskId)).toBeUndefined();
  });
});
