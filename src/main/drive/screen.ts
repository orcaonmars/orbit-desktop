import { helperPath } from '../helper-path';
import { createHash, randomInt } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { isEditor, type DriveApps, type DriveKind } from '../../drive-types';
import { appAllowed, neverDriven } from './apps';
import { instructs } from './consequence';
import { reviewFullAuto } from './full-auto';
import { onFloor, review, reviewSemantic } from './gate';
import { guideTargets, type GuideMark } from './guide';
import { privateText, type Action } from './planner';
import type { PictureSize, PictureView } from './pointing';
import type { NativeTiming } from './timing';
import type { Level } from './gate';
import { stricterLevel } from './decision-review';
import { nativeLanguage } from '../native-text';
import { frameColor } from './frame';
import { pngEnvelope, WindowObservations, type FrameChange } from './markedFrames';
import { DriveWireReader, type HelperRecord, type WireFrame } from './wire-v2';
import { DriveWireSession } from './wire-session';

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
  /** A complete native controls-only scan in Full mode, not proof of a particular program or screen. */
  completeContext?: true;
  frame?: Buffer;
  /** A name in this window spoke to the model. Its control is hidden. */
  instructs?: true;
  /** Set when the frame is a picture of the window itself. */
  view?: PictureView;
}

/** The window changed, closed or cannot be verified. */
export class LostWindow extends Error {}
const invalid = () => new LostWindow('Drive could not verify the foreground window.');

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

/** The longest side of the masked overview. A picture of the window itself may be as large as was asked for. */
const overviewEdge = 800;

function appName(value: unknown) {
  return typeof value === 'string' && /^[\p{L}\p{N} _.()&+-]{1,60}$/u.test(value) ? value : undefined;
}

/** Long enough for the F8 prompt and for typing a long text letter by letter, which the helper checks each time. */
export const stepPatience = (action: Action) => 35_000 + (action.op === 'type' ? action.text.length * 250 : 0);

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

  /** One frame that passed the wire checks, for the program that the helper named just before it. */
  decode(frame: WireFrame, image: Buffer, { app, exe }: { app: string; exe: string }, vision: boolean | PictureSize): Reading {
    const real = typeof vision === 'object';
    if (frame.encoding !== (vision ? 'png' : 'none') || frame.bytes !== image.length || !frame.controls.length || (frame.auto && real) || (frame.complete && vision)
        || (vision && Math.max(frame.width, frame.height) > (real ? vision.edge : overviewEdge))
        || (neverDriven as readonly string[]).includes(exe.toLowerCase().replace(/\.exe$/, ''))) throw invalid();
    if (vision) pngEnvelope(image, frame.width, frame.height);
    // The wire has only places in the frame. Pagoda's own windows and the step list need them on the desktop.
    const across = frame.place.w / frame.width, down = frame.place.h / frame.height;
    let spoken = false as boolean;
    const controls = frame.controls.map(({ id, kind, label, focused, guarded, hidden, ...box }, index): Control => {
      if (id !== index + 1) throw invalid();
      const x = frame.place.x + Math.round(box.x * across), y = frame.place.y + Math.round(box.y * down);
      const control: Control = { id, kind, label: '', x, y, width: Math.max(1, Math.round(box.w * across)), height: Math.max(1, Math.round(box.h * down)), focused };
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
      if (!control.hidden && (guarded || onFloor(kind, label))) control.guarded = true;
      return control;
    });
    const found = { app, exe, controls, ...(spoken && { instructs: true as const }), ...(frame.auto && { autoContext: true as const }),
      ...(frame.complete === true && { completeContext: true as const }) };
    if (!vision) return found;
    if (real) {
      const { x, y, w, h } = frame.place;
      return { ...found, frame: image, view: { x, y, width: w, height: h, pictureWidth: frame.width, pictureHeight: frame.height } };
    }
    const hash = createHash('sha256').update(image).digest('hex');
    const changed = hash !== this.previous;
    this.previous = hash;
    return { ...found, frame: changed ? image : undefined };
  }
}

