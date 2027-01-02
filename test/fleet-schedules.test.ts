import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeRepeat, type FleetSchedule } from '../src/fleet-types';
import { catchUpWindowMs, dueAction, nextRun, readRepeat, recordRun, scheduleHistory } from '../src/main/fleet/schedules';
import { FleetService } from '../src/main/fleet/service';
import { FleetStore, sanitizeSchedule } from '../src/main/fleet/store';

vi.mock('electron', () => ({ safeStorage: {} }));

// Local times, so the checks hold in any time zone. 2026-12-14 is a Monday.
const at = (day: number, hours: number, minutes = 0) => new Date(2026, 11, day, hours, minutes).getTime();

describe('next run', () => {
  it('runs later today or tomorrow for a daily schedule', () => {
    expect(nextRun({ repeat: 'daily', time: '09:00' }, at(14, 8, 59))).toBe(at(14, 9));
    expect(nextRun({ repeat: 'daily', time: '09:00' }, at(14, 9))).toBe(at(15, 9));
  });

  it('runs at the chosen minute of the next hour', () => {
    expect(nextRun({ repeat: 'hourly', time: '00:15' }, at(14, 10, 5))).toBe(at(14, 10, 15));
    expect(nextRun({ repeat: 'hourly', time: '00:15' }, at(14, 10, 15))).toBe(at(14, 11, 15));
    expect(nextRun({ repeat: 'hourly', time: '00:15' }, at(14, 23, 30))).toBe(at(15, 0, 15));
  });

  it('skips weekends for weekdays and finds the chosen day for weekly', () => {
    expect(nextRun({ repeat: 'weekdays', time: '09:00' }, at(18, 10))).toBe(at(21, 9));
    expect(nextRun({ repeat: 'weekly', time: '17:30', day: 5 }, at(14, 12))).toBe(at(18, 17, 30));
    expect(nextRun({ repeat: 'weekly', time: '17:30', day: 1 }, at(14, 18))).toBe(at(21, 17, 30));
  });

  it('describes the repeat in words', () => {
    expect(describeRepeat({ repeat: 'hourly', time: '00:15' })).toBe('Every hour at :15');
    expect(describeRepeat({ repeat: 'daily', time: '09:00' })).toBe('Every day at 09:00');
    expect(describeRepeat({ repeat: 'weekdays', time: '09:00' })).toBe('Weekdays at 09:00');
    expect(describeRepeat({ repeat: 'weekly', time: '17:30', day: 5 })).toBe('Every Friday at 17:30');
  });

  it('checks the form fields', () => {
    expect(readRepeat({ repeat: 'weekly', time: '08:05', day: 0 })).toEqual({ repeat: 'weekly', time: '08:05', day: 0 });
    expect(readRepeat({ repeat: 'daily', time: '08:05', day: 3 })).toEqual({ repeat: 'daily', time: '08:05' });
    expect(() => readRepeat({ repeat: 'yearly', time: '08:05' })).toThrow('how often');
    expect(() => readRepeat({ repeat: 'daily', time: '24:00' })).toThrow('time of day');
    expect(() => readRepeat({ repeat: 'weekly', time: '08:00', day: 7 })).toThrow('day of the week');
  });
});

