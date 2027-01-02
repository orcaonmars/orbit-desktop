import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import RewindRefused from '../src/ui/rewind-refused';
import type { RewindRefusal } from '../src/rewind';
import { mcpErrorMessage, rewindEdited, rewindErrorMessage, friendlyError } from '../src/friendly-error';
import { httpFailure } from '../src/main/mcp/http';
import { fleetLimits } from '../src/fleet-types';
import { personalSkillProblem } from '../src/main/skills';
import { ComposerMenu, helpText } from '../src/ui/composer-menu';
import { ErrorNote } from '../src/ui/error-note';
import { budgetProblem } from '../src/ui/fleet';
import { RewindMenu } from '../src/ui/message-actions';

const source = (file: string) => readFileSync(path.join(__dirname, '..', 'src', ...file.split('/')), 'utf8').replace(/\r\n/g, '\n');
const banned = /—|!/;
const noop = () => {};

describe('MCP servers over HTTP', () => {
  it('picks a plain message for each kind of HTTP failure', () => {
    expect(httpFailure(401, false)).toBe('http-refused');
    expect(httpFailure(403, true)).toBe('http-refused');
    expect(httpFailure(404, false)).toBe('http-not-found');
    expect(httpFailure(404, true)).toBe('http-session');
    expect(httpFailure(504, false)).toBe('http-timeout');
    expect(httpFailure(500, false)).toBe('http-status');
  });

  it('names the server and what to check, without raw status codes', () => {
    const cases = [
      ['http-refused', 'Check its headers in mcp.json'],
      ['http-not-found', 'Check its URL in mcp.json'],
      ['http-timeout', 'its URL in mcp.json is right'],
      ['http-unreachable', 'Check your connection and its URL in mcp.json'],
      ['http-unreadable', 'Streamable HTTP'],
      ['http-session', 'Choose Check in Settings'],
    ] as const;
    for (const [failure, hint] of cases) {
      const message = mcpErrorMessage('Docs search', failure);
      expect(message).toContain('Docs search');
      expect(message).toContain(hint);
      expect(message).not.toMatch(/HTTP \d{3}|\b[45]\d\d\b/);
      expect(message).not.toMatch(banned);
      // ErrorNote shows messages Pagoda wrote as they are.
      expect(friendlyError(message, 'Docs search').message).toBe(message);
    }
  });

  it('uses the shared messages in the HTTP client', () => {
    const text = source('main/mcp/http.ts');
    expect(text).toContain("mcpErrorMessage(name, 'http-unreachable')");
    expect(text).toContain("mcpErrorMessage(name, 'http-timeout')");
    expect(text).not.toContain('answered with HTTP');
  });

  it('labels each Check button with its server and shows a failure once', () => {
    const text = source('ui/fleet-keys.tsx');
    expect(text).toContain("aria-label={(checking === server.name ? 'Checking ' : 'Check ') + server.name}");
    expect(text.match(/server\.error && </g)?.length).toBe(1);
  });
});

describe('fleet time budget', () => {
  it('accepts an empty field or a value in range', () => {
    expect(budgetProblem('')).toBeUndefined();
    expect(budgetProblem('  ')).toBeUndefined();
    expect(budgetProblem('1.5')).toBeUndefined();
    expect(budgetProblem(String(fleetLimits.maxBudgetHours))).toBeUndefined();
  });

  it('explains a value Fleet cannot use in calm words', () => {
    for (const value of ['0', '-2', '1e9', 'abc', String(fleetLimits.maxBudgetHours + 1)]) {
      const message = budgetProblem(value);
      expect(message).toBe(`Enter a time budget from ${fleetLimits.minBudgetHours} to ${fleetLimits.maxBudgetHours} hours, or leave it empty for no limit.`);
      expect(message).not.toMatch(banned);
    }
  });

  it('ties the message to the field', () => {
    const text = source('ui/fleet.tsx');
    expect(text).toContain("aria-describedby={budgetError ? 'fleet-budget-error' : undefined}");
    expect(text).toContain('<ErrorNote id="fleet-budget-error" error={budgetError}/>');
    expect(text).toContain('disabled={busy || Boolean(budgetError)');
  });
});

describe('error note', () => {
  it('can carry an id so a field can point at it', () => {
    expect(renderToStaticMarkup(<ErrorNote id="hint" error="Use a shorter name."/>)).toBe('<p id="hint" class="error" role="alert">Use a shorter name.</p>');
  });
});

describe('files that were not put back', () => {
  it('says why, that nothing changed, and offers a branch', () => {
    const shown = (refusal: RewindRefusal, branch?: () => void) => renderToStaticMarkup(<RewindRefused refusal={refusal} branch={branch} dismiss={noop}/>);
    const one = shown({ why: 'committed', files: ['guide/tides.md'] }, noop);
    expect(one).toContain('guide/tides.md is in a newer commit');
    expect(one).toContain('Nothing was changed.');
    expect(one).toContain('Branch from here');
    expect(shown({ why: 'committed', files: ['a.md', 'b.md'] }, noop)).toContain('2 files are in newer commits');
    expect(shown({ why: 'edited', files: [] }, noop)).toContain('changed after Pagoda’s last edit');
    expect(shown({ why: 'edited', files: [] })).not.toContain('Branch from here');
  });
});

