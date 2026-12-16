import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { FleetTask } from '../src/fleet-types';
import type { PageRead } from '../src/main/browse';
import { FleetBrowsers } from '../src/main/fleet/browser-lifetime';
import { FleetService } from '../src/main/fleet/service';
import type { FleetBrowser } from '../src/main/fleet/steps';

vi.mock('electron', () => ({ safeStorage: {} }));
const url = 'https://example.com/bulletin';
const page: PageRead = { url, title: 'Bulletin', text: 'September', links: [] };
const raw = () => ({
  open: vi.fn<FleetBrowser['open']>().mockResolvedValue(page),
  act: vi.fn<FleetBrowser['act']>().mockResolvedValue(page),
  page: vi.fn<FleetBrowser['page']>(),
  close: vi.fn<FleetBrowser['close']>(),
});
const task = (id: string): FleetTask => ({
  id, status: 'running', browse: 'ask', title: 'Bulletin', goal: 'Read a public bulletin', provider: 'ollama', model: 'sample',
  autonomy: 'review', maxTurns: 5, health: 'healthy', healthNote: '', checkpoint: '', turns: [], interventions: 0, stalls: 0,
  consecutiveErrors: 0, pendingNudge: '', createdAt: 1, updatedAt: 1, lastActivity: 1,
});

describe('interactive Fleet browser lifetime', () => {
  it('does not allocate a profile without an interactive task permission', () => {
    const backend = vi.fn(raw);
    const browsers = new FleetBrowsers(backend);
    expect(browsers.forTask({ ...task('a'), browse: undefined })).toBeUndefined();
    expect(browsers.forTask({ ...task('a'), readPage: url })).toBeUndefined();
    expect(browsers.forTask({ ...task('a'), status: 'stopped' })).toBeUndefined();
    expect(backend).not.toHaveBeenCalled();
  });

  it.each(['stopped', 'paused', 'done', 'needs-attention', 'removed'] as const)('closes just this task when %s and rejects late reads', async state => {
    const backend = raw();
    const browsers = new FleetBrowsers(() => backend);
    const a = task('a'), b = task('b');
    const first = browsers.forTask(a)!;
    const other = browsers.forTask(b)!;
    let finish!: (value: PageRead) => void;
    backend.open.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const result = first.open('fleet:a', url, undefined, false);
    if (state !== 'removed') a.status = state;
    browsers.releaseEnded(id => id === 'b' ? b : state === 'removed' ? undefined : a);
    expect(backend.close).toHaveBeenCalledExactlyOnceWith('fleet:a');
    expect(backend.open.mock.calls[0][2]?.aborted).toBe(true);
    finish(page);
    await expect(result).rejects.toThrow('closed');
    await expect(other.open('fleet:b', url, undefined, false)).resolves.toBe(page);
    browsers.closeAll();
    expect(backend.close).toHaveBeenLastCalledWith('fleet:b');
  });

  it('keeps a pending review alive but does not let a stale turn reach a new session', async () => {
    const backend = raw();
    const browsers = new FleetBrowsers(() => backend);
    const a = task('a');
    const old = browsers.forTask(a)!;
    a.status = 'needs-attention';
    a.approval = { kind: 'browse_page', id: 'current', summary: 'Review', detail: url, params: { url }, requestedAt: 1 };
    browsers.releaseEnded(() => a);
    expect(backend.close).not.toHaveBeenCalled();
    expect(browsers.forTask(a)).toBe(old);
    await expect(old.open('fleet:b', url, undefined, false)).rejects.toThrow('closed');
    browsers.closeAll();
    const next = browsers.forTask(a)!;
    expect(next).not.toBe(old);
    old.close('fleet:a');
    await expect(old.open('fleet:a', url, undefined, false)).rejects.toThrow('closed');
    await expect(old.act('fleet:a', 'wait', undefined, '', false, undefined, undefined)).rejects.toThrow('closed');
    await expect(next.open('fleet:a', url, undefined, false)).resolves.toBe(page);
    expect(backend.open).toHaveBeenCalledTimes(1);
    expect(backend.act).not.toHaveBeenCalled();
    browsers.closeAll();
  });

  it('retires previous grants and isolates a cleanup failure from every other task', async () => {
    const backend = raw();
    const report = vi.fn();
    const browsers = new FleetBrowsers(() => backend, report);
    const a = task('a'), b = task('b');
    a.browse = 'allow';
    const old = browsers.forTask(a)!;
    const other = browsers.forTask(b)!;
    backend.close.mockImplementationOnce(() => { throw new Error('Window gone'); });
    a.browse = 'ask';
    browsers.releaseEnded(id => id === 'a' ? a : b);
    expect(report).toHaveBeenCalledTimes(1);
    await expect(old.open('fleet:a', url, undefined, false)).rejects.toThrow('closed');
    await expect(other.open('fleet:b', url, undefined, false)).resolves.toBe(page);
    browsers.closeAll();
    expect(backend.close).toHaveBeenLastCalledWith('fleet:b');
  });

  it('cleans up on a plain completion marker without requiring the finish tool', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'orbit-fleet-pages-'));
    const backend = raw();
    const service = new FleetService({ directory, userData: directory, browser: () => backend,
      secrets: { store: vi.fn(), read: vi.fn(), forget: vi.fn() } });
    const first = { tool_calls: [{ index: 0, id: 'step', function: { name: 'browse_page', arguments: JSON.stringify({ url }) } }] };
    let turn = 0;
    vi.stubGlobal('fetch', async () => {
      const delta = turn++ === 0 ? first : { content: 'September.\nSTATUS: DONE' };
      const data = JSON.stringify({ choices: [{ delta }] });
      return new Response('data: ' + data + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    });
    try {
      await service.start();
      const created = await service.createTask({ goal: 'Read a bulletin', model: 'local', provider: 'ollama', browse: 'allow' });
      await vi.waitFor(() => expect(service.snapshot().tasks[0].status).toBe('done'), { timeout: 7000 });
      expect(backend.open).toHaveBeenCalledTimes(1);
      expect(backend.close).toHaveBeenCalledExactlyOnceWith('fleet:' + created.id);
    } finally {
      vi.unstubAllGlobals();
      await service.dispose();
      await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    }
  }, 12_000);
});