describe('due schedules', () => {
  const schedule = (extra: Partial<FleetSchedule> = {}): FleetSchedule => ({
    id: 's1', title: 'Daily check', repeat: 'daily', time: '09:00', enabled: true,
    task: { goal: 'Check', provider: 'any', model: 'm' }, nextRun: at(14, 9), runs: [], createdAt: 0, ...extra,
  });

  it('waits, runs, and skips a time missed long ago', () => {
    expect(dueAction(schedule(), at(14, 8))).toBe('wait');
    expect(dueAction(schedule(), at(14, 9))).toBe('run');
    expect(dueAction(schedule(), at(14, 9) + catchUpWindowMs + 1)).toBe('skip');
    expect(dueAction(schedule({ enabled: false }), at(14, 10))).toBe('wait');
  });

  it('keeps the newest runs', () => {
    const item = schedule();
    for (let index = 0; index < scheduleHistory + 5; index++) recordRun(item, { at: index, result: 'started' });
    expect(item.runs).toHaveLength(scheduleHistory);
    expect(item.runs[0].at).toBe(5);
  });

  it('drops malformed saved schedules and unconfirmed automatic changes', () => {
    expect(sanitizeSchedule({ ...schedule(), time: '9am' })).toBeUndefined();
    expect(sanitizeSchedule({ ...schedule(), task: { goal: '', provider: 'any', model: 'm' } })).toBeUndefined();
    const saved = sanitizeSchedule({ ...schedule(), task: { goal: 'g', provider: 'any', model: 'm', workspace: 'C:\\work', autonomy: 'auto' },
      runs: [{ at: 1, result: 'odd' }, { at: 2, result: 'failed', note: 'No key' }] });
    expect(saved?.task).toEqual({ goal: 'g', provider: 'any', model: 'm', workspace: 'C:\\work' });
    expect(saved?.runs).toEqual([{ at: 2, result: 'failed', note: 'No key' }]);
    expect(sanitizeSchedule({ ...schedule(), task: { goal: 'g', provider: 'any', model: 'm', workspace: 'C:\\work', autonomy: 'auto', confirmedWorkspace: 'C:\\work' } })?.task.autonomy).toBe('auto');
  });

  it('keeps a valid run cap and turns a damaged one into the smallest cap, never into no cap', () => {
    const capped = (spendCapUsd: unknown) => sanitizeSchedule({ ...schedule(), task: { goal: 'g', provider: 'any', model: 'm', spendCapUsd } })?.task;
    expect(capped(2)?.spendCapUsd).toBe(2);
    for (const bad of [-1, 0, 5000, '2', null]) expect(capped(bad)?.spendCapUsd).toBe(0.01);
    expect(capped(undefined)).not.toHaveProperty('spendCapUsd');
  });
});

