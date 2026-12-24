import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { attachRejectionMessage, connectionTestMessage, connectionTestSuccess, copyFailedMessage, importCodeMessage,
  previewErrorMessage, shortcutMessage } from '../src/friendly-error';
import { chatPrefix, decodeChatBackup, decodePersona, decodePrompts, personaPrefix, promptPrefix } from '../src/main/phone';
import { quickConflict } from '../src/quick-ask';
import { copyWith } from '../src/ui/copy-status';
import { prepareUpload, stageUploads } from '../src/ui/uploads';

const banned = /—|!/;
const pack = (prefix: string, value: object) => prefix + Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
const source = (file: string) => readFileSync(join(process.cwd(), file), 'utf8').replace(/\r\n/g, '\n');

describe('Settings test connection', () => {
  const cases: [string, string, unknown, RegExp][] = [
    ['bad key', 'OpenAI', 'OpenAI turned down the API key. Check it in Settings > Model connection.', /OpenAI turned down the API key\. Check the API key field/],
    ['bad key by status', 'OpenRouter', { status: 401, message: '' }, /OpenRouter turned down the API key/],
    ['missing key', 'Anthropic', 'Enter your Anthropic API key.', /^Enter your Anthropic API key in the API key field/],
    ['wrong address', 'My server', "Couldn’t find the model server at that address. Check the address and model in Settings > Model connection.", /My server didn’t answer at that address\. Check the Base URL field/],
    ['not a model list', 'My server', 'The server did not return an OpenAI-compatible model list.', /Check the Base URL field/],
    ['model missing', 'Ollama', 'model "qwen9" not found, try pulling it first', /Ollama doesn’t have the model qwen9\. Check the Model field/],
    ['local server down', 'LM Studio', "Can't reach LM Studio. Make sure it’s running, then try again.", /LM Studio isn’t running, or nothing answered at the Base URL\. Start LM Studio/],
    ['cloud server down', 'Google Gemini', { code: 'ECONNREFUSED' }, /Orbit couldn’t reach Google Gemini\. Check your connection and the Base URL field/],
    ['timeout', 'OpenAI', 'OpenAI took too long to respond. Try again in a moment.', /OpenAI took too long to answer\. Check your connection and the Base URL field/],
    ['local timeout', 'Ollama', { code: 'ETIMEDOUT' }, /Ollama took too long to answer\. Check that Ollama is running/],
    ['certificate', 'My server', { cause: { code: 'SELF_SIGNED_CERT_IN_CHAIN' } }, /secure connection to My server\. Check the Base URL, and your network’s certificate/],
    ['certificate text', 'OpenAI', 'unable to verify the first certificate', /secure connection to OpenAI/],
    ['proxy', 'OpenAI', 'Proxy Authentication Required (HTTP 407)', /A proxy on your network blocked the connection to OpenAI\. Check your proxy settings/],
  ];
  it.each(cases)('explains %s', (_label, provider, error, expected) => {
    const message = connectionTestMessage(error, provider, 'qwen9');
    expect(message).toMatch(expected);
    expect(message).not.toMatch(banned);
    expect(message.length).toBeLessThan(180);
  });

  it('does not point a keyless connection at an API key field', () => {
    for (const error of [{ status: 401, message: '' }, { status: 403, message: '' }, 'Ollama turned down the API key. Check it in Settings > Model connection.']) {
      const message = connectionTestMessage(error, 'Ollama', 'llama3.2', false);
      expect(message).toBe('Ollama refused access. Check that Ollama is running on this PC and has the model llama3.2, then test again.');
      expect(message).not.toMatch(/API key/);
    }
    expect(connectionTestMessage({ status: 403, message: '' }, 'LM Studio', 'qwen9')).toMatch(/Check the API key field/);
  });

  it('passes other messages through the shared friendly wording', () => {
    expect(connectionTestMessage('LM Studio is running, but no model is loaded. Load one, then try again.', 'LM Studio'))
      .toBe('LM Studio is running, but no model is loaded. Load one, then try again.');
    expect(connectionTestMessage({ status: 429, message: '' }, 'OpenAI')).toMatch(/hit a limit/);
  });

  it('says which model answered when the test passes', () => {
    expect(connectionTestSuccess('Ollama', 'llama3.2', 3)).toBe('Connected to Ollama. llama3.2 answered.');
    expect(connectionTestSuccess('OpenAI', undefined, 4)).toBe('Connected to OpenAI. Choose a model from the list.');
    expect(connectionTestSuccess('My server', undefined, 0)).toMatch(/didn’t list any models\. Type a model ID in the Model field/);
  });

  it('is wired into the Settings view', () => {
    const settings = source('src/ui/settings.tsx');
    expect(settings).toContain("connectionTestMessage(error, provider, model, edit.kind !== 'ollama')");
    expect(settings).toContain('checkDraft({ edit, key }, () => shown.current, window.orbit)');
    expect(source('src/ui/connection-check.ts')).toContain('api.testConnection(edit, key)');
    expect(settings).toContain('connectionTestSuccess(provider');
  });
});

