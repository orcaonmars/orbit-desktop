import { describe, expect, it } from 'vitest';
import { activitySummary } from '../src/ui/work-activity';
import type { ToolStep } from '../src/shared';

const step = (status: ToolStep['status']): ToolStep => ({
  id: status, name: 'read_file', params: { path: 'index.ts' }, status,
});
describe('owner-visible Work progress', () => {
  it('counts outcomes without mistaking requests for completed actions', () => {
    expect(activitySummary([step('pending'), step('running'), step('approved'), step('failed'), step('interrupted')]))
      .toEqual({ total: 5, completed: 1, awaiting: 1, running: 1, problems: 2 });
  });
  it('reports an empty plan without claiming work ran', () => {
    expect(activitySummary([])).toEqual({
      total: 0, completed: 0, awaiting: 0, running: 0, problems: 0,
    });
  });
});
