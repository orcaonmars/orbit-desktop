import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fileErrorMessage, friendlyError, mcpErrorMessage, pickedFileMessage, portErrorMessage, type McpFailure } from '../src/friendly-error';
import { AttachmentStore, inputKind } from '../src/main/attachments';
import { McpClient } from '../src/main/mcp/client';
import { Workspace } from '../src/main/workspace';
import { damagedFile } from '../src/shared';

const banned = /—|!/;
const coded = (code: string, message = code + ': failed, open \'/data/private/report.pdf\'') => Object.assign(new Error(message), { code });

describe('file errors', () => {
  it.each([
    ['ENOENT', "Pagoda can’t find the file. It may have been moved, renamed or deleted. Choose it again."],
    ['EACCES', "Pagoda doesn’t have permission to open the file. Check its permissions or choose another location."],
    ['EPERM', "Pagoda doesn’t have permission to open the file. Check its permissions or choose another location."],
    ['EBUSY', 'The file is in use by another app. Close it there, then try again.'],
    ['EISDIR', 'The file is a folder. Choose a file instead.'],
    ['ENOSPC', "There isn’t enough free disk space. Free up some space, then try again."],
    ['EMFILE', 'Too many files are open right now. Close some apps, then try again.'],
  ])('explains %s without showing the path', (code, message) => {
    expect(fileErrorMessage(coded(code))).toBe(message);
    expect(message).not.toMatch(banned);
    expect(message).not.toContain('/data');
  });

  it('names the thing and reads codes from raw text', () => {
    expect(fileErrorMessage("ENOENT: no such file or directory, scandir '/data/work'", 'the workspace folder'))
      .toBe("Pagoda can’t find the workspace folder. It may have been moved, renamed or deleted. Choose it again.");
    expect(fileErrorMessage(coded('EBUSY'), 'report.pdf')).toBe('report.pdf is in use by another app. Close it there, then try again.');
    expect(fileErrorMessage(new Error('plain'))).toBeUndefined();
    expect(fileErrorMessage(coded('ECONNREFUSED'))).toBeUndefined();
  });

  it('keeps the path out of the headline in friendlyError and keeps it in the detail', () => {
    const raw = "EACCES: permission denied, open '/data/private/notes.txt'";
    const result = friendlyError(raw);
    expect(result.message).toBe("Pagoda doesn’t have permission to open the file. Check its permissions or choose another location.");
    expect(result.detail).toBe(raw);
    expect(friendlyError(coded('EADDRINUSE')).message).toBe('Another app is using the port Pagoda needs. Close that app, then try again.');
  });

  it('explains files that moved or locked after they were picked', () => {
    expect(pickedFileMessage(new DOMException('A requested file could not be found', 'NotFoundError'), 'plan.docx'))
      .toBe('plan.docx was moved or deleted before Pagoda could read it. Find it and add it again.');
    expect(pickedFileMessage(new DOMException('The file could not be read', 'NotReadableError'), 'plan.docx'))
      .toBe("Pagoda can’t open plan.docx. It may be open in another app or need permission. Close it there, then add it again.");
    expect(pickedFileMessage(new Error('plan.docx is too big. The limit for Word files is 20 MB.'), 'plan.docx')).toBeUndefined();
  });
});

