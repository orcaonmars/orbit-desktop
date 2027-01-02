import { HttpStatusError } from '../provider';
import { nativeText } from '../native-text';
import { runsElsewhere } from '../ollama-cloud';
import { confirmDone, leftMark, StallCheck, stepFingerprint } from './completion';
import type { DriveApps, DriveOverlayPoints, DriveRequest, DriveTiming, DriveView } from '../../drive-types';
import { isLocalProvider, type Connection } from '../../shared';
import { appAllowed } from './apps';
import { arrived, defaultBrowser, linkToOpen, openPlace, placesToOpen, type Opening } from './open';
import { pictureSize } from './computer-use';
import { answerWindow, type WindowPermission } from './question';
import { LostWindow, DeafSession, findStartApp, foregroundStartApp, openScreen, openStartApp, RefusedWindow, type Control, type Reading } from './screen';
import { reviewFullAuto } from './full-auto';
import { review, reviewSemantic } from './gate';
import { decisionFloor, stricterLevel } from './decision-review';
import { guideTargets, planGuide } from './guide';
import { fastAction, fastStep, remainingChain, sameReceipt } from './fast';
import { checkRequest, describe, driveLimits, plan, planSteps, RefusedStep, type Action, type Completed, type KeyReader, type Step } from './planner';
import { consequence } from './consequence';
import { DriveLog, type DriveRecord } from './log';
import { DriveTimer } from './timing';

/** Said for a link in a mode that opens nothing. */
const wrongMode = () => new Error(nativeText('Choose Drive or Dry-run to open a web page.'));

function validate(raw: unknown, owner = false): DriveRequest & { link?: Opening } {
  if (raw && typeof raw === 'object') {
    const { mode, goal, vision, speakGuide, useNotes, listen, fullAuto } = raw as DriveRequest;
    const keys = Object.keys(raw);
    if (['mode', 'goal', 'vision'].every(key => Object.hasOwn(raw, key))
        && keys.every(key => ['mode', 'goal', 'vision', 'speakGuide', 'useNotes', 'listen', 'fullAuto'].includes(key))
        && (mode === 'dry' || mode === 'guide' || mode === 'ask' || mode === 'drive' || mode === 'semantic') && typeof vision === 'boolean' && (mode !== 'semantic' || !vision)
        && (fullAuto === undefined || (mode === 'drive' && fullAuto === true))
        && (speakGuide === undefined || (mode === 'guide' && typeof speakGuide === 'boolean'))
        && (listen === undefined || (mode !== 'dry' && mode !== 'guide' && typeof listen === 'boolean'))
        && (useNotes === undefined || (mode !== 'semantic' && typeof useNotes === 'boolean'))) {
      const limit = owner ? driveLimits.goal : 240;
      if (typeof goal !== 'string' || goal.length > limit) throw new Error('Choose a Drive mode and a short request.');
      const link = owner ? linkToOpen(goal) : undefined;
      if (link && mode !== 'drive' && mode !== 'dry') throw wrongMode();
      if (link?.rest) checkRequest(link.rest, limit);
      return { ...(link && { link }), mode, goal: link ? link.rest : checkRequest(goal, limit), vision, speakGuide, useNotes, listen, ...(fullAuto && { fullAuto }) };
    }
  }
  throw new Error('Choose a Drive mode and a short request.');
}

// Do not keep a stopped session alive if a provider ignores cancellation.
// Late results are drained here and can never become the next proposal.
function untilStop<T>(pending: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
    Promise.resolve(pending).then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** Uses the same clock as the session deadline and releases its listener on either exit. */
function sleep(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const stop = () => { clearTimeout(id); reject(signal.reason); };
    const id = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
    signal.addEventListener('abort', stop, { once: true });
  });
}

/** Told to the model after the owner took over and says that something changed. */
export const takeoverNote = 'The owner changed something in this window after the completed steps. Check what is still true before going on.';

