import { environmentLimits as limits, type FleetEnvironment, type FleetTask, type FleetTaskService } from '../../fleet-types';
import { commandDangers, refuseDangers } from '../danger';
import type { CommandSandbox } from '../sandbox';
import { reviewTaskCommand, runShellCommand } from '../shell';
import { PrepareError } from './fleet';
import { checkOutput, strict } from './lead-check';

const secret = /key|token|secret|password|passwd|credential|auth|session|cookie|private/i;
/** What Pagoda sets itself, what Windows needs to start a program, and names that load code into the program that starts the sandbox. */
const reserved = /^(?:PORT|PATH|PATHEXT|TEMP|TMP|COMSPEC|OS|HOME|SYSTEM.*|WINDIR|USERPROFILE|(?:LOCAL)?APPDATA|PROGRAM.*|ORBIT_.*|PS.*|COR_.*|CORECLR_.*|COMPLUS_.*)$/i;
const placeholder = /\{(?:port(?:\+([1-9]))?|data|task)\}/g;

function checkCommand(command: string, folder: string) {
  // Only the last program's exit code counts on one line, so an earlier failure would go unseen.
  if (command.replace(/'[^']*'|"[^"]*"/g, '').includes(';')) throw new Error('Write each command on its own line instead of using “;”.');
  const { blocked, risks } = reviewTaskCommand(command, folder);
  if (blocked || risks?.length) throw new Error('Pagoda can’t start “' + command.slice(0, 80) + '” by itself. ' + (blocked || risks?.join('. ')));
}

function commands(value: unknown, folder: string, max: number) {
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) throw new Error('Write one command on each line.');
  const list = value.map(item => item.trim()).filter(Boolean);
  if (list.length > max) throw new Error('Use up to ' + max + ' commands.');
  for (const command of list) checkCommand(command, folder);
  return list;
}

/** Checks what the owner typed for one project. */
export function readEnvironment(input: unknown, folder: string, platform: NodeJS.Platform = process.platform): FleetEnvironment {
  const { setup, variables, services } = (input ?? {}) as Partial<Record<keyof FleetEnvironment, unknown>>;
  const result: FleetEnvironment = { setup: commands(setup, folder, limits.setup), variables: {}, services: commands(services, folder, limits.services) };
  if (platform !== 'win32' && (result.setup.length || result.services.length)) throw new Error('Setup commands and services run in Pagoda’s Windows sandbox, so they work on Windows only.');
  if (!variables || typeof variables !== 'object' || Array.isArray(variables)) throw new Error('Write each variable as NAME=value.');
  const list = Object.entries(variables), names = new Set(list.map(([name]) => name.toUpperCase()));
  if (list.length > limits.variables) throw new Error('Use up to ' + limits.variables + ' variables.');
  if (names.size !== list.length) throw new Error('Name each variable once.');
  for (const [name, value] of list) {
    if (!/^[a-z_]\w{0,63}$/i.test(name) || typeof value !== 'string' || value.length > limits.value || /\p{Cc}/u.test(value)) throw new Error('Write each variable as NAME=value on one line.');
    if (reserved.test(name)) throw new Error('Pagoda or Windows sets ' + name + ' itself. Choose another name.');
    if (secret.test(name)) throw new Error('Don’t save keys or passwords here. Commands, and the model that reads their output, could see ' + name + '.');
    const left = value.replace(placeholder, '');
    if (/\{(?:port|data|task)\b/i.test(left)) throw new Error('Use {port}, {port+1} to {port+9}, {data} or {task} in ' + name + '.');
    result.variables[name] = value;
  }
  return result;
}

export const emptyEnvironment = ({ setup, variables, services }: FleetEnvironment) => !setup.length && !services.length && !Object.keys(variables).length;

/** Saved projects. An entry that this version wouldn't save is left out rather than repaired. */
export function savedEnvironments(value: unknown): Record<string, FleetEnvironment> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([folder, item]) => {
    try { return [[folder, readEnvironment(item, folder)]]; } catch { return []; }
  }).slice(-limits.projects));
}

export interface TaskPlace { port?: number; data: string }

/** The project's variables with this task's own port and folder in them. */
export function taskVariables({ variables }: Pick<FleetEnvironment, 'variables'>, id: string, { port, data }: TaskPlace) {
  return Object.fromEntries(Object.entries(variables).map(([name, value]) => [name, value.replace(placeholder, (whole, step?: string) =>
    whole === '{data}' ? data : whole === '{task}' ? id.slice(0, 8) : port === undefined ? '' : String(port + Number(step ?? 0)))]));
}

export interface EnvironmentsOptions {
  /** What the owner saved for the project this task was copied from. */
  project(task: FleetTask): FleetEnvironment | undefined;
  /** The task's own sandbox, port and variables. */
  sandbox(task: FleetTask): Promise<CommandSandbox>;
  changed(task: FleetTask): void;
  run?: typeof runShellCommand;
}
interface Running { controller: AbortController; ended: Promise<unknown>[] }
const never = 2 ** 31 - 1;

