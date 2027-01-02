import { afterEach, expect, it, vi } from 'vitest';
import { decodeHistory } from '../src/main/history-codec';
import { appAllowed, neverDriven } from '../src/main/drive/apps';
import { consentPlan, granted, grantMs, liveGrants, scopeOf, withGrant, withoutGrant } from '../src/main/drive/consent';
import { RefusedWindow } from '../src/main/drive/screen';
import { DriveSession, type DriveConsent } from '../src/main/drive/session';
import { setNativeLanguage } from '../src/main/native-text';
import type { DriveRequest } from '../src/drive-types';

const excel = { app: 'Excel', exe: 'EXCEL.EXE' };
const now = 1_800_000_000_000;
const scope = { to: 'fixture · this PC', picture: false, acts: true, automatic: true, full: false, listen: false };
const local = { kind: 'ollama' as const, id: 'test', name: 'Test', model: 'fixture', url: '' };
const request: DriveRequest = { mode: 'drive', goal: 'Click plus', vision: false };

afterEach(() => { vi.useRealTimers(); setNativeLanguage('en'); });

it('ends a grant after two hours, to the millisecond', () => {
  const list = withGrant(undefined, excel, scope, now);
  expect(granted(list, excel, scope, now)).toBe(true);
  expect(granted(list, { app: 'Renamed', exe: 'excel.exe' }, scope, now + grantMs - 1)).toBe(true);
  expect(granted(list, excel, scope, now + grantMs)).toBe(false);
  expect(liveGrants(list, now + grantMs)).toEqual([]);
});

it('matches the program file, never the name an app shows', () => {
  expect(granted(withGrant([], excel, scope, now), { app: 'Excel', exe: 'other.exe' }, scope, now)).toBe(false);
});

it('does not trust a grant from a clock that was set back, or a damaged one', () => {
  const list = withGrant([], excel, scope, now);
  expect(granted(list, excel, scope, now - 60_000)).toBe(false);
  for (const until of [Infinity, NaN, '9', undefined, now, now + grantMs + 1])
    expect(liveGrants([{ ...excel, until, scope }], now)).toEqual([]);
  for (const exe of ['excel', '..\\excel.exe', '', 5]) expect(liveGrants([{ app: 'Excel', exe, until: now + 1, scope }], now)).toEqual([]);
  expect(liveGrants('all', now)).toEqual([]);
});

it('renews instead of repeating an app, and forgets one that is removed', () => {
  const list = withGrant(withGrant([], excel, scope, now), excel, scope, now + 1000);
  expect(list).toEqual([{ ...excel, until: now + 1000 + grantMs, scope }]);
  expect(withoutGrant(list, 'excel.exe', now + 1000)).toEqual([]);
});

it('asks again when a later run does more than the owner agreed to', () => {
  const asked = (change: Partial<DriveRequest>, to = scope.to) => scopeOf({ ...request, ...change }, to);
  const may = (first: Partial<DriveRequest>, later: Partial<DriveRequest>, to?: string) => granted(withGrant([], excel, asked(first), now), excel, asked(later, to), now);
  expect(may({}, {})).toBe(true);
  expect(may({}, {}, 'hosted · https://example.com')).toBe(false);
  expect(may({}, { vision: true })).toBe(false);
  expect(may({}, { fullAuto: true })).toBe(false);
  expect(may({ mode: 'dry' }, {})).toBe(false);
  expect(may({ mode: 'guide' }, { mode: 'ask' })).toBe(false);
  // Less than that needs no new question.
  for (const later of [{}, { mode: 'dry' as const }, { mode: 'ask' as const }, { vision: false }]) expect(may({ vision: true, fullAuto: true }, later)).toBe(true);
  expect(may({ vision: true }, { mode: 'semantic' }, '')).toBe(true);
  expect(may({ mode: 'semantic' }, {})).toBe(false);
  for (const bad of [undefined, null, {}, { ...scope, to: 5 }, { ...scope, full: 'yes' }]) expect(liveGrants([{ ...excel, until: now + 1, scope: bad }], now)).toEqual([]);
});

it('does not broaden a physical-key grant or turn on the microphone without asking', () => {
  const permit = (first: Partial<DriveRequest>, next: Partial<DriveRequest>) => granted(
    withGrant([], excel, scopeOf({ ...request, ...first }, scope.to), now), excel,
    scopeOf({ ...request, ...next }, scope.to), now);
  expect(permit({ mode: 'ask' }, { mode: 'drive' })).toBe(false);
  expect(permit({ mode: 'drive' }, { mode: 'ask' })).toBe(true);
  for (const mode of ['semantic', 'ask', 'drive'] as const) {
    expect(permit({ mode }, { mode, listen: true })).toBe(false);
    expect(permit({ mode, listen: true }, { mode })).toBe(true);
  }
  expect(permit({ mode: 'dry' }, { mode: 'semantic' })).toBe(false);
  const legacy = { to: scope.to, picture: false, acts: true, full: false };
  expect(liveGrants([{ ...excel, until: now + 1, scope: legacy }], now)).toEqual([]);
});

