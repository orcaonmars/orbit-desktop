import { afterEach, describe, expect, it, vi } from 'vitest';
import { setNativeLanguage } from '../src/main/native-text';
import { leadProgramSpendDialog, requestLeadProgramConsent, type LeadProgramOperation } from '../src/main/fleet/lead-program-consent';

function operation(): LeadProgramOperation {
  return { runId: 'a', revision: 'r1', base: 'base1', task: 1, attempt: 1, name: 'Notes', scope: 'docs', taskSpec: 'Write notes',
    program: { id: 'local-program', name: 'My program', executable: '/opt/agent', args: ['--fixture-secret'] } };
}
const windowStub = () => ({ isDestroyed: () => false, isMinimized: () => false, isVisible: () => true, isFocused: () => true });
afterEach(() => setNativeLanguage('en'));

describe('one external program start', () => {
  it('needs a different PC answer every time, even to the same operation', async () => {
    const read = () => operation();
    const yesThenNo = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await requestLeadProgramConsent(read)).toBe(false);
    expect(await requestLeadProgramConsent(read, yesThenNo)).toBe(true);
    expect(await requestLeadProgramConsent(read, yesThenNo)).toBe(false);
    expect(yesThenNo).toHaveBeenCalledTimes(2);
  });

  const changes: Array<(op: LeadProgramOperation) => void> = [
    op => { op.runId = 'b'; }, op => { op.revision = 'r2'; }, op => { op.base = 'base2'; },
    op => { op.task++; }, op => { op.attempt++; }, op => { op.scope = 'src'; },
    op => { op.taskSpec += ' modified'; }, op => { op.name = 'Different'; },
    op => { op.program.id = 'new-program'; }, op => { op.program.name = 'new name'; },
    op => { op.program.executable = '/other/tool'; }, op => { op.program.args = []; }, op => { op.program.key = true; },
  ];
  it.each(changes.map((change, i) => ({ change, i })))('refuses a stale answer after operation change $i', async ({ change }) => {
    const state = operation();
    expect(await requestLeadProgramConsent(() => state, async () => { change(state); return true; })).toBe(false);
  });
  it('refuses a removed task, a lost dialog or a non-boolean answer', async () => {
    let current: LeadProgramOperation | undefined = operation();
    expect(await requestLeadProgramConsent(() => current, async () => { current = undefined; return true; })).toBe(false);
    expect(await requestLeadProgramConsent(operation, async () => { throw new Error('closed'); })).toBe(false);
    expect(await requestLeadProgramConsent(operation, vi.fn().mockResolvedValue(1))).toBe(false);
  });
  it('only shows one question at a time and drops queued work if its attempt changed', async () => {
    let started!: () => void, answer!: (yes: boolean) => void;
    const shown = new Promise<void>(r => { started = r; });
    const ask = vi.fn(() => { started(); return new Promise<boolean>(r => { answer = r; }); });
    const first = requestLeadProgramConsent(operation, ask);
    await shown;
    const next = operation();
    const second = requestLeadProgramConsent(() => next, ask);
    await Promise.resolve();
    next.attempt++;
    answer(true);
    expect(await first).toBe(true);
    expect(await second).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
  });
  it('names the worker, task, payer and cap exception in Chinese without exposing arguments', async () => {
    setNativeLanguage('zh-CN');
    const owner = windowStub(), show = vi.fn().mockResolvedValue({ response: 1 });
    const op = operation();
    op.program.key = true;
    expect(await leadProgramSpendDialog(() => owner, show)(op)).toBe(true);
    const options = show.mock.calls[0][1];
    expect(options).toMatchObject({ defaultId: 0, cancelId: 0, buttons: ['取消', '仅允许本次启动'] });
    expect(options.message).toContain('My program');
    expect(options.detail).toContain('任务 1：Notes');
    expect(options.detail).toContain('文件夹：docs');
    expect(options.detail).toContain('服务商密钥');
    expect(options.detail).not.toContain('fixture-secret');
  });
  it.each(['\u2028', '\u2029'])('keeps pasted label separators out of the native spending question', async separator => {
    const owner = windowStub(), show = vi.fn().mockResolvedValue({ response: 0 });
    const op = operation();
    op.program.name = '编辑' + separator + '工具';
    op.name = 'Release' + separator + 'notes';
    op.scope = '本地' + separator + '文档';
    expect(await leadProgramSpendDialog(() => owner, show)(op)).toBe(false);
    const options = show.mock.calls[0][1];
    expect(options.message).toContain('编辑 工具');
    expect(options.detail).toContain('Task 1: Release notes\nFolder: 本地 文档\n\n');
    expect(options.message + options.detail).not.toContain(separator);
    expect(op.program.name).toBe('编辑' + separator + '工具');
    expect(op.scope).toBe('本地' + separator + '文档');
  });

  it('never accepts a headless, background or replaced window or the default cancel button', async () => {
    let owner = windowStub();
    const yes = vi.fn().mockResolvedValue({ response: 1 });
    expect(await leadProgramSpendDialog(() => undefined, yes)(operation())).toBe(false);
    expect(await leadProgramSpendDialog(() => ({ ...owner, isFocused: () => false }), yes)(operation())).toBe(false);
    expect(yes).not.toHaveBeenCalled();
    expect(await leadProgramSpendDialog(() => owner, async () => { owner = windowStub(); return { response: 1 }; })(operation())).toBe(false);
    expect(await leadProgramSpendDialog(() => owner, async () => ({ response: 0 }))(operation())).toBe(false);
  });
});
