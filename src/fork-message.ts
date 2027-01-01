import type { Message } from './shared';

export function canForkMessage(message: Message) {
  return (message.role === 'user' || message.role === 'assistant') && !message.notice && !message.toolCalls?.length &&
    (message.status === undefined || message.status === 'done') && Boolean(message.text.trim() || message.attachments?.length);
}
