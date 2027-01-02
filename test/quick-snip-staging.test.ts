import { describe, expect, it, vi } from 'vitest';
import { stageRegion } from '../src/main/quick-snip/staging';

function draft() {
  const controller = new AbortController(), pixels = Buffer.from('selected region');
  const work = {
    save: vi.fn(async (_pixels: Buffer) => 'new-file'), remove: vi.fn(async (_file: string) => {}),
    clear: vi.fn(async () => {}), stage: vi.fn((_file: string) => {}), open: vi.fn(async () => {}),
    current: vi.fn((_file: string) => true), show: vi.fn((_file: string) => {}),
  };
  return { controller, pixels, work, run: () => stageRegion(controller.signal, pixels, work) };
}

describe('staging a selected snip', () => {
  for (const at of ['saving', 'clearing the previous draft'] as const) {
    it('does not reopen Quick ask after the owner switches Snip off while ' + at, async () => {
      const d = draft(); let release!: () => void;
      const waiting = new Promise<void>(resolve => { release = resolve; });
      if (at === 'saving') d.work.save.mockImplementation(async () => { await waiting; return 'new-file'; });
      else d.work.clear.mockImplementation(async () => waiting);
      const finished = d.run();
      await vi.waitFor(() => expect(at === 'saving' ? d.work.save : d.work.clear).toHaveBeenCalledOnce());
      d.controller.abort(); release(); await finished;
      expect(d.work.remove).toHaveBeenCalledExactlyOnceWith('new-file');
      expect(d.work.stage).not.toHaveBeenCalled(); expect(d.work.open).not.toHaveBeenCalled();
      expect(d.work.show).not.toHaveBeenCalled(); expect(d.pixels.every(value => value === 0)).toBe(true);
    });
  }
  it('never emits an attachment that was discarded while opening the window', async () => {
    const d = draft(); d.work.current.mockReturnValue(false); await d.run();
    expect(d.work.stage).toHaveBeenCalledOnce(); expect(d.work.show).not.toHaveBeenCalled();
  });
  it.each([true, false])('cleans up only its own unseen screenshot if the window cannot open (%s)', async current => {
    const d = draft(); let staged: string | undefined;
    d.work.stage.mockImplementation(file => { staged = file; });
    d.work.clear.mockImplementation(async () => { staged = undefined; });
    d.work.open.mockImplementation(async () => {
      if (!current) staged = 'replacement';
      throw new Error('Window closed before loading');
    });
    d.work.current.mockImplementation(file => staged === file);
    await expect(d.run()).rejects.toThrow('Window closed before loading');
    expect(d.work.show).not.toHaveBeenCalled();
    expect(staged).toBe(current ? undefined : 'replacement');
    expect(d.work.clear).toHaveBeenCalledTimes(current ? 2 : 1);
  });
  it('shows the staged attachment normally without deleting it', async () => {
    const d = draft(); await d.run();
    expect(d.work.show).toHaveBeenCalledExactlyOnceWith('new-file'); expect(d.work.remove).not.toHaveBeenCalled();
    expect(d.pixels.every(value => value === 0)).toBe(true);
  });
});
