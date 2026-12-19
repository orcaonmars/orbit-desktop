import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useId, useState } from 'react';
import { fleetLimits } from '../fleet-types';
import { maxBudgetMinutes } from '../time-budget';
import { ErrorNote } from './error-note';

/** A calm message when the field holds a value Orbit cannot use. Empty means no limit. */
export function budgetHoursProblem(value: string): string | undefined {
  if (!value.trim()) return undefined;
  const hours = Number(value);
  if (!Number.isFinite(hours) || hours < fleetLimits.minBudgetHours || hours > fleetLimits.maxBudgetHours) {
    return `Enter a time budget from ${fleetLimits.minBudgetHours} to ${fleetLimits.maxBudgetHours} hours, or leave it empty for no limit.`;
  }
  return undefined;
}

/** Whole minutes for a valid field value, or undefined for an empty or unusable one. */
export function minutesOf(value: string): number | undefined {
  if (!value.trim() || budgetHoursProblem(value)) return undefined;
  return Math.min(maxBudgetMinutes, Math.max(1, Math.round(Number(value) * 60)));
}

const hoursOf = (minutes?: number) => minutes === undefined ? '' : String(Math.round(minutes / 6) / 10);

/** The same time budget field as Task fleet: hours in the field, whole minutes in the saved settings. */
export function TimeBudget({ minutes, change }: { minutes?: number; change(value?: number): void }) {
  const [text, setText] = useState(() => hoursOf(minutes));
  const errorId = useId();
  // Follow outside changes, such as opening another chat, without rewriting what is being typed.
  useEffect(() => setText(current => minutesOf(current) === minutes ? current : hoursOf(minutes)), [minutes]);
  const problem = budgetHoursProblem(text);
  return <label>{uiText(en.time_budget_in_hours_optional)}<input type="number" min={fleetLimits.minBudgetHours} max={fleetLimits.maxBudgetHours} step={0.1} value={text} placeholder={uiText(en.no_limit)}
      aria-invalid={problem ? true : undefined} aria-describedby={problem ? errorId : undefined}
      onChange={event => {
        const next = event.target.value;
        setText(next);
        if (!next.trim() || !budgetHoursProblem(next)) change(minutesOf(next));
      }}/>
    {problem && <ErrorNote id={errorId} error={problem}/>}
  </label>;
}
