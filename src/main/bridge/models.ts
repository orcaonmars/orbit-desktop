import { randomUUID } from 'node:crypto';
import { presets, type Connection, type LocalProviderKind, type Message } from '../../shared';
import { checkCloud, runsHere } from '../ollama-cloud';
import { replyCutOffMessage } from '../../friendly-error';
import { HttpStatusError, onThisPc, probeLocalModels, streamChat, UnreachedError } from '../provider';
import { ProtocolError, type PcModel, type PcModelChat, type PcModelEvent, type PcModelList, type PcModelProblem } from './protocol';

/** Chatting with the models that run on this PC. Nothing here can reach a paid or hosted service. */
export interface ModelBridge {
  list(): Promise<PcModelList>;
  /** Throws before anything runs when the model can't be used. The returned call then writes one reply. */
  open(input: PcModelChat): Promise<(signal: AbortSignal, tell: (event: PcModelEvent) => void) => Promise<void>>;
}

const servers: LocalProviderKind[] = ['lmstudio', 'ollama'];
/** Models that only turn text into numbers can't answer. */
const answers = (model: string) => !/(?:^|[-_/:.])embed/i.test(model);

/** What went wrong, in one word the phone can translate. */
function problemOf(error: unknown): PcModelProblem {
  const text = error instanceof Error ? error.message : '';
  if (error instanceof UnreachedError) return 'not-running';
  if (/no model is loaded/.test(text)) return 'not-loaded';
  if (/too long to respond/.test(text)) return 'slow';
  if (text === replyCutOffMessage) return 'cut-off';
  return error instanceof HttpStatusError ? 'rejected' : 'failed';
}

export class PcModels implements ModelBridge {
  constructor(private readonly deps: {
    probe?: (kind: LocalProviderKind) => Promise<string[]>;
    cloud?: (kind: LocalProviderKind, model: string) => Promise<boolean>;
    here?: typeof runsHere;
    stream?: typeof streamChat;
    /** Keeps the PC from falling asleep until the returned call. The person asking is often away from it. */
    stayAwake?: () => () => void;
  } = {}) {}

  async list(): Promise<PcModelList> {
    const probe = this.deps.probe ?? (kind => probeLocalModels(kind));
    const cloud = this.deps.cloud ?? checkCloud;
    const found = await Promise.all(servers.map(async server => {
      let names: string[];
      try { names = (await probe(server)).filter(answers); } catch { return undefined; }
      const remote = await Promise.all(names.map(name => cloud(server, name)));
      return { server, models: names.filter((_, index) => !remote[index]) };
    }));
    const running = found.filter(item => item !== undefined);
    return { running: running.map(item => item.server),
      models: running.flatMap(({ server, models }) => models.map((model): PcModel => ({ server, model }))) };
  }

  async open({ server, model, system, messages }: PcModelChat) {
    // Asked again here: a model can be removed, or replaced by one that runs on Ollama's servers, after the phone saw the list.
    const names = await (this.deps.probe ?? (kind => probeLocalModels(kind)))(server).catch(() => undefined);
    if (!names) throw new ProtocolError('not-found', presets[server].label + ' is not running on the PC.');
    const here = server !== 'ollama' || !names.includes(model) || await (this.deps.here ?? runsHere)(model);
    if (here === undefined) throw new ProtocolError('failed', 'Ollama did not confirm that this model runs on the PC. Try again.');
    const connection: Connection = { id: 'phone', name: presets[server].label, kind: server, url: presets[server].url, model };
    if (here !== true || !names.includes(model) || !answers(model) || !onThisPc(connection)) {
      throw new ProtocolError('not-found', 'This model is no longer on the PC.');
    }
    const turns = messages.map((message): Message => ({ id: randomUUID(), role: message.role, text: message.text }));
    return async (signal: AbortSignal, tell: (event: PcModelEvent) => void) => {
      const rest = this.deps.stayAwake?.();
      try {
        const reply = await (this.deps.stream ?? streamChat)(connection, undefined, turns, signal, delta => tell({ delta }), system, undefined, thinking => tell({ thinking }));
        if (signal.aborted) return;
        tell({ done: true, ...('cutOff' in reply && reply.cutOff ? { cutOff: true as const } : {}) });
      } catch (error) {
        // Stopped on the phone, or the phone is gone: nobody waits for an explanation.
        if (!signal.aborted) tell({ error: (error instanceof Error ? error.message : 'The model stopped. Check it on the PC.').slice(0, 300), reason: problemOf(error) });
      } finally { rest?.(); }
    };
  }
}