/**
 * Prepares a separate copy once with the project's own commands, and keeps its services running while the task works.
 * The owner saved these commands on this PC, so they start without another question, but in the same sandbox as any command.
 */
export class Environments {
  readonly #options: EnvironmentsOptions;
  readonly #run: typeof runShellCommand;
  readonly #running = new Map<string, Running>();
  readonly #stopping = new Map<string, Promise<void>>();
  constructor(options: EnvironmentsOptions) { this.#options = options; this.#run = options.run ?? runShellCommand; }

  get active() { return [...this.#running.keys()]; }

  /** Call before a task's next step. It does nothing when everything is ready. */
  async ready(task: FleetTask, signal: AbortSignal, alive: () => void) {
    await this.#stopping.get(task.id);
    const project = task.worktree && this.#options.project(task);
    if (!project || !task.workspace) return;
    signal.throwIfAborted();
    // Setup can be silent for minutes, for example while packages install.
    const beat = setInterval(alive, 10_000);
    try {
      if (project.setup.length && task.environment?.setup !== 'done') await this.#setUp(task, project.setup, signal);
      if (project.services.length && !this.#running.has(task.id)) await this.#serve(task, project.services, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof PrepareError) throw error;
      throw new PrepareError('Pagoda couldn’t prepare this copy. ' + (error instanceof Error ? error.message : ''), { cause: error });
    } finally { clearInterval(beat); }
  }

  async #setUp(task: FleetTask, list: string[], signal: AbortSignal) {
    task.environment = { setup: 'running' };
    this.#options.changed(task);
    try {
      const sandbox = await this.#options.sandbox(task);
      for (const command of list) {
        this.#check(command, task);
        const result = await this.#run(task.workspace!, strict(command), signal, () => {}, limits.setupMs, 4 * 1024 * 1024, sandbox);
        signal.throwIfAborted();
        if (result.state === 'completed') continue;
        const output = checkOutput(result.output);
        task.environment = { setup: 'failed', ...(output ? { output } : {}) };
        throw new PrepareError('The setup command “' + command.slice(0, 80) + '” ' + (result.state === 'timed-out' ? 'took longer than ' + limits.setupMs / 60_000 + ' minutes' : 'failed') + '. Nothing was sent to a model. Fix it, then choose Resume.');
      }
      task.environment = { setup: 'done' };
    } catch (error) {
      if (task.environment?.setup === 'running') delete task.environment;
      throw error;
    } finally { this.#options.changed(task); }
  }

  /** A list saved earlier runs without another question, so look again at what it would do. */
  #check(command: string, task: FleetTask) {
    refuseDangers(commandDangers(command, task.workspace!), 'Pagoda didn’t start “' + command.slice(0, 80) + '”.');
    checkCommand(command, task.workspace!);
  }

  async #serve(task: FleetTask, list: string[], signal: AbortSignal) {
    const sandbox = await this.#options.sandbox(task);
    signal.throwIfAborted();
    for (const command of list) this.#check(command, task);
    const running: Running = { controller: new AbortController(), ended: [] };
    this.#running.set(task.id, running);
    const services = list.map((command): FleetTaskService => ({ command, state: 'running' }));
    task.environment = { ...task.environment, services };
    this.#options.changed(task);
    running.ended = services.map(async service => {
      let tail = '', code: number | undefined;
      try {
        code = (await this.#run(task.workspace!, service.command, running.controller.signal, text => { tail = (tail + text).slice(-limits.output); }, never, 4 * 1024 * 1024, sandbox)).exitCode;
      } catch (error) { tail += error instanceof Error ? '\n' + error.message : ''; }
      // Stopped with its task. Only an end of its own is news.
      if (running.controller.signal.aborted) return;
      const output = checkOutput(tail);
      Object.assign(service, { state: 'ended', ...(code === undefined ? {} : { exitCode: code }), ...(output ? { output } : {}) });
      this.#options.changed(task);
    });
    // Long enough to see a mistyped command fail before the model starts to rely on it.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pause = new Promise<void>(done => { timer = setTimeout(done, limits.serviceMs); signal.addEventListener('abort', () => done(), { once: true }); });
    await Promise.race([pause, Promise.all(running.ended)]);
    clearTimeout(timer);
  }

  /** Ends this task's services and everything they started. */
  stop(task: Pick<FleetTask, 'id' | 'environment'>): Promise<void> {
    const running = this.#running.get(task.id);
    if (!running) return this.#stopping.get(task.id) ?? Promise.resolve();
    this.#running.delete(task.id);
    if (task.environment) delete task.environment.services;
    running.controller.abort(new Error('The task stopped.'));
    const done = Promise.allSettled(running.ended).then(() => { this.#stopping.delete(task.id); });
    this.#stopping.set(task.id, done);
    return done;
  }

  async stopAll(task: (id: string) => FleetTask | undefined) {
    await Promise.all([...this.active.map(id => this.stop(task(id) ?? { id })), ...this.#stopping.values()]);
  }
}