describe('the fleet service runs schedules', () => {
  let data: string;
  let clock: number;
  const secrets = { store: async () => undefined, read: async () => '', forget: async () => undefined };
  const service = () => new FleetService({ directory: data, userData: data, secrets, now: () => clock });

  beforeEach(async () => { data = await mkdtemp(join(tmpdir(), 'orbit-schedule-')); clock = at(14, 8); });
  afterEach(async () => { await rm(data, { recursive: true, force: true, maxRetries: 3 }); });

  it('starts a task when due, skips while the last run is unfinished, and survives a restart', async () => {
    const fleet = service();
    await fleet.start();
    let id = '';
    try {
      const schedule = await fleet.createSchedule({ title: 'Morning check', goal: 'Check the build', provider: 'any', model: 'm', budgetHours: 0.5, spendCapUsd: 1.25, repeat: 'daily', time: '09:00' });
      id = schedule.id;
      expect(schedule.nextRun).toBe(at(14, 9));
      expect(schedule.task.spendCapUsd).toBe(1.25);
      await expect(fleet.createSchedule({ goal: 'Check the build', provider: 'any', model: 'm', spendCapUsd: 5000, repeat: 'daily', time: '09:00' }))
        .rejects.toThrow(/spending cap/);
      await fleet.checkSchedules();
      expect(fleet.snapshot().tasks).toHaveLength(0);

      clock = at(14, 9, 0);
      await fleet.checkSchedules();
      const first = fleet.snapshot();
      expect(first.tasks).toHaveLength(1);
      expect(first.tasks[0]).toMatchObject({ title: 'Morning check', goal: 'Check the build', budgetMs: 1_800_000, spendCapMicros: 1_250_000, spentMicros: 0 });
      expect(first.schedules?.[0]).toMatchObject({ nextRun: at(15, 9), runs: [{ at: at(14, 9), result: 'started', taskId: first.tasks[0].id }] });

      // No keys, so the first run is still waiting for one: the next run is skipped, not stacked.
      clock = at(15, 9, 1);
      await fleet.checkSchedules();
      expect(fleet.snapshot().tasks).toHaveLength(1);
      expect(fleet.snapshot().schedules?.[0].runs.at(-1)).toMatchObject({ result: 'skipped', note: 'The previous run was still working.' });
      fleet.control(first.tasks[0].id, 'stop');
    } finally { await fleet.dispose(); }

    // Closed for more than a day: the missed run is recorded as skipped, not started late.
    clock = at(17, 10);
    const again = service();
    await again.start();
    try {
      const saved = again.snapshot().schedules?.[0];
      expect(saved?.runs.at(-1)).toMatchObject({ at: at(16, 9), result: 'skipped', note: 'Pagoda was closed at the scheduled time.' });
      expect(saved?.nextRun).toBe(at(18, 9));
      await again.controlSchedule(id, 'run');
      expect(again.snapshot().tasks).toHaveLength(2);
      await again.controlSchedule(id, 'disable');
      clock = at(18, 9, 30);
      await again.checkSchedules();
      expect(again.snapshot().tasks).toHaveLength(2);
      await again.controlSchedule(id, 'enable');
      expect(again.snapshot().schedules?.[0].nextRun).toBe(at(19, 9));
      await again.controlSchedule(id, 'remove');
      expect(again.snapshot().schedules).toEqual([]);
      expect(again.snapshot().tasks).toHaveLength(2);
    } finally { await again.dispose(); }
  }, 20000);

  const recurring = { goal: 'Review changes', provider: 'any', model: 'm', repeat: 'hourly', time: '00:30' };

  it.each(['timer', 'manual'])('coalesces a due run and double click, %s first', async first => {
    const fleet = service();
    await fleet.start();
    try {
      const { id } = await fleet.createSchedule({ ...recurring, workspace: data });
      clock = at(14, 8, 30);
      const timer = () => fleet.checkSchedules();
      const manual = () => fleet.controlSchedule(id, 'run');
      const pending = first === 'manual' ? [manual(), timer()] : [timer(), manual()];
      await Promise.all([...pending, manual()]);
      const { tasks, schedules } = fleet.snapshot();
      expect(tasks).toHaveLength(1);
      expect(schedules?.[0].runs).toEqual([{ at: clock, taskId: tasks[0].id, result: 'started' }]);
      expect(schedules?.[0].nextRun).toBe(at(14, 9, 30));
      expect(schedules?.[0].pendingRun).toBeUndefined();
    } finally { await fleet.dispose(); }
  });

  it.each([true, false])('settles a reserved run exactly once after restart (task saved: %s)', async saved => {
    const fleet = service();
    await fleet.start();
    const store = new FleetStore(data);
    let reservation: FleetSchedule[] = [];
    let taskId = '';
    try {
      await fleet.createSchedule(recurring);
      clock = at(14, 8, 30);
      const save = vi.spyOn(FleetStore.prototype, 'saveSchedules');
      try {
        await fleet.checkSchedules();
        reservation = save.mock.calls[0][0];
        taskId = fleet.snapshot().tasks[0].id;
        expect(reservation[0]).toMatchObject({ pendingRun: { at: clock, taskId }, nextRun: at(14, 9, 30), runs: [] });
      } finally { save.mockRestore(); }
    } finally { await fleet.dispose(); }
    // Recover the two durable states possible between reservation and completion.
    await store.saveSchedules(reservation);
    if (!saved) await store.deleteTask(taskId);
    for (let launch = 0; launch < 2; launch++) {
      const reopened = service();
      await reopened.start();
      try {
        const { schedules, tasks } = reopened.snapshot();
        expect(tasks.map(task => task.id)).toEqual(saved ? [taskId] : []);
        expect(schedules?.[0].pendingRun).toBeUndefined();
        expect(schedules?.[0].runs).toEqual(saved ? [{ at: clock, taskId, result: 'started' }]
          : [{ at: clock, result: 'failed', note: expect.stringContaining('Check before trying again') }]);
      } finally { await reopened.dispose(); }
    }
  });

  it('does not start an unsaved run or block a different schedule', async () => {
    const fleet = service();
    await fleet.start();
    try {
      await fleet.createSchedule(recurring);
      await fleet.createSchedule({ ...recurring, goal: 'Other check' });
      clock = at(14, 8, 30);
      const save = vi.spyOn(FleetStore.prototype, 'saveSchedules').mockRejectedValueOnce(new Error('No space'));
      try { await fleet.checkSchedules(); } finally { save.mockRestore(); }
      const { tasks, schedules } = fleet.snapshot();
      expect(tasks.map(task => task.goal)).toEqual(['Other check']);
      expect(schedules?.[0].runs).toEqual([{ at: clock, result: 'failed', note: expect.stringContaining('No task was started') }]);
      expect(schedules?.[1].runs).toEqual([{ at: clock, result: 'started', taskId: tasks[0].id }]);
    } finally { await fleet.dispose(); }
  });

  it('keeps an unfinished task linked through history rotation and restart', async () => {
    const fleet = service();
    await fleet.start();
    let id = '';
    try {
      id = (await fleet.createSchedule(recurring)).id;
      await fleet.controlSchedule(id, 'run');
      for (let i = 0; i < scheduleHistory; i++) await fleet.controlSchedule(id, 'run');
      expect(fleet.snapshot().schedules?.[0].runs.every(run => run.result === 'skipped')).toBe(true);
    } finally { await fleet.dispose(); }
    const reopened = service();
    await reopened.start();
    try {
      await reopened.controlSchedule(id, 'run');
      expect(reopened.snapshot().tasks).toHaveLength(1);
      expect(reopened.snapshot().schedules?.[0].runs.at(-1)?.result).toBe('skipped');
    } finally { await reopened.dispose(); }
  });

  it('starts a run missed in the last day when Pagoda opens', async () => {
    const fleet = service();
    await fleet.start();
    try { await fleet.createSchedule({ goal: 'Catch up', provider: 'any', model: 'm', repeat: 'hourly', time: '00:30' }); }
    finally { await fleet.dispose(); }
    clock = at(14, 11);
    const again = service();
    await again.start();
    try {
      expect(again.snapshot().tasks).toHaveLength(1);
      expect(again.snapshot().schedules?.[0]).toMatchObject({ nextRun: at(14, 11, 30), runs: [{ result: 'started' }] });
    } finally { await again.dispose(); }
  });

  it('records a run that cannot start, and checks the form before saving', async () => {
    const fleet = service();
    await fleet.start();
    try {
      await expect(fleet.createSchedule({ goal: 'x', provider: 'any', model: 'm', repeat: 'daily', time: '7:00' })).rejects.toThrow('time of day');
      await expect(fleet.createSchedule({ goal: ' ', provider: 'any', model: 'm', repeat: 'daily', time: '07:00' })).rejects.toThrow('Describe the goal');
      await expect(fleet.createSchedule({ goal: 'x', provider: 'any', model: 'm', repeat: 'daily', time: '07:00', workspace: data, autonomy: 'auto' }))
        .rejects.toThrow('Confirm automatic changes');
      const schedule = await fleet.createSchedule({ goal: 'x', provider: 'any', model: 'm', repeat: 'daily', time: '09:00', workspace: data, separate: true });
      expect(schedule.task.separate).toBe(true);
      // A copy needs Git; the data folder is not a repository, so the run is recorded as failed.
      clock = at(14, 9);
      await fleet.checkSchedules();
      expect(fleet.snapshot().schedules?.[0].runs).toEqual([{ at: at(14, 9), result: 'failed', note: 'A separate copy needs a folder inside a Git repository.' }]);
      expect(fleet.snapshot().tasks).toHaveLength(0);
    } finally { await fleet.dispose(); }
  });
});
