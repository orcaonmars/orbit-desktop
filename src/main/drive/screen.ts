import { helperPath } from '../helper-path';
import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { driveKinds, isEditor, type DriveApps, type DriveKind } from '../../drive-types';
import { appAllowed, neverDriven } from './apps';
import { instructs } from './consequence';
import { reviewFullAuto } from './full-auto';
import { onFloor, review, reviewSemantic } from './gate';
import { guideTargets, type GuideMark } from './guide';
import { driveLimits, privateText, type Action } from './planner';
import type { PictureSize, PictureView } from './pointing';
import { decodeNativeTiming } from './timing';
import type { Level } from './gate';
import { stricterLevel } from './decision-review';
import { nativeLanguage } from '../native-text';
import { frameColor } from './frame';
import { WindowObservations, type FrameChange } from './markedFrames';

export interface Control {
  id: number;
  kind: DriveKind;
  label: string;
  focused: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Kept so IDs match the helper's list, but never shown to the model or used as a target. */
  hidden?: true;
  /** The full name Windows gave is on the safety floor, even if the shorter one shown here is not. Never sent to a model. */
  guarded?: true;
}

export interface Reading {
  app: string;
  exe: string;
  controls: Control[];
  /** Local observation only. It never authorizes input. */
  change?: FrameChange;
  /** Positive native proof of complete, locally verified Full auto context. Never sent to the model. */
  autoContext?: true;
  frame?: Buffer;
  /** A name in this window spoke to the model. Its control is hidden. */
  instructs?: true;
  /** Set when the frame is a picture of the window itself. */
  view?: PictureView;
}

const invalid = () => new Error('Drive could not verify the foreground window.');

/** A control name as the model sees it, or undefined when it should stay on this PC. */
export function cleanLabel(raw: string) {
  const text = raw.replace(/\p{Cf}/gu, '').replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ').trim();
  // Classify the unshortened name in its normalized form, never the visible excerpt.
  const classification = text.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '').replace(/\s+/g, ' ');
  if (raw.length > 100 || !text || text === '[withheld credential]' || text === '[prompt injection withheld]'
      || privateText.test(classification) || /@|https?:|www\.|\\\\/i.test(classification)) return undefined;
  return text.length > 60 ? text.slice(0, 59).trimEnd() + '…' : text;
}

/** The most a picture may be. The masked overview is far smaller than a picture of the window. */
const overview = { characters: 512_000, edge: 800 }, pictured = { characters: 4_000_000, edge: 1920 };
const whole = (value: unknown, least: number): value is number => Number.isSafeInteger(value) && value as number >= least && value as number <= 65536;

function appName(value: unknown) {
  return typeof value === 'string' && /^[\p{L}\p{N} _.()&+-]{1,60}$/u.test(value) ? value : undefined;
}

export class RefusedWindow extends Error {}
/** Windows can't listen for "stop", so the session didn't start. */
export class DeafSession extends Error {}

export class ScreenReader {
  private previous?: string;

  identify(raw: unknown, apps: DriveApps) {
    if (!raw || typeof raw !== 'object' || Object.keys(raw).length !== 2) throw invalid();
    const record = raw as Record<string, unknown>;
    const app = appName(record.app), exe = appName(record.exe);
    if (!app || !exe || !/\.exe$/i.test(exe)) throw invalid();
    if (!appAllowed({ app, exe }, apps)) throw new RefusedWindow(app);
    return { app, exe };
  }

