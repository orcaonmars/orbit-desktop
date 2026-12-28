import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CanvasPreviews, previewCsp, previewId } from '../src/main/canvas-preview';
import { DesktopDiagnostics } from '../src/main/diagnostics';
import { assess, extractCheckpoint, goalKeywords, nudgeFor, nudges, parseStatus, relevance, similarity } from '../src/main/fleet/monitor';

describe('canvas preview edge cases', () => {
  it('accepts only the exact preview address shape', () => {
    const id = 'a'.repeat(32);
    expect(previewId('orbit-preview://' + id + '/')).toBe(id);
    expect(previewId('orbit-preview://' + id)).toBeUndefined();
    expect(previewId('orbit-preview://' + id + '/x')).toBeUndefined();
    expect(previewId('orbit-preview://' + 'A'.repeat(32) + '/')).toBeUndefined();
    expect(previewId('https://' + id + '/')).toBeUndefined();
  });

  it('serves a stored page once per id with strict headers and refuses other methods', async () => {
    const previews = new CanvasPreviews();
    const id = previews.add('<p>hi</p>');
    expect(id).toMatch(/^[a-f0-9]{32}$/);
    expect(previews.add('<p>hi</p>')).not.toBe(id);
    const url = 'orbit-preview://' + id + '/';
    expect(previews.has(url)).toBe(true);
    const response = previews.handle(url);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('<p>hi</p>');
    expect(response.headers.get('content-security-policy')).toBe(previewCsp);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(previews.handle(url, 'POST').status).toBe(404);
    expect(previews.handle('orbit-preview://' + 'b'.repeat(32) + '/').status).toBe(404);
    previews.delete(id);
    expect(previews.has(url)).toBe(false);
  });

  it('serves an empty page and forgets everything on clear', async () => {
    const previews = new CanvasPreviews();
    const id = previews.add('');
    expect(await previews.handle('orbit-preview://' + id + '/').text()).toBe('');
    previews.clear();
    expect(previews.handle('orbit-preview://' + id + '/').status).toBe(404);
  });

  it('keeps the policy closed to the network', () => {
    expect(previewCsp).toContain("connect-src 'none'");
    expect(previewCsp).toContain("default-src 'none'");
    expect(previewCsp).not.toMatch(/https?:/);
  });
});

describe('diagnostics log edge cases', () => {
  it('creates missing folders and writes one timestamped line per event', () => {
    const directory = mkdtempSync(join(tmpdir(), 'orbit-diag-'));
    try {
      const path = join(directory, 'a', 'b', 'orbit.log');
      const log = new DesktopDiagnostics(path);
      log.record('desktop-started');
      log.record('phone-paired');
      const lines = readFileSync(path, 'utf8').trim().split('\n');
      expect(lines).toHaveLength(2);
      expect(lines[0]).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z desktop-started$/);
      expect(lines[1].endsWith(' phone-paired')).toBe(true);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('writes nothing when a single line is larger than the limit', () => {
    const directory = mkdtempSync(join(tmpdir(), 'orbit-diag-'));
    try {
      new DesktopDiagnostics(join(directory, 'orbit.log'), 10).record('desktop-started');
      expect(readdirSync(directory)).toEqual([]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('never throws when the log path is unusable', () => {
    const directory = mkdtempSync(join(tmpdir(), 'orbit-diag-'));
    try {
      const blocker = join(directory, 'file');
      writeFileSync(blocker, 'x');
      expect(() => new DesktopDiagnostics(join(blocker, 'orbit.log')).record('fleet-failed')).not.toThrow();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('fleet monitor edge cases', () => {
  it('keeps distinctive goal words in order without stopwords, short words or repeats', () => {
    expect(goalKeywords('Please make the parser faster, then test the PARSER with fixtures')).toEqual(['parser', 'faster', 'test', 'fixtures']);
    expect(goalKeywords('alpha beta gamma delta', 2)).toEqual(['alpha', 'beta']);
    expect(goalKeywords('a an the of')).toEqual([]);
  });

  it('scores relevance and similarity at the edges', () => {
    expect(relevance('do it', 'anything')).toBe(1);
    expect(relevance('parser tests', 'the parser works')).toBe(0.5);
    expect(similarity('', '')).toBe(1);
    expect(similarity('alpha beta', '')).toBe(0);
    expect(similarity('alpha beta', 'beta alpha')).toBe(1);
  });

  it('reads the last status line, with bold markers and any case', () => {
    expect(parseStatus('STATUS: CONTINUE\nmore\n**Status:** done')).toBe('done');
    expect(parseStatus('status: done\nSTATUS: CONTINUE')).toBe('continue');
    expect(parseStatus('the status: done is inline')).toBeUndefined();
    expect(parseStatus('STATUS: DONENESS')).toBeUndefined();
  });

  it('takes the last checkpoint without its status line and caps the length', () => {
    expect(extractCheckpoint('CHECKPOINT: old\nCHECKPOINT: new state\nSTATUS: CONTINUE')).toBe('new state');
    expect(extractCheckpoint('**Checkpoint**: saved')).toBe('saved');
    expect(extractCheckpoint('CHECKPOINT:\nSTATUS: DONE')).toBeUndefined();
    expect(extractCheckpoint('no checkpoint here')).toBeUndefined();
    expect(extractCheckpoint('CHECKPOINT: ' + 'x'.repeat(5000))).toHaveLength(4000);
  });

  it('checks a stall before anything else and only while running', () => {
    const turns = [{ text: 'STATUS: DONE', status: 'done' as const }];
    const base = { goal: 'parser', turns, now: 100_000, lastActivity: 0, stallMs: 60_000 };
    expect(assess({ ...base, running: true })).toEqual({ health: 'stalled', note: 'No reply for 100 seconds. Retrying with the checkpoint.' });
    expect(assess({ ...base, running: false }).health).toBe('finished');
    expect(assess({ ...base, running: true, now: 60_000 }).health).toBe('finished');
  });

  it('does not call short or failed replies a loop or drift', () => {
    const repeated = 'same words repeated again and again for this reply '.repeat(2);
    const base = { goal: 'parser fixtures', running: false, now: 0, lastActivity: 0, stallMs: 1 };
    expect(assess({ ...base, turns: [1, 2, 3].map(() => ({ text: repeated, status: 'done' as const })) }).health).toBe('looping');
    expect(assess({ ...base, turns: [1, 2, 3].map(() => ({ text: 'short', status: 'done' as const })) }).health).toBe('healthy');
    expect(assess({ ...base, turns: [{ text: repeated, status: 'failed' }, { text: repeated, status: 'done' }, { text: repeated, status: 'done' }] }).health).toBe('healthy');
    const off = 'gardening weather notes about tomatoes and soil '.repeat(6);
    expect(assess({ ...base, turns: [{ text: off, status: 'done' }, { text: off + ' extra words', status: 'done' }] }).health).toBe('drifting');
    expect(assess({ ...base, turns: [{ text: off, status: 'done' }] }).health).toBe('healthy');
  });

  it('chooses the nudge by health, then by a missing status', () => {
    expect(nudgeFor('looping', false)).toBe(nudges.looping);
    expect(nudgeFor('drifting', true)).toBe(nudges.drifting);
    expect(nudgeFor('stalled', true)).toBe(nudges.stalled);
    expect(nudgeFor('healthy', false)).toBe(nudges.missingStatus);
    expect(nudgeFor('healthy', true)).toBe(nudges.next);
    expect(nudgeFor('finished', true)).toBe(nudges.next);
  });
});