/** The helper gets only what it needs: the Windows folder, the language for its on-screen captions and the color of its frame. */
export function helperEnvironment(): NodeJS.ProcessEnv {
  return { SystemRoot: process.env.SystemRoot, ORBIT_LANGUAGE: nativeLanguage(), ORBIT_ACCENT: frameColor() };
}

/** Opens one program from the Start menu by its exact name. The helper refuses anything that isn't a single, allowed program. */
export async function openStartApp(name: string, signal: AbortSignal) {
  if (await startApp('--open-app', name, signal) !== '{"opened":true}') throw invalid();
}

/** Whether the Start menu has one allowed program with this exact name. Opens nothing. */
export async function findStartApp(name: string, signal: AbortSignal) {
  return await startApp('--find-app', name, signal) === '{"found":true}';
}

/** Only the executable basename leaves the helper, after its full path or package app ID matched the Start entry. */
export async function foregroundStartApp(name: string, signal: AbortSignal): Promise<string | undefined> {
  try {
    const match = /^\{"exe":"([\p{L}\p{N} _.()&+-]{1,60}\.exe)"\}$/iu.exec(await startApp('--front-app', name, signal));
    return match?.[1];
  } catch { signal.throwIfAborted(); return undefined; }
}

function startApp(what: '--open-app' | '--find-app' | '--front-app', name: string, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    execFile(helperPath('OrbitDrive.exe'), [what, name], { windowsHide: true, encoding: 'utf8', maxBuffer: 1024, timeout: 15_000,
      signal, env: helperEnvironment() }, (error, output) => {
      if (error) reject(invalid());
      else resolve(output.trim());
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
  const wire = new DriveWireSession(), session = randomInt(1, 0x7fffffff);
  let sent = 0, stepId = 0;
  let pending: { resolve(value: { record: HelperRecord; body: Buffer }): void; reject(error: Error): void } | undefined;
  let timeout: NodeJS.Timeout;
  let closed = false;
  let paused = false;
  let pauseTimeout: NodeJS.Timeout | undefined;
  let current: { reading: Reading; frame: number } | undefined;
  // The reading behind the step that just ran, until something else is asked of the helper.
  let settled: typeof current;
  function send(type: string, fields: object = {}) {
    const record = { v: 2, session, seq: ++sent, type, ...fields };
    wire.accept(record, 'app');
    child.stdin.write(JSON.stringify(record) + '\n');
  }
  function close() {
    if (closed) return;
    closed = true;
    observations.clear();
    clearTimeout(timeout);
    signal.removeEventListener('abort', close);
    current = settled = undefined;
    clearTimeout(pauseTimeout);
    wire.close();
    child.kill();
    hear(false);
    pending?.reject(invalid());
    pending = undefined;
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
  let heard = false;
  const incoming = new DriveWireReader((record, body) => {
    if (closed) return;
    wire.accept(record, 'helper');
    if (record.type === 'listening') {
      if (!listen || preview || heard) throw invalid();
      heard = true;
      hear(record.heard);
    } else if (record.type === 'paused') {
      if (preview) throw invalid();
      clearTimeout(pauseTimeout);
      clearTimeout(timeout);
      paused = true;
      observations.clear();
      current = settled = undefined;
      pending?.reject(invalid());
      pending = undefined;
      interrupt('pause');
    } else {
      if (!pending) throw invalid();
      // Consume acknowledgements in wire order, before resolving the asynchronous caller.
      if (record.type === 'resumed') paused = false;
      clearTimeout(timeout);
      pending.resolve({ record, body });
      pending = undefined;
    }
  });
  child.stdout.on('error', lost).on('data', (chunk: Buffer) => {
    if (closed) return;
    try { incoming.push(chunk); } catch { lost(); }
  });
  /** Sends one request and waits for its reply. The wire has already matched the reply's type, frame and step. */
  function request<T extends HelperRecord['type']>(type: string, ms: number, fields?: object) {
    if (pending || closed || signal.aborted || paused !== (type === 'resume')) throw invalid();
    return new Promise<{ record: Extract<HelperRecord, { type: T }>; body: Buffer }>((resolve, reject) => {
      pending = { resolve: resolve as (value: { record: HelperRecord; body: Buffer }) => void, reject };
      timeout = setTimeout(lost, ms);
      send(type, fields);
    });
  }
  /** The wire's own fields stay here: an identity is two names and nothing else, also for Snip to ask. */
  const named = async () => { const { record: { app, exe } } = await request<'window'>('look', 10_000); return { app, exe }; };
  send('start');
  return {
    close,
    /** Whether "stop" can be said aloud. True at once if nobody asked for that. */
    listening: () => listening,
    /** Names the app in the foreground. No control is read. */
    async identify() {
      current = settled = undefined;
      try {
        const found = reader.identify(await named(), apps());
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
      send('pause');
    },
    async resume() {
      if (preview || !paused) throw invalid();
      await request<'resumed'>('resume', 5000);
      if (closed || paused || signal.aborted) throw invalid();
    },
    /** `true` reads the masked overview. A size reads a picture of the window itself, with private parts blacked out. */
    async read(vision: boolean | PictureSize) {
      current = settled = undefined;
      if (dry === 'semantic' && vision) throw invalid();
      try {
        const identity = reader.identify(await named(), apps());
        if (closed || paused || signal.aborted) throw invalid();
        // Large windows such as web pages can take a few seconds to read twice.
        const { record, body } = await request<'frame'>('read', 20_000, typeof vision === 'object'
          ? { picture: 'window', edge: vision.edge, kilopixels: vision.kilopixels } : { picture: vision ? 'overview' : 'none', edge: 0, kilopixels: 0 });
        if (closed || paused || ((record.auto || record.complete) && dry !== 'full')) throw invalid();
        const reading = reader.decode(record, body, identity, vision);
        if (!appAllowed(reading, apps())) throw invalid();
        const change = observations.record(reading);
        if (change) reading.change = change;
        current = { reading, frame: record.frame };
        return reading;
      } catch (error) {
        if (!paused) close();
        if (error instanceof RefusedWindow) throw error;
        throw invalid();
      }
    },
    async point(marks: readonly GuideMark[]) {
      if ((dry !== 'guide' && dry !== 'guide-voice') || !current || !appAllowed(current.reading, apps())) throw invalid();
      guideTargets(marks, current.reading);
      const { frame } = current;
      current = undefined;
      const { record } = await request<'pointed'>('point', 20_000, { frame, marks: marks.map(mark => mark.id + ':' + mark.shape).join(' ') });
      if (closed || (record.voice === 'off') !== (dry === 'guide')) { close(); throw invalid(); }
      return record.voice === 'off' ? undefined : record.voice === 'spoken';
    },
    /** The same reading again if the window still has the same controls after a step, or undefined if it changed. */
    async again() {
      const last = settled;
      settled = undefined;
      if (preview || dry === 'semantic' || !last || !appAllowed(last.reading, apps())) throw invalid();
      const { record: { same, focus } } = await request<'same'>('again', 20_000, { frame: last.frame });
      if (closed || paused || signal.aborted || focus > last.reading.controls.length) { close(); throw invalid(); }
      if (!same) return undefined;
      const reading = { ...last.reading, frame: undefined, change: undefined, controls: last.reading.controls.map(item => ({ ...item, focused: item.id === focus })) };
      current = { reading, frame: last.frame };
      return reading;
    },
    /** Runs one step, or answers `changed` without input when the window no longer matches the reading. */
    async execute(action: Action, askEach: boolean, floor: Level = 'run') {
      if (preview || !current || !appAllowed(current.reading, apps()) || action.op === 'done') throw invalid();
      const { reading, frame } = current;
      const step = dry === 'semantic' ? reviewSemantic(reading, action) : (dry === 'full' ? reviewFullAuto : review)(reading, action, askEach);
      const acted = current;
      current = settled = undefined;
      const { record } = await request<'result'>('step', stepPatience(action), { frame, step: ++stepId, line: step.line, minimum: stricterLevel(step.level, floor) });
      if (closed || paused || signal.aborted) { close(); throw invalid(); }
      if (record.status === 'stale') return 'changed' as const;
      if (record.status !== 'applied') { close(); throw invalid(); }
      settled = acted;
      return { reviewMs: record.reviewMs, actionMs: record.actionMs } satisfies NativeTiming;
    },
  };
}
