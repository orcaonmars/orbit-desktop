import type { AppData, Connection, ReplyUsage, Thread } from '../shared';
import type { RelayReceipt } from '../relay';
import { HttpStatusError, streamChat } from './provider';
import { noteCarry } from './relay-carry';
import { credential, preview, type RelayAccess } from './relay-chat';
import { RelayTurn, relayWait } from './relay-policy';

export type NoteTransfer = (input: {
  synthesis: string; instructions: string; count: number; outputLimit: number; error: HttpStatusError; signal: AbortSignal;
  /** The new service may have counted a request that did not finish. */
  uncounted?: () => void;
}) => Promise<{ content: string; usage: ReplyUsage }>;

/** The primary service already read these photos once. Only carry the final text,
 * after a definite refusal and a separate local review for each new service. */
export function transferNotes(data: AppData, thread: Thread, selected: Connection, access: RelayAccess,
  record: (receipt: RelayReceipt) => Promise<void>): NoteTransfer | undefined {
  const turn = RelayTurn.start(data.relay, data.connections, selected, access.waits);
  const current = () => turn?.valid(data.relay, data.connections) && data.threads.includes(thread)
    && !access.revision.aborted && thread.mode === 'chat' && !thread.temporary && !thread.archived
    && !thread.id.startsWith('import-') && !thread.messages.some(turn => turn.inherited)
    && !thread.projectId && !thread.workspace && !thread.workspaceId
    && !thread.options?.webSearch && !thread.persona && !thread.systemPrompt && !thread.instructions && !thread.resume
    && !data.activePersona && !data.personal?.about && !data.personal?.reply && !(data.memory?.length && data.useMemory)
    && (thread.model ? thread.connectionId === selected.id && thread.model === selected.model : data.activeConnection === selected.id);
  if (!turn || !current()) return;
  let used = false;
  return async ({ synthesis, instructions, count, outputLimit, error, signal, uncounted }) => {
    if (used) throw error;
    used = true;
    const active = AbortSignal.any([signal, access.revision]);
    const carry = noteCarry(instructions, synthesis);
    try {
      for (;;) {
        active.throwIfAborted();
        if (!carry || !current() || !error.relay || error.interrupted) throw error;
        const delay = relayWait(error.relay, error.retryAfter, Date.now(), false);
        access.waits.record(turn.current, error.relay, delay.cooldownMs!);
        const offer = turn.offer(error.relay, carry.required + outputLimit);
        if (!offer) throw error;
        const reviewed = await access.review({ ...preview(offer, 'full', carry, false), photoCount: count }, active);
        active.throwIfAborted();
        if (reviewed !== true || !current() || !turn.accept(offer, data.relay, data.connections)) throw error;
        const target = offer.to;
        const key = await credential(target, data, access);
        const verify = () => {
          active.throwIfAborted();
          if (!current() || access.waits.reason(target)) throw error;
        };
        verify();
        await record({ from: offer.from.name, to: target.name, host: new URL(target.url).host, model: target.model,
          carried: carry.carried, full: carry.full, cache: offer.cache });
        verify();
        let usage: ReplyUsage = {};
        const request = AbortSignal.any([active, AbortSignal.timeout(120_000)]);
        try {
          const answer = await streamChat({ ...target }, key, carry.messages, request, () => {}, instructions,
            undefined, undefined, undefined, { relay: true, cache: offer.cache, noteLimit: outputLimit, change: () => {}, usage: value => { usage = value; }, uncounted });
          request.throwIfAborted();
          if (!answer.content.trim() || answer.calls.length) throw new Error('Incomplete reply.');
          return { content: answer.content.trim(), usage };
        } catch (next) {
          request.throwIfAborted();
          if (!(next instanceof HttpStatusError) || !next.relay || next.interrupted) throw next;
          error = next;
        }
      }
    } finally { turn.stop(); }
  };
}