  decode(raw: unknown, vision: boolean | PictureSize): Reading {
    if (!raw || typeof raw !== 'object') throw invalid();
    const { app, exe, items, png, view, autoContext } = raw as Record<string, unknown>;
    const real = typeof vision === 'object', most = real ? pictured : overview;
    const contextSignal = Object.hasOwn(raw, 'autoContext');
    const name = appName(app), file = appName(exe);
    const fields = ['app', 'exe', 'items', 'png', ...(real ? ['view'] : []), ...(contextSignal ? ['autoContext'] : [])];
    if (Object.keys(raw).length !== fields.length || !fields.every(key => Object.hasOwn(raw, key))
        || (contextSignal && (real || typeof autoContext !== 'boolean')) || !name || !file || !/\.exe$/i.test(file)
        || (neverDriven as readonly string[]).includes(file.toLowerCase().replace(/\.exe$/, ''))
        || !Array.isArray(items) || !items.length || items.length > driveLimits.controls
        || typeof png !== 'string' || png.length > most.characters) throw invalid();
    let spoken = false as boolean;
    const controls = items.map((item, index): Control => {
      if (!item || typeof item !== 'object') throw invalid();
      const { kind, label, x, y, width, height, focused, hidden = false } = item;
      if (Object.keys(item).length !== (Object.hasOwn(item, 'hidden') ? 8 : 7) || typeof hidden !== 'boolean' || typeof focused !== 'boolean' || typeof label !== 'string' || label.length > 120
          || !(driveKinds as readonly string[]).includes(kind)
          || ![x, y, width, height].every(v => Number.isSafeInteger(v) && Math.abs(v) <= 65536)
          || width < 6 || height < 6) throw invalid();
      const control: Control = { id: index + 1, kind, label: '', x, y, width, height, focused };
      const text = cleanLabel(label);
      // Text fields and documents keep only a short, plain name such as "Search". Their contents are never read.
      if (isEditor({ kind })) {
        control.label = text && text.length <= 40 && !/\d/.test(text) ? text : kind;
        // Do not turn a private editor name into an ordinary, actionable field.
        if (!text && label.trim()) control.hidden = true;
      } else if (text) control.label = text;
      else { control.label = kind; control.hidden = true; }
      // The helper refuses every step on these, such as a control whose full name is over 100 characters.
      if (hidden) {
        control.label = kind;
        control.hidden = true;
      }
      if (label === '[prompt injection withheld]' || instructs(label)) {
        spoken = true;
        control.label = kind;
        control.hidden = true;
      }
      if (!control.hidden && onFloor(kind, label)) control.guarded = true;
      return control;
    });
    const found = { app: name, exe: file, controls, ...(spoken && { instructs: true as const }),
      ...(autoContext === true && { autoContext: true as const }) };
    if (!vision && png === '') return found;
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(png)) throw invalid();
    const image = Buffer.from(png, 'base64');
    if (image.length < 24 || image.toString('hex', 0, 8) !== '89504e470d0a1a0a'
        || [16, 20].some(i => !image.readUInt32BE(i) || image.readUInt32BE(i) > most.edge)) throw invalid();
    if (real) {
      if (!view || typeof view !== 'object' || Object.keys(view).length !== 4) throw invalid();
      const { x, y, width, height } = view as Record<string, unknown>;
      if (!whole(x, -65536) || !whole(y, -65536) || !whole(width, 1) || !whole(height, 1)) throw invalid();
      return { ...found, frame: image,
        view: { x, y, width, height, pictureWidth: image.readUInt32BE(16), pictureHeight: image.readUInt32BE(20) } };
    }
    const hash = createHash('sha256').update(image).digest('hex');
    const frame = vision && hash !== this.previous ? image : undefined;
    if (vision) this.previous = hash;
    return { ...found, frame };
  }
}

/** The helper gets only what it needs: the Windows folder, the language for its on-screen captions and the color of its frame. */
export function helperEnvironment(): NodeJS.ProcessEnv {
  return { SystemRoot: process.env.SystemRoot, ORBIT_LANGUAGE: nativeLanguage(), ORBIT_ACCENT: frameColor() };
}

/** Opens one program from the Start menu by its exact name. The helper refuses anything that isn't a single, allowed program. */
export function openStartApp(name: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    execFile(helperPath('OrbitDrive.exe'), ['--open-app', name], { windowsHide: true, encoding: 'utf8', maxBuffer: 1024, timeout: 15_000,
      signal, env: helperEnvironment() }, (error, output) => {
      if (error || output.trim() !== '{"opened":true}') reject(invalid());
      else resolve();
    });
  });
}