/** What a planner may answer with: one step, or steps as they arrive. */
type Planned = Promise<Step> | AsyncIterable<Step>;
type Planner = (...options: [...Required<Parameters<typeof plan>>, batch: boolean]) => Planned;
const planner: Planner = (connection, readKey, goal, reading, completed, signal, progress, notes, batch) =>
  (batch ? planSteps : plan)(connection, readKey, goal, reading, completed, signal, progress, notes);
async function* stepsOf(planned: Planned) {
  if (Symbol.asyncIterator in planned) yield* planned;
  else yield await planned;
}

export type DriveWatcher = (view: DriveView, avoid?: DriveOverlayPoints) => void;

/** Asks the owner before an app is read. Answers whether Drive may go on in it. */
export type DriveConsent = (app: { app: string; exe: string }, request: DriveRequest, connection: Connection | undefined, signal: AbortSignal, verifyPlace?: string) => Promise<boolean>;

export class DriveSession {
  private enabled = false;
  private active?: AbortController;
  private taskActive = false;
  private timing?: DriveTiming;

  private record?: DriveRecord;
  private taskRecord?: DriveRecord;

  /** What the last session did: one started from Settings, or one a task started. */
  lastRecord(source: 'settings' | 'task') { return source === 'task' ? this.taskRecord : this.record; }

  lastTiming() { return this.timing; }

  stopTask() { if (this.taskActive) this.stop(); }
  private serial = 0;
  private handleControl?: (action: unknown, id: unknown) => void;

  control(action: unknown, id: unknown) {
    this.handleControl?.(action, id);
  }

  constructor(private readonly open = openScreen, private readonly next: Planner = planner,
    private readonly apps: () => DriveApps = () => ({ only: [], never: [] }),
    private readonly watch: DriveWatcher = () => {},
    private readonly presented: (id: number, signal: AbortSignal) => Promise<void> = async () => {},
    private readonly guide = planGuide,
    private readonly appNotes: (exe: string) => readonly string[] = () => [],
    private readonly openApp = openStartApp,
    private readonly consent?: DriveConsent, private readonly doneCheck = confirmDone,
    private readonly places = { find: findStartApp, open: openPlace, proof: foregroundStartApp, browser: defaultBrowser }) {}

  get available() { return this.enabled && !this.active; }
  get busy() { return Boolean(this.active); }

  enable(value: unknown) {
    this.enabled = value === true;
    if (!this.enabled) this.stop();
  }

  stop() { this.active?.abort(); }

  /** Isolated from Drive for tasks. A local dialog grants one observation, never input. */
  async answer(connection: Connection, readKey: KeyReader, parent: AbortSignal, access: WindowPermission) {
    if (this.active) throw new Error('Finish the active Drive session first.');
    const controller = this.active = new AbortController();
    const signal = AbortSignal.any([parent, controller.signal, AbortSignal.timeout(120_000)]);
    try {
      return await answerWindow(connection, readKey, signal, access, async () => {
        const port = this.open(true, signal, () => controller.abort(), 'any', true, this.apps);
        try { return await port.read(true); }
        finally { port.close(); }
      }, this.apps);
    } catch {
      return signal.aborted ? 'Stopped. No input sent.'
        : 'I couldn’t describe the window. Check the app behind Pagoda and choose a model that can read images.';
    } finally {
      this.active = undefined;
    }
  }

  /** A start from Settings > Screen and voice control, which turns Drive on only while that page is open. */
  async run(raw: unknown, connection: Connection | undefined, readKey: KeyReader, begin: () => void) {
    if (!this.available) throw new Error('Enable Drive in Settings and finish any active session.');
    const request = validate(raw, true);
    if (!connection?.model && request.mode !== 'semantic') throw new Error('Choose a model in Settings before starting Drive.');
    return this.start(request, connection, readKey, begin, 'settings');
  }

