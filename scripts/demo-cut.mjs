// Puts the captions from docs/launch/cuts.json under a recording. Needs FFmpeg. See docs/launch/CAPTURE.md.
//   node scripts/demo-cut.mjs <desktop|android|walkthrough> <en|zh-CN> <recording> <result.mp4> [--top <pixels>]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const cuts = JSON.parse(readFileSync(new URL('../docs/launch/cuts.json', import.meta.url), 'utf8'));
const fonts = { en: 'Segoe UI', 'zh-CN': 'Microsoft YaHei' };
const band = 150;
const time = seconds => '0:' + String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0') + '.00';

/** The captions as a subtitle file, centered in the band below the picture. */
export function captions({ width, height, shots }, language) {
  const size = width > height ? 50 : 46;
  return ['[Script Info]', 'ScriptType: v4.00+', 'PlayResX: ' + width, 'PlayResY: ' + height, 'WrapStyle: 0', '', '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, BackColour, Bold, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV',
    `Style: Caption,${fonts[language]},${size},&H00EAF0F3,&H00000000,0,1,0,0,2,40,40,${Math.round((band - size * 1.3) / 2)}`, '', '[Events]',
    'Format: Start, End, Style, Text', ...shots.map(shot => `Dialogue: ${time(shot.from)},${time(shot.to)},Caption,${shot[language]}`), ''].join('\n');
}
/** Cuts the top off, fits the picture above the band and draws the captions. */
export function filter({ width, height }, top) {
  // The crop filter can round an odd offset down for 4:2:0 video. Keep that last status bar pixel out.
  top += top % 2;
  const space = height - band;
  return `crop=iw:ih-${top}:0:${top},scale=${width}:${space}:force_original_aspect_ratio=decrease:force_divisible_by=2,`
    + `pad=${width}:${height}:(ow-iw)/2:(${space}-ih)/2:color=0x0b0c0e,setsar=1,fps=30,ass=captions.ass`;
}

function main([name, language, recording, result, ...rest]) {
  const cut = Object.hasOwn(cuts, name ?? '') && cuts[name], top = rest.length ? Number(rest[1]) : 0;
  if (!cut || !Object.hasOwn(fonts, language ?? '') || !result || rest.length && (rest.length !== 2 || rest[0] !== '--top') || !Number.isInteger(top) || top < 0)
    throw new Error('Use: node scripts/demo-cut.mjs <' + Object.keys(cuts).join('|') + '> <' + Object.keys(fonts).join('|') + '> <recording> <result.mp4> [--top <pixels>]');
  if (name === 'android' && !top) throw new Error('Measure the phone status bar and use --top with its height in pixels.');
  if (existsSync(result)) throw new Error(result + ' already exists. Choose another name.');
  const run = (program, args, options) => {
    const { status, stdout, error } = spawnSync(program, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...options });
    if (error?.code === 'ENOENT') throw new Error('Install FFmpeg first.');
    if (error || status) throw error ?? new Error(program + ' failed.');
    return stdout;
  };
  const seconds = Number(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', resolve(recording)]));
  if (!(seconds >= cut.min && seconds <= cut.max)) throw new Error(`This cut should take ${cut.min} to ${cut.max} seconds, and the recording takes ${Math.round(seconds)}. Trim it first.`);
  const folder = mkdtempSync(join(tmpdir(), 'orbit-cut-'));
  try {
    writeFileSync(join(folder, 'captions.ass'), captions(cut, language));
    run('ffmpeg', ['-v', 'error', '-n', '-i', resolve(recording), '-vf', filter(cut, top), '-an', '-map_metadata', '-1', '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', resolve(result)], { cwd: folder });
  } finally { rmSync(folder, { recursive: true, force: true }); }
  console.log('Saved ' + result + '. Watch it to the end before you use it.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