describe('Quick ask shortcut', () => {
  it('says what to try when the shortcut is taken or invalid', () => {
    expect(quickConflict).toBe(shortcutMessage('taken'));
    expect(shortcutMessage('taken', 'Ctrl+Alt+O')).toBe('Another app may already be using Ctrl+Alt+O, so Quick ask is off. Pick a different shortcut, or close the other app and turn Quick ask on again.');
    expect(shortcutMessage('invalid', 'Ctrl+Esc')).toBe("Orbit can’t use Ctrl+Esc as a shortcut. Pick one from the Quick ask shortcut list.");
    expect(source('src/ui/settings.tsx')).toContain("shortcutMessage('taken', quick.key)");
  });
});

describe('imported codes', () => {
  const prompts = { prompts: [{ title: 'Hi', text: 'Say hi' }] };
  const persona = { name: 'Tutor', instructions: 'Teach slowly.' };

  it('names a code of the wrong kind', () => {
    expect(() => decodePrompts(pack(personaPrefix, persona))).toThrow('This looks like an assistant code, not a prompt pack.');
    expect(() => decodePersona(pack(promptPrefix, prompts))).toThrow('This looks like a prompt pack code, not an assistant.');
    expect(() => decodeChatBackup('Here: ' + pack(promptPrefix, prompts))).toThrow('This looks like a prompt pack code, not a chat backup.');
  });

  it('asks for an update when a code comes from a newer version', () => {
    expect(() => decodePrompts(pack('orbit-prompts:v2:', prompts))).toThrow('This prompt pack code comes from a newer version of Orbit. Update Orbit, then try again.');
    expect(() => decodePersona(pack('orbit-persona:v9:', persona))).toThrow(/assistant code comes from a newer version/);
    expect(() => decodeChatBackup(JSON.stringify({ format: 'hydrogen-chat-backup', version: 3, conversations: [] })))
      .toThrow('This chat backup comes from a newer version of Orbit. Update Orbit, then try again.');
  });

  it('separates damaged, empty and too large codes', () => {
    expect(() => decodePrompts(promptPrefix + 'abc$def')).toThrow('This prompt pack code is damaged or incomplete. Copy the whole code again, then paste it.');
    expect(() => decodePrompts(promptPrefix + ' ')).toThrow('This prompt pack code is empty.');
    expect(() => decodePersona(personaPrefix + 'a'.repeat(16_001))).toThrow('This assistant code is too large to import.');
    expect(() => decodeChatBackup(pack(chatPrefix, { format: 'hydrogen-chat-backup', conversations: [{ id: 'a', messages: 'x' }] })))
      .toThrow('This chat backup file is damaged or incomplete. Export a new backup, then choose that file.');
    expect(() => decodeChatBackup('  ')).toThrow('This chat backup file is empty. Export a new backup, then choose that file.');
    expect(() => decodeChatBackup('x'.repeat(20_000_001))).toThrow('This chat backup is too large to import.');
  });

  it('keeps every import message plain', () => {
    for (const kind of ['prompt pack', 'assistant', 'chat backup'] as const) {
      for (const failure of ['damaged', 'wrong-kind', 'newer', 'too-large', 'empty', 'missing'] as const) {
        const message = importCodeMessage(kind, failure, 'assistant');
        expect(message).not.toMatch(banned);
        expect(message).toMatch(/\.$/);
      }
    }
  });
});

describe('files that cannot be attached', () => {
  it('gives one calm line per file', () => {
    expect(attachRejectionMessage('photos', 'folder')).toBe('photos is a folder. Add the files inside it instead.');
    expect(attachRejectionMessage('notes.txt', 'empty')).toBe("notes.txt is empty, so there’s nothing to attach.");
    expect(attachRejectionMessage('eleven.txt', 'too-many', 10)).toBe('eleven.txt wasn’t added because one message can take 10 files. Send these first, then add the rest.');
  });

  it('turns an empty file or a dropped folder into its own message', async () => {
    await expect(prepareUpload(new File([], 'notes.txt'))).rejects.toThrow("notes.txt is empty, so there’s nothing to attach.");
    const folder = { name: 'photos', size: 0, type: '', arrayBuffer: () => Promise.reject(new Error('NotReadableError')) } as unknown as File;
    await expect(prepareUpload(folder)).rejects.toThrow('photos is a folder. Add the files inside it instead.');
  });

  it('gives each extra file its own line instead of dropping it', () => {
    const files = Array.from({ length: 12 }, (_, i) => new File(['note'], i + '.txt'));
    const rows = stageUploads(files, []);
    expect(rows.map(row => row.error).filter(Boolean)).toEqual(files.slice(10)
      .map(file => attachRejectionMessage(file.name, 'too-many', 10)));
  });
});

describe('copy and preview', () => {
  it('reports a copy that did not reach the clipboard', async () => {
    expect(await copyWith(() => Promise.resolve({ ok: true }), 'a')).toBe('done');
    expect(await copyWith(() => Promise.resolve({ ok: false }), 'a')).toBe('failed');
    expect(await copyWith(() => Promise.reject(new Error('denied')), 'a')).toBe('failed');
    expect(await copyWith(() => Promise.resolve(), 'a')).toBe('done');
    expect(copyFailedMessage).toMatch(/^Couldn’t copy\./);
  });

  it('says what to do when the canvas preview fails', () => {
    expect(previewErrorMessage(true)).toBe("The preview couldn’t load. Choose Retry, or check the code for mistakes.");
    expect(previewErrorMessage(false)).not.toMatch(/Retry/);
  });
});