  /** A start from a task, after the owner approved the drive_app step and with Drive turned on for tasks. */
  async runForTask(raw: unknown, connection: Connection, readKey: KeyReader, begin: () => void) {
    if (this.active) throw new Error('Drive is already working. Wait for it to finish or stop it.');
    const request = validate(raw);
    if (request.fullAuto || request.mode === 'guide' || request.mode === 'semantic' || request.useNotes || request.listen) throw new Error('Choose this mode directly in Settings.');
    return this.start(request, connection, readKey, begin, 'task');
  }

  /** What the request starts with opening, if Windows knows it. A plain "open Reports" that is no app is for the window in front. */
  private async opening(goal: string, signal: AbortSignal): Promise<Opening | undefined> {
    const places = placesToOpen(goal, this.apps());
    for (const place of places)
      if (place.what !== 'app' || place.listed || await untilStop(this.places.find(place.name, signal).catch(() => false), signal)) return place;
    // "Launch Paint" can't mean the window. Opening it fails, and the message says what to write.
    return places.filter(place => place.what === 'app' && place.named).at(-1);
  }

  /** The program in front, or undefined if Drive may not use it or can't tell. */
  private async front(signal: AbortSignal) {
    const own = new AbortController();
    const probe = this.open(true, signal, () => own.abort(), 'any', true, this.apps);
    try { return await untilStop(probe.identify(), AbortSignal.any([signal, own.signal])); }
    catch { signal.throwIfAborted(); return undefined; }
    finally { probe.close(); }
  }

  /** Waits until what was opened is in front, so that the rest of the request can't land in another window. */
  private async arrive(opening: Opening, browserExe: string | undefined, signal: AbortSignal) {
    // A browser that was already there shows the old page for a moment.
    await sleep(opening.what === 'link' ? 2500 : 800, signal);
    for (let tries = 0; tries < 12; tries++) {
      const found = await this.front(signal);
      signal.throwIfAborted();
      const expected = found && opening.what === 'app' ? await untilStop(this.places.proof(opening.name, signal), signal) : browserExe;
      if (found && arrived(opening, found, expected) && appAllowed(found, this.apps())) return found;
      await sleep(700, signal);
    }
    return undefined;
  }

