import { leadLimits, type LeadRole } from '../../fleet-lead';

const unfit = (why: string) => new Error('The model’s plan didn’t fit: ' + why);
const clean = (value: string) => value.replace(/[\p{Cc}\p{Bidi_Control}]+/gu, ' ').replace(/\s+/g, ' ').trim();

/**
 * What finished means for each task, in task order. A task that changes files needs 1 to 3 points a reviewer can confirm
 * from its diff. A missing list is refused, never filled in, so the lead is asked again with the reason.
 */
export function readDone(text: string, roles: LeadRole[]): string[][] {
  const { tasks } = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as { tasks: { done?: unknown }[] };
  return roles.map((role, index) => {
    const value = tasks[index]?.done;
    if (value === undefined && role === 'scout') return [];
    if (!Array.isArray(value) || !value.length || value.length > leadLimits.done || !value.every(item => typeof item === 'string')) {
      throw unfit('task ' + (index + 1) + ' needs "done": 1 to ' + leadLimits.done + ' short points a reviewer can confirm from the change.');
    }
    const points = value.map(item => clean(item).slice(0, leadLimits.doneLength)).filter(Boolean);
    if (points.length !== value.length || new Set(points.map(item => item.toLowerCase())).size !== points.length) {
      throw unfit('task ' + (index + 1) + ' has an empty or repeated "done" point.');
    }
    return points;
  });
}

/** The finish line as the worker and the reviewer read it. */
export const doneText = (done?: string[]) => done?.length ? ['Done when:', ...done.map(item => '- ' + item)].join('\n') : '';