describe('rewind', () => {
  it('names the menu and keeps the choices keyboard operable', () => {
    const screen = renderToStaticMarkup(<RewindMenu effects={{ messages: 2, files: 1 }} rewind={noop} branch={noop}/>);
    expect(screen).toContain('role="group" aria-label="Rewind"');
    const at = ['Rewind chat and files', 'Rewind chat only', 'Undo file changes only', 'Branch from here', 'Cancel'].map(label => screen.indexOf('>' + label + '<'));
    expect(at.every(index => index > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(screen).toContain('Restores 1 file');
    expect(screen).toContain('Changes made by commands aren’t undone.');
    const text = source('ui/message-actions.tsx');
    expect(text).toContain('onKeyDown={event => moveFocus(event)}');
    expect(text).toContain('opener.current?.focus()');
  });

  it('says plainly that nothing changed when the files cannot be rewound', () => {
    const denied = rewindErrorMessage(Object.assign(new Error('EACCES: permission denied, open'), { code: 'EACCES' }));
    expect(denied).toContain('Nothing was changed.');
    expect(denied).toContain('permissions');
    expect(rewindErrorMessage(new Error('EBUSY: resource busy'))).toContain('open in another app');
    expect(rewindErrorMessage(new Error('something odd'))).toBe("Pagoda couldn’t rewind the files. Nothing was changed. Try again.");
    for (const code of ['EACCES', 'EBUSY', 'ENOSPC', 'EOTHER']) {
      const message = rewindErrorMessage({ code, message: path.join('folder', 'secret.txt') });
      expect(message).not.toContain('secret.txt');
      expect(message).not.toMatch(banned);
    }
    expect(source('main/index.ts')).toContain('const reason = rewindErrorMessage(error);');
    expect(rewindErrorMessage(new Error('A file changed since review. Review a fresh proposal.'))).toBe(rewindEdited);
  });
});

describe('skills in the slash menu', () => {
  it('says when there are no skills yet', () => {
    const text = helpText([], true);
    expect(text).toContain('## Your skills\n\nNo skills found yet. See Skills below to add one.');
    expect(helpText([{ name: 'deploy', description: 'Ship it', source: 'workspace', body: 'x', skill: true }], true)).not.toContain('No skills found yet');
  });

  it('treats a missing skills folder as no skills, not as a problem', async () => {
    const data = mkdtempSync(path.join(os.tmpdir(), 'orbit-skills-'));
    try {
      expect(await personalSkillProblem(data)).toBeUndefined();
      mkdirSync(path.join(data, 'skills'));
      expect(await personalSkillProblem(data)).toBeUndefined();
    } finally { rmSync(data, { recursive: true, force: true }); }
  });

  it('explains a skills folder that is not a folder', async () => {
    const data = mkdtempSync(path.join(os.tmpdir(), 'orbit-skills-'));
    try {
      writeFileSync(path.join(data, 'skills'), 'x');
      const problem = await personalSkillProblem(data);
      expect(problem?.message).toContain("isn’t a folder");
      expect(problem?.message).not.toContain(data);
    } finally { rmSync(data, { recursive: true, force: true }); }
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('explains a skills folder Pagoda cannot read, keeping the raw text for the tooltip', async () => {
    const data = mkdtempSync(path.join(os.tmpdir(), 'orbit-skills-'));
    const folder = path.join(data, 'skills');
    try {
      mkdirSync(folder);
      chmodSync(folder, 0o000);
      const problem = await personalSkillProblem(data);
      expect(problem?.message).toBe("Pagoda can’t read your skills folder, so your personal skills are missing from the menu. Check the folder’s permissions in Pagoda’s data folder, then type / again.");
      expect(problem?.detail).toMatch(/EACCES/);
    } finally {
      chmodSync(folder, 0o700);
      rmSync(data, { recursive: true, force: true });
    }
  });

  it('shows the skills folder problem in the slash menu with the raw text in the tooltip', () => {
    const screen = renderToStaticMarkup(<ComposerMenu label="Commands" options={[]} selected={0} empty="No command or skill starts with /x."
      problem={{ message: "Pagoda can’t read your skills folder.", detail: 'EACCES: permission denied' }} choose={noop} hover={noop}/>);
    expect(screen).toContain('<p class="composer-menu-empty">No command or skill starts with /x.</p>');
    expect(screen).toContain('role="alert" title="EACCES: permission denied">Pagoda can’t read your skills folder.</p>');
  });

  it('mentions skills when nothing matches what was typed', () => {
    expect(source('ui/index.tsx')).toContain('uiText(en.composer_no_commands, token.query)');
    expect(source('ui/locales/en.ts')).toContain('No command or skill starts with /{0}. Press Enter to send it as text.');
  });
});

describe('font choices', () => {
  it('ties a font name problem to its field', () => {
    const text = source('ui/settings.tsx');
    expect(text).toContain("aria-describedby={error ? id + '-error' : undefined}");
    expect(text).toContain("<ErrorNote id={id + '-error'} error={error}/>");
  });
});