// One short-lived child per explicit session. No filesystem or chat history is involved.
export function openScreen(enabled: boolean, signal: AbortSignal, interrupt: (reason?: 'pause') => void = () => {},
  app = 'any', dry: boolean | 'guide' | 'semantic' | 'guide-voice' | 'full' = true, apps: () => DriveApps = () => ({ only: [], never: [] }), listen = false) {
  if (!enabled || signal.aborted || process.platform !== 'win32' || (app !== 'any' && !appName(app))) throw invalid();
  const preview = dry === true || dry === 'guide' || dry === 'guide-voice';
  const child = spawn(helperPath('OrbitDrive.exe'), ['--session', app, typeof dry === 'string' ? dry : dry ? 'preview' : 'input', ...(listen && !preview ? ['listen'] : [])], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: helperEnvironment(),
  });
  const reader = new ScreenReader();
  const observations = new WindowObservations();
  let buffer = '';
  let pending: { resolve(value: unknown): void; reject(error: Error): void } | undefined;
  let timeout: NodeJS.Timeout;
  let closed = false;
  let paused = false;
  let pauseTimeout: NodeJS.Timeout | undefined;
  let current: Reading | undefined;
  // The reading behind the step that just ran, until something else is asked of the helper.
  let settled: Reading | undefined;
  function close() {
    if (closed) return;
    closed = true;
    observations.clear();
    clearTimeout(timeout);
    signal.removeEventListener('abort', close);
    current = settled = undefined;
    clearTimeout(pauseTimeout);
    child.kill();
    hear(false);
    pending?.reject(invalid());
    pending = undefined;
    buffer = '';
  }
  // Nothing is read before Windows says that it hears.
  let hear: (heard: boolean) => void = () => {};
  const listening = listen && !preview ? new Promise<boolean>(resolve => { hear = resolve; }) : Promise.resolve(true);
  signal.addEventListener('abort', close, { once: true });
  function lost() {
    if (!closed) {
      close();
      interrupt();
    }
  }
  child.on('error', lost).on('exit', lost);
  child.stdin.on('error', lost);
  child.stdout.on('error', lost).setEncoding('utf8').on('data', (chunk: string) => {
    buffer += chunk;
    if (buffer.length > 5_500_000) return lost();
    while (!closed && buffer.includes('\n')) {
      const end = buffer.indexOf('\n');
      try {
        const reply = JSON.parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        if (typeof reply?.listening === 'boolean') {
          if (!listen || Object.keys(reply).length !== 1) return lost();
          hear(reply.listening);
          continue;
        }
        if (reply?.paused === true) {
          if (preview || paused || Object.keys(reply).length !== 1) return lost();
          clearTimeout(pauseTimeout);
          clearTimeout(timeout);
          paused = true;
          observations.clear();
          current = settled = undefined;
          pending?.reject(invalid());
          pending = undefined;
          interrupt('pause');
          continue;
        }
        if (!pending || reply?.error) return lost();
        pending.resolve(reply);
        pending = undefined;
        clearTimeout(timeout);
      } catch { return lost(); }
    }
  });
  function request(line: string, ms: number) {
    if (pending || closed || signal.aborted || paused !== (line === 'resume')) throw invalid();
    return new Promise<unknown>((resolve, reject) => {
      pending = { resolve, reject };
      timeout = setTimeout(lost, ms);
      child.stdin.write(line + '\n');
    });
  }
  return {
    close,
    /** Whether "stop" can be said aloud. True at once if nobody asked for that. */
    listening: () => listening,
    /** Names the app in the foreground. No control is read. */
    async identify() {
      current = settled = undefined;
      try {
        const found = reader.identify(await request('identify', 10_000), apps());
        if (closed || paused || signal.aborted) throw invalid();
        return found;
      } catch (error) {
        if (!paused) close();
        if (error instanceof RefusedWindow) throw error;
        throw invalid();
      }
    },
    pause() {
      if (preview || closed || paused || signal.aborted) throw invalid();
      current = undefined;
      observations.clear();
      pauseTimeout = setTimeout(lost, 2500);
      child.stdin.write('pause\n');
    },
    async resume() {
      if (preview || !paused) throw invalid();
      const reply = await request('resume', 5000);
      if (closed || JSON.stringify(reply) !== '{"resumed":true}') { close(); throw invalid(); }
      paused = false;
    },
    /** `true` reads the masked overview. A size reads a picture of the window itself, with private parts blacked out. */
    async read(vision: boolean | PictureSize) {
      current = settled = undefined;
      if (dry === 'semantic' && vision) throw invalid();
      try {
        const identity = reader.identify(await request('identify', 10_000), apps());
        if (closed || paused || signal.aborted) throw invalid();
        // Large windows such as web pages can take a few seconds to read twice.
        const raw = await request(typeof vision === 'object' ? 'read-window ' + vision.edge + ' ' + vision.kilopixels
          : vision ? 'read-image' : 'read', 20_000);
        if (closed || paused) throw invalid();
        current = reader.decode(raw, vision);
        if (identity.app !== current.app || identity.exe !== current.exe || !appAllowed(current, apps())) throw invalid();
        const change = observations.record(current);
        if (change) current.change = change;
        return current;
      } catch (error) {
        if (!paused) close();
        if (error instanceof RefusedWindow) throw error;
        throw invalid();
      }
    },
    async point(marks: readonly GuideMark[]) {
      if ((dry !== 'guide' && dry !== 'guide-voice') || !current || !appAllowed(current, apps())) throw invalid();
      guideTargets(marks, current);
      const line = 'point ' + marks.map(mark => mark.id + ':' + mark.shape).join(' ');
      current = undefined;
      const result = await request(line, 20_000);
      if (!closed && JSON.stringify(result) === '{"pointed":true}' && dry === 'guide') return;
      if (!closed && dry === 'guide-voice' && result && typeof result === 'object' && Object.keys(result).length === 2) {
        const reply = result as { pointed: unknown; voice: unknown };
        if (reply.pointed === true && typeof reply.voice === 'boolean') return reply.voice;
      }
      close();
      throw invalid();
    },
    /** The same reading again if the window still has the same controls after a step, or undefined if it changed. */
    async again() {
      const last = settled;
      settled = undefined;
      if (preview || dry === 'semantic' || !last || !appAllowed(last, apps())) throw invalid();
      const reply = await request('again', 20_000);
      try {
        if (closed || paused || signal.aborted || !reply || typeof reply !== 'object' || Object.keys(reply).length !== 2) throw invalid();
        const { same, focus } = reply as { same: unknown; focus: unknown };
        if (typeof same !== 'boolean' || !Number.isSafeInteger(focus) || (focus as number) < 0 || (focus as number) > last.controls.length) throw invalid();
        if (!same) return undefined;
        current = { ...last, frame: undefined, change: undefined, controls: last.controls.map(item => ({ ...item, focused: item.id === focus })) };
        return current;
      } catch { close(); throw invalid(); }
    },
    /** Runs one step, or answers `changed` without input when the window no longer matches the reading. */
    async execute(action: Action, askEach: boolean, floor: Level = 'run') {
      if (preview || !current || !appAllowed(current, apps()) || action.op === 'done') throw invalid();
      const step = dry === 'semantic' ? reviewSemantic(current, action) : (dry === 'full' ? reviewFullAuto : review)(current, action, askEach);
      const acted = current;
      current = settled = undefined;
      const result = await request({ run: 'auto ', count: 'count ', key: 'ask ' }[stricterLevel(step.level, floor)] + step.line, 35_000);
      try {
        if (closed || paused || signal.aborted) throw invalid();
        if (JSON.stringify(result) === '{"changed":true}') return 'changed' as const;
        const timing = decodeNativeTiming(result);
        settled = acted;
        return timing;
      } catch { close(); throw invalid(); }
    },
  };
}
