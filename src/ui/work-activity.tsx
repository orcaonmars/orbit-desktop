import type { ToolStep } from '../shared';
import { StepStatus } from './utility-panels';
import { ChangePreview } from './diff';

export function activitySummary(steps: readonly ToolStep[]) {
  const completed = steps.filter(step => step.status === 'approved').length;
  const awaiting = steps.filter(step => step.status === 'pending').length;
  const running = steps.filter(step => step.status === 'running').length;
  const problems = steps.filter(step => ['failed', 'rejected', 'blocked', 'interrupted'].includes(step.status)).length;
  return { total: steps.length, completed, awaiting, running, problems };
}

const stepLabels: Record<ToolStep['status'], string> = {
  pending: 'Waiting for your approval', running: 'Running', approved: 'Completed',
  rejected: 'Rejected', failed: 'Failed', interrupted: 'Interrupted', blocked: 'Blocked',
};

export function WorkActivity({ steps }: { steps: readonly ToolStep[] }) {
  const summary = activitySummary(steps);
  return <section className="work-activity" aria-label="Work activity">
    <details>
      <summary>
        <span className="work-activity-heading">Work activity</span>
        <span className="work-activity-count">{summary.completed}/{summary.total} completed</span>
        {summary.awaiting > 0 && <span className="work-activity-alert">{summary.awaiting} awaiting approval</span>}
        {summary.running > 0 && <span className="work-activity-alert">{summary.running} running</span>}
        {summary.problems > 0 && <span className="work-activity-alert">{summary.problems} needs attention</span>}
      </summary>
      {steps.length ? <ol className="work-step-list">
        {steps.map((step, index) => <li key={step.id} className="work-step">
          <details>
            <summary>
              <span className="work-step-number">{index + 1}</span>
              <StepStatus state={step.status}/>
              <span className="work-step-title">{step.name.replaceAll('_', ' ')}</span>
              <span className="work-step-state">{stepLabels[step.status]}</span>
            </summary>
            <div className="work-step-detail">
              {step.params.path && <p>File: <code>{String(step.params.path)}</code></p>}
              {step.params.command && <p>Command: <code>{String(step.params.command)}</code></p>}
              {step.changes?.length ? <ChangePreview changes={step.changes}/> : null}
              {step.output && <pre className="scroll">{step.output}</pre>}
              {step.status === 'pending' && <p>Review the exact action below before granting approval.</p>}
            </div>
          </details>
        </li>)}
      </ol> : <p className="work-empty-activity">No computer actions yet. Plans and reviewable steps appear here as they happen.</p>}
    </details>
  </section>;
}