it('asks again for distinct model routes on the same displayed origin', () => {
  const display = 'fixture · https://models.example';
  const prior = scopeOf(request, display, 'https://models.example/team-a');
  const later = scopeOf(request, display, 'https://models.example/team-b');
  const list = withGrant([], excel, prior, now);
  expect(granted(list, excel, prior, now)).toBe(true);
  expect(granted(list, excel, later, now)).toBe(false);
  expect(JSON.stringify(list)).not.toContain('/team-a');
});

it('requires renewed consent for Full auto when its policy expands, without discarding narrower grants', () => {
  const recipient = 'fixture · https://models.example';
  const endpoint = 'https://models.example/team-a';
  const ordinary = { ...request, vision: true, listen: true };
  const basic = scopeOf(ordinary, recipient, endpoint);
  const expanded = scopeOf({ ...ordinary, fullAuto: true }, recipient, endpoint);
  // A raw grant saved before Full auto expanded from Notepad and Calculator.
  const legacy = { ...excel, until: now + 60_000, scope: { ...basic, full: true } };
  expect(granted([legacy], excel, expanded, now)).toBe(false);
  expect(granted([legacy], excel, basic, now)).toBe(true);
  expect(granted([legacy], excel, scopeOf({ ...ordinary, mode: 'ask' }, recipient, endpoint), now)).toBe(true);
  expect(granted([legacy], excel, scopeOf(ordinary, recipient, 'https://models.example/team-b'), now)).toBe(false);
  expect(liveGrants([legacy], now)).toEqual([{ ...legacy, scope: basic }]);
  expect(granted(liveGrants([legacy], now), excel, expanded, now)).toBe(false);
  expect(JSON.stringify(liveGrants([legacy], now))).not.toContain('/team-a');
  expect(granted([legacy], excel, basic, legacy.until)).toBe(false);
  const { data } = decodeHistory(JSON.stringify({ driveGrants: [{ ...legacy, until: Date.now() + 60_000 }] }));
  expect(data.driveGrants?.[0].scope).toEqual(basic);
});

it('keeps only the explicit current Full policy on renewal and respects all the original scope limits', () => {
  const recipient = 'fixture · https://models.example';
  const endpoint = 'https://models.example/team-a';
  const full = scopeOf({ ...request, fullAuto: true }, recipient, endpoint);
  expect(full).toMatchObject({ full: true, fullPolicy: 2 });
  for (const policy of [undefined, 1, 3, '2', null, true]) {
    const stale = { ...excel, until: now + 60_000, scope: { ...full, fullPolicy: policy } };
    expect(granted([stale], excel, full, now), String(policy)).toBe(false);
    expect(liveGrants([stale], now)[0].scope).toEqual(scopeOf(request, recipient, endpoint));
  }
  const old = { ...excel, until: now + 60_000, scope: { ...scopeOf(request, recipient, endpoint), full: true } };
  const renewed = withGrant([old], excel, full, now);
  expect(renewed).toEqual([{ ...excel, until: now + grantMs, scope: full }]);
  expect(granted(renewed, excel, full, now)).toBe(true);
  expect(granted(renewed, excel, full, now + grantMs - 1)).toBe(true);
  expect(granted(renewed, excel, full, now + grantMs)).toBe(false);
  expect(granted(renewed, excel, full, now - 1)).toBe(false);
  expect(granted(renewed, excel, scopeOf({ ...request, fullAuto: true, listen: true }, recipient, endpoint), now)).toBe(false);
  expect(granted(renewed, excel, scopeOf({ ...request, fullAuto: true, vision: true }, recipient, endpoint), now)).toBe(false);
  expect(granted(renewed, excel, scopeOf({ ...request, fullAuto: true }, 'other model', endpoint), now)).toBe(false);
  expect(granted(renewed, excel, scopeOf({ ...request, fullAuto: true }, recipient, endpoint + '-other'), now)).toBe(false);
  expect(granted(renewed, { ...excel, exe: 'other.exe' }, full, now)).toBe(false);
  expect(JSON.stringify(renewed)).not.toContain('/team-a');
  const { data } = decodeHistory(JSON.stringify({ driveGrants: [{ ...excel, until: Date.now() + 60_000, scope: full }] }));
  expect(data.driveGrants?.[0].scope).toEqual(full);
});

it('reads saved grants with the rest of the settings', () => {
  const until = Date.now() + 60_000;
  const { data } = decodeHistory(JSON.stringify({ driveGrants: [{ ...excel, until, scope }, { ...excel, exe: 'word.exe', until: 1, scope }, { ...excel, exe: 'old.exe', until }] }));
  expect(data.driveGrants).toEqual([{ ...excel, until, scope }]);
});

