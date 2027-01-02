import { describe, expect, it } from 'vitest';
import { commandsRunOn, noCommandsHere } from '../src/main/sandbox';
import { fleetRules, offeredTools, runtimeRules } from '../src/main/fleet/steps';
import { toolNames } from '../src/main/tools';
import { commands_windows_only } from '../src/ui/locales/en';
import { localizeIssue } from '../src/ui/locales/zh-CN';

const local = { workspace: '/home/demo/app' };
const server = { ...local, server: { host: 'devbox', path: '/srv/app', id: 'a' } };

describe('a PC that cannot run commands', () => {
  it('runs them only on Windows', () => {
    expect(commandsRunOn('win32')).toBe(true);
    for (const platform of ['linux', 'darwin'] as const) expect(commandsRunOn(platform)).toBe(false);
    expect(noCommandsHere).toBe(commands_windows_only);
    expect(localizeIssue(noCommandsHere, 'x', text => text)).toContain('目前只能在 Windows 上运行命令');
  });

  it('does not offer them to a Fleet task, and says so', () => {
    for (const platform of ['linux', 'darwin'] as const) {
      expect(offeredTools(local, false, platform)).toEqual(['list_files', 'read_file', 'search_files', 'write_file', 'edit_file', 'ask_user', 'finish']);
      for (const rules of [fleetRules(local, false, platform), fleetRules({ ...local, reviewAfterPage: true }, false, platform), runtimeRules(local, [], platform)]) {
        expect(rules.join('\n')).not.toMatch(/run_command|\$env:/);
        expect(rules.join('\n')).toContain('You can\'t run commands on this computer.');
      }
    }
  });

  it('still offers them on Windows and for a task on a server', () => {
    expect(offeredTools(local, false, 'win32')).toContain('run_command');
    expect(fleetRules(local, false, 'win32').join('\n')).toContain('run_command');
    expect(runtimeRules(local, [], 'win32').join('\n')).toContain('$env:PORT');
    expect(offeredTools(server, false, 'linux')).toContain('run_command');
    expect(fleetRules(server, false, 'linux').join('\n')).toContain('run_command');
  });

  it('keeps every other tool of a task in a chat', () => {
    expect(toolNames('act', 5).filter(name => !toolNames('act', 3).includes(name))).toEqual(['run_command']);
  });
});
