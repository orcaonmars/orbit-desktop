import type { AppData, Connection, Message, ReplyUsage, Thread } from '../shared';
import type { RelayCarry, RelayPreview, RelayReceipt, RelaySwitch, RelayTarget } from '../relay';
import { pauseFor } from './continuity';
import { HttpStatusError, mayBeBilled, providerBinding, UnreachedError, type streamChat } from './provider';
import { recentTurns } from './run-limits';
import { chatCarry, relaySkips, relaySystem, type RelayContent } from './relay-carry';
import { RelayTurn, relayReasons, relayTargetMayCost, relayWait, type RelayCooldowns, type RelayOffer, type RelayReason } from './relay-policy';
import { replyUsd, type RelaySpend } from './relay-spend';
import { joinContinuation } from './reply-journal';

export type RelayAccess = {
  revision: AbortSignal;
  waits: RelayCooldowns;
  read: (id: string, binding: string) => Promise<string>;
  review: (share: RelayPreview, signal: AbortSignal) => Promise<boolean>;
  /** Today's amount for an automatic order. Without it, nothing that can cost money is used. */
  spend?: RelaySpend;
  /** Told about each automatic switch as it happens. */
  switched?: (entry: Omit<RelaySwitch, 'at'>, receipt: RelayReceipt) => void;
};
type Run = {
  stream: typeof streamChat; signal: AbortSignal; assistant: Message; system: string;
  retry: () => boolean; pause: (on: boolean) => void; waiting: (on: boolean) => void;
  text: (text: string) => void; thinking: (text: string) => void; usage: (usage: ReplyUsage) => void; uncounted: () => void;
};
/** A reviewed order acts only on a refusal Pagoda recognizes word for word. An automatic one also on the status, or on no answer at all. */
function refusal(error: unknown, automatic: boolean): RelayReason | undefined {
  if (error instanceof HttpStatusError) return error.relay ?? (automatic && !error.interrupted ? error.automatic : undefined);
  return automatic && error instanceof UnreachedError ? 'outage' : undefined;
}
const changed = () => new Error('This chat or model changed. Send your message again when ready.');

export function preview(offer: RelayOffer, carry: RelayCarry, content: RelayContent, continuing: boolean): RelayPreview {
  const { system, messages, carried, full, summarized } = content;
  // Use plain copies. Approval never accepts request text or a destination from the window.
  return { from: { ...offer.from }, to: { ...offer.to }, reason: relayReasons[offer.reason], carry, continuing, cache: offer.cache,
    system, messages: messages.map(turn => ({ role: turn.role === 'assistant' ? 'assistant' : 'user', text: turn.text })),
    carried, full, summarized };
}

export async function credential(target: RelayTarget, data: AppData, access: RelayAccess) {
  if (!data.connections.find(item => item.id === target.id)?.keyMask) return;
  const key = await access.read(target.id, providerBinding(target));
  if (!key) throw changed();
  return key;
}