it('keeps blocked apps blocked whatever was allowed', () => {
  for (const name of ['powershell', 'windowsterminal', 'keepass', '1password', 'bitwarden', 'consent', 'logonui', 'pagoda', 'orbit'])
    expect(neverDriven).toContain(name);
  for (const name of neverDriven) {
    expect(appAllowed({ app: 'Excel', exe: name + '.exe' }, { only: [name, 'Excel'], never: [] }), name).toBe(false);
    expect(appAllowed({ app: name.toUpperCase(), exe: 'excel.exe' }, { only: [], never: [] }), name).toBe(false);
  }
});

it('plans in at most six lines that start with the app, for every mode', () => {
  for (const language of ['en', 'zh-CN']) {
    setNativeLanguage(language);
    for (const mode of ['dry', 'guide', 'ask', 'drive', 'semantic'] as const) for (const vision of [false, true]) {
      const lines = consentPlan({ mode, goal: 'Sort the list', vision, listen: mode !== 'dry' && mode !== 'guide' }, 'Excel', 'fixture · https://example.com');
      expect(lines.length).toBeLessThanOrEqual(6);
      expect(lines[0]).toContain('Excel');
      expect(lines[0]).toContain('Sort the list');
      expect(lines.join('\n')).not.toMatch(/\{\d\}/);
      if (mode === 'semantic') expect(lines.join('\n')).not.toContain('https://example.com');
      else expect(lines.join('\n')).toContain('https://example.com');
    }
  }
});

it('names Full auto before the owner agrees to it', () => {
  const plan = { mode: 'drive' as const, goal: 'Add a note', vision: true, listen: true };
  for (const [language, name] of [['en', 'Full auto'], ['zh-CN', '全自动']] as const) {
    setNativeLanguage(language);
    const lines = consentPlan({ ...plan, fullAuto: true }, 'Notepad', 'fixture');
    expect(lines.length).toBeLessThanOrEqual(6);
    expect(lines.join('\n')).toContain(name);
    expect(consentPlan(plan, 'Notepad', 'fixture').join('\n')).not.toContain(name);
  }
});

function fixture(consent: DriveConsent) {
  const controls = [{ id: 1, label: 'Plus', kind: 'button' }];
  const port = {
    close: vi.fn(), pause: vi.fn(), resume: vi.fn(), again: vi.fn(), point: vi.fn(), execute: vi.fn(),
    identify: vi.fn().mockResolvedValue({ app: 'Calculator', exe: 'CalculatorApp.exe' }),
    read: vi.fn().mockResolvedValue({ app: 'Calculator', exe: 'CalculatorApp.exe', controls }),
  };
  const next = vi.fn().mockResolvedValueOnce({ op: 'click', id: 1 }).mockResolvedValue({ op: 'done' });
  const open = vi.fn((..._options: unknown[]) => port);
  const session = new DriveSession(open as never, next, undefined, undefined, undefined, undefined, undefined, undefined, consent);
  return { session, port, next, open, run: (value: DriveRequest = request) => session.runForTask(value, local, vi.fn(), vi.fn()) };
}

it('asks with only the app name known, before any control is read', async () => {
  const consent = vi.fn(async () => {
    expect(port.read).not.toHaveBeenCalled();
    expect(port.close).toHaveBeenCalledOnce();
    return true;
  });
  const { port, open, run } = fixture(consent);
  expect(await run()).toContain('Finished in Calculator');
  expect(consent).toHaveBeenCalledExactlyOnceWith({ app: 'Calculator', exe: 'CalculatorApp.exe' }, expect.objectContaining(request), local, expect.any(AbortSignal));
  // The question uses a helper that cannot send input.
  expect(open.mock.calls.map(call => call[4])).toEqual([true, false]);
});

it('reads and sends nothing after Cancel', async () => {
  const { port, next, open, run, session } = fixture(async () => false);
  expect(await run()).toBe('Drive wasn’t allowed to use Calculator. Nothing was read.');
  expect(open).toHaveBeenCalledOnce();
  expect(port.read).not.toHaveBeenCalled();
  expect(next).not.toHaveBeenCalled();
  expect(session.busy).toBe(false);
});

it('stops when another program is behind Pagoda after the answer', async () => {
  const { port, next, run } = fixture(async () => true);
  port.read.mockResolvedValue({ app: 'Calculator', exe: 'Other.exe', controls: [] });
  expect(await run()).toContain('Drive stopped');
  expect(next).not.toHaveBeenCalled();
});

it('never asks about a blocked app', async () => {
  const consent = vi.fn(async () => true);
  const { port, run } = fixture(consent);
  port.identify.mockRejectedValue(new RefusedWindow('Terminal'));
  expect(await run()).toContain('not allowed in Terminal');
  expect(consent).not.toHaveBeenCalled();
});

it('stops while the question is open, and starts the clock after the answer', async () => {
  const stopped = fixture(() => new Promise(() => { setTimeout(() => stopped.session.stop(), 0); }));
  expect(await stopped.run()).toBe('Drive didn’t start in Calculator. Nothing was read.');
  expect(stopped.session.busy).toBe(false);
  expect(stopped.port.read).not.toHaveBeenCalled();
});
