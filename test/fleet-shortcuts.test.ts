import { describe, expect, it, vi } from 'vitest';
import { fleetAction } from '../src/ui/fleet-shortcuts';
import { dot, WaitingSign, windowTitle } from '../src/main/waiting-sign';

const press = (key: string, extra: object = {}) => ({ key, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, repeat: false, isComposing: false, defaultPrevented: false, ...extra });

describe('keys on the task list', () => {
  it('knows its keys', () => {
    expect(['j', 'K', ' ', 'a', 'r', 'x', 'Enter', '1'].map(key => fleetAction(press(key)))).toEqual(['next', 'previous', 'peek', 'approve', 'review', undefined, undefined, undefined]);
    expect(fleetAction(press('x', { ctrlKey: true }))).toBe('stop');
    expect(fleetAction(press('x', { metaKey: true }))).toBeUndefined();
    expect(fleetAction(press('x', { metaKey: true }), true)).toBe('stop');
    expect(fleetAction(press('a', { ctrlKey: true }))).toBeUndefined();
  });

  it('lets a held key move but never answer, stop or remove', () => {
    const held = { repeat: true };
    expect(fleetAction(press('j', held))).toBe('next');
    for (const key of ['a', 'r', ' ']) expect(fleetAction(press(key, held))).toBeUndefined();
    expect(fleetAction(press('x', { ctrlKey: true, repeat: true }))).toBeUndefined();
    for (const extra of [{ isComposing: true }, { defaultPrevented: true }, { shiftKey: true }, { altKey: true }]) expect(fleetAction(press('a', extra))).toBeUndefined();
  });
});

describe('the sign for waiting tasks', () => {
  it('counts them in the window title', () => {
    expect([0, 1, 2].map(windowTitle)).toEqual(['Pagoda', '1 needs you - Pagoda', '2 need you - Pagoda']);
  });

  it('touches the window only when the number changes', () => {
    const desk = { title: vi.fn(), badge: vi.fn() }, sign = new WaitingSign(desk);
    sign.show(0);
    expect(desk.title).not.toHaveBeenCalled();
    sign.show(2); sign.show(2); sign.show(0);
    expect(desk.title.mock.calls).toEqual([['2 need you - Pagoda'], ['Pagoda']]);
    expect(desk.badge.mock.calls).toEqual([[2, '2 need you - Pagoda'], [0, '']]);
  });

  it('draws a round dot with clear corners', () => {
    const pixels = dot();
    expect(pixels.length).toBe(16 * 16 * 4);
    expect(pixels[3]).toBe(0);
    expect([...pixels.subarray((8 * 16 + 8) * 4, (8 * 16 + 8) * 4 + 4)]).toEqual([61, 197, 255, 255]);
  });
});
