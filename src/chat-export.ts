import type { ChatFileFormat, Thread } from './shared';

const roles = { user: 'You', assistant: 'Orbit', tool: 'Workspace' } as const;

export function chatMarkdown(thread: Thread, read = (text: string) => text): string {
  const messages = thread.messages.map(message => {
    const files = message.attachments?.map(file => '- ' + file.name).join('\n');
    return ['## ' + roles[message.role], files ? 'Files:\n' + files : '', read(message.text)].filter(Boolean).join('\n\n');
  });
  return ['# ' + thread.title.replace(/[\r\n]+/g, ' '), ...messages].join('\n\n') + '\n';
}

/** Portable text-only JSON export. Deliberately omits thinking, workspace paths, keys and invisible branches. */
export function chatJson(thread: Thread): string {
  if (thread.temporary) throw new Error('Temporary chats cannot be exported.');
  return JSON.stringify({
    format: 'orbit-chat-export', version: 1, title: thread.title, updated: thread.updated,
    messages: thread.messages.filter(message => message.role !== 'tool').map(message => ({
      role: message.role, text: message.text,
      ...(message.attachments?.length ? { attachments: message.attachments.map(file => ({
        name: file.name, kind: file.kind, size: file.size, mime: file.mime,
      })) } : {}),
    })),
    note: 'Attachment bytes are not included. This is a readable archive, not a complete backup.',
  }, null, 2) + '\n';
}

const extensions = { markdown: '.md', json: '.json', pdf: '.pdf', docx: '.docx' };
export function chatFileName(title: string, format: ChatFileFormat = 'markdown', fallback = 'orbit-chat') {
  const cleaned = title.replace(/[<>:"/\\|?*\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 92).replace(/[ .]+$/, '');
  const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(cleaned);
  return (cleaned && !reserved ? cleaned : fallback) + extensions[format];
}
