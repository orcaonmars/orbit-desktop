import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { frameColor, frameColors, setFrameAccent } from '../src/main/drive/frame';
import { helperEnvironment } from '../src/main/drive/screen';
import { accentNames, type Accent } from '../src/shared';

it('frames the screen in the accent the owner chose, as theme.css has it on dark', () => {
  const css = readFileSync('src/ui/theme.css', 'utf8');
  expect(Object.keys(frameColors).sort()).toEqual(Object.keys(accentNames).sort());
  for (const [accent, color] of Object.entries(frameColors)) {
    const own = new RegExp(':root\\[data-accent=' + accent + '\\] \\{ --accent: #(\\w{6})').exec(css)?.[1];
    expect(color, accent).toBe(own ?? /--accent: #(\w{6})/.exec(css)![1]);
  }
  setFrameAccent(() => 'tide');
  expect(helperEnvironment().ORBIT_ACCENT).toBe('5FD0BF');
  setFrameAccent(() => 'pink' as Accent);
  expect(frameColor()).toBe(frameColors.signal);
  setFrameAccent(() => undefined);
  expect(frameColor()).toBe(frameColors.signal);
});
