import { describe, expect, it } from 'vitest';
import { chatJson, chatMarkdown } from '../src/chat-export';
import { chatPrefix, encodeChatCode } from '../src/main/phone';
import type { Thread } from '../src/shared';

const canary = {
  key: 'TEST_ONLY_PRIVATE_KEY',
  connection: 'TEST_ONLY_CONNECTION_ID',
  workspace: 'TEST_ONLY_WORKSPACE',
  instructions: 'TEST_ONLY_INSTRUCTIONS',
  queued: 'TEST_ONLY_UNSENT_DRAFT',
  branch: 'TEST_ONLY_HIDDEN_BRANCH',
  thinking: 'TEST_ONLY_REASONING',
  error: 'TEST_ONLY_PROVIDER_ERROR',
  arguments: 'TEST_ONLY_TOOL_ARGUMENTS',
  step: 'TEST_ONLY_TOOL_STEP_OUTPUT',
  attachment: 'TEST_ONLY_ATTACHMENT_ID',
  checksum: 'TEST_ONLY_ATTACHMENT_RECEIPT',
};

const question = 'Where is the courtyard?';
const answer = 'Just past the round tower.';
const file = { name: 'Museum map.png', kind: 'image' as const, mime: 'image/png', size: 128 };
// Extra runtime metadata is intentional. A formatter must choose what it shares, not spread the input object.
const thread = {
  id: 'museum-chat', title: 'Museum visit', updated: 123, mode: 'chat',
  apiKey: canary.key, connectionId: canary.connection, workspace: canary.workspace, instructions: canary.instructions,
  queued: [canary.queued],
  nodes: { alternate: { id: 'alternate', parentId: null, role: 'assistant', text: canary.branch } },
  steps: [{ id: 'step', name: 'restore', params: {}, status: 'approved', output: canary.step }],
  messages: [
    { id: 'visitor', role: 'user', text: question,
      attachments: [{ ...file, id: canary.attachment, checksum: canary.checksum }] },
    { id: 'guide', role: 'assistant', text: answer, status: 'error', thinking: canary.thinking, error: canary.error,
      toolCalls: [{ id: 'tool', name: 'inspect', arguments: canary.arguments }] },
  ],
} satisfies Thread & { apiKey: string };

function excludesCanaries(payload: string) {
  for (const marker of Object.values(canary)) expect(payload).not.toContain(marker);
}

describe('portable chat output excludes private runtime state', () => {
  it('exports only readable messages and display attachment fields in JSON', () => {
    const output = chatJson(thread);
    excludesCanaries(output);
    expect(JSON.parse(output)).toMatchObject({
      format: 'orbit-chat-export', version: 1, title: thread.title, updated: 123,
      messages: [{ role: 'user', text: question, attachments: [file] }, { role: 'assistant', text: answer }],
    });
  });

  it('exports only the visible chat text and file names in Markdown', () => {
    const output = chatMarkdown(thread);
    excludesCanaries(output);
    expect(output).toContain('# Museum visit');
    expect(output).toContain(question);
    expect(output).toContain(answer);
    expect(output).toContain('- Museum map.png');
  });

  it('looks for canaries inside the decoded share code, not the base64url text', () => {
    const code = encodeChatCode(thread);
    expect(code.startsWith(chatPrefix)).toBe(true);
    const decoded = Buffer.from(code.slice(chatPrefix.length), 'base64url').toString('utf8');
    excludesCanaries(decoded);
    expect(JSON.parse(decoded)).toEqual({
      format: 'hydrogen-chat-backup', version: 1, conversations: [{
        id: thread.id, title: thread.title, updatedAtEpochMs: 123,
        messages: [
          { role: 'user', content: question + '\n\n[file: Museum map.png]', status: 'DONE' },
          { role: 'assistant', content: answer, status: 'FAILED' },
        ],
      }],
    });
  });

  it('rejects a temporary chat from the JSON and share-code formatters', () => {
    const temporary = { ...thread, temporary: true };
    expect(() => chatJson(temporary)).toThrow();
    expect(() => encodeChatCode(temporary)).toThrow();
  });
});
