import { randomUUID } from 'node:crypto';
import { fleetLimits, scheduleRepeats, type FleetSchedule, type FleetScheduleRun, type ScheduleRepeat } from '../../fleet-types';
export { describeRepeat } from '../../fleet-types';

/** Runs kept per schedule, newest last. */
export const scheduleHistory = 20;
export const maxSchedules = 50;
/** A run missed while Pagoda was closed starts on the next launch if it is no older than this. */
export const catchUpWindowMs = 24 * 3_600_000;

const timePattern = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * The first time after `after` that the schedule is due, in local time. Hourly schedules run at the
 * minute of `time`; the others run at `time` on their days.
 */
export function nextRun(schedule: Pick<FleetSchedule, 'repeat' | 'time' | 'day'>, after: number): number {
  const [hours, minutes] = schedule.time.split(':').map(Number);
  const start = new Date(after);
  if (schedule.repeat === 'hourly') {
    const next = new Date(start.getFullYear(), start.getMonth(), start.getDate(), start.getHours(), minutes, 0, 0);
    while (next.getTime() <= after) next.setHours(next.getHours() + 1);
    return next.getTime();
  }
  for (let offset = 0; offset <= 8; offset++) {
    // Built from calendar fields, so a daylight saving change keeps the clock time.
    const next = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset, hours, minutes, 0, 0);
    if (next.getTime() <= after) continue;
    const weekday = next.getDay();
    if (schedule.repeat === 'weekdays' && (weekday === 0 || weekday === 6)) continue;
    if (schedule.repeat === 'weekly' && weekday !== (schedule.day ?? 1)) continue;
    return next.getTime();
  }
  throw new Error('Pagoda could not work out the next run for this schedule.');
}

export interface ScheduleInput {
  repeat?: unknown;
  time?: unknown;
  day?: unknown;
}

/** Checks the repeat fields from the form. */
export function readRepeat(input: ScheduleInput): Pick<FleetSchedule, 'repeat' | 'time' | 'day'> {
  if (!scheduleRepeats.includes(input.repeat as ScheduleRepeat)) throw new Error('Choose how often the task repeats.');
  const repeat = input.repeat as ScheduleRepeat;
  if (typeof input.time !== 'string' || !timePattern.test(input.time)) throw new Error('Choose a time of day, such as 09:00.');
  if (repeat !== 'weekly') return { repeat, time: input.time };
  if (typeof input.day !== 'number' || !Number.isInteger(input.day) || input.day < 0 || input.day > 6) throw new Error('Choose a day of the week.');
  return { repeat, time: input.time, day: input.day };
}

/** The task each run starts. Everything a run needs is fixed when the schedule is saved. */
export type ScheduleTask = FleetSchedule['task'];

export function createSchedule(task: ScheduleTask, repeat: Pick<FleetSchedule, 'repeat' | 'time' | 'day'>, now: number): FleetSchedule {
  const title = (task.title ?? '').trim().slice(0, fleetLimits.maxTitleLength) || task.goal.trim().split('\n')[0].slice(0, 60);
  return { id: randomUUID(), title, ...repeat, enabled: true, task, nextRun: nextRun(repeat, now), runs: [], createdAt: now };
}

/** Adds a run to the history, keeping the newest. */
export function recordRun(schedule: FleetSchedule, run: FleetScheduleRun) {
  if (run.result === 'started' && run.taskId) schedule.lastTaskId = run.taskId;
  schedule.runs = [...schedule.runs, run].slice(-scheduleHistory);
}

/**
 * What a schedule should do at `now`: nothing yet, run, or skip a time that passed while Pagoda was
 * closed for longer than the catch-up window. A due schedule moves its next run forward either way.
 */
export function dueAction(schedule: FleetSchedule, now: number): 'wait' | 'run' | 'skip' {
  if (!schedule.enabled || schedule.nextRun > now) return 'wait';
  return now - schedule.nextRun > catchUpWindowMs ? 'skip' : 'run';
}