/** Prepare only at the trusted direct-send entry point, before a journal or assistant turn is created. */
export function chatRelay(data: AppData, thread: Thread, selected: Connection, access: RelayAccess) {
  const route = data.relay;
  const automatic = Boolean(route?.auto);
  const turn = RelayTurn.start(route, data.connections, selected, access.waits);
  function current() {
    return turn?.valid(data.relay, data.connections) && !access.revision.aborted && data.threads.includes(thread) &&
      thread.connectionId === selected.id && (thread.model ? thread.model === selected.model : data.activeConnection === selected.id) &&
      (automatic || !data.activePersona && !data.personal?.about && !data.personal?.reply && !(data.memory?.length && data.useMemory));
  }
  const first = relaySystem(thread);
  if (!turn || !route || !current() || !chatCarry(thread, thread.messages, first, route.carry, '', automatic)) return;
  const { carry } = route;
  const source = thread.messages.map(({ id, text, role, displayOnly, status }) => ({ id, text, role, displayOnly, status }));
  const { turns, left } = recentTurns(source.filter(row => !relaySkips(row)), selected.contextTokens, first);
  const primary = turns.map(({ role, text }) => ({ id: '', role, text }));
  let used = false;

  return async (run: Run) => {
    if (used) throw changed();
    used = true;
    const { assistant, system } = run;
    if (left) assistant.leftOut = left; else delete assistant.leftOut;
    const signal = AbortSignal.any([run.signal, access.revision]);
    const verify = () => {
      signal.throwIfAborted();
      if (!current() || !automatic && system !== first || thread.messages.at(-1) !== assistant || assistant.status !== 'streaming' ||
          thread.messages.length !== source.length + 1 || source.some((row, i) => {
            const next = thread.messages[i];
            return row.id !== next.id || row.role !== next.role || row.text !== next.text || row.displayOnly !== next.displayOnly;
          })) throw changed();
      const content = chatCarry(thread, thread.messages.slice(0, -1), system, carry, assistant.text, automatic);
      if (!content || assistant.thinking) throw changed();
      return content;
    };
    let target = turn.current;
    let reason = access.waits.reason(target);
    let retried = false;
    let switched = false;
    let asked = false;
    let failure: unknown = new Error('Your first model is still resting. Try again later.');
    try {
      for (;;) {
        const content = verify();
        const offer = reason && turn.offer(reason, content.required,
          () => access.spend?.affords(turn.auto?.dailyUsd, content.carried) === true);
        const chosen = Boolean(turn.auto);
        // An automatic order must never leave the owner worse off: with nobody to switch to, the first model is simply asked.
        const insist = Boolean(chosen && reason && !offer && !asked);
        if (reason && !offer && !insist) throw failure;
        const before = assistant.text;
        if (offer && !chosen) {
          run.pause(true);
          let approved;
          try { approved = await access.review(preview(offer, carry, content, Boolean(before)), signal); }
          finally { run.pause(false); }
          verify();
          if (approved !== true) throw new Error('Sharing cancelled. Nothing was sent to the next model.');
        }
        const next = offer ? offer.to : target;
        const key = await credential(next, data, access);
        verify();
        if (before !== assistant.text || !insist && access.waits.reason(next)) throw changed();
        const append = joinContinuation(before, run.text);
        let hidden = false;
        let active = true;
        const live = () => active && !signal.aborted;
        let counted: ReplyUsage | undefined;
        let dispatched = false;
        let billed = false;
        // The offer's affordability check was only a preview. Claim a paid switch after the last await,
        // before accepting it or publishing its receipt. A loser can still use the next free model.
        const needsReservation = chosen && offer && relayTargetMayCost(next);
        const paid = needsReservation ? access.spend?.reserve(turn.auto?.dailyUsd, content.carried) : undefined;
        if (needsReservation && !paid) {
          turn.withdraw(offer);
          continue;
        }
        try {
          if (offer) {
            if (!turn.accept(offer, data.relay, data.connections)) throw changed();
            target = next;
            switched = true;
            const receipt: RelayReceipt = { from: offer.from.name, to: target.name, host: new URL(target.url).host,
              model: target.model, carried: content.carried, full: content.full, cache: offer.cache, ...(chosen ? { auto: offer.reason } : {}) };
            (assistant.relay ??= []).push(receipt);
            assistant.model = target.model;
            assistant.provider = target.name;
            if (chosen) access.switched?.({ from: offer.from.name, to: target.name, model: target.model, reason: offer.reason }, receipt);
          }
          asked = dispatched = billed = true;
          const result = await run.stream(switched ? { ...target } : { ...selected }, key,
            switched ? content.messages : primary, signal, value => { if (live()) append(value); }, system, undefined,
            value => { if (live()) { hidden = true; run.thinking(value); } }, undefined,
            { relay: true, cache: offer?.cache, change: on => { if (live()) run.waiting(on); }, usage: value => { counted = value; if (live()) run.usage(value); },
              // Also after Stop: the request had been sent.
              uncounted: run.uncounted });
          signal.throwIfAborted();
          append('', true);
          if (result.calls.length || assistant.text === before) throw new Error('The model did not finish this reply.');
          return result;
        } catch (error) {
          active = false;
          if (!dispatched) throw error;
          billed = mayBeBilled(target, error);
          signal.throwIfAborted();
          const refused = refusal(error, chosen);
          if (!refused || hidden) throw error;
          append('', true);
          const output = assistant.text !== before;
          if (output !== (error instanceof HttpStatusError && error.interrupted)) throw error;
          failure = error;
          reason = refused;
          // One short retry of the first request only. Each approved destination gets one request.
          const wait = relayWait(reason, error instanceof HttpStatusError ? error.retryAfter : null, Date.now(), !switched && !retried && !output && run.retry());
          // A day's limit ends at an hour only the provider knows, so an automatic order looks again now and then.
          const rest = chosen && reason === 'quota' ? Math.min(wait.cooldownMs!, 3_600_000) : wait.retryMs ?? wait.cooldownMs!;
          access.waits.record(target, reason, rest, chosen);
          if (wait.retryMs) {
            retried = true;
            run.waiting(true);
            try { await pauseFor(wait.retryMs, signal); }
            finally { if (!signal.aborted) run.waiting(false); }
            signal.throwIfAborted();
            if (!run.retry()) throw error;
            reason = access.waits.reason(target);
          }
        } finally {
          active = false;
          paid?.(billed ? replyUsd(counted, content.carried, Buffer.byteLength(assistant.text) - Buffer.byteLength(before)) : 0);
        }
      }
    } finally { turn.stop(); }
  };
}
