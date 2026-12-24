import type { ChatFileFormat, ChatExportErrorKey, ChatExportFailure, Thread } from '../shared';

const chatExportEnglish = {
  'chatExport.unsupportedFormat': 'Choose Markdown, PDF, Word or JSON.',
  'chatExport.temporaryChat': 'This temporary chat will not be saved.',
} satisfies Record<ChatExportErrorKey, string>;

class ChatExportProblem extends Error {
  constructor(readonly errorKey: ChatExportErrorKey) {
    super(chatExportEnglish[errorKey]);
  }
}

/** Validate the existing Save chat request before its dialog or any export proposal is created. */
export function chatExportRequest(format: unknown, find: () => Thread): { format: ChatFileFormat; thread: Thread } {
  if (format !== 'markdown' && format !== 'json' && format !== 'pdf' && format !== 'docx') throw new ChatExportProblem('chatExport.unsupportedFormat');
  const thread = find();
  if (thread.temporary) throw new ChatExportProblem('chatExport.temporaryChat');
  return { format, thread };
}

export function chatExportFailure(channel: string, error: unknown): ChatExportFailure | undefined {
  if (channel !== 'proposeChatExport' || !(error instanceof ChatExportProblem)) return;
  const { errorKey } = error;
  if (Object.hasOwn(chatExportEnglish, errorKey)) return { ok: false, error: chatExportEnglish[errorKey], errorKey };
}
