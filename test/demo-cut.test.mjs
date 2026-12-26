import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { captions, cuts, filter } from '../scripts/demo-cut.mjs';

const guide = readFileSync(new URL('../docs/launch/CAPTURE.md', import.meta.url), 'utf8');

describe('the demo cuts', () => {
  it('have the planned lengths', () => {
    expect(Object.entries(cuts).map(([name, { min, max }]) => [name, min, max])).toEqual([['desktop', 30, 45], ['android', 15, 30], ['walkthrough', 60, 90]]);
  });

  it.each(Object.entries(cuts))('%s has captions without gaps in both languages, the same as in the guide', (_, cut) => {
    let end = 0;
    for (const shot of cut.shots) {
      expect(shot.from).toBe(end);
      expect(shot.to).toBeGreaterThan(shot.from);
      end = shot.to;
      expect(shot.en).toMatch(/^[\x20-\x7e]+$/);
      expect(shot['zh-CN']).toMatch(/[\u4e00-\u9fff]/);
      expect(guide).toContain(`| ${shot.from} to ${shot.to} | ${shot.picture} | ${shot.en} | ${shot['zh-CN']} |`);
    }
    expect(end).toBeGreaterThanOrEqual(cut.min);
    expect(end).toBeLessThanOrEqual(cut.max);
    expect(cut.shots.some(shot => /Waits are shortened/.test(shot.en) && /等待时间已缩短/.test(shot['zh-CN']))).toBe(true);
  });

  it('refuses an uncropped phone recording before opening it', () => {
    for (const args of [[], ['--top', '0']]) {
      const run = spawnSync(process.execPath, ['scripts/demo-cut.mjs', 'android', 'en', 'raw.mp4', 'out.mp4', ...args], { encoding: 'utf8' });
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('phone status bar');
    }
  });

  it('writes one timed line for each caption and keeps the captions below the picture', () => {
    const text = captions(cuts.walkthrough, 'en');
    expect(text.match(/^Dialogue: /gm)).toHaveLength(cuts.walkthrough.shots.length);
    expect(text).toContain('Dialogue: 0:01:02.00,0:01:11.00,Caption,Changed your mind? Undo it.');
    expect(filter(cuts.android, 96)).toContain('crop=iw:ih-96:0:96,scale=1080:1770:');
    expect(filter(cuts.android, 97)).toContain('crop=iw:ih-98:0:98,scale=1080:1770:');
  });
});