describe('attachment and workspace errors', () => {
  const roots: string[] = [];
  afterEach(async () => {
    while (roots.length) await rm(roots.pop()!, { recursive: true, force: true });
  });

  it('calls a broken PDF or Word file damaged and an odd file unsupported', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orbit-errors-'));
    roots.push(root);
    const store = new AttachmentStore(root, () => { throw new Error('Unexpected image'); });
    await expect(store.add('scan.pdf', Buffer.from('%PDF-1.7\nnot really a pdf'), false)).rejects.toThrow(damagedFile('scan.pdf'));
    expect(() => inputKind('Word.docx', Buffer.from([0x50, 0x4b, 3, 4]), false)).toThrow(damagedFile('Word.docx'));
    expect(() => inputKind('archive.zip', Buffer.from([0x50, 0x4b, 3, 4]), false)).toThrow("Pagoda can’t read archive.zip. Try a PDF, Word, text or image file.");
    expect(damagedFile('scan.pdf')).not.toMatch(banned);
  });

  it('explains an attachment whose stored copy went missing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orbit-errors-'));
    roots.push(root);
    const store = new AttachmentStore(root, () => { throw new Error('Unexpected image'); });
    const file = await store.add('notes.txt', Buffer.from('hello'), false);
    await rm(join(root, 'attachments', file.id + '.txt'));
    await expect(store.text(file.id)).rejects.toThrow(
      "Pagoda can’t find this attachment. It may have been moved, renamed or deleted. Choose it again.");
  });

  it('explains a workspace folder that is gone', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orbit-errors-'));
    roots.push(root);
    const missing = join(root, 'moved-away');
    const failure = await Workspace.open(missing).catch((error: Error) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe("Pagoda can’t find the workspace folder. It may have been moved, renamed or deleted. Choose it again.");
    expect((failure as Error).message).not.toContain(root);
  });
});

describe('phone port errors', () => {
  it('explains a busy port, a blocked port and a missing network', () => {
    expect(portErrorMessage(coded('EADDRINUSE'), 18813))
      .toBe('Another app is using port 18813, which Pagoda uses for phones. Close that app, then turn phone access off and on again.');
    expect(portErrorMessage(coded('EACCES'), 80)).toContain("Pagoda isn’t allowed to use port 80.");
    expect(portErrorMessage(coded('EADDRNOTAVAIL'), 18813))
      .toBe('This PC has no network connection. Connect to Wi-Fi or Ethernet, then turn phone access off and on again.');
    expect(portErrorMessage(new Error('odd'), 18813)).toBe('Pagoda could not open the phone port. Turn phone access off and on again.');
  });
});

describe('MCP server errors', () => {
  const clients: McpClient[] = [];
  afterEach(() => {
    while (clients.length) clients.pop()?.close();
  });
  function client(name: string, script: string, timeoutMs = 1500) {
    const created = new McpClient({ name, command: process.execPath, args: ['-e', script], env: {} }, { timeoutMs });
    clients.push(created);
    return created;
  }

  it('names the server and what to check in every message', () => {
    const failures: McpFailure[] = ['missing', 'denied', 'start', 'stopped', 'input', 'timeout', 'unreadable', 'too-much', 'tool'];
    for (const failure of failures) {
      const message = mcpErrorMessage('files', failure);
      expect(message.startsWith('files ')).toBe(true);
      expect(message).toMatch(/\b(?:Check|Choose|Make sure)\b/);
      expect(message).not.toMatch(banned);
    }
  });

  it('explains a program that is not installed', async () => {
    const mcp = new McpClient({ name: 'ghost', command: join(tmpdir(), 'no-such-mcp-server'), args: [], env: {} }, { timeoutMs: 1000 });
    clients.push(mcp);
    await expect(mcp.start()).rejects.toThrow(mcpErrorMessage('ghost', 'missing'));
  });

  it('explains a server that crashes on start', async () => {
    await expect(client('crashy', 'process.exit(1)').start()).rejects.toThrow(mcpErrorMessage('crashy', 'stopped'));
  });

  it('explains a server that prints text instead of JSON', async () => {
    const script = "process.stdout.write('Server ready on stdio\\n'); setInterval(() => {}, 1000);";
    // The client waits out its timeout before calling the output unreadable, so the test needs longer than vitest's default.
    await expect(client('chatty', script, 3000).start()).rejects.toThrow(mcpErrorMessage('chatty', 'unreadable'));
  }, 15_000);

  it('explains a server that never answers', async () => {
    await expect(client('sleepy', 'setInterval(() => {}, 1000);', 300).start()).rejects.toThrow(mcpErrorMessage('sleepy', 'timeout'));
  });
});
