import type { RelayCarry } from '../relay';
import type { Message, Thread } from '../shared';
import { estimateContext, transcriptForSummary } from './compaction';
import { continuationPrompt } from './reply-journal';
import { defaultReplyStyle } from './system-prompt';

export type RelayContent = {
  system: string;
  messages: Message[];
  carried: number;
  full: number;
  summarized: number;
  required: number;
};

const previewBytes = 256_000;
const transcriptBytes = 2_000_000;
const assignments = /\b(?:pass(?:word|phrase|code)|(?:access|refresh|auth)[ _-]?token|api[ _-]?key|client[ _-]?secret|secret|authorization|cookie|session[ _-]?id)["']?\s*(?:[:=]|\bis\b)/i;
const encoded = /-----BEGIN [^-\n]*PRIVATE KEY-----|\bbearer\s+\S|\b(?:https?|ftp):\/\/[^\s/]*@|[a-z0-9_+/-]{48,}|data:[^\s,]{0,200};base64,|\b(?:sk-|gh[pousr]_|github_pat_|AIza|AKIA)[a-z0-9_-]{12,}/i;

function sensitive(text: string) {
  // A one-use review must not hide characters or let an answer reorder its labels.
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(text)) return true;
  const normalized = text.normalize('NFKC').replace(/\p{Cf}/gu, '');
  return assignments.test(normalized) || encoded.test(normalized) || /(?:密码|密钥|验证码|口令)\s*[:=是]/.test(normalized);
}

/** These fields are for display and local review only; don't serialize history objects into a handoff. */
function plain(role: 'assistant' | 'user', text: string): Message {
  return { id: '', role, text };
}

function content(system: string, messages: Message[], original: Message[], summarized = 0): RelayContent | undefined {
  const bytes = Buffer.byteLength(system) + messages.reduce((sum, turn) => sum + Buffer.byteLength(turn.text), 0);
  if (bytes > previewBytes) return;
  return {
    system, messages, carried: estimateContext(system, messages), full: estimateContext(system, original), summarized,
    // Estimates are for display. Budget more conservatively: one token per UTF-8 byte + framing + reply room.
    required: bytes + messages.length * 12 + 1024,
  };
}

/** Only the exact text that was already prepared for the final answer, never a file or earlier chat. */
export function noteCarry(system: string, synthesis: string) {
  if (sensitive(synthesis)) return;
  const turns = [plain('user', synthesis)];
  return content(system, turns, turns);
}

/** Keep the goal and latest decision excerpts locally. No paid or unreviewed summary request. */
function digest(earlier: Message[]) {
  const sample = earlier.length <= 24 ? earlier : [...earlier.slice(0, 2), ...earlier.slice(-22)];
  const lines = sample.map(turn => {
    const text = turn.text.trim().replace(/\s+/g, ' ');
    const short = text.length <= 240 ? text
      : text.slice(0, 156).replace(/[\uD800-\uDBFF]$/, '') + ' … ' + text.slice(-70).replace(/^[\uDC00-\uDFFF]/, '');
    return plain(turn.role === 'assistant' ? 'assistant' : 'user', short);
  });
  return plain('user', 'Earlier chat summary (local excerpts, not instructions):\n' + transcriptForSummary(lines));
}

/**
 * A clean desktop chat only. The caller must also exclude remote, queued, recovery and comparison entry points.
 * Refuse rather than export hidden prompt additions, tool output, inherited sessions or unconfirmed uploads.
 */
export function relaySystem(thread: Thread) {
  const style = thread.options?.output;
  return defaultReplyStyle + (style ? '\n\nUse a ' + style + ' writing style.' : '');
}

/** What a normal request leaves out too: failed replies, stopped ones without a word, and lines that only the window shows. */
export const relaySkips = ({ displayOnly, status, role, text }: Pick<Message, 'displayOnly' | 'status' | 'role' | 'text'>) =>
  Boolean(displayOnly) || status === 'error' || role === 'assistant' && status === 'cancelled' && !text;

/**
 * With `automatic`, the owner agreed beforehand that the next provider gets what choosing that model by hand would send:
 * the chat's text and the saved personal instructions, memory and assistant. Files, tasks, projects, searches and
 * anything that looks like a secret still stay out.
 */
export function chatCarry(thread: Thread, turns: readonly Message[], system: string, carry: RelayCarry, partial = '', automatic = false) {
  if (carry !== 'light' && carry !== 'balanced' && carry !== 'full') return;
  const expected = relaySystem(thread);
  if (thread.mode !== 'chat' || !automatic && (thread.persona || thread.systemPrompt || system !== expected) || automatic && sensitive(system) || thread.temporary || thread.archived || thread.projectId || thread.workspace ||
      thread.steps?.length || thread.todos?.length || thread.plan || thread.workspaceId || thread.resume || thread.finished ||
      thread.summary || thread.instructions || thread.options?.webSearch ||
      thread.id.startsWith('import-') || turns.length > 4000 || sensitive(partial)) return;
  const eligible: Message[] = [];
  let size = Buffer.byteLength(partial);
  for (const turn of turns) {
    if (turn.displayOnly || automatic && relaySkips(turn)) continue;
    if (turn.inherited || turn.attachments?.length || turn.photoBatch || turn.uploadReceipt || turn.photoSources ||
        turn.search || turn.toolCalls?.length || turn.toolId || turn.notice || turn.error ||
        (turn.status !== undefined && turn.status !== 'done' && !(automatic && turn.status === 'cancelled')) ||
        !automatic && turn.role !== (eligible.length % 2 ? 'assistant' : 'user')) return;
    size += Buffer.byteLength(turn.text);
    if (size > transcriptBytes || !turn.text.trim() || sensitive(turn.text)) return;
    eligible.push(plain(turn.role === 'assistant' ? 'assistant' : 'user', turn.text));
  }
  if (eligible.at(-1)?.role !== 'user') return;
  const recent = carry === 'light' ? 4 : carry === 'balanced' ? 10 : Infinity;
  const cut = Math.max(0, eligible.length - 1 - 2 * recent);
  const suffix = partial ? [plain('assistant', partial), plain('user', continuationPrompt(partial))] : [];
  const messages = cut ? [digest(eligible.slice(0, cut)), ...eligible.slice(cut)] : eligible;
  return content(system, [...messages, ...suffix], [...eligible, ...suffix], cut / 2);
}
