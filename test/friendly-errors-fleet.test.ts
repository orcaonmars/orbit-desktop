import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { friendlyError, hookErrorMessage, statusMessage, subagentErrorMessage, type HookFailure } from '../src/friendly-error';
import { KeyPool, classifyStatus, fingerprintOf, keyNotes } from '../src/main/fleet/keys';
import { hookFile, runHooks } from '../src/main/hooks';
import { Workspace } from '../src/main/workspace';

const banned = /—|!/;

describe('fleet key failures', () => {
  it('turns a key that is out of credit off with a note that says what to do', () => {
    expect(classifyStatus(402)).toEqual({ kind: 'rejected', credit: true });
    expect(classifyStatus(401)).toEqual({ kind: 'rejected' });
    const pool = new KeyPool(() => 1_000_000);
    pool.add({ provider: 'openai', secretFingerprint: fingerprintOf('one'), mask: '••••one', label: 'K1' });
    const lease = pool.lease('openai');
    pool.settle(lease!, classifyStatus(402));
    const [key] = pool.list();
    expect(key.state).toBe('disabled');
    expect(key.disabledReason).toBe(keyNotes.noCredit);
    expect(keyNotes.noCredit).toBe('This key is out of credit. Add credit with the provider, then choose Turn on.');
    expect(keyNotes.rejected).toBe('The provider rejected this key. Check it, then choose Turn on.');
  });

  it('explains out of credit and rate limits in plain words with the raw text kept', () => {
    expect(statusMessage(402, 'OpenAI')).toBe('OpenAI says this key is out of credit. Add credit with the provider or use another key.');
    const quota = friendlyError('You exceeded your current quota, please check your plan and billing details. insufficient_quota', 'OpenAI');
    expect(quota.message).toBe('OpenAI says this key is out of credit. Add credit with the provider or use another key.');
    expect(quota.detail).toContain('insufficient_quota');
    const limited = friendlyError('Rate limit reached for requests', 'the provider');
    expect(limited.message).toBe("The provider says you’ve hit a limit. Wait a minute, then try again.");
    expect(limited.detail).toBe('Rate limit reached for requests');
    expect(friendlyError({ status: 402, message: '402 Payment Required' }).message).toContain('out of credit');
  });
});

describe('hook failures', () => {
  it.each<[HookFailure, number | undefined, string]>([
    ['timeout', 5000, 'A project hook took longer than 5 s, so Pagoda stopped this step. Raise the timeout in Task controls or make the hook faster.'],
    ['timeout', undefined, 'A project hook took longer than its timeout, so Pagoda stopped this step. Raise the timeout in Task controls or make the hook faster.'],
    ['exit', undefined, 'A project hook failed, so Pagoda stopped this step. Check its command in Task controls, then try again.'],
    ['missing', undefined, 'A project hook could not start because its program was not found. Check its command in Task controls.'],
    ['output', undefined, 'A project hook sent a reply Pagoda could not read. It must print JSON or nothing. Check its command in Task controls.'],
  ])('explains a %s hook', (failure, timeout, message) => {
    expect(hookErrorMessage(failure, timeout)).toBe(message);
    expect(message).not.toMatch(banned);
  });

  describe('when a real hook runs', () => {
    let dir: string;
    afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 3 }); });

    async function trusted(args: string[], timeout?: number) {
      dir = await mkdtemp(join(tmpdir(), 'orbit-hook-'));
      await mkdir(join(dir, '.git'));
      await mkdir(join(dir, 'project', '.orbit'), { recursive: true });
      const scope = await Workspace.open(join(dir, 'project'));
      await writeFile(join(scope.directory, '.orbit', 'hooks.json'),
        JSON.stringify({ PreToolUse: [{ command: process.execPath, args, ...(timeout ? { timeout } : {}) }] }));
      return { scope, digest: (await hookFile(scope)).digest };
    }

    it('says a hook timed out and names the limit', async () => {
      const { scope, digest } = await trusted(['-e', 'setTimeout(() => {}, 5000)'], 200);
      await expect(runHooks(scope, digest, 'PreToolUse', { tool: 'read_file' })).rejects.toThrow(hookErrorMessage('timeout', 200));
    });

    it('says a hook failed when it exits with an error', async () => {
      const { scope, digest } = await trusted(['-e', 'process.exit(3)']);
      await expect(runHooks(scope, digest, 'PreToolUse', { tool: 'read_file' })).rejects.toThrow(hookErrorMessage('exit'));
    });

    it('says a hook printed something that is not JSON', async () => {
      const { scope, digest } = await trusted(['-e', 'console.log("not json")']);
      await expect(runHooks(scope, digest, 'PreToolUse', { tool: 'read_file' })).rejects.toThrow(hookErrorMessage('output'));
    });
  });
});

describe('sub-agent failures', () => {
  it('names the sub-agent and keeps the raw text in the detail', () => {
    const limited = subagentErrorMessage('reviewer', 'status 429: too many requests');
    expect(limited.message).toBe("Reviewer says you’ve hit a limit. Wait a minute, then try again.");
    expect(limited.detail).toBe('status 429: too many requests');
    expect(subagentErrorMessage('reviewer', 'This request changed. Ask the sub-agent again.').message)
      .toBe('Reviewer could not finish. This request changed. Ask the sub-agent again.');
    expect(subagentErrorMessage('reviewer', 'fetch failed').message).toBe("Pagoda couldn’t reach reviewer. Check your connection and try again.");
  });
});