  private async start(request: DriveRequest & { link?: Opening }, connection: Connection | undefined, readKey: KeyReader, begin: () => void,
    source: 'settings' | 'task') {
    const { link, ...asked } = request;
    const { mode, vision, speakGuide, useNotes, listen } = request;
    let { goal } = request;
    const controller = this.active = new AbortController();
    this.taskActive = source === 'task';
    const signal = controller.signal;
    const live = mode === 'drive' || mode === 'ask';
    const minutes = live ? driveLimits.minutes : 2;
    const ends = Date.now() + minutes * 60_000;
    let expired = false, stalled = false;
    // A model on this PC may first have to load, and reads a long list of controls slowly.
    const patience = connection && isLocalProvider(connection.kind) && !runsElsewhere(connection.kind, connection.model) ? 300 : 90;
    const planningWait = async <T>(work: () => Promise<T>) => {
      if (!live) return work();
      const idle = setTimeout(() => { stalled = true; controller.abort(); }, patience * 1000);
      try { return await work(); } finally { clearTimeout(idle); }
    };
    const expire = () => { expired = true; controller.abort(); };
    const deadline = setTimeout(expire, minutes * 60_000);
    const checkTime = () => {
      if (Date.now() >= ends && !signal.aborted) expire();
      signal.throwIfAborted();
    };
    const timer = new DriveTimer();
    if (source === 'settings') this.timing = undefined;
    let port: ReturnType<typeof openScreen> | undefined;
    // Each executed step, by control and action, for the reply. Never screen text beyond control names.
    const done: string[] = [];
    const log = new DriveLog();
    if (source === 'task') this.taskRecord = log; else this.record = log;
    const steps = () => done.length ? ': ' + done.slice(-50).join('; ') + '.' : '.';
    let app = '', exe = '';
    let pointing = false;
    let opening: Opening | undefined;
    let asking = '';
    const interactive = live || mode === 'semantic';
    let controlId = ++this.serial;
    let interrupted = false;
    let rejected = false;
    let proposalId: number | undefined;
    let phase = new AbortController();
    let waiting: Promise<void> | undefined;
    let resume: (() => void) | undefined;
    let acknowledged = false;
    let resuming = false;
    let changed = false;
    let instructed = false;
    let question = '';
    const center = (target: Control) => ({ x: target.x + Math.floor(target.width / 2), y: target.y + Math.floor(target.height / 2) });
    const show = (state: DriveView['state'], next = '', message = '', target?: Control | Control[], marks?: string[]) => {
      const remaining = Math.max(0, Math.ceil((ends - Date.now()) / 60_000));
      const stepNumber = done.length + 1;
      const avoid = Array.isArray(target) ? target.map(center) : target ? center(target) : undefined;
      try { this.watch({ state, app, proposalId, controlId: interactive ? controlId : undefined, preview: mode === 'dry' || mode === 'guide', guide: mode === 'guide', ...(request.fullAuto && { fullAuto: true }), next, marks, steps: done.slice(-4), message,
        ...(live && { budget: { step: stepNumber, minutes: remaining, label: nativeText('Step {0}, {1} min left', String(stepNumber), String(remaining)) } }),
        ...(instructed && { instructed }), ...(state === 'confirm' && { question }),
        ...(state === 'countdown' && { seconds: driveLimits.countdown }) }, avoid); } catch { /* display only */ }
    };
    const end = (state: DriveView['state'], message: string) => {
      proposalId = undefined;
      show(state, '', message);
      return message;
    };
    const stoppedWithReceipt = (reason: string) => end('stopped',
      reason + (done.length ? ' ' + nativeText('Done before that') + steps() : ''));
    // A pause invalidates the reading, plan and any native F8 review. Stop and
    // the original deadline stay live while we wait for the owner to resume.
    const pause = (native: boolean) => {
      if (!interactive || signal.aborted) return controller.abort();
      if (!waiting) {
        controlId = ++this.serial;
        interrupted = true;
        waiting = new Promise<void>(resolve => {
          signal.addEventListener('abort', resolveOnStop, { once: true });
          function resolveOnStop() { resolve(); }
          resume = () => { signal.removeEventListener('abort', resolveOnStop); resolve(); };
        });
        phase.abort();
      }
      if (native) {
        acknowledged = true;
        show('paused');
      } else {
        try { port?.pause(); } catch { controller.abort(); }
      }
    };
    this.handleControl = (action, id) => {
      if (signal.aborted || !interactive) return;
      if (action === 'reject' && proposalId !== undefined && id === proposalId) {
        rejected = true;
        proposalId = undefined;
        controller.abort();
        return;
      }
      if (id !== controlId) return;
      if (action === 'pause' && !waiting && !resuming) pause(false);
      else if ((action === 'resume' || action === 'changed') && waiting && acknowledged && resume) {
        controlId = ++this.serial;
        if (action === 'changed') changed = true;
        resume();
        resume = undefined;
      }
    };
    try {
      begin();
      signal.throwIfAborted();
      // Only the owner's own words in Settings open an app. A task's goal is written by a model.
      const wanted = source === 'settings' && (mode === 'drive' || mode === 'dry') ? link ?? await this.opening(goal, signal) : undefined;
      signal.throwIfAborted();
      let verifyPlace: string | undefined;
      if (wanted) {
        opening = wanted;
        const browser = wanted.what === 'link' ? await untilStop(this.places.browser(wanted.address), signal) : undefined;
        signal.throwIfAborted();
        const policy = this.apps();
        if (wanted.what === 'link' ? !browser || !appAllowed(browser, policy) : !appAllowed(
          wanted.what === 'folder' ? { app: 'File Explorer', exe: 'explorer.exe' } : { app: wanted.name, exe: wanted.name }, policy))
          throw new RefusedWindow(browser?.app || wanted.name);
        if (mode === 'dry') return end('finished', 'Dry-run · Open ' + wanted.name + ' · No input sent.');
        await untilStop(wanted.what === 'app' ? this.openApp(wanted.name, signal) : this.places.open({ ...wanted, signal }), signal);
        signal.throwIfAborted();
        done.push(nativeText('Open {0}', wanted.name));
        if (!wanted.rest) return end('finished', 'Opened ' + wanted.name + '.');
        goal = asked.goal = wanted.rest;
        show('reading');
        const found = await this.arrive(wanted, browser?.exe, signal);
        signal.throwIfAborted();
        if (!found) return end('stopped', nativeText('Opened {0}, but it didn’t come to the front. The rest of your request didn’t run.', wanted.name));
        ({ app, exe } = found);
        // A browser or Explorer process is not proof of a particular page or folder.
        if (wanted.what !== 'app') {
          verifyPlace = wanted.what === 'link' ? wanted.address : wanted.name;
          if (!this.consent) return end('stopped', nativeText('The foreground destination could not be confirmed. No further input was sent.'));
        }
        opening = undefined;
      }
      if (this.consent) {
        // Learn only which app is behind Pagoda, and ask before any of its controls are read.
        const probe = this.open(true, signal, () => controller.abort(), 'any', true, this.apps);
        let found: { app: string; exe: string };
        try { found = await untilStop(probe.identify(), signal); }
        finally { probe.close(); }
        signal.throwIfAborted();
        if (exe && (app !== found.app || exe !== found.exe)) return end('stopped', nativeText('The foreground destination could not be confirmed. No further input was sent.'));
        asking = found.app;
        const allow = verifyPlace ? this.consent(found, asked, connection, signal, verifyPlace) : this.consent(found, asked, connection, signal);
        if (!await untilStop(allow, signal))
          return end('stopped', 'Drive wasn’t allowed to use ' + found.app + '. Nothing was read.');
        signal.throwIfAborted();
        asking = '';
        // The answer is for this program. Any other window ends the session before a model sees it.
        ({ app, exe } = found);
      }
      if (wanted?.what === 'app' && wanted.rest) {
        const exact = await untilStop(this.places.proof(wanted.name, signal), signal);
        signal.throwIfAborted();
        if (!exact || exact.toLowerCase() !== exe.toLowerCase())
          return end('stopped', nativeText('The foreground destination could not be confirmed. No further input was sent.'));
      }
      port = this.open(true, signal, reason => reason === 'pause' ? pause(true) : controller.abort(), 'any', mode === 'guide' ? speakGuide ? 'guide-voice' : 'guide' : mode === 'semantic' ? mode : request.fullAuto ? 'full' : mode === 'dry', this.apps, ...(listen ? [true] : []));
      if (listen && !await untilStop(port.listening(), signal)) throw new DeafSession();
      const completed: Completed[] = [];
      // The last step that ran and the reading it was planned on, until a later reading shows whether it did anything.
      let unread: { step: Completed; before: Reading } | undefined;
      const readBack = (reading: Reading) => {
        if (!unread) return;
        const changed = leftMark(unread.step, unread.before, reading);
        if (changed !== undefined) unread.step.changed = changed;
        unread = undefined;
      };
      const stall = new StallCheck();
      let directReceipt = false;
      // Readings in a row that went out of date before their step could run.
      let stale = 0;
      while (true) {
        checkTime();
        if (waiting) {
          await waiting;
          signal.throwIfAborted();
          proposalId = undefined;
          directReceipt = false;
          stall.clear();
          // What the owner did meanwhile isn't this step's doing.
          unread = undefined;
          // A pause that arrives before the helper has resumed starts a new wait.
          phase = new AbortController();
          waiting = undefined;
          acknowledged = false;
          resuming = true;
          try { await untilStop(port.resume(), signal); }
          catch (error) {
            if (waiting && !signal.aborted) continue;
            throw error;
          } finally { resuming = false; }
          signal.throwIfAborted();
          if (waiting) continue;
        }
        const stepSignal = AbortSignal.any([signal, phase.signal]);
        const batch = new AbortController();
        try {
          show('reading');
          stepSignal.throwIfAborted();
          let reading = await timer.measure('observation', () => untilStop(port!.read(vision && connection ? pictureSize(connection) : false), stepSignal));
          // The display name alone does not identify the window's program. Recheck
          // owner policy on each reading, and after any time spent planning.
          const check = () => {
            checkTime();
            stepSignal.throwIfAborted();
            if (!appAllowed(reading, this.apps())) throw new RefusedWindow(reading.app);
            if (app && (reading.app !== app || reading.exe !== exe)) throw new LostWindow();
          };
          check();
          readBack(reading);
          // Later steps in one reply use the same window, so they keep its picture.
          const picture = reading.view && reading.frame;
          app = reading.app;
          exe = reading.exe;
          if (reading.instructs) { instructed = true; log.instructed = true; }
          proposalId = interactive ? ++this.serial : undefined;
          show('planning');
          check();
          const notes = [...(useNotes && source === 'settings' ? this.appNotes(reading.exe) : []), ...(changed ? [takeoverNote] : [])];
          if (mode === 'guide') {
            if (!connection) throw new Error();
            // Guide makes a separate, read-only proposal. It never obtains an input action.
            const marks = await timer.measure('planning', () => untilStop(this.guide(connection, readKey, goal, reading, stepSignal, notes), stepSignal));
            check();
            if (!marks.length) return end('finished', 'Guide couldn’t find a control to point out. No input sent.');
            const targets = guideTargets(marks, reading);
            const voice = await timer.measure('display', () => port!.point(marks));
            check();
            pointing = true;
            show('guiding', voice === false ? 'No Windows voice available. Follow the marks.' : '', '', targets, targets.map(target => target.label));
            await sleep(8000, stepSignal);
            return end('finished', 'Guide ended. No input sent.');
          }
          let planning = true;
          const lines = mode === 'semantic' ? undefined : connection && stepsOf(this.next(connection, readKey, goal, reading, completed,
            AbortSignal.any([stepSignal, batch.signal]), text => {
              if (planning && !stepSignal.aborted) show('planning', streamedStep(text, reading));
            }, notes, mode !== 'dry'));
          for (let first = true; ; first = false) {
            const planned: Step | undefined = await timer.measure('planning', async () => {
              if (mode === 'semantic') return fastAction(goal, reading, completed);
              if (!lines) return undefined;
              try { return (await planningWait(() => untilStop(lines.next(), stepSignal))).value || undefined; }
              catch (error) {
                // Steps that already ran stand. Drive reads the window again rather than trust the rest of a broken reply.
                if (first || stepSignal.aborted) throw error;
                return undefined;
              }
            });
            planning = false;
            check();
            if (!planned && !first) break;
            if (!planned) return end('stopped', 'Name one visible navigation button or tab. No input sent.');
            const { ask, ...rest } = planned;
            const action = rest as Action;
            // F8 for this step: in Ask each step, after a pause, and when the model's service wants a person to confirm it.
            const askEach = () => interrupted || mode === 'ask' || ask === true;
            if (!first) {
              // Later lines were planned from the first reading. They stand only while the window still has the same controls.
              if (action.op === 'done') break; // A batched completion needs a fresh reading.
              const same = await timer.measure('observation', () => untilStop(port!.again(), stepSignal));
              check();
              if (!same) break;
              readBack(same);
              reading = same;
              proposalId = ++this.serial;
            }
            if (mode === 'semantic' && action.op !== 'click' && action.op !== 'done')
              return end('stopped', 'Pointer-free can only use a named navigation button or tab. No input sent.');
            const residual = remainingChain(goal, completed);
            const direct = fastStep(goal, reading, completed);
            const instant = direct && describe(direct.action) === describe(action);
            if (!instant && residual?.prefix.some(step => sameReceipt(step, action, reading)))
              return stoppedWithReceipt(nativeText('Drive stopped rather than repeat an already completed command.'));
            if (action.op === 'type' && !(residual?.goal ?? goal).includes(action.text)) throw new Error();
            // Pagoda's own rules decide what a step needs. Neither the request, the screen nor a model can lower it, and
            // after a pause every remaining step waits for F8.
            const step = mode === 'semantic' && action.op !== 'done' ? reviewSemantic(reading, action)
              : (request.fullAuto ? reviewFullAuto : review)(reading, action, askEach());
            const label = action.op === 'wait' ? step.line : action.op === 'type'
              ? 'Type in control ' + action.id : step.summary.split(' · ').slice(1).join(' · ');
            if (mode === 'dry') {
              const summary = action.op === 'type' ? app + ' · ' + label : step.summary;
              return end('finished', 'Dry-run · ' + summary + ' · No input sent.');
            }
            const pointer = action.op === 'click' || action.op === 'scroll'
              ? reading.controls.find(item => item.id === action.id) : undefined;
            if (action.op === 'done') {
              const verified = directReceipt || connection && await planningWait(() => untilStop(this.doneCheck(connection, readKey, goal, reading, stepSignal, async () => {
                check();
                const current = await untilStop(port!.identify(), stepSignal);
                check();
                if (current.app !== app || current.exe !== exe) return undefined;
                return untilStop(port!.read(false), stepSignal);
              }), stepSignal));
              check();
              return verified ? end('finished', 'Finished in ' + app + ' after ' + completed.length + (completed.length === 1 ? ' step' : ' steps') + steps())
                : stoppedWithReceipt(nativeText('Drive stopped. The window did not confirm the requested result.'));
            }
            const fingerprint = stepFingerprint(action, reading);
            if (stall.repeats(fingerprint)) {
              // A later batch line only rechecks controls and focus. Re-read the authorized picture
              // before calling it unchanged; the stale proposed line must never run.
              if (!first && vision && !reading.change) break;
              return stoppedWithReceipt(nativeText('Drive stopped. Repeated attempts ran without visible progress.'));
            }
            question = consequence(action, reading);
            const model = process.env.ORBIT_DRIVE_REVIEW_MODEL;
            const reviewed = model ? stricterLevel(step.level, await untilStop(decisionFloor(reading, action, step.level, stepSignal, model), stepSignal)) : step.level;
            const floor = request.fullAuto && reviewed === 'count' ? 'key' : reviewed;
            check();
            show(floor === 'key' ? 'confirm' : floor === 'count' ? 'countdown' : 'running', label, '', pointer);
            check();
            if (proposalId === undefined) throw new Error();
            const shownId = proposalId;
            await timer.measure('display', () => untilStop(this.presented(shownId, stepSignal), stepSignal));
            check();
            let receipt: Awaited<ReturnType<typeof port.execute>>;
            try {
              const askNow = askEach() || mode === 'semantic';
              receipt = await untilStop(model ? port.execute(action, askNow, floor) : port.execute(action, askNow), stepSignal);
            }
            catch (error) {
              // A pause, a rejection or Stop is the owner's choice, not a failure.
              if (!stepSignal.aborted) log.add(action, reading, picture, true);
              throw error;
            }
            stepSignal.throwIfAborted();
            proposalId = undefined;
            if (receipt === 'changed') {
              if (mode === 'semantic' || ++stale >= 5) throw new Error();
              break;
            }
            stale = 0;
            timer.native(receipt);
            stall.accepted(fingerprint);
            directReceipt = instant === true && direct.last;
            const used = 'id' in action ? reading.controls.find(item => item.id === action.id) : undefined;
            unread = { step: { ...action, ...(used && { control: used.label, kind: used.kind }), ...(instant && { instant: direct.part }) }, before: reading };
            completed.push(unread.step);
            log.add(action, reading, picture, false);
            done.push(label);
            if (mode === 'semantic') return end('finished', 'Used one control without moving the pointer' + steps());
            await timer.measure('settle', () => sleep(250, stepSignal));
            if (instant) break; // Each deterministic part must use a new reading, not the rest of a batched plan.
          }
        } catch (error) {
          if (!waiting || signal.aborted) throw error;
        } finally { batch.abort(); }
      }
    } catch (error) {
      // Do not surface provider responses, native diagnostics, screen text or request contents.
      if (expired && live) return stoppedWithReceipt(nativeText('Drive stopped at the {0}-minute limit.', String(minutes)));
      if (stalled) return stoppedWithReceipt(patience >= 120 ? nativeText('Drive stopped. No next step or result check arrived within {0} minutes.', String(patience / 60))
        : nativeText('Drive stopped. No next step or result check arrived within {0} seconds.', String(patience)));
      if (rejected) return stoppedWithReceipt('Step rejected. Drive stopped.');
      if (opening && !signal.aborted) return end('stopped', opening.what === 'app' ? 'Drive couldn’t open ' + opening.name + '. Use its exact name from the Start menu.'
        : nativeText('Windows couldn’t open {0}.', opening.name));
      if (asking) return end('stopped', 'Drive didn’t start in ' + asking + '. Nothing was read.');
      if (pointing) return end('stopped', 'Guide dismissed. No input sent.');
      if (error instanceof DeafSession) return end('stopped', 'Drive didn’t start, because Windows couldn’t listen for “stop”. Check the microphone and the speech language, or turn that choice off.');
      if (error instanceof RefusedWindow) return stoppedWithReceipt('Drive is not allowed in ' + error.message + '. Change the app lists in Settings > Screen and voice control.');
      // Only a bounded HTTP status is displayable. Messages and response data stay private.
      if (!signal.aborted && error instanceof HttpStatusError && Number.isInteger(error.status) && error.status >= 300 && error.status <= 599)
        return stoppedWithReceipt(nativeText('Drive stopped. The model’s service answered with error {0}. Check the provider in Settings.', String(error.status)));
      if (!signal.aborted && error instanceof RefusedStep)
        return stoppedWithReceipt(nativeText('Drive stopped. The model chose a step Drive can’t take here. Try a shorter request or another model.'));
      if (!signal.aborted && error instanceof LostWindow)
        return stoppedWithReceipt(nativeText('Drive stopped. The window changed, closed or can’t be read. Put it behind Pagoda and start again.'));
      return stoppedWithReceipt(signal.aborted ? 'Paused or stopped. Start again to continue.'
        : 'Drive stopped. Check the window behind Pagoda and the model.');
    } finally {
      if (source === 'settings') this.timing = timer.summary(done.length);
      this.handleControl = undefined;
      this.taskActive = false;
      phase.abort();
      clearTimeout(deadline);
      try { port?.close(); } finally { this.active = undefined; }
    }
  }
}

/** Partial text is for display only. Keep typed content, extra lines and free text out of the window. */
export function streamedStep(text: string, reading?: Reading) {
  const fallback = 'Choosing the next step';
  if (text.length > 128 || /[\r\n]/.test(text)) return fallback;
  const match = /^(click|type|press|scroll|wait|done)(?: ([1-9]\d{0,3})?(?: (.*))?)?$/.exec(text);
  if (!match) return fallback;
  const [, op, number, argument] = match;
  if (!number) return argument || (op === 'done' && text !== 'done') ? fallback : op;
  if (op === 'done') return fallback;
  if (op === 'wait') return argument === undefined && +number <= 3000 ? 'wait ' + number : fallback;
  const target = reading?.controls.find(item => item.id === +number && !item.hidden);
  if (+number > driveLimits.controls || (reading && !target)) return fallback;
  if (argument !== undefined && (op === 'click' || (op === 'scroll' && !/^-?[1-5]?$/.test(argument))
      || (op === 'press' && !/^[A-Za-z]{0,9}$/.test(argument)))) return fallback;
  // The final validated line (not this preview) supplies details at confirmation.
  return (target ? target.label + ' · ' : '') + op + ' ' + number;
}
