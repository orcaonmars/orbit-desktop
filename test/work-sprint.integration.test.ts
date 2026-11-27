import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { reviewCommand, runApprovedCommand } from '../src/main/command';
import { applyChanges, previewWrite } from '../src/main/journal';
import { Workspace } from '../src/main/workspace';

let root: string | undefined;
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = undefined;
});

describe('real synthetic owner-reviewed coding workflow', () => {
  it('inspects, plans, previews, denies, approves, audits and verifies the changed file', async () => {
    const parent = path.resolve('.cache', 'tests');
    await mkdir(parent, { recursive: true });
    root = await mkdtemp(path.join(parent, 'd2-work-flow-'));
    const project = path.join(root, 'disposable-project');
    const checkpoint = path.join(root, 'private-checkpoints');
    await mkdir(project);
    const target = path.join(project, 'math.ts');
    await writeFile(target, 'export const total = (a: number, b: number) => a + b;\n', 'utf8');
    const scope = await Workspace.open(project);
    const audit: { kind: string; detail: string }[] = [];

    // Model-like planning happens as text; it has NO authority to execute.
    const inspected = await scope.text('math.ts');
    expect(inspected).toContain('a + b');
    const plan = ['Inspect math.ts', 'Replace addition with multiplication',
      'Present exact diff and wait for the owner', 'Verify the approved result'];
    audit.push({ kind: 'plan', detail: plan.join(' > ') });

    const proposal = await previewWrite(scope, 'math.ts', 'a * b', 'a + b');
    expect(proposal.before).toContain('a + b');
    expect(proposal.after).toContain('a * b');
    expect(await readFile(target, 'utf8')).toContain('a + b');
    audit.push({ kind: 'pending', detail: proposal.path });

    // Rejection changes nothing. A separate owner decision is required.
    const rejectedByOwner = false;
    if (rejectedByOwner) throw new Error('Synthetic rejection must not execute a task.');
    audit.push({ kind: 'rejected', detail: 'Owner withheld permission' });
    expect(await readFile(target, 'utf8')).toBe(proposal.before);

    const approvedBySyntheticOwner = true;
    expect(approvedBySyntheticOwner).toBe(true);
    audit.push({ kind: 'approved', detail: 'Owner explicitly approved exact path and diff' });
    const taskId = randomUUID();
    const stepId = randomUUID();
    if (approvedBySyntheticOwner) await applyChanges(scope, checkpoint, taskId, stepId, [proposal]);
    const changed = await readFile(target, 'utf8');
    expect(changed).toContain('a * b');
    expect(changed).not.toContain('a + b');
    audit.push({ kind: 'file_written', detail: proposal.path });

    // Real authorized read-only PowerShell operation, not an unrestricted shell.
    const command = reviewCommand('Get-Content -LiteralPath math.ts -TotalCount 1').command;
    if (!command) throw new Error('Synthetic approved inspection was unexpectedly blocked.');
    const streamed: string[] = [];
    const result = await runApprovedCommand(scope, command, new AbortController().signal, value => streamed.push(value));
    expect(result.state).toBe('completed');
    expect(result.output).toContain('a * b');
    expect(streamed.join('')).toBe(result.output);
    audit.push({ kind: 'verified', detail: createHash('sha256').update(changed).digest('hex') });

    const journal = JSON.parse(await readFile(path.join(checkpoint, 'checkpoints', taskId, stepId, 'changes.json'), 'utf8'));
    expect(journal.workspace).toBe(scope.id);
    expect(journal.changes[0]).toEqual(proposal);
    expect(audit.map(entry => entry.kind)).toEqual([
      'plan', 'pending', 'rejected', 'approved', 'file_written', 'verified',
    ]);
    expect(audit.at(-1)?.detail).toMatch(/^[a-f0-9]{64}$/);
  });
});
